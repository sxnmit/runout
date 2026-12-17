-- Memberships 2 (migration block 0180-0199): which venue an event is at, so the
-- event's sign-up page can show a member the member price (journey 4 in
-- docs/specs/memberships-journeys.md). Events had no venue before this.
--
--   event_venues  one row per event that is at a venue: the event, the venue,
--                 who linked them and when. Linking needs both the event's
--                 director key and an owner or manager role at the venue
--                 (checked by the server, packages/api/src/server/memberships.ts),
--                 so nobody can put another director's event under their venue
--                 or their event under another venue. Deleting the event or
--                 the venue deletes the link. Deleting the account that made
--                 it keeps the link and forgets who made it.
--
-- No access for anon or authenticated; runout_server gets only what the routes
-- need (the event's key hash it already reads from tournament_keys, 0012).
-- Adds only; changes no existing row. Safe to run more than once.

create table if not exists public.event_venues (
  event_id text primary key references public.tournaments (id) on delete cascade,
  venue_id uuid not null references venue.venues (id) on delete cascade,
  set_by uuid references auth.users (id) on delete set null,
  set_at timestamptz not null default now()
);
create index if not exists event_venues_by_venue on public.event_venues (venue_id, set_at desc);

alter table public.event_venues enable row level security;
revoke all on public.event_venues from public, anon, authenticated;
revoke all on public.event_venues from runout_server;
grant select, insert, delete on public.event_venues to runout_server;
grant update (venue_id, set_by, set_at) on public.event_venues to runout_server;

drop policy if exists "server runs event venues" on public.event_venues;
create policy "server runs event venues" on public.event_venues for all to runout_server using (true) with check (true);
