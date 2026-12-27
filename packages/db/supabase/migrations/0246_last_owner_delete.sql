-- A venue account's only owner deleting their Runout account (audit Dec 27,
-- decision 0053). Before this file:
--   - 0005's keep_an_owner refuses removing a venue's last owner, and
--     venue.staff rows go with the auth user (on delete cascade), but
--     0100's server_account_delete never checked for it. Where the auth user
--     could be removed at once the delete failed with a raw database error.
--     Where it was queued (account_deletions, as on Supabase) the account row
--     went and the person stayed on the staff, an owner, until the retention
--     run tried the auth user again; keep_an_owner then raised inside its
--     loop, which caught only insufficient_privilege, so the whole run failed
--     for everyone after that row, every night.
--
-- After it:
--   server_account_deletion_check(p_user)
--       {halls: [{venueId, name, removable}]}: the venue accounts where this
--       user is the only owner, by name. removable: the account keeps nothing
--       that a delete would lose (no memberships, no rated results, no table
--       sessions), so its owner may delete it (server_venue_account_delete).
--       The account screens read it before the delete button.
--   server_account_delete(p_user)
--       as 0100's, plus: the venue accounts the user owns are locked (by id,
--       the order 0192 and keep_an_owner use) and 'last-owner' answers when
--       any has no other owner, nothing changed. Otherwise the user's
--       venue.staff and hall page owner rows go now, in this transaction,
--       not later with the auth user, so a queued delete leaves nobody on a
--       staff list and nothing for keep_an_owner to refuse.
--   server_audit_purge(p_actor, p_before)
--       as 0100's, but one queued auth user that can't be removed for any
--       reason other than privilege is skipped and logged: a warning in the
--       database log, the row's last_error (the SQLSTATE only) and failed_at,
--       and one 'account.deletion_failed' audit entry (the id and SQLSTATE,
--       written when the error first appears or changes). The run goes on;
--       the row is retried next run and leaves after the queue's period like
--       any other (account.deletion_unfinished). audit.purged's detail gains
--       deletionsFailed.
--   server_venue_account_delete(p_user, p_venue)
--       an owner deletes a venue account that keeps nothing: deleted,
--       no-venue (no such account, or the caller isn't on its staff),
--       not-owner, or has-records (memberships, rated results or table
--       sessions: a decision for Sunny, so it is refused). The venue's row is
--       locked first. Its staff, invites, tables, rates, plans with no
--       members, event links and hall requests go with it (on delete
--       cascade); a hall page linked to it stays, unlinked (on delete set
--       null). Audited as 'venue.deleted' ({venueId} only) by the caller,
--       and each staff row's 'venue.left' names the caller as the actor.
--       When POS's 0221 to 0225 land, their money tables must join this
--       check (0224's archive trigger keeps a venue with money records).
--
-- account_deletions gains last_error and failed_at. The audit check gains
-- 'account.deletion_failed' and 'venue.deleted', read from the check as it
-- stands (any order with other files that widen it).
--
-- Grants: the two new server functions are runout_server's only, like 0100's.
-- Safe to run more than once. Depends on 0005, 0100, 0102, 0140, 0180, 0190.
-- To take it back: re-run 0100's two functions (its DO block is idempotent),
-- drop the two new functions; the columns and audit actions can stay.

do $migration$
declare
  v_def text;
  v_list text;
begin
  select pg_catalog.pg_get_constraintdef(c.oid) into v_def
    from pg_catalog.pg_constraint c
   where c.conrelid = 'public.audit_log'::regclass and c.conname = 'audit_log_action_check';
  if v_def is null then
    raise exception '0246 needs 0100''s audit_log_action_check';
  end if;
  select pg_catalog.string_agg(pg_catalog.quote_literal(a), ', ' order by a) into v_list
    from (
      select r.m[1] as a from pg_catalog.regexp_matches(v_def, '''([^'']+)''', 'g') as r(m)
      union
      select unnest(array['account.deletion_failed', 'venue.deleted'])
    ) actions;
  alter table public.audit_log drop constraint audit_log_action_check;
  execute pg_catalog.format('alter table public.audit_log add constraint audit_log_action_check check (action in (%s))', v_list);

  alter table public.account_deletions add column if not exists last_error text check (last_error is null or last_error ~ '^[0-9A-Z]{5}$');
  alter table public.account_deletions add column if not exists failed_at timestamptz;

  -- Whether deleting the venue account would lose a record someone relies on.
  create or replace function public.venue_keeps_records(p_venue uuid)
  returns boolean
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select exists (select 1 from public.memberships m where m.venue_id = p_venue)
        or exists (select 1 from public.rated_matches r where r.venue_id = p_venue)
        or exists (select 1 from venue.sessions s where s.venue_id = p_venue);
  $fn$;

  -- The venue accounts p_user is the only owner of: [{venueId, name, removable}] by name.
  create or replace function public.account_sole_owned_venues(p_user uuid)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
             'venueId', v.id,
             'name', v.name,
             'removable', not public.venue_keeps_records(v.id)) order by v.name, v.id), '[]'::jsonb)
      from venue.venues v
     where exists (select 1 from venue.staff s where s.venue_id = v.id and s.user_id = p_user and s.role = 'owner')
       and not exists (select 1 from venue.staff s where s.venue_id = v.id and s.user_id <> p_user and s.role = 'owner');
  $fn$;

  create or replace function public.server_account_deletion_check(p_user uuid)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select pg_catalog.jsonb_build_object('halls', public.account_sole_owned_venues(p_user));
  $fn$;

  create or replace function public.server_account_delete(p_user uuid)
  returns text
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('runout.accounts.admins'));
    if public.account_is_admin(p_user)
       and not exists (select 1 from public.account_roles r where r.role = 'admin' and r.user_id <> p_user) then
      return 'last-admin';
    end if;
    -- Every venue account this user owns, locked by id: an owner leaving or
    -- being demoted (server_venue_lock, keep_an_owner) waits, so the check
    -- below is still true when the staff rows go.
    perform 1 from venue.venues v
     where v.id in (select s.venue_id from venue.staff s where s.user_id = p_user and s.role = 'owner')
     order by v.id
       for no key update;
    if public.account_sole_owned_venues(p_user) <> '[]'::jsonb then
      return 'last-owner';
    end if;
    perform public.account_audit(p_user, p_user, 'account.deleted',
      jsonb_build_object('players', coalesce((select jsonb_agg(l.player_id) from public.account_players l where l.user_id = p_user), '[]'::jsonb)));
    -- Off every staff list and hall page now, not when the auth user goes.
    perform pg_catalog.set_config('runout.actor', p_user::text, true);
    delete from venue.staff where user_id = p_user;
    delete from public.venue_profile_owners where user_id = p_user;
    delete from public.accounts where user_id = p_user;
    begin
      delete from auth.users where id = p_user;
    exception when insufficient_privilege then
      insert into public.account_deletions (user_id) values (p_user) on conflict (user_id) do nothing;
      return 'queued';
    end;
    return 'deleted';
  end
  $fn$;

  create or replace function public.server_audit_purge(p_actor uuid, p_before timestamptz)
  returns integer
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_count integer;
    v_done integer;
    v_dropped integer;
    v_failed integer := 0;
    v_user uuid;
    v_state text;
  begin
    if p_actor is not null and not public.account_is_admin(p_actor) then
      raise exception 'only an admin can purge the audit log' using errcode = '42501';
    end if;
    delete from public.audit_log where at < p_before;
    get diagnostics v_count = row_count;

    for v_user in select d.user_id from public.account_deletions d order by d.requested_at loop
      begin
        delete from auth.users where id = v_user;
      exception
        when insufficient_privilege then
          null; -- still not allowed here: the row waits, and leaves after the retention period below
        when others then
          -- One row that can't go (a trigger refused it, a row still points at
          -- it) is skipped: its savepoint undid its part, the run goes on.
          get stacked diagnostics v_state = returned_sqlstate;
          v_failed := v_failed + 1;
          raise warning 'runout: queued account deletion % could not finish (SQLSTATE %); skipped', v_user, v_state;
          update public.account_deletions d
             set failed_at = now(), last_error = v_state
           where d.user_id = v_user and d.last_error is distinct from v_state;
          if found then
            insert into public.audit_log (actor, subject, action, detail)
              values (p_actor, v_user, 'account.deletion_failed', jsonb_build_object('sqlstate', v_state));
          else
            update public.account_deletions d set failed_at = now() where d.user_id = v_user;
          end if;
      end;
    end loop;
    delete from public.account_deletions d where not exists (select 1 from auth.users u where u.id = d.user_id);
    get diagnostics v_done = row_count;
    with gone as (
      delete from public.account_deletions d where d.requested_at < now() - interval '30 days' returning d.user_id
    )
    insert into public.audit_log (actor, subject, action, detail)
      select p_actor, g.user_id, 'account.deletion_unfinished', '{}'::jsonb from gone g;
    get diagnostics v_dropped = row_count;

    perform public.account_audit(p_actor, null, 'audit.purged',
      jsonb_build_object('before', p_before, 'count', v_count, 'deletionsDone', v_done, 'deletionsDropped', v_dropped, 'deletionsFailed', v_failed));
    return v_count;
  end
  $fn$;

  create or replace function public.server_venue_account_delete(p_user uuid, p_venue uuid)
  returns text
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    perform 1 from venue.venues v where v.id = p_venue for update;
    if not found or not exists (select 1 from venue.staff s where s.venue_id = p_venue and s.user_id = p_user) then
      return 'no-venue';
    end if;
    if not exists (select 1 from venue.staff s where s.venue_id = p_venue and s.user_id = p_user and s.role = 'owner') then
      return 'not-owner';
    end if;
    if public.venue_keeps_records(p_venue) then
      return 'has-records';
    end if;
    perform pg_catalog.set_config('runout.actor', p_user::text, true);
    perform public.account_audit(p_user, p_user, 'venue.deleted', jsonb_build_object('venueId', p_venue));
    delete from venue.venues where id = p_venue;
    if not found then
      return 'has-records'; -- a before-delete trigger kept it (0224's archive, once POS lands)
    end if;
    return 'deleted';
  end
  $fn$;

  revoke all on function public.venue_keeps_records(uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.account_sole_owned_venues(uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_account_deletion_check(uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_account_delete(uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_audit_purge(uuid, timestamptz) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_account_delete(uuid, uuid) from public, anon, authenticated, runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.venue_keeps_records(uuid), public.account_sole_owned_venues(uuid),'
         || ' public.server_account_deletion_check(uuid), public.server_account_delete(uuid),'
         || ' public.server_audit_purge(uuid, timestamptz), public.server_venue_account_delete(uuid, uuid) from service_role';
  end if;
  grant execute on function public.server_account_deletion_check(uuid) to runout_server;
  grant execute on function public.server_account_delete(uuid) to runout_server;
  grant execute on function public.server_audit_purge(uuid, timestamptz) to runout_server;
  grant execute on function public.server_venue_account_delete(uuid, uuid) to runout_server;
end
$migration$;
