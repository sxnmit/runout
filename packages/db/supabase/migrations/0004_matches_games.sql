-- Runout v4: matches and games (racks) as rows of their own.
-- Run 0001 to 0003 first, then this. Whenever any of them changes, run all of
-- them again in number order.
--
-- Two tables, neither readable or writable directly by the app's public key:
--   matches  one row per match in an event: its round, race, table, the two
--            players, the winner and when it started and finished
--   games    one row per rack in a match: who broke, who won, and whether it
--            was a break-and-run or ended on a scratch
-- 0007_save_matches.sql writes these rows from the event JSON on each save; the
-- JSON stays the director's source of truth.
-- The public reads results through two views, public_matches and public_games,
-- which give player names and an 'a' or 'b' side, never player ids, phones or
-- anything else from the players and registrations tables.
-- Team events have no matches here yet: a later script adds team columns.
-- No existing table or row is changed. Safe to run more than once.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.matches (
  id uuid primary key default gen_random_uuid(),
  event_id text not null references public.tournaments (id) on delete cascade,
  -- The match's id in the event JSON, so a save can find its row again.
  json_id text not null,
  round integer not null check (round >= 1),
  -- Games needed to win. Null while the event sets no race (lives events today).
  race integer check (race is null or race between 1 and 99),
  -- The table it is on or was played on. Null while it waits for one.
  table_number integer check (table_number is null or table_number between 1 and 999),
  player_a uuid not null,
  player_b uuid not null,
  winner uuid,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  unique (event_id, json_id),
  -- Both players are registered in this event (registrations has a unique
  -- event_id, player_id from 0002), so a match never names someone from
  -- another event.
  constraint matches_player_a_registered foreign key (event_id, player_a)
    references public.registrations (event_id, player_id),
  constraint matches_player_b_registered foreign key (event_id, player_b)
    references public.registrations (event_id, player_id),
  constraint matches_two_players check (player_a <> player_b),
  constraint matches_winner_played check (winner is null or winner = player_a or winner = player_b),
  constraint matches_finished_after_start check (finished_at is null or started_at is null or finished_at >= started_at)
);

create index if not exists matches_by_player_a on public.matches (player_a);
create index if not exists matches_by_player_b on public.matches (player_b);

create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches (id) on delete cascade,
  -- 1 for the first rack of the match, 2 for the next, and so on.
  number integer not null check (number between 1 and 199),
  -- Both are one of the match's two players (checked by the trigger below).
  -- The winner is null while the rack is being played.
  winner uuid references public.players (id),
  breaker uuid references public.players (id),
  break_and_run boolean not null default false,
  scratch_on_break boolean not null default false,
  -- The rack was lost by scratching on the money ball (the 8 in 8-ball, the 9 in 9-ball).
  scratch_on_money_ball boolean not null default false,
  created_at timestamptz not null default now(),
  unique (match_id, number),
  constraint games_break_and_run_by_breaker check (not break_and_run or (breaker is not null and winner = breaker)),
  constraint games_break_and_run_clean check (not (break_and_run and (scratch_on_break or scratch_on_money_ball)))
);

alter table public.matches enable row level security;
alter table public.games enable row level security;
-- No policies: the rows are only reachable through the views below.
revoke all on public.matches from anon, authenticated;
revoke all on public.games from anon, authenticated;

-- A rack's breaker and winner are players in its match. A check constraint
-- cannot look at another table, so a trigger does it.
create or replace function public.check_game_players()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_a uuid;
  v_b uuid;
begin
  select player_a, player_b into v_a, v_b from public.matches where id = new.match_id;
  if not found then
    -- The foreign key on match_id reports this one.
    return new;
  end if;
  if new.winner is not null and new.winner is distinct from v_a and new.winner is distinct from v_b then
    raise exception 'the winner of a game must be one of the two players in its match';
  end if;
  if new.breaker is not null and new.breaker is distinct from v_a and new.breaker is distinct from v_b then
    raise exception 'the breaker of a game must be one of the two players in its match';
  end if;
  return new;
end;
$$;

drop trigger if exists check_game_players on public.games;
create trigger check_game_players
  before insert or update of match_id, winner, breaker on public.games
  for each row execute function public.check_game_players();

revoke all on function public.check_game_players() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- What the public sees
-- ---------------------------------------------------------------------------

-- The views run with their owner's rights, so they can read the closed tables
-- above, and they list each column one by one, like toPublic in
-- packages/domain. A new column on matches or games stays private until it is
-- added here. Player names here come from the event's registrations; a sign-up
-- keeps the name the player typed, not a director's rename, so 0007 replaces
-- public_matches to take names from the event's public copy instead.
create or replace view public.public_matches as
  select
    m.id,
    m.event_id,
    m.json_id,
    m.round,
    m.race,
    m.table_number,
    ra.name as player_a_name,
    rb.name as player_b_name,
    case when m.winner = m.player_a then 'a' when m.winner = m.player_b then 'b' end as winner,
    m.started_at,
    m.finished_at
  from public.matches m
  join public.registrations ra on ra.event_id = m.event_id and ra.player_id = m.player_a
  join public.registrations rb on rb.event_id = m.event_id and rb.player_id = m.player_b;

create or replace view public.public_games as
  select
    g.match_id,
    g.number,
    case when g.winner = m.player_a then 'a' when g.winner = m.player_b then 'b' end as winner,
    case when g.breaker = m.player_a then 'a' when g.breaker = m.player_b then 'b' end as breaker,
    g.break_and_run,
    g.scratch_on_break,
    g.scratch_on_money_ball
  from public.games g
  join public.matches m on m.id = g.match_id;

-- Supabase's default grants give anon and authenticated everything on a new
-- view, so take it all back and hand out reading only.
revoke all on public.public_matches from public, anon, authenticated;
revoke all on public.public_games from public, anon, authenticated;
grant select on public.public_matches to anon, authenticated;
grant select on public.public_games to anon, authenticated;
