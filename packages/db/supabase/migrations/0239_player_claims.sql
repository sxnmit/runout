-- Claiming past results (decision 0046). A walk-in the director typed into an
-- event's player list has a player record of its own that belongs to that one
-- event and has no phone (0003's only_in_event). No device holds a sign-up code
-- for it, so its results and rating could never reach the player's account.
-- Here the director of that event hands it over in person with a one-time code:
--
--   player_claim_codes            one row per live code: the sha256 of the code
--                                 (the server hashes it; the code itself is never
--                                 stored), the event, the player record and when
--                                 it stops working. A new code for the same
--                                 record replaces the old one; a used code is
--                                 deleted at once; a code that ran out is
--                                 deleted within 5 minutes by claim_code_purge
--                                 (below), and also the next time any code is
--                                 made.
--   server_claim_code_issue       the director (key checked by the server first)
--                                 makes a code for one typed-in player of their
--                                 event, named by its id in the event's list.
--                                 Refused (signed-up) for a player added from a
--                                 sign-up: that record is found by its phone and
--                                 may hold other events' sign-ups, so it links
--                                 only from the private link on the phone that
--                                 signed up (0033 D-A03). The same answer for
--                                 every sign-up, so it says nothing about a phone
--                                 or another event.
--   server_account_claim          a signed-in player's account takes the record
--                                 whose live code hashes to p_hash. One account
--                                 per record (account_players' unique player_id):
--                                 a record linked to someone else is refused as
--                                 taken. The director's removal of the wrong link
--                                 also deletes the record's codes, so the right
--                                 person then claims with a fresh code.
--   server_claim_undo             the director removes any account link from one
--                                 typed-in player of their event, and its live
--                                 codes. Answers done whether or not one was there.
--   server_admin_unlink_player    an admin removes one account's link to one
--                                 player record, however it was made. Only that
--                                 account's: an admin pressing Remove link on an
--                                 old entry, after the record moved to another
--                                 account, gets not-linked and changes nothing.
--   claim_code_purge              deletes every code that ran out. pg_cron runs
--                                 it as the owner every 5 minutes (job
--                                 runout-claim-code-purge), scheduled only where
--                                 cron.schedule exists, as 0200 does; 0235 turns
--                                 pg_cron on. Where it isn't on, codes that ran
--                                 out go the next time any code is made, and a
--                                 re-run of this file once pg_cron is on
--                                 schedules the job. Nobody else may run it.
--
-- Nothing here matches a name, phone or email. Every step is in the audit log
-- with ids only: player.claim_code_issued (event, player), player.claimed
-- (actor and subject the account; event, player), player.link_removed
-- (subject the account that lost it; player, event when a director did it,
-- and by director or admin). A director's key belongs to no account, so a
-- director's entries have no actor.
--
-- The audit log's action check gains the three actions; the list is read from
-- the check itself, as 0233 does, so any order with other blocks works.
-- Execute is runout_server's only. Safe to run more than once. Depends on 0002
-- and 0003 (players, registrations), 0012 (runout_server) and 0100 (accounts,
-- account_players, audit_log, account_is_admin).
--
-- To take it back: select cron.unschedule('runout-claim-code-purge') where
-- pg_cron is on, then drop the five functions and the table. To narrow the action
-- check, first delete the audit rows with the three actions.

do $migration$
declare
  v_def text;
  v_list text;
begin
  -- -------------------------------------------------------------------------
  -- Audit actions: whatever the check allows now, plus this file's three
  -- -------------------------------------------------------------------------
  select pg_catalog.pg_get_constraintdef(c.oid) into v_def
    from pg_catalog.pg_constraint c
   where c.conrelid = 'public.audit_log'::regclass and c.conname = 'audit_log_action_check';
  if v_def is null then
    raise exception '0239 needs 0100''s audit_log_action_check';
  end if;
  select pg_catalog.string_agg(pg_catalog.quote_literal(a), ', ' order by a) into v_list
    from (
      select r.m[1] as a from pg_catalog.regexp_matches(v_def, '''([^'']+)''', 'g') as r(m)
      union
      select unnest(array['player.claim_code_issued', 'player.claimed', 'player.link_removed'])
    ) actions;
  alter table public.audit_log drop constraint audit_log_action_check;
  execute pg_catalog.format('alter table public.audit_log add constraint audit_log_action_check check (action in (%s))', v_list);

  -- -------------------------------------------------------------------------
  -- The codes
  -- -------------------------------------------------------------------------
  create table if not exists public.player_claim_codes (
    code_hash text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
    event_id text not null references public.tournaments (id) on delete cascade,
    player_id uuid not null references public.players (id) on delete cascade,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null,
    constraint player_claim_codes_short check (expires_at > created_at and expires_at <= created_at + interval '1 hour')
  );
  create index if not exists player_claim_codes_by_player on public.player_claim_codes (player_id);
  create index if not exists player_claim_codes_by_expiry on public.player_claim_codes (expires_at);
  alter table public.player_claim_codes enable row level security;
  -- No policies: only the functions below reach it.
  revoke all on public.player_claim_codes from public, anon, authenticated;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on public.player_claim_codes from service_role';
  end if;

  -- -------------------------------------------------------------------------
  -- What the server calls (as runout_server)
  -- -------------------------------------------------------------------------

  -- {status}: issued (with the player's name and expiresAt), signed-up (the
  -- entry came from a sign-up) or not-found (no such entry in this event's
  -- saved rows yet). The server has checked the director's key before this.
  create or replace function public.server_claim_code_issue(p_event_id text, p_entry_id text, p_hash text, p_seconds integer)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_player uuid;
    v_name text;
    v_source text;
    v_expires timestamptz;
  begin
    if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then
      raise exception 'a claim code hash is 64 hex characters';
    end if;
    if p_seconds is null or p_seconds < 60 or p_seconds > 3600 then
      raise exception 'a claim code works for 1 to 60 minutes';
    end if;
    select r.player_id, r.source into v_player, v_source
      from public.registrations r
     where r.event_id = p_event_id and r.entry_id = p_entry_id
     order by (r.source = 'director') desc
     limit 1;
    if v_player is null then
      return jsonb_build_object('status', 'not-found');
    end if;
    if v_source <> 'director' then
      return jsonb_build_object('status', 'signed-up');
    end if;
    -- The record must belong to this event alone (0003): a typed-in player always does.
    select p.name into v_name from public.players p
     where p.id = v_player and p.only_in_event = p_event_id and p.phone_key is null
       for update;
    if not found then
      return jsonb_build_object('status', 'signed-up');
    end if;
    delete from public.player_claim_codes c where c.player_id = v_player or c.expires_at < now();
    v_expires := now() + pg_catalog.make_interval(secs => p_seconds);
    insert into public.player_claim_codes (code_hash, event_id, player_id, expires_at)
    values (p_hash, p_event_id, v_player, v_expires);
    insert into public.audit_log (actor, subject, action, detail)
    values (null, null, 'player.claim_code_issued', jsonb_build_object('eventId', p_event_id, 'playerId', v_player));
    return jsonb_build_object('status', 'issued', 'name', v_name, 'expiresAt', v_expires);
  end
  $fn$;

  -- {status}: linked or already (with playerId and name), taken (another
  -- account has it), not-found (no live code hashes to p_hash) or no-account.
  create or replace function public.server_account_claim(p_user uuid, p_hash text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_player uuid;
    v_event text;
    v_name text;
    v_owner uuid;
  begin
    if not exists (select 1 from public.accounts a where a.user_id = p_user for key share) then
      return jsonb_build_object('status', 'no-account');
    end if;
    if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then
      return jsonb_build_object('status', 'not-found');
    end if;
    delete from public.player_claim_codes c where c.expires_at < now() - interval '1 hour';
    select c.player_id into v_player from public.player_claim_codes c where c.code_hash = p_hash;
    if v_player is null then
      return jsonb_build_object('status', 'not-found');
    end if;
    -- The player row first, then its codes: the order issue and undo take them in.
    select p.name into v_name from public.players p where p.id = v_player and p.phone_key is null for update;
    select c.event_id into v_event from public.player_claim_codes c
     where c.code_hash = p_hash and c.player_id = v_player and c.expires_at > now()
       for update;
    if v_name is null or v_event is null then
      return jsonb_build_object('status', 'not-found');
    end if;
    insert into public.account_players (user_id, player_id) values (p_user, v_player)
      on conflict (player_id) do nothing;
    if found then
      delete from public.player_claim_codes c where c.player_id = v_player;
      insert into public.audit_log (actor, subject, action, detail)
      values (p_user, p_user, 'player.claimed', jsonb_build_object('eventId', v_event, 'playerId', v_player));
      return jsonb_build_object('status', 'linked', 'playerId', v_player, 'name', v_name);
    end if;
    select l.user_id into v_owner from public.account_players l where l.player_id = v_player;
    if v_owner = p_user then
      delete from public.player_claim_codes c where c.player_id = v_player;
      return jsonb_build_object('status', 'already', 'playerId', v_player, 'name', v_name);
    end if;
    return jsonb_build_object('status', 'taken');
  end
  $fn$;

  -- {status}: done (any link and code for this typed-in player are gone),
  -- signed-up or not-found, as for issue. The server has checked the key.
  create or replace function public.server_claim_undo(p_event_id text, p_entry_id text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_player uuid;
    v_source text;
    v_owner uuid;
  begin
    select r.player_id, r.source into v_player, v_source
      from public.registrations r
     where r.event_id = p_event_id and r.entry_id = p_entry_id
     order by (r.source = 'director') desc
     limit 1;
    if v_player is null then
      return jsonb_build_object('status', 'not-found');
    end if;
    if v_source <> 'director' then
      return jsonb_build_object('status', 'signed-up');
    end if;
    perform 1 from public.players p
     where p.id = v_player and p.only_in_event = p_event_id and p.phone_key is null
       for update;
    if not found then
      return jsonb_build_object('status', 'signed-up');
    end if;
    delete from public.player_claim_codes c where c.player_id = v_player;
    delete from public.account_players l where l.player_id = v_player returning l.user_id into v_owner;
    if v_owner is not null then
      insert into public.audit_log (actor, subject, action, detail)
      values (null, v_owner, 'player.link_removed', jsonb_build_object('eventId', p_event_id, 'playerId', v_player, 'by', 'director'));
    end if;
    return jsonb_build_object('status', 'done');
  end
  $fn$;

  -- removed, not-linked (that account has no link to that record) or
  -- not-admin. Any link, however it was made (a sign-up code or a claim).
  create or replace function public.server_admin_unlink_player(p_actor uuid, p_user uuid, p_player uuid)
  returns text
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    if not public.account_is_admin(p_actor) then
      return 'not-admin';
    end if;
    perform 1 from public.players p where p.id = p_player for update;
    delete from public.account_players l where l.user_id = p_user and l.player_id = p_player;
    if not found then
      return 'not-linked';
    end if;
    delete from public.player_claim_codes c where c.player_id = p_player;
    insert into public.audit_log (actor, subject, action, detail)
    values (p_actor, p_user, 'player.link_removed', jsonb_build_object('playerId', p_player, 'by', 'admin'));
    return 'removed';
  end
  $fn$;

  -- How many codes that ran out were deleted. A code a claim holds right now
  -- is skipped, not waited for (the next run takes it).
  create or replace function public.claim_code_purge()
  returns integer
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_gone integer;
  begin
    delete from public.player_claim_codes c
     where c.code_hash in (
       select o.code_hash from public.player_claim_codes o
        where o.expires_at <= pg_catalog.now()
          for update skip locked);
    get diagnostics v_gone = row_count;
    return v_gone;
  end
  $fn$;

  revoke all on function public.server_claim_code_issue(text, text, text, integer) from public, anon, authenticated;
  revoke all on function public.server_account_claim(uuid, text) from public, anon, authenticated;
  revoke all on function public.server_claim_undo(text, text) from public, anon, authenticated;
  revoke all on function public.server_admin_unlink_player(uuid, uuid, uuid) from public, anon, authenticated;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.server_claim_code_issue(text, text, text, integer), public.server_account_claim(uuid, text),'
         || ' public.server_claim_undo(text, text), public.server_admin_unlink_player(uuid, uuid, uuid),'
         || ' public.claim_code_purge() from service_role';
  end if;
  revoke all on function public.claim_code_purge() from public, anon, authenticated, runout_server;
  grant execute on function public.server_claim_code_issue(text, text, text, integer) to runout_server;
  grant execute on function public.server_account_claim(uuid, text) to runout_server;
  grant execute on function public.server_claim_undo(text, text) to runout_server;
  grant execute on function public.server_admin_unlink_player(uuid, uuid, uuid) to runout_server;

  -- The clean-up of codes that ran out (see claim_code_purge in the header).
  if pg_catalog.to_regprocedure('cron.schedule(text,text,text)') is not null then
    execute $sql$select cron.schedule('runout-claim-code-purge', '*/5 * * * *', $job$select public.claim_code_purge()$job$)$sql$;
  else
    raise notice 'pg_cron is not installed: the 5-minute clean-up of claim codes that ran out is not scheduled (they then go the next time any code is made; run 0239 again once pg_cron is on).';
  end if;
end
$migration$;
