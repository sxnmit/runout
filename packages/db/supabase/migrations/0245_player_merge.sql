-- Merging duplicate player records (decision 0052). One person can end up with
-- more than one players row: a walk-in typed in by a director each week gets a
-- row per event (0003's only_in_event), and someone who signed up with two
-- phones has a row per phone. Their sign-ups, results and rating are then
-- split. An admin finds likely duplicates, sees what a merge would move and
-- what stops it, and confirms. One record is kept; the other stays as a
-- pointer to it, so old links and anything still aimed at it land on the kept
-- record.
--
--   players.merged_into / merged_at   set on the merged-away record (the
--                                     pointer). Nothing else on it changes: its
--                                     name, phone, phone_key and email stay, so
--                                     a sign-up with that phone still finds the
--                                     person and an undo by hand needs nothing
--                                     written down about it. Every lookup of a
--                                     player by phone follows the pointer to the
--                                     kept record (coalesce(merged_into, id)):
--                                     register_player, sign_up,
--                                     relink_signup_player and
--                                     server_signup_edit's same-phone check are
--                                     redefined at the end of this file, and the
--                                     server's own (packages/db/src/store.ts,
--                                     league/teams.ts playerFor) do the same. A
--                                     pointer goes when the kept record goes.
--   players.kept_at                   set on a record the first time it takes
--                                     in another. A kept record's name no
--                                     longer follows a director's list (the
--                                     registration keeps the name typed for
--                                     each event). A kept typed-in record holds
--                                     other events' rows, so it no longer
--                                     belongs to one event (only_in_event is
--                                     cleared; players_by_phone_or_one_event
--                                     gains a third arm for it), and deleting
--                                     its first event no longer removes it.
--   player_follow_merge (trigger)     a row written to registrations,
--                                     account_players, matches, games,
--                                     rated_matches, rating_appeals,
--                                     rating_privacy, league.roster or
--                                     player_claim_codes that names a pointer
--                                     names the kept record instead. It waits
--                                     (key share) on a merge in progress, so a
--                                     sign-up racing a merge lands on the kept
--                                     record too.
--   server_admin_player_duplicates    likely duplicates: records linked to one
--                                     account, sharing an email (matched, never
--                                     answered) or with the same name. Up to 25
--                                     groups of up to 6.
--   server_admin_player_search        records by part of a name (runs of spaces
--                                     count as one), or by id.
--   server_admin_player_merge_preview what a merge of two records would do: which
--                                     is kept (a sign-up's record over a
--                                     typed-in one, else the older), each
--                                     record's sign-ups, results, rated
--                                     matches, league teams, appeals, account
--                                     link and leaderboard choice, the clashes
--                                     that stop it, and a token for exactly
--                                     this picture.
--   server_admin_player_merge         the merge, in one transaction, only with
--                                     the token of what the admin saw (changed
--                                     otherwise) and only with no clash.
--
-- A merge moves: sign-ups (registrations), event matches and racks, rated
-- matches and the winners in their corrections, appeals, league roster rows
-- and the account link. Live claim codes for both records are cancelled. The
-- kept record is on public leaderboards only if both records said yes. It
-- stops (clash) when both records are in one event, played each other in a
-- rated match, are linked to two different accounts, or are both on a team in
-- the same league season.
--
-- Nothing answered here holds a phone, an email, a Fargo ID or a rating: names,
-- counts, event names and dates, and the linked account's display name, which
-- an admin already sees. The merge is in the audit log with ids only:
-- player.merged (actor the admin; subject the linked account, if any; the kept
-- and merged-away ids, the ids of every row moved or re-pointed, each record's
-- leaderboard choice before (true, false or null for none), the kept record's
-- only_in_event and kept_at before, and when a dropped account link was made),
-- so it can be unpicked by hand: decision 0052 has the steps. No name, phone
-- or email. The action check gains player.merged, read from the check itself
-- as 0239 does.
--
-- Every function is security definer with an empty search_path; the server_
-- ones check the actor is an admin (42501) behind the server's own check and
-- are runout_server's alone; the helpers are nobody's. Safe to run more than
-- once. 0244 is an open pull request's (members download), skipped until it
-- lands (packages/db/src/local.ts). Re-running 0003 alone after a merge kept a
-- typed-in record would refuse 0003's narrower players check; run the files in
-- number order, as 0003 says.
--
-- To take it back (no merge done): drop the triggers, the functions and the
-- three columns, put back 0003's check, and run 0010's register_player and
-- relink_signup_player, 0011's sign_up and 0230's server_signup_edit again.
-- After a merge, undo each one by hand from its audit entry first (decision
-- 0052, "Undoing a merge by hand").

do $migration$
declare
  v_def text;
  v_list text;
  v_table text;
begin
  -- -------------------------------------------------------------------------
  -- Audit action: whatever the check allows now, plus player.merged
  -- -------------------------------------------------------------------------
  select pg_catalog.pg_get_constraintdef(c.oid) into v_def
    from pg_catalog.pg_constraint c
   where c.conrelid = 'public.audit_log'::regclass and c.conname = 'audit_log_action_check';
  if v_def is null then
    raise exception '0245 needs 0100''s audit_log_action_check';
  end if;
  select pg_catalog.string_agg(pg_catalog.quote_literal(a), ', ' order by a) into v_list
    from (
      select r.m[1] as a from pg_catalog.regexp_matches(v_def, '''([^'']+)''', 'g') as r(m)
      union
      select 'player.merged'
    ) actions;
  alter table public.audit_log drop constraint audit_log_action_check;
  execute pg_catalog.format('alter table public.audit_log add constraint audit_log_action_check check (action in (%s))', v_list);

  -- -------------------------------------------------------------------------
  -- The pointer
  -- -------------------------------------------------------------------------
  alter table public.players add column if not exists merged_into uuid references public.players (id) on delete cascade;
  alter table public.players add column if not exists merged_at timestamptz;
  alter table public.players add column if not exists kept_at timestamptz;
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'players_merged_not_self') then
    alter table public.players add constraint players_merged_not_self check (merged_into is null or merged_into <> id);
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'players_merged_when') then
    alter table public.players add constraint players_merged_when check ((merged_into is null) = (merged_at is null));
  end if;
  create index if not exists players_by_merged_into on public.players (merged_into) where merged_into is not null;
  alter table public.players drop constraint if exists players_by_phone_or_one_event;
  alter table public.players add constraint players_by_phone_or_one_event check (
    (phone is not null and phone_key is not null and only_in_event is null)
    or (phone is null and phone_key is null and only_in_event is not null)
    or (phone is null and phone_key is null and only_in_event is null and kept_at is not null)
  );

  -- -------------------------------------------------------------------------
  -- Helpers (nobody's to run)
  -- -------------------------------------------------------------------------

  -- The record a player id stands for now: the kept one for a pointer. Waits
  -- for a merge of that record in progress (key share against its for update).
  create or replace function public.player_now(p_player uuid)
  returns uuid
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_into uuid;
  begin
    if p_player is null then
      return null;
    end if;
    select p.merged_into into v_into from public.players p where p.id = p_player for key share;
    return coalesce(v_into, p_player);
  end
  $fn$;

  create or replace function public.player_follow_merge()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    if tg_table_name in ('matches', 'rated_matches') then
      new.player_a := public.player_now(new.player_a);
      new.player_b := public.player_now(new.player_b);
      new.winner := public.player_now(new.winner);
    elsif tg_table_name = 'games' then
      new.winner := public.player_now(new.winner);
      new.breaker := public.player_now(new.breaker);
    else
      new.player_id := public.player_now(new.player_id);
    end if;
    return new;
  end
  $fn$;

  -- A kept record's name stays as it is when a director's list renames the
  -- entry (0003's write_event_rows): the registration keeps that event's name.
  create or replace function public.player_name_stays()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    if old.kept_at is not null and new.merged_into is null and new.name is distinct from old.name then
      new.name := old.name;
    end if;
    return new;
  end
  $fn$;

  foreach v_table in array array['public.registrations', 'public.account_players', 'public.matches', 'public.games', 'public.rated_matches',
                                 'public.rating_appeals', 'public.rating_privacy', 'league.roster', 'public.player_claim_codes'] loop
    execute pg_catalog.format('drop trigger if exists player_follow_merge on %s', v_table);
    if v_table in ('public.matches', 'public.rated_matches') then
      execute pg_catalog.format('create trigger player_follow_merge before insert or update of player_a, player_b, winner on %s for each row execute function public.player_follow_merge()', v_table);
    elsif v_table = 'public.games' then
      execute pg_catalog.format('create trigger player_follow_merge before insert or update of winner, breaker on %s for each row execute function public.player_follow_merge()', v_table);
    else
      execute pg_catalog.format('create trigger player_follow_merge before insert or update of player_id on %s for each row execute function public.player_follow_merge()', v_table);
    end if;
  end loop;
  drop trigger if exists player_name_stays on public.players;
  create trigger player_name_stays before update of name on public.players for each row execute function public.player_name_stays();

  -- One record as the admin's lists show it: no phone, email, Fargo ID or rating.
  -- p_full adds its events (newest 8), counts of everything a merge moves, the
  -- linked account and the leaderboard choice.
  create or replace function public.admin_player_card(p_player uuid, p_full boolean)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select case when p.id is null then null else
      pg_catalog.jsonb_build_object(
        'id', p.id,
        'name', p.name,
        'kind', case when p.phone_key is not null then 'signed-up' else 'typed-in' end,
        'createdAt', p.created_at,
        'signups', (select pg_catalog.count(*) from public.registrations r where r.player_id = p.id),
        'linked', exists (select 1 from public.account_players l where l.player_id = p.id),
        'lastEvent', (select pg_catalog.jsonb_build_object('eventId', r.event_id, 'name', coalesce(t.state ->> 'name', ''), 'date', coalesce(t.state ->> 'date', ''))
                        from public.registrations r join public.tournaments t on t.id = r.event_id
                       where r.player_id = p.id order by r.created_at desc, r.id limit 1)
      ) || case when not p_full then '{}'::jsonb else pg_catalog.jsonb_build_object(
        'events', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                     'eventId', e.event_id, 'name', e.name, 'date', e.date, 'how', e.source, 'status', e.status) order by e.created_at desc, e.id)
                    from (select r.id, r.event_id, r.source, r.status, r.created_at, coalesce(t.state ->> 'name', '') as name, coalesce(t.state ->> 'date', '') as date
                            from public.registrations r join public.tournaments t on t.id = r.event_id
                           where r.player_id = p.id order by r.created_at desc, r.id limit 8) e), '[]'::jsonb),
        'matches', (select pg_catalog.count(*) from public.matches m where m.player_a = p.id or m.player_b = p.id),
        'ratedMatches', (select pg_catalog.count(*) from public.rated_matches m where m.player_a = p.id or m.player_b = p.id),
        'leagueTeams', (select pg_catalog.count(*) from league.roster x where x.player_id = p.id),
        'appeals', (select pg_catalog.count(*) from public.rating_appeals a where a.player_id = p.id),
        'claimCodes', (select pg_catalog.count(*) from public.player_claim_codes c where c.player_id = p.id),
        'account', (select pg_catalog.jsonb_build_object('userId', a.user_id, 'displayName', a.display_name)
                      from public.account_players l join public.accounts a on a.user_id = l.user_id where l.player_id = p.id),
        'publicRankings', coalesce((select v.public from public.rating_privacy v where v.player_id = p.id), false)
      ) end
    end
      from (select 1) one left join public.players p on p.id = p_player
  $fn$;

  -- What a merge of two records would do, as the preview answers it and as the
  -- merge checks it again: {status: ok, keep, drop, moves, clashes, token} or
  -- {status: not-found | same | merged-away (one of them is a pointer, with
  -- the record it points at)}.
  create or replace function public.admin_player_merge_plan(p_a uuid, p_b uuid)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
  as $fn$
  declare
    v_keep public.players;
    v_drop public.players;
    v_a public.players;
    v_b public.players;
    v_keep_card jsonb;
    v_drop_card jsonb;
    v_clashes jsonb := '[]'::jsonb;
    v_keep_user uuid;
    v_drop_user uuid;
    v_link text;
    v_n bigint;
    v_plan jsonb;
  begin
    if p_a is null or p_b is null then
      return pg_catalog.jsonb_build_object('status', 'not-found');
    end if;
    if p_a = p_b then
      return pg_catalog.jsonb_build_object('status', 'same');
    end if;
    select * into v_a from public.players p where p.id = p_a;
    select * into v_b from public.players p where p.id = p_b;
    if v_a.id is null or v_b.id is null then
      return pg_catalog.jsonb_build_object('status', 'not-found');
    end if;
    if v_a.merged_into is not null or v_b.merged_into is not null then
      return pg_catalog.jsonb_build_object('status', 'merged-away',
        'mergedInto', coalesce(case when v_a.merged_into is not null then v_a.merged_into end, v_b.merged_into));
    end if;
    -- A sign-up's record (found by phone) is kept over a typed-in one; otherwise the older.
    if (v_a.phone_key is not null) <> (v_b.phone_key is not null) then
      if v_a.phone_key is not null then v_keep := v_a; v_drop := v_b; else v_keep := v_b; v_drop := v_a; end if;
    elsif (v_a.created_at, v_a.id) <= (v_b.created_at, v_b.id) then
      v_keep := v_a; v_drop := v_b;
    else
      v_keep := v_b; v_drop := v_a;
    end if;
    v_keep_card := public.admin_player_card(v_keep.id, true);
    v_drop_card := public.admin_player_card(v_drop.id, true);

    -- Clashes: both in one event.
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind', 'same-event', 'eventId', x.event_id, 'name', x.name, 'date', x.date) order by x.event_id), '[]'::jsonb)
      into v_clashes
      from (select k.event_id, coalesce(t.state ->> 'name', '') as name, coalesce(t.state ->> 'date', '') as date
              from public.registrations k
              join public.registrations d on d.event_id = k.event_id and d.player_id = v_drop.id
              join public.tournaments t on t.id = k.event_id
             where k.player_id = v_keep.id) x;
    -- Played each other in a rated match.
    select pg_catalog.count(*) into v_n from public.rated_matches m
     where (m.player_a = v_keep.id and m.player_b = v_drop.id) or (m.player_a = v_drop.id and m.player_b = v_keep.id);
    if v_n > 0 then
      v_clashes := v_clashes || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('kind', 'played-each-other', 'count', v_n));
    end if;
    -- Linked to two different accounts.
    select l.user_id into v_keep_user from public.account_players l where l.player_id = v_keep.id;
    select l.user_id into v_drop_user from public.account_players l where l.player_id = v_drop.id;
    if v_keep_user is not null and v_drop_user is not null and v_keep_user <> v_drop_user then
      v_clashes := v_clashes || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('kind', 'two-accounts'));
      v_link := 'clash';
    elsif v_drop_user is not null and v_keep_user is null then
      v_link := 'moves';
    elsif v_drop_user is not null then
      v_link := 'same-account';
    else
      v_link := 'none';
    end if;
    -- Both on a team in the same league season.
    v_clashes := v_clashes || coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind', 'same-season', 'league', y.league, 'season', y.season) order by y.league, y.season)
        from (select distinct lg.name as league, s.name as season
                from league.roster k
                join league.roster d on d.season_id = k.season_id and d.player_id = v_drop.id and d.left_at is null
                join league.seasons s on s.id = k.season_id
                join league.leagues lg on lg.id = s.league_id
               where k.player_id = v_keep.id and k.left_at is null) y), '[]'::jsonb);

    v_plan := pg_catalog.jsonb_build_object(
      'status', 'ok',
      'keep', v_keep_card,
      'drop', v_drop_card,
      'moves', pg_catalog.jsonb_build_object(
        'signups', v_drop_card -> 'signups',
        'matches', v_drop_card -> 'matches',
        'ratedMatches', v_drop_card -> 'ratedMatches',
        'leagueTeams', v_drop_card -> 'leagueTeams',
        'appeals', v_drop_card -> 'appeals',
        'accountLink', v_link,
        'claimCodesCancelled', (v_keep_card -> 'claimCodes')::integer + (v_drop_card -> 'claimCodes')::integer,
        'publicAfter', (v_keep_card ->> 'publicRankings')::boolean and (v_drop_card ->> 'publicRankings')::boolean,
        'keptLeavesEvent', v_keep.only_in_event is not null
      ),
      'clashes', v_clashes
    );
    return v_plan || pg_catalog.jsonb_build_object('token', pg_catalog.md5(v_plan::text));
  end
  $fn$;

  -- -------------------------------------------------------------------------
  -- What the server calls (as runout_server), admins only
  -- -------------------------------------------------------------------------

  -- {groups: [{reason: same-account | same-email | same-name, records: [card]}]}
  create or replace function public.server_admin_player_duplicates(p_actor uuid)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
  as $fn$
  begin
    if not public.account_is_admin(p_actor) then
      raise exception 'only an admin can look for duplicate players' using errcode = '42501';
    end if;
    return pg_catalog.jsonb_build_object('groups', coalesce((
      with live as (
        -- Records that are not pointers and hold something: a sign-up, a rated match or a league team.
        select p.id, p.created_at,
               pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(p.name), '\s+', ' ', 'g')) as name_key
          from public.players p
         where p.merged_into is null
           and (exists (select 1 from public.registrations r where r.player_id = p.id)
                or exists (select 1 from public.rated_matches m where m.player_a = p.id or m.player_b = p.id)
                or exists (select 1 from league.roster x where x.player_id = p.id))
      ),
      emails as (
        select distinct l.id, pg_catalog.lower(pg_catalog.btrim(e.email)) as email
          from live l
          join lateral (select p.email from public.players p where p.id = l.id
                        union all select r.email from public.registrations r where r.player_id = l.id) e on true
         where coalesce(pg_catalog.btrim(e.email), '') <> ''
      ),
      grouped as (
        select 1 as strength, 'same-account' as reason, pg_catalog.array_agg(l.id order by l.created_at, l.id) as ids
          from live l join public.account_players a on a.player_id = l.id
         group by a.user_id having pg_catalog.count(*) > 1
        union all
        select 2, 'same-email', pg_catalog.array_agg(e.id order by l.created_at, l.id)
          from emails e join live l on l.id = e.id
         group by e.email having pg_catalog.count(*) > 1
        union all
        select 3, 'same-name', pg_catalog.array_agg(l.id order by l.created_at, l.id)
          from live l where l.name_key <> ''
         group by l.name_key having pg_catalog.count(*) > 1
      ),
      -- The same set of records found two ways shows once, under the stronger reason.
      kept as (
        select distinct on (g.ids) g.strength, g.reason, g.ids from grouped g order by g.ids, g.strength
      ),
      top as (
        select k.strength, k.reason, k.ids from kept k
         order by k.strength, pg_catalog.cardinality(k.ids) desc, k.ids[1]
         limit 25
      )
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'reason', t.reason,
               'records', (select pg_catalog.jsonb_agg(public.admin_player_card(x.id, false) order by x.n)
                             from pg_catalog.unnest(t.ids[1:6]) with ordinality as x(id, n))
             ) order by t.strength, pg_catalog.cardinality(t.ids) desc, t.ids[1])
        from top t), '[]'::jsonb));
  end
  $fn$;

  -- Records by part of a name (2 to 80 characters), or one record by its id
  -- (a pointer answers its kept record). Up to 25, never a pointer.
  create or replace function public.server_admin_player_search(p_actor uuid, p_query text)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
  as $fn$
  declare
    -- Runs of spaces count as one, in the query and in names.
    v_q text := pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_query, '')), '\s+', ' ', 'g');
    v_like text;
    v_id uuid;
  begin
    if not public.account_is_admin(p_actor) then
      raise exception 'only an admin can look up player records' using errcode = '42501';
    end if;
    if v_q ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select coalesce(p.merged_into, p.id) into v_id from public.players p where p.id = v_q::uuid;
      return case when v_id is null then '[]'::jsonb else pg_catalog.jsonb_build_array(public.admin_player_card(v_id, false)) end;
    end if;
    if pg_catalog.char_length(v_q) < 2 or pg_catalog.char_length(v_q) > 80 then
      return '[]'::jsonb;
    end if;
    v_like := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    return coalesce((
      select pg_catalog.jsonb_agg(public.admin_player_card(f.id, false) order by f.exact desc, f.name, f.created_at, f.id)
        from (select p.id, p.name, p.created_at,
                     pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(p.name), '\s+', ' ', 'g')) = pg_catalog.lower(v_q) as exact
                from public.players p
               where p.merged_into is null and pg_catalog.regexp_replace(p.name, '\s+', ' ', 'g') ilike v_like escape '\'
               order by 4 desc, p.name, p.created_at, p.id
               limit 25) f), '[]'::jsonb);
  end
  $fn$;

  create or replace function public.server_admin_player_merge_preview(p_actor uuid, p_a uuid, p_b uuid)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
  as $fn$
  begin
    if not public.account_is_admin(p_actor) then
      raise exception 'only an admin can merge player records' using errcode = '42501';
    end if;
    return public.admin_player_merge_plan(p_a, p_b);
  end
  $fn$;

  -- {status: merged, keepId, dropId, moved} | already (this pair was merged:
  -- a retry after a lost answer) | changed (the token is not this picture's
  -- any more) | clash (with clashes) | not-found | same | merged-away (one of
  -- them was merged into a third record).
  create or replace function public.server_admin_player_merge(p_actor uuid, p_a uuid, p_b uuid, p_token text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_plan jsonb;
    v_keep uuid;
    v_drop uuid;
    v_keep_user uuid;
    v_drop_user uuid;
    v_registrations jsonb;
    v_matches jsonb;
    v_games jsonb;
    v_rated jsonb;
    v_corrections jsonb;
    v_appeals jsonb;
    v_roster jsonb;
    v_codes bigint;
    v_link text;
    v_public boolean;
    v_had_privacy boolean;
    v_keep_public boolean;
    v_drop_public boolean;
    v_kept_event text;
    v_kept_at timestamptz;
    v_dropped_link timestamptz;
    v_repointed jsonb;
  begin
    if not public.account_is_admin(p_actor) then
      raise exception 'only an admin can merge player records' using errcode = '42501';
    end if;
    if p_a is null or p_b is null then
      return pg_catalog.jsonb_build_object('status', 'not-found');
    end if;
    if p_a = p_b then
      return pg_catalog.jsonb_build_object('status', 'same');
    end if;
    -- Both records, in id order, so two merges never wait on each other the wrong way round.
    -- for update (not no key update): a sign-up's key share on either waits for this to finish.
    perform 1 from public.players p where p.id in (p_a, p_b) order by p.id for update;
    select p.merged_into into v_keep from public.players p where p.id in (p_a, p_b) and p.merged_into in (p_a, p_b);
    if v_keep is not null then
      return pg_catalog.jsonb_build_object('status', 'already', 'keepId', v_keep, 'dropId', case when v_keep = p_a then p_b else p_a end);
    end if;
    v_plan := public.admin_player_merge_plan(p_a, p_b);
    if v_plan ->> 'status' <> 'ok' then
      return v_plan;
    end if;
    if p_token is null or v_plan ->> 'token' <> p_token then
      return pg_catalog.jsonb_build_object('status', 'changed');
    end if;
    if pg_catalog.jsonb_array_length(v_plan -> 'clashes') > 0 then
      return pg_catalog.jsonb_build_object('status', 'clash', 'clashes', v_plan -> 'clashes');
    end if;
    v_keep := (v_plan -> 'keep' ->> 'id')::uuid;
    v_drop := (v_plan -> 'drop' ->> 'id')::uuid;

    -- Sign-ups and the event matches that name them, in one statement: each
    -- match must name a player registered in its event when the statement ends.
    with r as (
      update public.registrations g set player_id = v_keep where g.player_id = v_drop returning g.id
    ), m as (
      update public.matches x
         set player_a = case when x.player_a = v_drop then v_keep else x.player_a end,
             player_b = case when x.player_b = v_drop then v_keep else x.player_b end,
             winner = case when x.winner = v_drop then v_keep else x.winner end
       where x.player_a = v_drop or x.player_b = v_drop or x.winner = v_drop
      returning x.id
    )
    select coalesce((select pg_catalog.jsonb_agg(r.id order by r.id) from r), '[]'::jsonb),
           coalesce((select pg_catalog.jsonb_agg(m.id order by m.id) from m), '[]'::jsonb)
      into v_registrations, v_matches;

    with g as (
      update public.games x
         set winner = case when x.winner = v_drop then v_keep else x.winner end,
             breaker = case when x.breaker = v_drop then v_keep else x.breaker end
       where x.winner = v_drop or x.breaker = v_drop
      returning x.id
    ) select coalesce(pg_catalog.jsonb_agg(g.id order by g.id), '[]'::jsonb) into v_games from g;

    with x as (
      update public.rated_matches m
         set player_a = case when m.player_a = v_drop then v_keep else m.player_a end,
             player_b = case when m.player_b = v_drop then v_keep else m.player_b end,
             winner = case when m.winner = v_drop then v_keep else m.winner end
       where m.player_a = v_drop or m.player_b = v_drop
      returning m.id
    ) select coalesce(pg_catalog.jsonb_agg(x.id order by x.id), '[]'::jsonb) into v_rated from x;

    with c as (
      update public.rating_corrections c
         set old_winner = case when c.old_winner = v_drop then v_keep else c.old_winner end,
             new_winner = case when c.new_winner = v_drop then v_keep else c.new_winner end
       where c.old_winner = v_drop or c.new_winner = v_drop
      returning c.id
    ) select coalesce(pg_catalog.jsonb_agg(c.id order by c.id), '[]'::jsonb) into v_corrections from c;

    with a as (
      update public.rating_appeals a set player_id = v_keep where a.player_id = v_drop returning a.id
    ) select coalesce(pg_catalog.jsonb_agg(a.id order by a.id), '[]'::jsonb) into v_appeals from a;

    with x as (
      update league.roster x set player_id = v_keep where x.player_id = v_drop returning x.id
    ) select coalesce(pg_catalog.jsonb_agg(x.id order by x.id), '[]'::jsonb) into v_roster from x;

    -- Leaderboards: public only if both records said yes (no row is hidden).
    -- Each record's choice before the merge (null: it had none) goes in the
    -- audit entry, so a hand undo puts back exactly what each said.
    select v.public into v_keep_public from public.rating_privacy v where v.player_id = v_keep;
    select v.public into v_drop_public from public.rating_privacy v where v.player_id = v_drop;
    v_had_privacy := v_keep_public is not null or v_drop_public is not null;
    if v_had_privacy then
      v_public := (v_plan -> 'moves' ->> 'publicAfter')::boolean;
      delete from public.rating_privacy v where v.player_id = v_drop;
      insert into public.rating_privacy (player_id, public, updated_at) values (v_keep, v_public, now())
      on conflict (player_id) do update set public = excluded.public, updated_at = excluded.updated_at
       where public.rating_privacy.public is distinct from excluded.public;
    end if;

    -- The account link: moves to the kept record, or goes when the account already has it.
    select l.user_id into v_keep_user from public.account_players l where l.player_id = v_keep;
    select l.user_id into v_drop_user from public.account_players l where l.player_id = v_drop;
    v_link := v_plan -> 'moves' ->> 'accountLink';
    if v_drop_user is not null and v_keep_user is null then
      update public.account_players l set player_id = v_keep where l.player_id = v_drop;
    elsif v_drop_user is not null then
      delete from public.account_players l where l.player_id = v_drop returning l.linked_at into v_dropped_link;
    end if;

    with c as (
      delete from public.player_claim_codes c where c.player_id in (v_keep, v_drop) returning 1
    ) select pg_catalog.count(*) into v_codes from c;

    -- Earlier merges into the merged-away record point at the kept one, so a link is one step.
    with x as (
      update public.players p set merged_into = v_keep where p.merged_into = v_drop returning p.id
    ) select coalesce(pg_catalog.jsonb_agg(x.id order by x.id), '[]'::jsonb) into v_repointed from x;
    -- What the kept record had before, for the audit entry (a hand undo puts it back).
    select p.only_in_event, p.kept_at into v_kept_event, v_kept_at from public.players p where p.id = v_keep;
    update public.players p
       set kept_at = coalesce(p.kept_at, now()),
           only_in_event = null
     where p.id = v_keep;
    -- The pointer keeps its own name, phone and email: only the two pointer
    -- columns change, so nothing about it needs writing down to undo.
    update public.players p
       set merged_into = v_keep, merged_at = now()
     where p.id = v_drop;

    insert into public.audit_log (actor, subject, action, detail)
    values (p_actor, coalesce(v_keep_user, v_drop_user), 'player.merged', pg_catalog.jsonb_build_object(
      'keepId', v_keep,
      'dropId', v_drop,
      'registrations', v_registrations,
      'ratedMatches', v_rated,
      'appeals', v_appeals,
      'roster', v_roster,
      'matches', v_matches,
      'games', v_games,
      'corrections', v_corrections,
      'repointed', v_repointed,
      'claimCodesCancelled', v_codes,
      'accountLink', v_link,
      'droppedLinkAt', v_dropped_link,
      'publicBefore', pg_catalog.jsonb_build_object('keep', v_keep_public, 'drop', v_drop_public),
      'keptBefore', pg_catalog.jsonb_build_object('onlyInEvent', v_kept_event, 'keptAt', v_kept_at)
    ));

    return pg_catalog.jsonb_build_object('status', 'merged', 'keepId', v_keep, 'dropId', v_drop, 'moved', pg_catalog.jsonb_build_object(
      'signups', pg_catalog.jsonb_array_length(v_registrations),
      'matches', pg_catalog.jsonb_array_length(v_matches),
      'ratedMatches', pg_catalog.jsonb_array_length(v_rated),
      'leagueTeams', pg_catalog.jsonb_array_length(v_roster),
      'appeals', pg_catalog.jsonb_array_length(v_appeals),
      'accountLink', v_link,
      'claimCodesCancelled', v_codes
    ));
  end
  $fn$;

  -- -------------------------------------------------------------------------
  -- Who may run them. One statement per function, so each is revoked by name.
  -- -------------------------------------------------------------------------
  revoke all on function public.player_now(uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.player_follow_merge() from public, anon, authenticated, runout_server;
  revoke all on function public.player_name_stays() from public, anon, authenticated, runout_server;
  revoke all on function public.admin_player_card(uuid, boolean) from public, anon, authenticated, runout_server;
  revoke all on function public.admin_player_merge_plan(uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_admin_player_duplicates(uuid) from public, anon, authenticated;
  revoke all on function public.server_admin_player_search(uuid, text) from public, anon, authenticated;
  revoke all on function public.server_admin_player_merge_preview(uuid, uuid, uuid) from public, anon, authenticated;
  revoke all on function public.server_admin_player_merge(uuid, uuid, uuid, text) from public, anon, authenticated;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.player_now(uuid), public.player_follow_merge(), public.player_name_stays(),'
         || ' public.admin_player_card(uuid, boolean), public.admin_player_merge_plan(uuid, uuid),'
         || ' public.server_admin_player_duplicates(uuid), public.server_admin_player_search(uuid, text),'
         || ' public.server_admin_player_merge_preview(uuid, uuid, uuid), public.server_admin_player_merge(uuid, uuid, uuid, text) from service_role';
  end if;
  grant execute on function public.server_admin_player_duplicates(uuid) to runout_server;
  grant execute on function public.server_admin_player_search(uuid, text) to runout_server;
  grant execute on function public.server_admin_player_merge_preview(uuid, uuid, uuid) to runout_server;
  grant execute on function public.server_admin_player_merge(uuid, uuid, uuid, text) to runout_server;
end
$migration$;

-- ---------------------------------------------------------------------------
-- Finding a player by phone follows the pointer
-- ---------------------------------------------------------------------------
--
-- A pointer keeps its phone, but everything it held now names the kept
-- record, so "this phone's sign-up" must be looked up through the kept record.
-- The four functions below are the latest copies (0010's register_player and
-- relink_signup_player, 0011's sign_up, 0230's server_signup_edit), word for
-- word except for the lines marked 0245 and, for the three legacy ones, the
-- search_path, pinned to '' here as the lessons checks ask of a later
-- migration (every name in them is already written in full). A test compares
-- them. Their grants are stated again, the same as before: the web app calls
-- register_player and sign_up as anon or authenticated; the trigger function
-- is nobody's; server_signup_edit is runout_server's. sign_up and
-- server_signup_edit are replaced only where 0011 and 0230 made them, so a
-- database without those (staging before they run) stays as it was. When an
-- earlier copy changes, change this one the same way.

create or replace function public.register_player(
  p_event_id text,
  p_name text,
  p_phone text,
  p_email text default null,
  p_fargo_rating integer default null,
  p_skill integer default null,
  p_fargo_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_phone text := btrim(coalesce(p_phone, ''));
  v_email text := nullif(btrim(coalesce(p_email, '')), '');
  v_fargo_id text := nullif(btrim(coalesce(p_fargo_id, '')), '');
  v_digits integer := length(regexp_replace(v_phone, '\D', '', 'g'));
  v_settings public.signup_settings%rowtype;
  v_state jsonb;
  v_player uuid;
  v_registration public.registrations%rowtype;
  v_had_registration boolean;
  v_confirmed bigint;
  v_status text;
begin
  -- An if on a null comparison does not raise, so a null id is refused by name (#156).
  if p_event_id is null or p_event_id !~ '^[a-z0-9]{6,16}$' then
    raise exception 'no such event';
  end if;
  if v_name = '' or length(v_name) > 60 then
    raise exception 'enter your name';
  end if;
  if not (v_phone ~ '^[0-9 ()+.-]+$' and length(v_phone) <= 30 and v_digits between 10 and 15) then
    raise exception 'enter a phone number the host can reach you on';
  end if;
  if v_email is not null and not (v_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' and length(v_email) <= 120) then
    raise exception 'that does not look like an email address';
  end if;
  if p_fargo_rating is not null and p_fargo_rating not between 100 and 999 then
    raise exception 'a Fargo rating is a number from 100 to 999';
  end if;
  if p_skill is not null and p_skill not between 1 and 9 then
    raise exception 'a league skill level is a number from 1 to 9';
  end if;
  if v_fargo_id is not null and v_fargo_id !~ '^[0-9]{1,12}$' then
    raise exception 'a Fargo ID is made of digits only';
  end if;

  -- Locking the settings row makes two people signing up for the last spot take turns.
  select * into v_settings from public.signup_settings where event_id = p_event_id for update;
  if not found then
    raise exception 'sign-ups are not open for this event';
  end if;
  if not v_settings.open then
    raise exception 'sign-ups are closed';
  end if;
  -- 0010: the event row, for share, before any registration row (see above).
  select state into v_state from public.tournaments where id = p_event_id for share;
  if (v_state ->> 'status') is distinct from 'setup' then
    raise exception 'this tournament has already started';
  end if;
  if (select count(*) from public.registrations where event_id = p_event_id and source = 'signup') >= 400 then
    raise exception 'this event has reached its sign-up limit';
  end if;

  -- A returning player is found by phone. Anyone can type any phone, so a
  -- later sign-up never changes the player row. Everything typed this time,
  -- the Fargo ID included, is kept on the registration for the director to see.
  insert into public.players (name, phone, phone_key, email)
  values (v_name, v_phone, public.phone_key(v_phone), v_email)
  on conflict (phone_key) do nothing
  returning id into v_player;
  if v_player is null then
    -- 0245: a merged-away record's phone stands for the record it was merged into; waits for a merge in progress.
    select coalesce(merged_into, id) into v_player from public.players where phone_key = public.phone_key(v_phone) for key share;
  end if;

  select * into v_registration from public.registrations
   where event_id = p_event_id and player_id = v_player and source = 'signup' for update;
  v_had_registration := found;
  if v_had_registration and v_registration.status <> 'withdrawn' then
    -- Whoever typed this phone may not be its owner, so the answer says only
    -- that the number is on the list, never whether it has a spot. That much
    -- anyone can already tell from the public summary: a sign-up that adds
    -- nobody to it was a number already on the list.
    return jsonb_build_object('status', 'listed');
  end if;

  select count(*) into v_confirmed from public.registrations where event_id = p_event_id and source = 'signup' and status = 'confirmed';
  v_status := case when v_settings.cap is null or v_confirmed < v_settings.cap then 'confirmed' else 'waitlisted' end;

  if v_had_registration then
    -- Coming back after withdrawing puts them at the back of the line.
    update public.registrations
       set status = v_status, name = v_name, phone = v_phone, email = v_email,
           fargo_id = v_fargo_id, fargo_rating = p_fargo_rating, skill = p_skill, created_at = now()
     where id = v_registration.id;
  else
    insert into public.registrations (event_id, player_id, name, phone, email, fargo_id, fargo_rating, skill, status)
    values (p_event_id, v_player, v_name, v_phone, v_email, v_fargo_id, p_fargo_rating, p_skill, v_status);
  end if;
  return jsonb_build_object('status', v_status);
end;
$$;


revoke all on function public.register_player(text, text, text, text, integer, integer, text) from public;
grant execute on function public.register_player(text, text, text, text, integer, integer, text) to anon, authenticated;

create or replace function public.relink_signup_player()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_player uuid;
begin
  if new.source <> 'signup' then
    return new;
  end if;
  perform 1 from public.players where id = new.player_id for key share;
  if found then
    return new;
  end if;
  insert into public.players (name, phone, phone_key, email)
  values (new.name, new.phone, public.phone_key(new.phone), new.email)
  on conflict (phone_key) do nothing
  returning id into v_player;
  if v_player is null then
    -- 0245: a merged-away record's phone stands for the record it was merged into.
    select coalesce(merged_into, id) into v_player from public.players where phone_key = public.phone_key(new.phone);
  end if;
  new.player_id := v_player;
  return new;
end;
$$;


revoke all on function public.relink_signup_player() from public, anon, authenticated;

do $replace$
begin
  if pg_catalog.to_regprocedure('public.sign_up(text, text, text, text, integer, integer, text)') is not null then
create or replace function public.sign_up(
  p_event_id text,
  p_name text,
  p_phone text,
  p_email text default null,
  p_fargo_rating integer default null,
  p_skill integer default null,
  p_fargo_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reply jsonb;
  v_registration uuid;
  v_code text;
begin
  v_reply := public.register_player(p_event_id, p_name, p_phone, p_email, p_fargo_rating, p_skill, p_fargo_id);
  if v_reply ->> 'status' not in ('confirmed', 'waitlisted') then
    return v_reply;
  end if;
  -- register_player found or made this phone's sign-up in this transaction and
  -- still holds the event's settings row, so nothing else changed it since.
  -- 0245: through the record the phone stands for now (the kept one, for a merged-away record's phone).
  select r.id into v_registration
    from public.registrations r
   where r.event_id = p_event_id and r.source = 'signup'
     and r.player_id = (select coalesce(p.merged_into, p.id) from public.players p where p.phone_key = public.phone_key(p_phone));
  v_code := replace(gen_random_uuid()::text, '-', '');
  insert into public.signup_codes (registration_id, code_hash)
  values (v_registration, encode(sha256(convert_to(v_code, 'UTF8')), 'hex'))
  on conflict (registration_id) do update set code_hash = excluded.code_hash, created_at = now();
  return v_reply || jsonb_build_object('code', v_code);
end;
$$;

revoke all on function public.sign_up(text, text, text, text, integer, integer, text) from public;
grant execute on function public.sign_up(text, text, text, text, integer, integer, text) to anon, authenticated;
  end if;
  if pg_catalog.to_regprocedure('public.server_signup_edit(text, uuid, text, text, text)') is not null then
create or replace function public.server_signup_edit(p_event_id text, p_registration_id uuid, p_name text, p_phone text, p_email text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reg public.registrations%rowtype;
  v_new_key text := public.phone_key(p_phone);
  v_email text := nullif(btrim(coalesce(p_email, '')), '');
  v_fields text[] := '{}';
begin
  if coalesce(btrim(p_name), '') = '' or length(p_name) > 60 then
    raise exception 'enter the player''s name';
  end if;
  if coalesce(btrim(p_phone), '') = '' or length(p_phone) > 30 then
    raise exception 'enter the player''s phone number';
  end if;

  select * into v_reg from public.registrations
   where id = p_registration_id and event_id = p_event_id and source = 'signup'
   for update;
  if not found then
    return jsonb_build_object('found', false, 'fields', '[]'::jsonb);
  end if;

  if v_reg.name is distinct from p_name then v_fields := array_append(v_fields, 'name'); end if;
  if v_reg.phone is distinct from p_phone then v_fields := array_append(v_fields, 'phone'); end if;
  if v_reg.email is distinct from v_email then v_fields := array_append(v_fields, 'email'); end if;
  if cardinality(v_fields) = 0 then
    return jsonb_build_object('found', true, 'fields', '[]'::jsonb);
  end if;

  if 'phone' = any (v_fields) then
    if v_new_key is distinct from public.phone_key(v_reg.phone)
       and exists (
         select 1 from public.registrations r join public.players p on p.id = r.player_id
          where r.event_id = p_event_id and r.id <> v_reg.id
            -- 0245: or the record the new phone stands for now (the kept one, for a merged-away record's phone).
            and (public.phone_key(r.phone) = v_new_key
                 or p.id = (select coalesce(q.merged_into, q.id) from public.players q where q.phone_key = v_new_key))
       ) then
      raise exception 'another sign-up for this event already has that phone';
    end if;
  end if;

  -- The sign-up's own fields only: player_id and the players row are never touched.
  update public.registrations set name = p_name, phone = p_phone, email = v_email where id = v_reg.id;
  insert into public.audit_log (actor, subject, action, detail)
  values (null, null, 'signup.updated',
          jsonb_build_object('eventId', p_event_id, 'registrationId', v_reg.id, 'fields', to_jsonb(v_fields)));
  return jsonb_build_object('found', true, 'fields', to_jsonb(v_fields));
end;
$$;

revoke all on function public.server_signup_edit(text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.server_signup_edit(text, uuid, text, text, text) to runout_server;
  end if;
end
$replace$;
