-- Leagues (docs/specs/leagues.md, ticket L1): weekly team seasons with
-- divisions, teams, rosters, a round-robin schedule, results and playoffs.
-- Team B's migration block is 0120-0139.
--
-- The rules live in TypeScript (packages/domain/src/league.ts). The database
-- keeps the shape honest (checks, one active team per player per season,
-- teams and fixtures that stay inside their own season) and gives the server
-- role exactly what it needs. Nothing for anon or authenticated: deny by
-- default, every read goes through the server, which strips private fields.
--
-- Keys and codes are stored only as SHA-256 hashes (hex), in columns the
-- public view never selects: the operator key in league.operator_keys, a
-- team's captain code and join code on league.teams.
--
-- account_id columns are nullable hooks for Accounts (Team A, 0100-0119); no
-- reference to auth.users yet, so this file applies before or after theirs.
--
-- Safe to run more than once: tables and indexes are "if not exists", and the
-- grants and policies are rebuilt from nothing in one DO block.

create schema if not exists league;

create table if not exists league.leagues (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 80),
  venue_id uuid,
  account_id uuid,
  archived_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists league.operator_keys (
  league_id uuid primary key references league.leagues (id) on delete cascade,
  key_hash text not null check (key_hash ~ '^[0-9a-f]{64}$')
);

create table if not exists league.seasons (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references league.leagues (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  game_type text not null check (game_type in ('8-ball', '9-ball')),
  format text not null default 'team-round-robin' check (format in ('team-round-robin')),
  status text not null default 'draft' check (status in ('draft', 'open', 'running', 'playoffs', 'done', 'cancelled')),
  starts_on date not null,
  weekday smallint not null check (weekday between 0 and 6),
  rounds smallint not null default 1 check (rounds between 1 and 4),
  games_per_match smallint not null check (games_per_match between 1 and 25),
  points_win smallint not null default 2 check (points_win between 0 and 10),
  points_tie smallint not null default 1 check (points_tie between 0 and 10),
  points_loss smallint not null default 0 check (points_loss between 0 and 10),
  roster_min smallint not null default 3 check (roster_min >= 1),
  roster_max smallint not null default 8 check (roster_max <= 30),
  playoff_teams smallint not null default 4 check (playoff_teams in (0, 2, 4, 8)),
  skip_dates date[] not null default '{}' check (cardinality(skip_dates) <= 52),
  rev integer not null default 1 check (rev >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (roster_max >= roster_min),
  check (points_win > points_tie and points_tie >= points_loss)
);
create index if not exists seasons_league_id on league.seasons (league_id);

create table if not exists league.divisions (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references league.seasons (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  sort smallint not null default 0,
  unique (id, season_id),
  unique (season_id, name)
);

create table if not exists league.teams (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references league.seasons (id) on delete cascade,
  division_id uuid not null,
  name text not null check (length(btrim(name)) between 1 and 80),
  captain_code_hash text not null check (captain_code_hash ~ '^[0-9a-f]{64}$'),
  join_code_hash text not null unique check (join_code_hash ~ '^[0-9a-f]{64}$'),
  withdrawn_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, season_id),
  unique (season_id, name),
  -- A team's division is in the team's own season.
  foreign key (division_id, season_id) references league.divisions (id, season_id)
);
create index if not exists teams_division_id on league.teams (division_id);

create table if not exists league.roster (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null,
  season_id uuid not null,
  -- Null once the player's data is deleted (the row stays, named "Former player").
  player_id uuid references public.players (id) on delete set null,
  account_id uuid,
  display_name text not null check (length(btrim(display_name)) between 1 and 80),
  role text not null default 'player' check (role in ('captain', 'player')),
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  -- The row's season is its team's season.
  foreign key (team_id, season_id) references league.teams (id, season_id) on delete cascade
);
create index if not exists roster_team_id on league.roster (team_id);
-- D-B08: one active team per player per season.
create unique index if not exists roster_one_team_per_season
  on league.roster (season_id, player_id) where left_at is null and player_id is not null;

create table if not exists league.fixtures (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references league.seasons (id) on delete cascade,
  division_id uuid not null,
  stage text not null default 'regular' check (stage in ('regular', 'playoff')),
  week smallint not null check (week >= 1),
  play_date date not null,
  home_team_id uuid not null,
  -- Null is a bye (regular season only).
  away_team_id uuid,
  status text not null default 'scheduled' check (status in ('scheduled', 'played', 'postponed', 'forfeit', 'cancelled')),
  -- Bracket position within a playoff round.
  playoff_slot smallint check (playoff_slot >= 0),
  foreign key (division_id, season_id) references league.divisions (id, season_id),
  foreign key (home_team_id, season_id) references league.teams (id, season_id) on delete cascade,
  foreign key (away_team_id, season_id) references league.teams (id, season_id) on delete cascade,
  check (away_team_id is null or away_team_id <> home_team_id),
  check (stage = 'regular' or (away_team_id is not null and playoff_slot is not null)),
  check (stage = 'playoff' or playoff_slot is null)
);
create index if not exists fixtures_season_week on league.fixtures (season_id, week);

create table if not exists league.results (
  fixture_id uuid primary key references league.fixtures (id) on delete cascade,
  home_games smallint not null check (home_games >= 0),
  away_games smallint not null check (away_games >= 0),
  -- Per-game detail: [{ "winner": "home" | "away", "homePlayer": uuid | null, "awayPlayer": uuid | null, "gameType": text }].
  games jsonb not null default '[]' check (jsonb_typeof(games) = 'array'),
  state text not null default 'entered' check (state in ('entered', 'confirmed', 'disputed')),
  entered_by text not null check (entered_by in ('home', 'away', 'operator')),
  entered_at timestamptz not null default now(),
  confirmed_at timestamptz,
  rev integer not null default 1 check (rev >= 1),
  check ((state = 'confirmed') = (confirmed_at is not null))
);

-- Every change to a result, kept (D-B06). The server inserts; nothing updates or deletes.
create table if not exists league.result_history (
  id bigint generated always as identity primary key,
  fixture_id uuid not null references league.fixtures (id) on delete cascade,
  before jsonb,
  after jsonb not null,
  by text not null check (by in ('home', 'away', 'operator')),
  at timestamptz not null default now()
);
create index if not exists result_history_fixture_id on league.result_history (fixture_id);

do $migration$
declare
  t text;
begin
  -- Nobody but the server (and the owner) touches the schema.
  revoke all on schema league from public, anon, authenticated;
  revoke all on all tables in schema league from public, anon, authenticated;
  revoke all on all sequences in schema league from public, anon, authenticated;
  revoke all on all functions in schema league from public, anon, authenticated;
  -- Revoking first makes a re-run start from nothing (column grants included).
  revoke all on all tables in schema league from runout_server;
  revoke all on all sequences in schema league from runout_server;

  grant usage on schema league to runout_server;
  grant select, insert, delete on
    league.leagues, league.operator_keys, league.seasons, league.divisions,
    league.teams, league.roster, league.fixtures, league.results
    to runout_server;
  grant select, insert on league.result_history to runout_server;
  grant usage on sequence league.result_history_id_seq to runout_server;

  -- Updates only on what can change; never an id, a parent, a season or a creation time.
  grant update (name, venue_id, account_id, archived_at) on league.leagues to runout_server;
  grant update (key_hash) on league.operator_keys to runout_server;
  grant update (name, game_type, format, status, starts_on, weekday, rounds, games_per_match,
    points_win, points_tie, points_loss, roster_min, roster_max, playoff_teams, skip_dates, rev, updated_at)
    on league.seasons to runout_server;
  grant update (name, sort) on league.divisions to runout_server;
  grant update (name, division_id, captain_code_hash, join_code_hash, withdrawn_at) on league.teams to runout_server;
  grant update (player_id, account_id, display_name, role, left_at) on league.roster to runout_server;
  grant update (play_date, status, week) on league.fixtures to runout_server;
  grant update (home_games, away_games, games, state, entered_by, entered_at, confirmed_at, rev) on league.results to runout_server;

  foreach t in array array['leagues', 'operator_keys', 'seasons', 'divisions', 'teams', 'roster', 'fixtures', 'results', 'result_history'] loop
    execute format('alter table league.%I enable row level security', t);
    execute format('drop policy if exists "server runs leagues" on league.%I', t);
    execute format('create policy "server runs leagues" on league.%I for all to runout_server using (true) with check (true)', t);
  end loop;
end
$migration$;
