-- Venue finder, part 3 (#344 review): who controls the link between a hall
-- page and the venue account behind its membership plans (0191), and the lock
-- order that sets it. Replaces 0191's server_venue_profile_link (same
-- arguments, same grants); the column, the index and venue_profile_json stay
-- as 0191 made them. 0191 is already on staging, so this is a new file.
--
-- The rule (decision 0036, D-L02 as revised):
--   - The link belongs to the venue account, not to whoever set it. Only an
--     OWNER of a venue account (venue.staff role 'owner', the role 0005's
--     keep_an_owner always keeps at least one of) may link it, move it or
--     clear it. Managers and plain staff can't.
--   - Linking also needs the hall page (0190's venue_may_change: its owner
--     with the venue staff role, or an admin), so nobody puts their plans on
--     someone else's page.
--   - Clearing needs only an owner of the linked venue account: it works on a
--     hall page they don't own, so a link set by someone who later left the
--     account is always theirs to undo.
--   - A hall page linked to another venue account changes only if the caller
--     owns that one too ("held" otherwise).
--   - An owner linking their account to a second hall page moves it there:
--     the first page's link is cleared (it was theirs to clear). 0191's
--     "taken" is gone.
-- Removing someone from a venue account never leaves a link only they
-- control: the account always has an owner, and every owner controls it.
--
-- Lock order, the same for every caller and for deleting a venue account
-- (which locks the account's row, then clears hall pages through "on delete
-- set null"): venue accounts first, by id, then hall pages, by id.
--   1. read the hall page's current link (no lock)
--   2. for the current and the new venue account, in id order: a
--      transaction lock on its id (one link change per account at a time),
--      then its row for share (waits for a staff change or a delete that
--      holds it: 0017's server_venue_lock, keep_an_owner, delete)
--   3. this hall page and the one holding the new account, in id order, for
--      update
--   4. if the hall page's link changed between 1 and 3, start again (the
--      try's locks are let go: each try is its own block); at most 5 tries
--   5. roles read in new statements, as they are after any change waited on
-- 0191 locked the hall page first and then the account, so re-linking a hall
-- to an account being deleted deadlocked (40P01).
--
-- Statuses: linked, unlinked, no-profile, no-venue (no such venue account),
-- not-owner (the caller isn't an owner of the account they link) or held
-- (the hall page is linked to a venue account the caller doesn't own).
-- Linking a hall page the caller may not change raises 42501, a bug guard
-- (the server asks first).
--
-- Changes only the function. Safe to run more than once. Depends on 0005,
-- 0017, 0190 and 0191.
--
-- To take it back: re-run 0191 (its create or replace restores the old
-- function and changes no row).

do $migration$
begin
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
            return jsonb_build_object('status', 'held');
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
