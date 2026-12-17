-- Rankings (Team C, migration block 0140-0159; decision record 0033): Runout's
-- own Fargo-style rating, worked out by the server (packages/domain/src/rating.ts)
-- from the matches stored here. The database only keeps the matches, the
-- corrections and appeals made to them, and each player's leaderboard choice;
-- every rating is computed again from the matches when it is read, so nothing
-- here can drift from the rule.
--
-- Tables (no access for anon or authenticated; the server's login runout_server
-- gets only what the rankings routes need):
--   rated_matches       one row per match that counts: its venue, game type,
--                       players, winner and score, when it was played, and
--                       whether a director voided or corrected it. A match sent
--                       from an event keeps the event's id and the match's id
--                       in the event JSON, so sending the event again updates
--                       it instead of adding it twice.
--   rating_corrections  every change a director made, with the reason: the
--                       trail behind a corrected or voided match.
--   rating_appeals      a player's appeal of a match and the director's answer.
--   rating_privacy      a player's choice to stay off public leaderboards.
-- players.account_id is the hook to Supabase Auth accounts (Accounts, 0100-0119):
-- nullable until a player links an account. "add column if not exists", so
-- either script can add it first.
--
-- Venue names and roles are read through two functions, as 0017 does, so the
-- server's login still gets nothing in the venue schema.
-- Adds only; changes no existing row. Safe to run more than once.

alter table public.players add column if not exists account_id uuid;
create unique index if not exists players_account_id on public.players (account_id) where account_id is not null;

create table if not exists public.rated_matches (
  id uuid primary key default gen_random_uuid(),
  played_at timestamptz not null,
  venue_id uuid not null references venue.venues (id) on delete cascade,
  game_type text not null check (game_type in ('8-ball', '9-ball', '10-ball', 'straight-pool', 'one-pocket', 'banks', 'other')),
  player_a uuid not null references public.players (id) on delete cascade,
  player_b uuid not null references public.players (id) on delete cascade,
  winner uuid not null,
  score_a integer check (score_a between 0 and 199),
  score_b integer check (score_b between 0 and 199),
  voided boolean not null default false,
  corrected boolean not null default false,
  event_id text references public.tournaments (id) on delete cascade,
  event_match_id text,
  recorded_at timestamptz not null default now(),
  constraint rated_matches_two_players check (player_a <> player_b),
  constraint rated_matches_winner_played check (winner = player_a or winner = player_b),
  constraint rated_matches_score_both check ((score_a is null) = (score_b is null)),
  constraint rated_matches_event_match check ((event_id is null) = (event_match_id is null)),
  unique (event_id, event_match_id)
);
create index if not exists rated_matches_by_player_a on public.rated_matches (player_a);
create index if not exists rated_matches_by_player_b on public.rated_matches (player_b);
create index if not exists rated_matches_by_venue on public.rated_matches (venue_id);
create index if not exists rated_matches_by_played on public.rated_matches (played_at, id);

create table if not exists public.rating_corrections (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.rated_matches (id) on delete cascade,
  kind text not null check (kind in ('change-winner', 'void')),
  old_winner uuid,
  new_winner uuid,
  reason text not null check (length(reason) between 3 and 500),
  -- The signed-in user who made it (a venue owner or manager), or null for
  -- a correction made by upholding an appeal (decided_by on the appeal).
  made_by uuid,
  appeal_id uuid,
  made_at timestamptz not null default now()
);
create index if not exists rating_corrections_by_match on public.rating_corrections (match_id);

create table if not exists public.rating_appeals (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.rated_matches (id) on delete cascade,
  player_id uuid not null references public.players (id) on delete cascade,
  reason text not null check (length(reason) between 3 and 500),
  opened_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open', 'upheld', 'rejected')),
  decided_at timestamptz,
  decided_by uuid,
  note text check (note is null or length(note) <= 500),
  unique (match_id, player_id),
  constraint rating_appeals_decided check ((status = 'open') = (decided_at is null))
);
create index if not exists rating_appeals_open on public.rating_appeals (opened_at) where status = 'open';

create table if not exists public.rating_privacy (
  player_id uuid primary key references public.players (id) on delete cascade,
  public boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.rated_matches enable row level security;
alter table public.rating_corrections enable row level security;
alter table public.rating_appeals enable row level security;
alter table public.rating_privacy enable row level security;
revoke all on public.rated_matches, public.rating_corrections, public.rating_appeals, public.rating_privacy from anon, authenticated;

-- The server's login: read everything here, write only what the routes write.
revoke all on public.rated_matches, public.rating_corrections, public.rating_appeals, public.rating_privacy from runout_server;
grant select, insert, delete on public.rated_matches to runout_server;
grant update (winner, score_a, score_b, voided, corrected, played_at, game_type, venue_id, player_a, player_b) on public.rated_matches to runout_server;
grant select, insert on public.rating_corrections to runout_server;
grant select, insert on public.rating_appeals to runout_server;
grant update (status, decided_at, decided_by, note) on public.rating_appeals to runout_server;
grant select, insert, update on public.rating_privacy to runout_server;
-- Names for leaderboards and profiles, the account link, and a sign-up's Fargo
-- rating as a starting point. Never a phone or an email.
grant select (id, name, account_id, only_in_event) on public.players to runout_server;
grant select (event_id, player_id, entry_id, fargo_rating, created_at) on public.registrations to runout_server;

drop policy if exists "server runs rankings" on public.rated_matches;
create policy "server runs rankings" on public.rated_matches for all to runout_server using (true) with check (true);
drop policy if exists "server runs rankings" on public.rating_corrections;
create policy "server runs rankings" on public.rating_corrections for all to runout_server using (true) with check (true);
drop policy if exists "server runs rankings" on public.rating_appeals;
create policy "server runs rankings" on public.rating_appeals for all to runout_server using (true) with check (true);
drop policy if exists "server runs rankings" on public.rating_privacy;
create policy "server runs rankings" on public.rating_privacy for all to runout_server using (true) with check (true);
drop policy if exists "server reads players for rankings" on public.players;
create policy "server reads players for rankings" on public.players for select to runout_server using (true);
drop policy if exists "server reads registrations for rankings" on public.registrations;
create policy "server reads registrations for rankings" on public.registrations for select to runout_server using (true);

-- A venue's name, for a leaderboard's heading. Venue names are public. Null: no such venue.
create or replace function public.server_rankings_venue(p_venue uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $fn$
  select v.name from venue.venues v where v.id = p_venue
$fn$;

revoke all on function public.server_rankings_venue(uuid) from public, anon, authenticated;
grant execute on function public.server_rankings_venue(uuid) to runout_server;
do $grants$
begin
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.server_rankings_venue(uuid) from service_role';
  end if;
end $grants$;
