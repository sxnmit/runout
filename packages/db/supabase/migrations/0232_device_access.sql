-- Getting a director's, league operator's or team captain's powers back on a
-- new phone or browser (docs/decisions/0041-get-my-events-back.md).
--
-- Today those powers are a secret key held only on the device that made the
-- event, league or team; the database keeps only its SHA-256. This file adds:
--   access.owners   one account per event, league or team: the account that
--                   linked it (with its key). An account links what it makes
--                   while signed in at once; something made signed out can be
--                   linked later from a device that still holds the key.
--   access.devices  a phone or browser where the owner tapped "Get my events
--                   back": at most 10 per account.
--   access.grants   one device key per owned thing per device. Only the
--                   key's SHA-256 is kept. The raw key goes back to that
--                   device in the answer and nowhere else.
-- A device key works where the thing's own key works, and only for that
-- thing: server_access_resolve gives the server the thing's stored hash for a
-- device key's hash, scoped by the event or league in the request, and the
-- server's checks then run as they always have. require_director (behind six
-- sign-up functions) and delete_event, which the apps still call directly,
-- take device keys through event_key_ok.
--
-- Deleting an event, league, team or account removes its owner rows and every
-- device key with them (foreign keys, on delete cascade). If a thing's stored
-- key ever changes, its owner row goes too (trigger), so no old device keeps
-- access past a new key.
--
-- Row security on, no policy, nothing granted on the tables: only the
-- functions below read or write them, and runout_server may run only the five
-- server_access_* ones. Each takes the user id the server verified from the
-- Supabase token (p_user), as 0100's do. Every claim, recovery and removal
-- writes an audit entry with ids only.
--
-- The audit log's action check gains 'access.claimed', 'access.recovered' and
-- 'access.device_removed'. The check is read as it stands and widened (as 0233
-- does), never written as a fixed list, so whatever 0228, 0230, 0233 or any
-- other file added before this one runs is kept. A file that writes a fixed
-- list and lands after this one must keep these three.
--
-- Safe to run more than once. Depends on 0001, 0002, 0010, 0012, 0100 and 0120.
--
-- To take it back: re-run 0002's require_director and 0010's delete_event
-- (both create or replace), then drop schema access cascade and the four
-- public functions named here. Delete the audit rows with the three access.*
-- actions before narrowing the action check again.

do $migration$
declare
  v_def text;
  v_list text;
begin
  create schema if not exists access;
  revoke all on schema access from public;

  -- -------------------------------------------------------------------------
  -- Tables
  -- -------------------------------------------------------------------------

  create table if not exists access.owners (
    id uuid primary key default gen_random_uuid(),
    account_id uuid not null references public.accounts (user_id) on delete cascade,
    event_id text unique references public.tournaments (id) on delete cascade,
    league_id uuid unique references league.leagues (id) on delete cascade,
    team_id uuid unique references league.teams (id) on delete cascade,
    created_at timestamptz not null default now(),
    check (num_nonnulls(event_id, league_id, team_id) = 1)
  );
  create index if not exists owners_by_account on access.owners (account_id, created_at);

  create table if not exists access.devices (
    id uuid primary key default gen_random_uuid(),
    account_id uuid not null references public.accounts (user_id) on delete cascade,
    kind text not null check (kind in ('phone', 'browser')),
    created_at timestamptz not null default now(),
    last_used_at timestamptz not null default now()
  );
  create index if not exists devices_by_account on access.devices (account_id);

  create table if not exists access.grants (
    id uuid primary key default gen_random_uuid(),
    device_id uuid not null references access.devices (id) on delete cascade,
    owner_id uuid not null references access.owners (id) on delete cascade,
    key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
    created_at timestamptz not null default now(),
    unique (device_id, owner_id)
  );
  create index if not exists grants_by_owner on access.grants (owner_id);

  alter table access.owners enable row level security;
  alter table access.devices enable row level security;
  alter table access.grants enable row level security;
  revoke all on access.owners, access.devices, access.grants from public, anon, authenticated, runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on access.owners, access.devices, access.grants from service_role';
    execute 'revoke all on schema access from service_role';
  end if;

  -- -------------------------------------------------------------------------
  -- The audit log learns the three access actions
  -- -------------------------------------------------------------------------

  -- Whatever the check allows now, plus this file's three, so 0232 is safe
  -- before or after any other file that widens it (0228, 0230, 0233): a fixed
  -- copy would drop an action that landed first and then fail on its rows.
  select pg_catalog.pg_get_constraintdef(c.oid) into v_def
    from pg_catalog.pg_constraint c
   where c.conrelid = 'public.audit_log'::regclass and c.conname = 'audit_log_action_check';
  if v_def is null then
    raise exception '0232 needs 0100''s audit_log_action_check';
  end if;
  select pg_catalog.string_agg(pg_catalog.quote_literal(a), ', ' order by a) into v_list
    from (
      select r.m[1] as a from pg_catalog.regexp_matches(v_def, '''([^'']+)''', 'g') as r(m)
      union
      select unnest(array['access.claimed', 'access.recovered', 'access.device_removed'])
    ) actions;
  alter table public.audit_log drop constraint audit_log_action_check;
  execute pg_catalog.format('alter table public.audit_log add constraint audit_log_action_check check (action in (%s))', v_list);

  -- -------------------------------------------------------------------------
  -- Device keys in the functions the apps call directly
  -- -------------------------------------------------------------------------

  -- True when p_key is the event's own key, or a device key given for this event.
  create or replace function public.event_key_ok(p_id text, p_key text)
  returns boolean
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select p_id is not null and p_key is not null and (
      exists (select 1 from public.tournament_keys k
               where k.id = p_id
                 and k.key_hash = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_key, 'UTF8')), 'hex'))
      or exists (select 1 from access.grants g join access.owners o on o.id = g.owner_id
                  where g.key_hash = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_key, 'UTF8')), 'hex')
                    and o.event_id = p_id)
    )
  $fn$;

  -- 0002's check, now through event_key_ok. Same refusal ('wrong key').
  create or replace function public.require_director(p_id text, p_key text)
  returns void
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    if not public.event_key_ok(p_id, p_key) then
      raise exception 'wrong key';
    end if;
  end;
  $fn$;

  -- 0010's delete, unchanged but for the key check (event_key_ok) and every
  -- name written in full. The triggers a delete fires pin their own search_path.
  create or replace function public.delete_event(p_id text, p_key text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_hash text;
    v_players uuid[];
    v_player uuid;
  begin
    if p_id is null or p_id !~ '^[a-z0-9]{6,16}$' then
      raise exception 'no such event';
    end if;

    select k.key_hash into v_hash from public.tournament_keys k where k.id = p_id;
    if v_hash is null then
      -- Asked again after the first answer was lost on the way back: done already.
      if exists (select 1 from public.deleted_events d where d.id = p_id) then
        return pg_catalog.jsonb_build_object('status', 'deleted');
      end if;
      raise exception 'no such event';
    end if;
    if not public.event_key_ok(p_id, p_key) then
      raise exception 'wrong key';
    end if;

    -- Sign-ups take turns on this row (0002), so none can land half way through.
    -- It comes first because register_player takes it first: the other order
    -- deadlocks with a sign-up arriving at the same moment.
    perform 1 from public.signup_settings s where s.event_id = p_id for update;
    -- Team sign-ups take turns on their own settings row first, as in 0010.
    if pg_catalog.to_regclass('public.team_signup_settings') is not null then
      execute 'select 1 from public.team_signup_settings where event_id = $1 for update' using p_id;
    end if;
    -- Wait for a save in progress to finish, and hold off the next one.
    perform 1 from public.tournaments t where t.id = p_id for update;

    select coalesce(array_agg(distinct r.player_id), '{}') into v_players
      from public.registrations r where r.event_id = p_id and r.source = 'signup';

    insert into public.deleted_events (id) values (p_id) on conflict (id) do nothing;
    -- Matches (and so their games) go first, as in 0010.
    delete from public.matches m where m.event_id = p_id;
    delete from public.tournaments t where t.id = p_id;

    -- People found by phone who are on no other event's list.
    foreach v_player in array v_players loop
      begin
        delete from public.players p
         where p.id = v_player
           and not exists (select 1 from public.registrations r where r.player_id = p.id);
      exception when foreign_key_violation then
        -- Something else still points at this person (a later table). Keep them.
        null;
      end;
    end loop;

    return pg_catalog.jsonb_build_object('status', 'deleted');
  end;
  $fn$;

  -- -------------------------------------------------------------------------
  -- A changed key ends the old ownership and every device key
  -- -------------------------------------------------------------------------

  create or replace function public.access_forget_on_key_change()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    if tg_table_name = 'tournament_keys' then
      delete from access.owners o where o.event_id = new.id;
    elsif tg_table_name = 'operator_keys' then
      delete from access.owners o where o.league_id = new.league_id;
    elsif tg_table_name = 'teams' then
      delete from access.owners o where o.team_id = new.id;
    end if;
    return null;
  end;
  $fn$;

  drop trigger if exists access_forget_on_key_change on public.tournament_keys;
  create trigger access_forget_on_key_change after update of key_hash on public.tournament_keys
    for each row when (old.key_hash is distinct from new.key_hash) execute function public.access_forget_on_key_change();
  drop trigger if exists access_forget_on_key_change on league.operator_keys;
  create trigger access_forget_on_key_change after update of key_hash on league.operator_keys
    for each row when (old.key_hash is distinct from new.key_hash) execute function public.access_forget_on_key_change();
  drop trigger if exists access_forget_on_key_change on league.teams;
  create trigger access_forget_on_key_change after update of captain_code_hash on league.teams
    for each row when (old.captain_code_hash is distinct from new.captain_code_hash) execute function public.access_forget_on_key_change();

  -- -------------------------------------------------------------------------
  -- The server's functions
  -- -------------------------------------------------------------------------

  -- The stored hash a device key stands for, or null: only when p_hash is a
  -- device key given for this event (p_event) or for this league or one of its
  -- teams (p_league). Notes the device's last use, at most every 10 minutes.
  create or replace function public.server_access_resolve(p_hash text, p_event text, p_league uuid)
  returns text
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_device uuid;
    v_event text;
    v_league uuid;
    v_team uuid;
    v_hash text;
  begin
    if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then
      return null;
    end if;
    select g.device_id, o.event_id, o.league_id, o.team_id into v_device, v_event, v_league, v_team
      from access.grants g join access.owners o on o.id = g.owner_id
     where g.key_hash = p_hash;
    if v_device is null then
      return null;
    end if;
    if v_event is not null then
      if p_event is null or v_event <> p_event then
        return null;
      end if;
      select k.key_hash into v_hash from public.tournament_keys k where k.id = v_event;
    elsif v_league is not null then
      if p_league is null or v_league <> p_league then
        return null;
      end if;
      select k.key_hash into v_hash from league.operator_keys k where k.league_id = v_league;
    else
      if p_league is null then
        return null;
      end if;
      select t.captain_code_hash into v_hash
        from league.teams t join league.seasons s on s.id = t.season_id
       where t.id = v_team and s.league_id = p_league;
    end if;
    if v_hash is not null then
      update access.devices d set last_used_at = pg_catalog.now()
       where d.id = v_device and d.last_used_at < pg_catalog.now() - interval '10 minutes';
    end if;
    return v_hash;
  end;
  $fn$;

  -- Links a thing to p_user's account. p_hash is the SHA-256 of the key the
  -- caller holds: the thing's own key, or a device key given for it.
  -- Answers 'claimed', 'already' (it was p_user's), 'taken' (another
  -- account's), 'wrong-key' (also for a thing that doesn't exist) or
  -- 'no-account'.
  create or replace function public.server_access_claim(p_user uuid, p_kind text, p_id text, p_hash text)
  returns text
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_event text;
    v_league uuid;
    v_team uuid;
    v_main text;
    v_new uuid;
    v_owner uuid;
  begin
    if p_user is null or not exists (select 1 from public.accounts a where a.user_id = p_user) then
      return 'no-account';
    end if;
    if p_id is null or p_hash is null then
      return 'wrong-key';
    end if;
    if p_kind = 'event' then
      if p_id !~ '^[a-z0-9]{6,16}$' then
        return 'wrong-key';
      end if;
      v_event := p_id;
      select k.key_hash into v_main from public.tournament_keys k where k.id = v_event;
    elsif p_kind in ('league', 'team') then
      if p_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        return 'wrong-key';
      end if;
      if p_kind = 'league' then
        v_league := p_id::uuid;
        select k.key_hash into v_main from league.operator_keys k where k.league_id = v_league;
      else
        v_team := p_id::uuid;
        select t.captain_code_hash into v_main from league.teams t where t.id = v_team;
      end if;
    else
      return 'wrong-key';
    end if;
    -- A device key for this thing: its owner already has it.
    select o.account_id into v_owner
      from access.grants g join access.owners o on o.id = g.owner_id
     where g.key_hash = p_hash and (o.event_id = v_event or o.league_id = v_league or o.team_id = v_team);
    if v_owner is not null then
      return case when v_owner = p_user then 'already' else 'taken' end;
    end if;
    if v_main is null or v_main <> p_hash then
      return 'wrong-key';
    end if;

    begin
      insert into access.owners (account_id, event_id, league_id, team_id)
        values (p_user, v_event, v_league, v_team)
        on conflict do nothing
        returning id into v_new;
    exception when foreign_key_violation then
      -- Deleted a moment ago.
      return 'wrong-key';
    end;
    if v_new is not null then
      perform public.account_audit(p_user, p_user, 'access.claimed', pg_catalog.jsonb_build_object('kind', p_kind, 'id', p_id));
      return 'claimed';
    end if;
    select o.account_id into v_owner from access.owners o
     where o.event_id = v_event or o.league_id = v_league or o.team_id = v_team;
    if v_owner = p_user then
      return 'already';
    end if;
    return 'taken';
  end;
  $fn$;

  -- "Get my events back": gives the device p_device (when it is p_user's) or a
  -- new one a device key for each thing p_user owns, newest first, at most one
  -- per hash in p_hashes. A device that recovers again gets new keys in place
  -- of its old ones. Answers {status, deviceId, things: [{slot, kind, id, ...}]}
  -- where slot (from 1) names the hash, so the server can hand each raw key
  -- back. Status: 'ok', 'nothing' (owns nothing), 'too-many-devices',
  -- 'no-account' or 'invalid'.
  create or replace function public.server_access_recover(p_user uuid, p_device uuid, p_kind text, p_hashes text[])
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_device uuid;
    v_count integer;
    v_slot integer := 0;
    v_things jsonb := '[]'::jsonb;
    v_events integer := 0;
    v_leagues integer := 0;
    v_teams integer := 0;
    r record;
  begin
    if p_user is null or not exists (select 1 from public.accounts a where a.user_id = p_user) then
      return pg_catalog.jsonb_build_object('status', 'no-account');
    end if;
    if p_kind is null or p_kind not in ('phone', 'browser') or p_hashes is null
       or pg_catalog.cardinality(p_hashes) < 1 or pg_catalog.cardinality(p_hashes) > 200
       or exists (select 1 from pg_catalog.unnest(p_hashes) h where h is null or h !~ '^[0-9a-f]{64}$') then
      return pg_catalog.jsonb_build_object('status', 'invalid');
    end if;
    -- One recovery at a time per account, so the device count holds.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('runout.access.' || p_user::text));
    if not exists (select 1 from access.owners o where o.account_id = p_user) then
      return pg_catalog.jsonb_build_object('status', 'nothing');
    end if;

    if p_device is not null then
      select d.id into v_device from access.devices d where d.id = p_device and d.account_id = p_user for update;
    end if;
    if v_device is not null then
      delete from access.grants g where g.device_id = v_device;
      update access.devices d set kind = p_kind, last_used_at = pg_catalog.now() where d.id = v_device;
    else
      select pg_catalog.count(*) into v_count from access.devices d where d.account_id = p_user;
      if v_count >= 10 then
        return pg_catalog.jsonb_build_object('status', 'too-many-devices', 'max', 10);
      end if;
      insert into access.devices (account_id, kind) values (p_user, p_kind) returning id into v_device;
    end if;

    for r in
      select o.id as owner_id,
             case when o.event_id is not null then 'event' when o.league_id is not null then 'league' else 'team' end as kind,
             coalesce(o.event_id, o.league_id::text, o.team_id::text) as thing_id,
             t.state ->> 'kind' as event_kind,
             t.state ->> 'date' as event_date,
             coalesce(t.state ->> 'name', l.name, tm.name, '') as name,
             coalesce(l.id, s.league_id)::text as league_id,
             tm.season_id::text as season_id,
             tl.name as league_name
        from access.owners o
        left join public.tournaments t on t.id = o.event_id
        left join league.leagues l on l.id = o.league_id
        left join league.teams tm on tm.id = o.team_id
        left join league.seasons s on s.id = tm.season_id
        left join league.leagues tl on tl.id = s.league_id
       where o.account_id = p_user
         and (o.team_id is null or tm.withdrawn_at is null)
       order by o.created_at desc, o.id
       limit pg_catalog.cardinality(p_hashes)
    loop
      v_slot := v_slot + 1;
      insert into access.grants (device_id, owner_id, key_hash) values (v_device, r.owner_id, p_hashes[v_slot]);
      if r.kind = 'event' then v_events := v_events + 1;
      elsif r.kind = 'league' then v_leagues := v_leagues + 1;
      else v_teams := v_teams + 1;
      end if;
      v_things := v_things || pg_catalog.jsonb_build_array(pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
        'slot', v_slot, 'kind', r.kind, 'id', r.thing_id, 'name', r.name,
        'eventKind', case when r.kind = 'event' then (case when r.event_kind = 'team' then 'team' else 'lives' end) end,
        'date', case when r.kind = 'event' then r.event_date end,
        'leagueId', case when r.kind = 'team' then r.league_id end,
        'seasonId', r.season_id,
        'leagueName', r.league_name
      )));
    end loop;

    perform public.account_audit(p_user, p_user, 'access.recovered',
      pg_catalog.jsonb_build_object('deviceId', v_device, 'events', v_events, 'leagues', v_leagues, 'teams', v_teams));
    return pg_catalog.jsonb_build_object('status', 'ok', 'deviceId', v_device, 'things', v_things);
  end;
  $fn$;

  -- p_user's devices with recovered access, and what p_user owns (names only).
  create or replace function public.server_access_list(p_user uuid)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select pg_catalog.jsonb_build_object(
      'devices', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                 'id', d.id, 'kind', d.kind, 'createdAt', d.created_at, 'lastUsedAt', d.last_used_at,
                 'things', (select pg_catalog.count(*) from access.grants g where g.device_id = d.id))
               order by d.created_at desc, d.id)
          from access.devices d where d.account_id = p_user), '[]'::jsonb),
      'owned', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                 'kind', case when o.event_id is not null then 'event' when o.league_id is not null then 'league' else 'team' end,
                 'id', coalesce(o.event_id, o.league_id::text, o.team_id::text),
                 'name', coalesce(t.state ->> 'name', l.name, tm.name, ''))
               order by o.created_at desc, o.id)
          from access.owners o
          left join public.tournaments t on t.id = o.event_id
          left join league.leagues l on l.id = o.league_id
          left join league.teams tm on tm.id = o.team_id
         where o.account_id = p_user), '[]'::jsonb)
    )
  $fn$;

  -- Removes one of p_user's devices and every key it was given. False when it
  -- isn't p_user's (or doesn't exist): the caller learns nothing more.
  create or replace function public.server_access_remove_device(p_user uuid, p_device uuid)
  returns boolean
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_gone uuid;
  begin
    delete from access.devices d where d.id = p_device and d.account_id = p_user returning d.id into v_gone;
    if v_gone is null then
      return false;
    end if;
    perform public.account_audit(p_user, p_user, 'access.device_removed', pg_catalog.jsonb_build_object('deviceId', v_gone));
    return true;
  end;
  $fn$;

  -- -------------------------------------------------------------------------
  -- Who may run what
  -- -------------------------------------------------------------------------

  revoke all on function public.event_key_ok(text, text) from public, anon, authenticated, runout_server;
  revoke all on function public.require_director(text, text) from public, anon, authenticated, runout_server;
  revoke all on function public.delete_event(text, text) from public, runout_server;
  grant execute on function public.delete_event(text, text) to anon, authenticated;
  revoke all on function public.access_forget_on_key_change() from public, anon, authenticated, runout_server;
  revoke all on function public.server_access_resolve(text, text, uuid) from public, anon, authenticated;
  revoke all on function public.server_access_claim(uuid, text, text, text) from public, anon, authenticated;
  revoke all on function public.server_access_recover(uuid, uuid, text, text[]) from public, anon, authenticated;
  revoke all on function public.server_access_list(uuid) from public, anon, authenticated;
  revoke all on function public.server_access_remove_device(uuid, uuid) from public, anon, authenticated;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.event_key_ok(text, text), public.require_director(text, text),'
         || ' public.delete_event(text, text), public.access_forget_on_key_change(),'
         || ' public.server_access_resolve(text, text, uuid), public.server_access_claim(uuid, text, text, text),'
         || ' public.server_access_recover(uuid, uuid, text, text[]), public.server_access_list(uuid),'
         || ' public.server_access_remove_device(uuid, uuid) from service_role';
  end if;
  grant execute on function public.server_access_resolve(text, text, uuid) to runout_server;
  grant execute on function public.server_access_claim(uuid, text, text, text) to runout_server;
  grant execute on function public.server_access_recover(uuid, uuid, text, text[]) to runout_server;
  grant execute on function public.server_access_list(uuid) to runout_server;
  grant execute on function public.server_access_remove_device(uuid, uuid) to runout_server;
end
$migration$;
