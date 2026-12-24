-- Venue finder, part 4 (#344 review, round 2): who else may clear a hall
-- page's link to a venue account (0191, 0192). Replaces 0192's
-- server_venue_profile_link (same arguments, same grants, same lock order);
-- 0191 and 0192 are on staging or queued for it, so this is a new file.
--
-- 0192 let only an owner of the linked venue account clear the link. So a hall
-- page's owner who was removed from that account kept its plans on their own
-- public page, and the admin recovery decision 0036 named had no code path.
-- Now clearing (p_venue null) is allowed for:
--   - an owner of the linked venue account, on any hall page (as 0192);
--   - the hall page's owner (venue_profile_owners), with or without the venue
--     staff role: clearing only takes someone else's plans off their own page;
--   - a Runout admin (account_is_admin), on any hall page. The server's admin
--     route DELETE /api/v1/admin/venue-profiles/:id/account calls this.
-- The last two are written to the audit log as 'venue.profile_unlinked'
-- (actor, detail: profileId, venueId, by 'hall-owner' or 'admin'), so the
-- account's owners and admins can see who took it off. A clear by an owner of
-- the account isn't logged (it's theirs). Everything else stays as 0192:
-- linking and replacing an account still need owner on it ("held" for a
-- non-owner replacing the linked account with another one).
--
-- The audit log's action check gains 'venue.profile_unlinked' (0102's list
-- plus one; no row changes).
--
-- Safe to run more than once. Depends on 0005, 0017, 0100, 0102, 0190, 0191
-- and 0192.
--
-- To take it back: re-run 0192 (its create or replace restores the owner-only
-- clear and changes no row). The wider action check can stay; to narrow it,
-- first delete the audit rows with action 'venue.profile_unlinked', then re-run
-- 0102's two constraint lines.

do $migration$
begin
  -- The audit log learns the recovery clear (0102's list plus one).
  alter table public.audit_log drop constraint if exists audit_log_action_check;
  alter table public.audit_log add constraint audit_log_action_check check (action in (
    'account.created', 'account.updated', 'account.exported', 'account.deleted',
    'consent.changed', 'player.linked', 'player.unlinked',
    'role.granted', 'role.revoked', 'audit.purged', 'account.deletion_unfinished',
    'venue.invited', 'venue.invite_cancelled', 'venue.joined', 'venue.role_changed', 'venue.left',
    'venue.profile_unlinked'
  ));

  create or replace function public.server_venue_profile_link(p_user uuid, p_profile uuid, p_venue uuid)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_old uuid;
    v_now uuid;
    v_other uuid;
    v_id uuid;
    v_try integer := 0;
    v_by text;
  begin
    loop
      v_try := v_try + 1;
      begin
        -- 1. The current link, unlocked: it says which accounts to lock.
        select v.venue_id into v_old from public.venue_profiles v where v.id = p_profile;
        if not found then
          return jsonb_build_object('status', 'no-profile');
        end if;
        -- 2. Venue accounts, in id order.
        for v_id in select x from unnest(array[v_old, p_venue]) as x where x is not null group by x order by x loop
          perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('venue_profile_link:' || v_id::text, 0));
          perform 1 from venue.venues w where w.id = v_id for share;
        end loop;
        -- 3. Hall pages, in id order. With the new account's lock held, no
        -- other link call can move it, and its delete waits on our share.
        v_other := null;
        if p_venue is not null then
          select v.id into v_other from public.venue_profiles v where v.venue_id = p_venue and v.id <> p_profile;
        end if;
        perform 1 from public.venue_profiles v where v.id = p_profile or v.id = v_other order by v.id for update;
        select v.venue_id into v_now from public.venue_profiles v where v.id = p_profile;
        if not found then
          return jsonb_build_object('status', 'no-profile');
        end if;
        -- 4. Changed since step 1: try again with the right accounts.
        if v_now is distinct from v_old then
          raise exception 'the hall page''s link changed meanwhile' using errcode = '40001';
        end if;

        -- 5. The checks, under the locks.
        if p_venue is null then
          if v_old is null then
            return jsonb_build_object('status', 'unlinked');
          end if;
          if not exists (select 1 from venue.staff s where s.venue_id = v_old and s.user_id = p_user and s.role = 'owner') then
            -- Not an owner of the linked account: the hall page's owner (venue
            -- staff role or not) or an admin may still clear it, and it's logged.
            if exists (select 1 from public.venue_profile_owners o where o.venue_id = p_profile and o.user_id = p_user) then
              v_by := 'hall-owner';
            elsif public.account_is_admin(p_user) then
              v_by := 'admin';
            else
              return jsonb_build_object('status', 'held');
            end if;
            perform public.account_audit(p_user, null, 'venue.profile_unlinked',
              jsonb_build_object('profileId', p_profile, 'venueId', v_old, 'by', v_by));
          end if;
          update public.venue_profiles set venue_id = null, updated_at = now() where id = p_profile;
          return jsonb_build_object('status', 'unlinked');
        end if;
        if not public.venue_may_change(p_user, p_profile) then
          raise exception 'only the venue''s owner or an admin can link it' using errcode = '42501';
        end if;
        if not exists (select 1 from venue.venues w where w.id = p_venue) then
          return jsonb_build_object('status', 'no-venue');
        end if;
        if not exists (select 1 from venue.staff s where s.venue_id = p_venue and s.user_id = p_user and s.role = 'owner') then
          return jsonb_build_object('status', 'not-owner');
        end if;
        if v_old is not distinct from p_venue then
          return jsonb_build_object('status', 'linked');
        end if;
        if v_old is not null
           and not exists (select 1 from venue.staff s where s.venue_id = v_old and s.user_id = p_user and s.role = 'owner') then
          return jsonb_build_object('status', 'held');
        end if;
        if v_other is not null then
          update public.venue_profiles set venue_id = null, updated_at = now() where id = v_other and venue_id = p_venue;
        end if;
        update public.venue_profiles set venue_id = p_venue, updated_at = now() where id = p_profile;
        return jsonb_build_object('status', 'linked');
      exception when serialization_failure then
        if v_try >= 5 then
          raise;
        end if;
      end;
    end loop;
  end
  $fn$;

  revoke all on function public.server_venue_profile_link(uuid, uuid, uuid) from public, anon, authenticated, runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.server_venue_profile_link(uuid, uuid, uuid) from service_role';
  end if;
  grant execute on function public.server_venue_profile_link(uuid, uuid, uuid) to runout_server;
end
$migration$;
