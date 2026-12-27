-- Merging duplicate player records (decision 0051). One person can end up with
-- more than one players row: a walk-in typed in by a director each week gets a
-- row per event (0003's only_in_event), and someone who signed up with two
-- phones has a row per phone. Their sign-ups, results and rating are then
-- split. An admin finds likely duplicates, sees what a merge would move and
-- what stops it, and confirms. One record is kept; the other stays as a
-- pointer to it, so old links and anything still aimed at it land on the kept
-- record.
--
--   players.merged_into / merged_at   set on the merged-away record (the
--                                     pointer). Its phone and phone_key stay,
--                                     so a sign-up with that phone still finds
--                                     the person; its email is cleared and its
--                                     name becomes the kept record's. A pointer
--                                     goes when the kept record goes.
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
-- and merged-away ids and the ids of every row moved, so it can be unpicked by
-- hand). The action check gains player.merged, read from the check itself as
-- 0239 does.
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
-- three columns, and put back 0003's check. After a merge, the audit entries
-- say which rows moved.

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
    v_matches bigint;
    v_games bigint;
    v_rated jsonb;
    v_corrections bigint;
    v_appeals jsonb;
    v_roster jsonb;
    v_codes bigint;
    v_link text;
    v_public boolean;
    v_had_privacy boolean;
    v_name text;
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
    select coalesce((select pg_catalog.jsonb_agg(r.id order by r.id) from r), '[]'::jsonb), (select pg_catalog.count(*) from m)
      into v_registrations, v_matches;

    with g as (
      update public.games x
         set winner = case when x.winner = v_drop then v_keep else x.winner end,
             breaker = case when x.breaker = v_drop then v_keep else x.breaker end
       where x.winner = v_drop or x.breaker = v_drop
      returning 1
    ) select pg_catalog.count(*) into v_games from g;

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
      returning 1
    ) select pg_catalog.count(*) into v_corrections from c;

    with a as (
      update public.rating_appeals a set player_id = v_keep where a.player_id = v_drop returning a.id
    ) select coalesce(pg_catalog.jsonb_agg(a.id order by a.id), '[]'::jsonb) into v_appeals from a;

    with x as (
      update league.roster x set player_id = v_keep where x.player_id = v_drop returning x.id
    ) select coalesce(pg_catalog.jsonb_agg(x.id order by x.id), '[]'::jsonb) into v_roster from x;

    -- Leaderboards: public only if both records said yes (no row is hidden).
    v_had_privacy := exists (select 1 from public.rating_privacy v where v.player_id in (v_keep, v_drop));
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
      delete from public.account_players l where l.player_id = v_drop;
    end if;

    with c as (
      delete from public.player_claim_codes c where c.player_id in (v_keep, v_drop) returning 1
    ) select pg_catalog.count(*) into v_codes from c;

    -- Earlier merges into the merged-away record point at the kept one, so a link is one step.
    update public.players p set merged_into = v_keep where p.merged_into = v_drop;
    update public.players p
       set kept_at = coalesce(p.kept_at, now()),
           only_in_event = null
     where p.id = v_keep
    returning p.name into v_name;
    update public.players p
       set merged_into = v_keep, merged_at = now(), name = v_name, email = null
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
      'claimCodesCancelled', v_codes,
      'accountLink', v_link
    ));

    return pg_catalog.jsonb_build_object('status', 'merged', 'keepId', v_keep, 'dropId', v_drop, 'moved', pg_catalog.jsonb_build_object(
      'signups', pg_catalog.jsonb_array_length(v_registrations),
      'matches', v_matches,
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
