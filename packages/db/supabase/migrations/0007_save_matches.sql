-- Runout v5: match and game rows written on every save.
-- Run 0001 to 0006 first, then this. Whenever any of them changes, run all of
-- them again in number order: 0003 defines the save trigger's function and
-- this script replaces it, so running 0003 again on its own would stop match
-- rows being written until this script runs again.
--
-- The event JSON stays the director's source of truth. Each save now also
-- brings the event's matches and games rows (0004) in line with it, right after
-- its player and registration rows (0003):
--   - One matches row per match in the JSON, found again by its JSON id. Its
--     two players are the ones 0003 registered for those entries.
--   - A lives match is one rack, so a match with a result has one games row
--     (number 1) won by the match's winner. Who broke is not recorded, so
--     breaker stays null. Lives events set no race, so race stays null.
--   - started_at and finished_at come from the match's startedAt (called to a
--     table) and finishedAt (result entered), which the app keeps since this
--     change. Matches saved by older app versions have neither and get nulls.
--     Results always come in later than the one before (see reportWinner in
--     packages/domain), so ordering by finished_at gives the order results
--     were entered, and who went out first.
--   - A match taken out of the JSON (an undo before a new draw) loses its row
--     and its game. An undone result clears the winner and the game.
-- Team events have no matches here yet, and a player list longer than 400 is
-- left alone, as 0003 does.
--
-- The rows are written in the same trigger as the player rows, in a block of
-- their own: if they fail, they are rolled back alone, the player rows and the
-- save itself go through, and the error is kept in tournament_keys.rows_error
-- (with "matches:" after the error code). A write that would wait on a lock
-- gives up after 300ms, as in 0003.
--
-- Rows for events saved before this script are not written until each event is
-- saved again. When wanted, fill one event in as the database owner, each as
-- its own statement:
--   select public.write_event_rows(t.id, coalesce(k.private, t.state)),
--          public.write_event_matches(t.id, coalesce(k.private, t.state))
--     from public.tournaments t join public.tournament_keys k on k.id = t.id
--    where t.id = '<event id>';
--
-- The public view of matches now takes player names from the event's public
-- copy, so a director's rename reaches it (see public_matches below).
--
-- 0004 is left exactly as it was applied, so its header still says nothing
-- writes these rows yet and its view comment still says names come from the
-- registrations. This script is what changes both. Applied scripts change only
-- by adding statements (AGENTS.md), and a comment is not worth an exception.
--
-- Running this script changes no row in any table: it replaces three
-- functions and the public_matches view, and a second run changes nothing.
-- Safe to run more than once.

do $$
begin
  if to_regclass('public.matches') is null or not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'registrations' and column_name = 'entry_id'
  ) then
    raise exception 'public.matches or registrations.entry_id is missing. Run 0001 to 0006 in number order first, then this script.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Writing the rows
-- ---------------------------------------------------------------------------

-- The matches in an event's JSON, one per JSON id (the first one wins, as for
-- players in 0003), with the players' rows found through their registrations.
-- Entries that are not a match (no id, no players, no round) are skipped. A
-- player with no registration comes back as null, for the caller to report.
create or replace function public.event_matches_in_json(p_event_id text, p_doc jsonb)
returns table (
  json_id text,
  round integer,
  table_number integer,
  a_entry text,
  b_entry text,
  player_a uuid,
  player_b uuid,
  winner_entry text,
  started_at timestamptz,
  finished_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  with listed as (
    select distinct on (m ->> 'id') m
      from jsonb_array_elements(p_doc -> 'matches') with ordinality as e (m, n)
     where jsonb_typeof(m) = 'object'
       and coalesce(m ->> 'id', '') <> ''
       and coalesce(m ->> 'a', '') <> '' and coalesce(m ->> 'b', '') <> ''
       and jsonb_typeof(m -> 'round') = 'number' and (m ->> 'round') ~ '^[0-9]{1,6}$' and (m ->> 'round')::integer >= 1
     order by m ->> 'id', n
  ),
  parsed as (
    select
      m ->> 'id' as json_id,
      (m ->> 'round')::integer as round,
      case when jsonb_typeof(m -> 'table') = 'number' and (m ->> 'table') ~ '^[0-9]{1,3}$' and (m ->> 'table')::integer >= 1
           then (m ->> 'table')::integer end as table_number,
      m ->> 'a' as a_entry,
      m ->> 'b' as b_entry,
      m ->> 'winner' as winner_entry,
      case when jsonb_typeof(m -> 'startedAt') = 'number' and (m ->> 'startedAt') ~ '^[0-9]{1,15}$'
           then to_timestamp((m ->> 'startedAt')::numeric / 1000) end as started_at,
      case when jsonb_typeof(m -> 'finishedAt') = 'number' and (m ->> 'finishedAt') ~ '^[0-9]{1,15}$'
           then to_timestamp((m ->> 'finishedAt')::numeric / 1000) end as finished_at
    from listed
  ),
  -- The event's registrations, read once into one lookup by entry id.
  -- "materialized" keeps it to once: otherwise, like a join or a lookup per
  -- player, it can be planned as a scan of the event's registrations for every
  -- match while the table has no statistics yet.
  registered as materialized (
    select coalesce(jsonb_object_agg(r.entry_id, r.player_id), '{}'::jsonb) as by_entry
      from public.registrations r
     where r.event_id = p_event_id and r.entry_id is not null
  )
  select
    p.json_id,
    p.round,
    p.table_number,
    p.a_entry,
    p.b_entry,
    (reg.by_entry ->> p.a_entry)::uuid,
    (reg.by_entry ->> p.b_entry)::uuid,
    p.winner_entry,
    -- A start after the finish can only come from a hand-edited copy. Keep the finish.
    case when p.finished_at is null or p.started_at <= p.finished_at then p.started_at end,
    p.finished_at
  from parsed p
  cross join registered reg
$$;

-- Brings one event's matches and games rows in line with its JSON. Run after
-- write_event_rows, whose registrations it reads. Safe to call any number of
-- times for the same JSON.
--
-- The JSON is read once, into v_matches, and every statement below works from
-- that. Reading it again for each statement made a 400-player save several
-- times slower. Speed matters for more than the wait: a save that runs past the
-- anon role's statement timeout is cancelled, and a cancel is not an error the
-- trigger's "when others" catches, so the whole save would fail.
create or replace function public.write_event_matches(p_event_id text, p_doc jsonb)
returns void
language plpgsql
security definer
set search_path = ''
set lock_timeout = '300ms'
as $$
declare
  v_matches jsonb;
  v_unregistered text;
  v_bad_winner text;
begin
  if p_doc is null or p_doc ->> 'id' is distinct from p_event_id
     or p_doc ->> 'kind' = 'team' or jsonb_typeof(p_doc -> 'players') is distinct from 'array'
     or jsonb_typeof(p_doc -> 'matches') is distinct from 'array' then
    return;
  end if;
  if jsonb_array_length(p_doc -> 'players') > 400 then
    return;
  end if;

  -- Every player in a match has a registration once write_event_rows has run.
  -- If one does not, the rows are out of step with the JSON: say which, and
  -- write none of this save's matches rather than some of them.
  select coalesce(jsonb_agg(to_jsonb(j)), '[]'::jsonb),
         (array_agg(format('match %s names %s, who has no registration in this event', j.json_id,
                           case when j.player_a is null then j.a_entry else j.b_entry end)
                    order by j.json_id)
            filter (where j.player_a is null or j.player_b is null))[1],
         (array_agg(format('match %s has a winner, %s, who is not one of its players', j.json_id, j.winner_entry)
                    order by j.json_id)
            filter (where j.winner_entry is not null and j.winner_entry not in (j.a_entry, j.b_entry)))[1]
    into v_matches, v_unregistered, v_bad_winner
    from public.event_matches_in_json(p_event_id, p_doc) j;
  if coalesce(v_unregistered, v_bad_winner) is not null then
    raise exception '%', coalesce(v_unregistered, v_bad_winner);
  end if;

  -- Matches no longer in the JSON go, with their games. So does a match whose
  -- players changed, so its games never name someone who is not in it; it is
  -- written again below.
  delete from public.matches m
   where m.event_id = p_event_id
     and not exists (
       select 1 from jsonb_to_recordset(v_matches) as j (json_id text, player_a uuid, player_b uuid)
        where j.json_id = m.json_id and j.player_a = m.player_a and j.player_b = m.player_b
     );

  insert into public.matches (event_id, json_id, round, race, table_number, player_a, player_b, winner, started_at, finished_at)
  select p_event_id, j.json_id, j.round, null, j.table_number, j.player_a, j.player_b,
         case when j.winner_entry = j.a_entry then j.player_a when j.winner_entry = j.b_entry then j.player_b end,
         j.started_at, j.finished_at
    from jsonb_to_recordset(v_matches) as j (
      json_id text, round integer, table_number integer, a_entry text, b_entry text,
      player_a uuid, player_b uuid, winner_entry text, started_at timestamptz, finished_at timestamptz
    )
  on conflict (event_id, json_id) do update
     set round = excluded.round, race = excluded.race, table_number = excluded.table_number,
         winner = excluded.winner, started_at = excluded.started_at, finished_at = excluded.finished_at
   where (matches.round, matches.race, matches.table_number, matches.winner, matches.started_at, matches.finished_at)
         is distinct from
         (excluded.round, excluded.race, excluded.table_number, excluded.winner, excluded.started_at, excluded.finished_at);

  -- One rack per match with a result, won by the match's winner.
  delete from public.games g
   using public.matches m
   where m.id = g.match_id and m.event_id = p_event_id
     and (m.winner is null or g.number <> 1);
  insert into public.games (match_id, number, winner)
  select m.id, 1, m.winner from public.matches m
   where m.event_id = p_event_id and m.winner is not null
  on conflict (match_id, number) do update
     set winner = excluded.winner, breaker = null, break_and_run = false,
         scratch_on_break = false, scratch_on_money_ball = false
   where (games.winner, games.breaker, games.break_and_run, games.scratch_on_break, games.scratch_on_money_ball)
         is distinct from (excluded.winner, null::uuid, false, false, false);
end;
$$;

-- Replaces 0003's trigger function: player rows first, then match rows, each
-- in a block of its own so a failure in one rolls back only that one. Match
-- rows are not written when player rows fail, since they point at them.
create or replace function public.write_event_rows_on_save()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rev integer := (select rev from public.tournaments where id = new.id);
  v_doc jsonb := coalesce(new.private, (select state from public.tournaments where id = new.id));
  v_error text;
begin
  begin
    begin
      perform public.write_event_rows(new.id, v_doc);
    exception when others then
      raise warning 'player rows for event % were not written: %', new.id, sqlerrm;
      v_error := left(sqlstate || ' ' || sqlerrm, 500);
    end;
    if v_error is null then
      begin
        perform public.write_event_matches(new.id, v_doc);
      exception when others then
        raise warning 'match rows for event % were not written: %', new.id, sqlerrm;
        v_error := left(sqlstate || ' matches: ' || sqlerrm, 500);
      end;
    end if;
    update public.tournament_keys set rows_rev = v_rev, rows_error = v_error
     where id = new.id and (rows_error is distinct from v_error or rows_rev is distinct from v_rev);
  exception when others then
    -- The save itself must never fail because of the rows.
    raise warning 'rows for event % were not written: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

revoke all on function public.event_matches_in_json(text, jsonb) from public, anon, authenticated;
revoke all on function public.write_event_matches(text, jsonb) from public, anon, authenticated;
revoke all on function public.write_event_rows_on_save() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- What the public sees
-- ---------------------------------------------------------------------------

-- Same columns, in the same order and of the same types, as 0004's view, so
-- "create or replace" can change it in place (it cannot drop, rename or
-- reorder columns; a change to those needs a drop and a fresh grant).
-- A player's name is the one in the event's public copy, which anyone with the
-- live link already sees and which follows the director's renames. A sign-up's
-- registration keeps the name the player typed, which the sign-up list shows,
-- so it is only used when the public copy does not list the player.
--
-- Names are looked up once per event: each subquery below reads an event's
-- public player list one time, keeping the first entry with a name for each
-- id, and is joined on the event and the entry. A query for one event's
-- matches reads only that event's list (the event_id filter reaches inside the
-- subquery). Scanning the list again for every match took seconds on a large
-- event. The subquery is written out twice rather than as a "with" query,
-- since a view's "with" query is read in full before any filter applies.
create or replace view public.public_matches as
  select
    m.id,
    m.event_id,
    m.json_id,
    m.round,
    m.race,
    m.table_number,
    coalesce(na.name, ra.name) as player_a_name,
    coalesce(nb.name, rb.name) as player_b_name,
    case when m.winner = m.player_a then 'a' when m.winner = m.player_b then 'b' end as winner,
    m.started_at,
    m.finished_at
  from public.matches m
  join public.registrations ra on ra.event_id = m.event_id and ra.player_id = m.player_a
  join public.registrations rb on rb.event_id = m.event_id and rb.player_id = m.player_b
  left join (
    select distinct on (t.id, p ->> 'id') t.id as event_id, p ->> 'id' as entry_id, p ->> 'name' as name
      from public.tournaments t
     cross join jsonb_array_elements(case when jsonb_typeof(t.state -> 'players') = 'array' then t.state -> 'players' else '[]'::jsonb end)
           with ordinality as e (p, n)
     where jsonb_typeof(p -> 'name') = 'string'
     order by t.id, p ->> 'id', n
  ) na on na.event_id = m.event_id and na.entry_id = ra.entry_id
  left join (
    select distinct on (t.id, p ->> 'id') t.id as event_id, p ->> 'id' as entry_id, p ->> 'name' as name
      from public.tournaments t
     cross join jsonb_array_elements(case when jsonb_typeof(t.state -> 'players') = 'array' then t.state -> 'players' else '[]'::jsonb end)
           with ordinality as e (p, n)
     where jsonb_typeof(p -> 'name') = 'string'
     order by t.id, p ->> 'id', n
  ) nb on nb.event_id = m.event_id and nb.entry_id = rb.entry_id;

-- "create or replace" keeps the view's grants, but take them back and hand out
-- reading only again, in case anything widened them in between.
revoke all on public.public_matches from public, anon, authenticated;
grant select on public.public_matches to anon, authenticated;
