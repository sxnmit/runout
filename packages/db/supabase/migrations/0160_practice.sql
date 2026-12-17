-- Drills and practice (issue #293, Phase 7): a player's own drills, practice
-- sessions and the scores in them. Built-in drills are not stored here: they
-- live in packages/domain/src/drills.ts, and a score names one by its slug.
--
-- Who owns a row: the signed-in Supabase user (auth.users.id), checked by our
-- server routes from the caller's sign-in token (the same check the venue
-- routes use). Every row goes when its user is deleted (on delete cascade), so
-- deleting an account leaves no practice data behind.
--
-- Access: deny by default. Row security is on, and nothing is granted to
-- public, anon or authenticated, so the browser's keys read and change
-- nothing here. Only runout_server (0012) reads and writes, and only through
-- the routes in packages/api, which scope every statement to the caller.
--
-- Numbered in the Drills block (0160-0179, build scope of Dec 17). It depends
-- only on 0012 (runout_server) and Supabase's auth.users, so it can be applied
-- before or after the other areas' blocks. Safe to run more than once.

create schema if not exists practice;
revoke all on schema practice from public, anon, authenticated;
grant usage on schema practice to runout_server;

-- A player's own drill. share_token is set while the drill is shared by link:
-- 32 random URL-safe characters made by the server. It is kept as is, not
-- hashed, so the owner can see and copy the link again; it opens this one
-- drill's text and nothing else, and turning sharing off or making a new link
-- ends the old one.
create table if not exists practice.drills (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  setup text not null check (char_length(setup) between 1 and 1000),
  goal text not null default '' check (char_length(goal) <= 300),
  skill text not null check (skill in ('potting', 'cue-ball', 'position', 'safety', 'kicks-banks', 'break', 'patterns')),
  level text not null check (level in ('starter', 'club', 'advanced')),
  score_kind text not null check (score_kind in ('count', 'points', 'time')),
  out_of int check (out_of between 1 and 10000),
  share_token text unique check (share_token ~ '^[A-Za-z0-9_-]{32}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((score_kind = 'time') = (out_of is null))
);
create index if not exists drills_owner on practice.drills (owner_id);

-- One practice session: the day (as the player gave it) and notes.
create table if not exists practice.sessions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  practised_on date not null check (practised_on >= date '2000-01-01'),
  notes text not null default '' check (char_length(notes) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists sessions_owner_day on practice.sessions (owner_id, practised_on desc);

-- One score in a session. The drill is either built in (builtin_slug) or the
-- player's own (drill_id); a deleted own drill leaves drill_id null and the
-- score keeps the copied name and scoring, so past progress still reads.
-- source is "manual" today; Runout Lab's camera will log "camera" scores.
create table if not exists practice.scores (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references practice.sessions (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  position int not null check (position between 0 and 39),
  drill_id uuid references practice.drills (id) on delete set null,
  builtin_slug text check (builtin_slug ~ '^[a-z0-9-]{1,60}$'),
  drill_name text not null check (char_length(drill_name) between 1 and 60),
  score_kind text not null check (score_kind in ('count', 'points', 'time')),
  out_of int check (out_of between 1 and 10000),
  value numeric(7, 1) not null check (value >= 0),
  source text not null default 'manual' check (source in ('manual', 'camera')),
  created_at timestamptz not null default now(),
  unique (session_id, position),
  check (drill_id is null or builtin_slug is null),
  check ((score_kind = 'time') = (out_of is null)),
  check (out_of is null or value <= out_of)
);
create index if not exists scores_owner on practice.scores (owner_id);
create index if not exists scores_drill on practice.scores (drill_id) where drill_id is not null;

alter table practice.drills enable row level security;
alter table practice.sessions enable row level security;
alter table practice.scores enable row level security;

-- Grants, taken back first by name in case a default grant gave anything away.
revoke all on practice.drills, practice.sessions, practice.scores from public, anon, authenticated, runout_server;
grant select, insert, delete on practice.drills, practice.sessions, practice.scores to runout_server;
grant update (name, setup, goal, skill, level, score_kind, out_of, share_token, updated_at) on practice.drills to runout_server;
grant update (practised_on, notes, updated_at) on practice.sessions to runout_server;
-- A deleted drill's scores have their drill_id set null by the foreign key, which needs no grant.

drop policy if exists "server practice drills" on practice.drills;
create policy "server practice drills" on practice.drills for all to runout_server using (true) with check (true);
drop policy if exists "server practice sessions" on practice.sessions;
create policy "server practice sessions" on practice.sessions for all to runout_server using (true) with check (true);
drop policy if exists "server practice scores" on practice.scores;
create policy "server practice scores" on practice.scores for all to runout_server using (true) with check (true);
