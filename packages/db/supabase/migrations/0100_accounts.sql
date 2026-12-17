-- Accounts (area block 0100-0119, Dec 17): player accounts on top of Supabase
-- Auth. Supabase Auth keeps the email, the password hash, sessions and the
-- confirm, reset and magic links. This file adds the profile on top of an
-- auth user and what Runout must keep about it:
--   accounts           one row per signed-in person who finished their
--                      profile: a display name only (no phone, address or
--                      birth date: data minimisation)
--   account_roles      roles granted on top of player: director, venue_staff,
--                      admin. Player is everyone's and is never stored
--   account_players    an account's links to existing player records (the
--                      players a sign-up made), one account per player
--   account_consents   every consent given or withdrawn: kind, document
--                      version, yes or no, when. Append only
--   audit_log          sensitive actions: who, to whom, what, when, and ids
--                      or role names only, never a name or contact detail.
--                      No foreign keys, so it outlives a deleted account (as
--                      bare ids). Purged after 2 years (server_audit_purge)
--   account_deletions  auth users still to remove, for the rare database
--                      where this file's owner may not delete from auth.users.
--                      Emptied by the retention run (server_audit_purge)
--
-- Row security, deny by default: anon reads and writes nothing; a signed-in
-- user (authenticated) may read their own rows in the first four tables and
-- write none of them. Every write goes through the server (packages/api, as
-- runout_server) and the security definer functions below, which take the
-- user id the server verified from the Supabase token (p_user). Each function
-- repeats the server's role check (packages/domain/src/accounts.ts) as a bug
-- guard and writes its audit entry in the same transaction, so no sensitive
-- change happens without one. The functions trust p_user as passed, like
-- 0017's venue functions: runout_server's login is the trust boundary.
--
-- Execute on the functions is runout_server's only: taken back from public,
-- anon, authenticated and (on Supabase) service_role. Everything is in one DO
-- block so it applies all at once or not at all, and it is safe to run more
-- than once. It depends on 0002 (players, registrations), 0011
-- (signup_by_code) and 0012 (runout_server), nothing else.

do $migration$
begin
  -- -------------------------------------------------------------------------
  -- Tables
  -- -------------------------------------------------------------------------

  create table if not exists public.accounts (
    user_id uuid primary key references auth.users (id) on delete cascade,
    display_name text not null check (char_length(display_name) between 1 and 60),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );

  create table if not exists public.account_roles (
    user_id uuid not null references public.accounts (user_id) on delete cascade,
    role text not null check (role in ('director', 'venue_staff', 'admin')),
    granted_by uuid,
    granted_at timestamptz not null default now(),
    primary key (user_id, role)
  );

  create table if not exists public.account_players (
    user_id uuid not null references public.accounts (user_id) on delete cascade,
    player_id uuid not null unique references public.players (id) on delete cascade,
    linked_at timestamptz not null default now(),
    primary key (user_id, player_id)
  );

  create table if not exists public.account_consents (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.accounts (user_id) on delete cascade,
    kind text not null check (kind in ('terms', 'privacy', 'marketing')),
    version text not null check (char_length(version) between 1 and 40),
    granted boolean not null,
    at timestamptz not null default now()
  );
  create index if not exists account_consents_by_user on public.account_consents (user_id, at);

  create table if not exists public.audit_log (
    id bigint generated always as identity primary key,
    at timestamptz not null default now(),
    actor uuid,
    subject uuid,
    action text not null check (action in (
      'account.created', 'account.updated', 'account.exported', 'account.deleted',
      'consent.changed', 'player.linked', 'player.unlinked',
      'role.granted', 'role.revoked', 'audit.purged', 'account.deletion_unfinished'
    )),
    detail jsonb not null default '{}'::jsonb
  );
  create index if not exists audit_log_by_at on public.audit_log (at);
  create index if not exists audit_log_by_actor on public.audit_log (actor, at);
  create index if not exists audit_log_by_subject on public.audit_log (subject, at);

  create table if not exists public.account_deletions (
    user_id uuid primary key,
    requested_at timestamptz not null default now()
  );

  -- -------------------------------------------------------------------------
  -- Row security: deny by default, own rows readable, nothing writable
  -- -------------------------------------------------------------------------

  alter table public.accounts enable row level security;
  alter table public.account_roles enable row level security;
  alter table public.account_players enable row level security;
  alter table public.account_consents enable row level security;
  alter table public.audit_log enable row level security;
  alter table public.account_deletions enable row level security;

  revoke all on public.accounts, public.account_roles, public.account_players, public.account_consents,
    public.audit_log, public.account_deletions from public, anon, authenticated, runout_server;
  grant select on public.accounts, public.account_roles, public.account_players, public.account_consents to authenticated;

  drop policy if exists "own account" on public.accounts;
  create policy "own account" on public.accounts for select to authenticated using (user_id = (select auth.uid()));
  drop policy if exists "own roles" on public.account_roles;
  create policy "own roles" on public.account_roles for select to authenticated using (user_id = (select auth.uid()));
  drop policy if exists "own players" on public.account_players;
  create policy "own players" on public.account_players for select to authenticated using (user_id = (select auth.uid()));
  drop policy if exists "own consents" on public.account_consents;
  create policy "own consents" on public.account_consents for select to authenticated using (user_id = (select auth.uid()));
  -- audit_log and account_deletions: no policy and no grant, so nobody reads them but the functions below.

  -- -------------------------------------------------------------------------
  -- The last admin stays (packages/domain checkRoleChange, checkDeletion)
  -- -------------------------------------------------------------------------

  create or replace function public.account_keep_an_admin()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    if old.role = 'admin' then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('runout.accounts.admins'));
      if not exists (select 1 from public.account_roles r where r.role = 'admin' and r.user_id <> old.user_id) then
        raise exception 'Runout needs at least one admin' using errcode = '23514';
      end if;
    end if;
    return old;
  end
  $fn$;

  drop trigger if exists account_keep_an_admin on public.account_roles;
  create trigger account_keep_an_admin before delete on public.account_roles
    for each row execute function public.account_keep_an_admin();

  -- -------------------------------------------------------------------------
  -- Helpers for the functions below only
  -- -------------------------------------------------------------------------

  create or replace function public.account_audit(p_actor uuid, p_subject uuid, p_action text, p_detail jsonb default '{}'::jsonb)
  returns void
  language sql
  security definer
  set search_path = ''
  as $fn$
    insert into public.audit_log (actor, subject, action, detail) values (p_actor, p_subject, p_action, coalesce(p_detail, '{}'::jsonb));
  $fn$;

  create or replace function public.account_is_admin(p_user uuid)
  returns boolean
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select exists (select 1 from public.account_roles r where r.user_id = p_user and r.role = 'admin');
  $fn$;

  -- -------------------------------------------------------------------------
  -- What the server calls (as runout_server), one transaction per request
  -- -------------------------------------------------------------------------

  -- The caller's account, or null when they haven't made one yet.
  create or replace function public.server_account_get(p_user uuid)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select jsonb_build_object(
      'userId', a.user_id,
      'displayName', a.display_name,
      'createdAt', a.created_at,
      'updatedAt', a.updated_at,
      'roles', coalesce((select jsonb_agg(r.role order by r.role) from public.account_roles r where r.user_id = a.user_id), '[]'::jsonb),
      'players', coalesce((
        select jsonb_agg(jsonb_build_object('playerId', l.player_id, 'name', p.name, 'linkedAt', l.linked_at) order by l.linked_at)
          from public.account_players l join public.players p on p.id = l.player_id
         where l.user_id = a.user_id), '[]'::jsonb),
      'consents', coalesce((
        select jsonb_agg(jsonb_build_object('kind', c.kind, 'version', c.version, 'granted', c.granted, 'at', c.at) order by c.at, c.id)
          from public.account_consents c where c.user_id = a.user_id), '[]'::jsonb),
      'admins', (select count(*) from public.account_roles r where r.role = 'admin')
    )
    from public.accounts a
    where a.user_id = p_user
  $fn$;

  -- Makes the caller's account with its first consent records. False when it
  -- already exists (nothing changes). 23503 when there is no such auth user.
  create or replace function public.server_account_create(p_user uuid, p_display_name text, p_consents jsonb)
  returns boolean
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    insert into public.accounts (user_id, display_name) values (p_user, p_display_name)
      on conflict (user_id) do nothing;
    if not found then
      return false;
    end if;
    insert into public.account_consents (user_id, kind, version, granted)
      select p_user, c ->> 'kind', c ->> 'version', (c ->> 'granted')::boolean
        from jsonb_array_elements(p_consents) c;
    perform public.account_audit(p_user, p_user, 'account.created',
      jsonb_build_object('consents', (select jsonb_agg(c - 'at') from jsonb_array_elements(p_consents) c)));
    return true;
  end
  $fn$;

  -- Changes the display name. False when there is no account.
  create or replace function public.server_account_update(p_user uuid, p_display_name text)
  returns boolean
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    update public.accounts set display_name = p_display_name, updated_at = now() where user_id = p_user;
    if not found then
      return false;
    end if;
    perform public.account_audit(p_user, p_user, 'account.updated', '{"fields":["displayName"]}'::jsonb);
    return true;
  end
  $fn$;

  -- Records one consent given or withdrawn. False when there is no account.
  -- Terms and privacy can't be withdrawn here (that is deleting the account).
  create or replace function public.server_account_consent(p_user uuid, p_kind text, p_version text, p_granted boolean)
  returns boolean
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    if not p_granted and p_kind in ('terms', 'privacy') then
      raise exception 'terms and privacy are withdrawn by deleting the account' using errcode = '23514';
    end if;
    if not exists (select 1 from public.accounts a where a.user_id = p_user for update) then
      return false;
    end if;
    insert into public.account_consents (user_id, kind, version, granted) values (p_user, p_kind, p_version, p_granted);
    perform public.account_audit(p_user, p_user, 'consent.changed',
      jsonb_build_object('kind', p_kind, 'version', p_version, 'granted', p_granted));
    return true;
  end
  $fn$;

  -- Links the caller to the player record behind one of their sign-ups,
  -- proved by that sign-up's private code (0011): only the device that signed
  -- up holds it. Answers {status, playerId, name}: linked, already (theirs),
  -- taken (another account's), not-found (no such code in that event), or
  -- no-account.
  create or replace function public.server_account_link_player(p_user uuid, p_event_id text, p_code text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_registration uuid;
    v_player uuid;
    v_name text;
    v_owner uuid;
  begin
    if not exists (select 1 from public.accounts a where a.user_id = p_user for update) then
      return jsonb_build_object('status', 'no-account');
    end if;
    v_registration := public.signup_by_code(p_event_id, p_code);
    if v_registration is null then
      return jsonb_build_object('status', 'not-found');
    end if;
    select r.player_id, p.name into v_player, v_name
      from public.registrations r join public.players p on p.id = r.player_id
     where r.id = v_registration;
    insert into public.account_players (user_id, player_id) values (p_user, v_player)
      on conflict (player_id) do nothing;
    if found then
      perform public.account_audit(p_user, p_user, 'player.linked', jsonb_build_object('playerId', v_player, 'eventId', p_event_id));
      return jsonb_build_object('status', 'linked', 'playerId', v_player, 'name', v_name);
    end if;
    select l.user_id into v_owner from public.account_players l where l.player_id = v_player;
    if v_owner = p_user then
      return jsonb_build_object('status', 'already', 'playerId', v_player, 'name', v_name);
    end if;
    return jsonb_build_object('status', 'taken');
  end
  $fn$;

  -- Removes one of the caller's links. The player record itself stays (it
  -- belongs to the events it played in). False when there was no such link.
  create or replace function public.server_account_unlink_player(p_user uuid, p_player uuid)
  returns boolean
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    delete from public.account_players where user_id = p_user and player_id = p_player;
    if not found then
      return false;
    end if;
    perform public.account_audit(p_user, p_user, 'player.unlinked', jsonb_build_object('playerId', p_player));
    return true;
  end
  $fn$;

  -- Everything Runout keeps about the caller, as one document (PIPEDA access,
  -- Law 25 portability): the account, its consent history, the linked player
  -- records and their sign-ups, and the audit entries about them. Writes the
  -- export itself to the audit log. Null when there is no account and no auth user.
  create or replace function public.server_account_export(p_user uuid)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_doc jsonb;
  begin
    select jsonb_build_object(
      'format', 'runout-account-export/1',
      'exportedAt', now(),
      'userId', p_user,
      'email', (select pg_catalog.to_jsonb(u) ->> 'email' from auth.users u where u.id = p_user),
      'account', (select jsonb_build_object('displayName', a.display_name, 'createdAt', a.created_at, 'updatedAt', a.updated_at)
                    from public.accounts a where a.user_id = p_user),
      'roles', coalesce((select jsonb_agg(jsonb_build_object('role', r.role, 'grantedAt', r.granted_at) order by r.role)
                           from public.account_roles r where r.user_id = p_user), '[]'::jsonb),
      'consents', coalesce((select jsonb_agg(jsonb_build_object('kind', c.kind, 'version', c.version, 'granted', c.granted, 'at', c.at) order by c.at, c.id)
                              from public.account_consents c where c.user_id = p_user), '[]'::jsonb),
      'players', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'playerId', p.id, 'name', p.name, 'phone', p.phone, 'email', p.email, 'linkedAt', l.linked_at,
                 'signups', coalesce((
                   select jsonb_agg(jsonb_build_object(
                            'eventId', g.event_id, 'event', t.state ->> 'name', 'status', g.status, 'name', g.name,
                            'phone', g.phone, 'email', g.email, 'fargoId', g.fargo_id, 'at', g.created_at) order by g.created_at)
                     from public.registrations g left join public.tournaments t on t.id = g.event_id
                    where g.player_id = p.id), '[]'::jsonb)) order by l.linked_at)
          from public.account_players l join public.players p on p.id = l.player_id
         where l.user_id = p_user), '[]'::jsonb),
      'audit', coalesce((select jsonb_agg(jsonb_build_object('at', e.at, 'action', e.action, 'byYou', e.actor = p_user, 'detail', e.detail) order by e.at, e.id)
                           from public.audit_log e where e.actor = p_user or e.subject = p_user), '[]'::jsonb)
    ) into v_doc;
    if v_doc -> 'account' = 'null'::jsonb and v_doc ->> 'email' is null
       and not exists (select 1 from auth.users u where u.id = p_user) then
      return null;
    end if;
    perform public.account_audit(p_user, p_user, 'account.exported');
    return v_doc;
  end
  $fn$;

  -- Deletes the caller's account: the profile, roles, links and consent
  -- history at once, then the auth user (email, password, sessions). Linked
  -- player records stay with the events they played in, unlinked. Answers
  -- deleted, queued (the auth user is left for account_deletions' job because
  -- this database won't let the owner remove it), or last-admin.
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
    perform public.account_audit(p_user, p_user, 'account.deleted',
      jsonb_build_object('players', coalesce((select jsonb_agg(l.player_id) from public.account_players l where l.user_id = p_user), '[]'::jsonb)));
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

  -- Grants or takes away a role, by an admin. {status}: changed, unchanged,
  -- no-account (the target has none), last-admin. 42501 when the actor is no admin.
  create or replace function public.server_account_set_role(p_actor uuid, p_target uuid, p_role text, p_grant boolean)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('runout.accounts.admins'));
    if not public.account_is_admin(p_actor) then
      raise exception 'only an admin can change roles' using errcode = '42501';
    end if;
    if not exists (select 1 from public.accounts a where a.user_id = p_target) then
      return jsonb_build_object('status', 'no-account');
    end if;
    if p_grant then
      insert into public.account_roles (user_id, role, granted_by) values (p_target, p_role, p_actor) on conflict do nothing;
      if not found then
        return jsonb_build_object('status', 'unchanged');
      end if;
      perform public.account_audit(p_actor, p_target, 'role.granted', jsonb_build_object('role', p_role));
      return jsonb_build_object('status', 'changed');
    end if;
    if p_role = 'admin' and not exists (select 1 from public.account_roles r where r.role = 'admin' and r.user_id <> p_target)
       and exists (select 1 from public.account_roles r where r.role = 'admin' and r.user_id = p_target) then
      return jsonb_build_object('status', 'last-admin');
    end if;
    delete from public.account_roles where user_id = p_target and role = p_role;
    if not found then
      return jsonb_build_object('status', 'unchanged');
    end if;
    perform public.account_audit(p_actor, p_target, 'role.revoked', jsonb_build_object('role', p_role));
    return jsonb_build_object('status', 'changed');
  end
  $fn$;

  -- The newest audit entries, for an admin: up to p_limit (1 to 200), older
  -- than p_before when given. 42501 when the actor is no admin.
  create or replace function public.server_audit_read(p_actor uuid, p_limit integer, p_before bigint default null)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
  as $fn$
  begin
    if not public.account_is_admin(p_actor) then
      raise exception 'only an admin can read the audit log' using errcode = '42501';
    end if;
    return coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'at', e.at, 'actor', e.actor, 'subject', e.subject, 'action', e.action, 'detail', e.detail) order by e.id desc)
        from (select * from public.audit_log l
               where p_before is null or l.id < p_before
               order by l.id desc
               limit greatest(1, least(coalesce(p_limit, 50), 200))) e), '[]'::jsonb);
  end
  $fn$;

  -- Retention: removes audit entries older than p_before and records how many.
  -- Run by the retention job (packages/domain RETENTION_DAYS.auditLog), or by an admin.
  -- The same run empties account_deletions (D-A09, ASSUMED medium): it tries
  -- each queued auth user again, drops the rows whose auth user is gone, and
  -- after RETENTION_DAYS.deletionQueue drops what is left too, each with an
  -- 'account.deletion_unfinished' audit entry (the id only) so an admin
  -- finishes it in Supabase (Authentication > Users). Answers the number of
  -- audit entries purged.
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
    v_user uuid;
  begin
    if p_actor is not null and not public.account_is_admin(p_actor) then
      raise exception 'only an admin can purge the audit log' using errcode = '42501';
    end if;
    delete from public.audit_log where at < p_before;
    get diagnostics v_count = row_count;

    for v_user in select d.user_id from public.account_deletions d order by d.requested_at loop
      begin
        delete from auth.users where id = v_user;
      exception when insufficient_privilege then
        null; -- still not allowed here: the row waits, and leaves after the retention period below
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
      jsonb_build_object('before', p_before, 'count', v_count, 'deletionsDone', v_done, 'deletionsDropped', v_dropped));
    return v_count;
  end
  $fn$;

  -- -------------------------------------------------------------------------
  -- Who may run them: runout_server only
  -- -------------------------------------------------------------------------

  -- One statement per function, so each is revoked by name (checks-from-lessons).
  revoke all on function public.account_keep_an_admin() from public, anon, authenticated, runout_server;
  revoke all on function public.account_audit(uuid, uuid, text, jsonb) from public, anon, authenticated, runout_server;
  revoke all on function public.account_is_admin(uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_account_get(uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_account_create(uuid, text, jsonb) from public, anon, authenticated, runout_server;
  revoke all on function public.server_account_update(uuid, text) from public, anon, authenticated, runout_server;
  revoke all on function public.server_account_consent(uuid, text, text, boolean) from public, anon, authenticated, runout_server;
  revoke all on function public.server_account_link_player(uuid, text, text) from public, anon, authenticated, runout_server;
  revoke all on function public.server_account_unlink_player(uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_account_export(uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_account_delete(uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_account_set_role(uuid, uuid, text, boolean) from public, anon, authenticated, runout_server;
  revoke all on function public.server_audit_read(uuid, integer, bigint) from public, anon, authenticated, runout_server;
  revoke all on function public.server_audit_purge(uuid, timestamptz) from public, anon, authenticated, runout_server;

  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.account_keep_an_admin(), public.account_audit(uuid, uuid, text, jsonb),'
         || ' public.account_is_admin(uuid), public.server_account_get(uuid), public.server_account_create(uuid, text, jsonb),'
         || ' public.server_account_update(uuid, text), public.server_account_consent(uuid, text, text, boolean),'
         || ' public.server_account_link_player(uuid, text, text), public.server_account_unlink_player(uuid, uuid),'
         || ' public.server_account_export(uuid), public.server_account_delete(uuid),'
         || ' public.server_account_set_role(uuid, uuid, text, boolean), public.server_audit_read(uuid, integer, bigint),'
         || ' public.server_audit_purge(uuid, timestamptz) from service_role';
  end if;

  grant execute on function public.server_account_get(uuid) to runout_server;
  grant execute on function public.server_account_create(uuid, text, jsonb) to runout_server;
  grant execute on function public.server_account_update(uuid, text) to runout_server;
  grant execute on function public.server_account_consent(uuid, text, text, boolean) to runout_server;
  grant execute on function public.server_account_link_player(uuid, text, text) to runout_server;
  grant execute on function public.server_account_unlink_player(uuid, uuid) to runout_server;
  grant execute on function public.server_account_export(uuid) to runout_server;
  grant execute on function public.server_account_delete(uuid) to runout_server;
  grant execute on function public.server_account_set_role(uuid, uuid, text, boolean) to runout_server;
  grant execute on function public.server_audit_read(uuid, integer, bigint) to runout_server;
  grant execute on function public.server_audit_purge(uuid, timestamptz) to runout_server;
end
$migration$;
