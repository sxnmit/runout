-- Where an event is played, for its public pages (GET /api/v1/events/:id/hall):
-- the sign-up link, the live page, the big-screen board and the phone's event
-- screens. Numbered 0247, the next free number (0244 to 0246 are open pull
-- requests' and wait in WAITING_FOR); it needs 0181 (event_venues, which venue
-- account an event is at), 0190 (hall pages) and 0191 (a hall page's link to a
-- venue account).
--
-- An event is at a venue account (event_venues). What players may see of it
-- is that account's own listed hall page and nothing else: the page's id (for
-- a link to it), its name and its public street address, the same fields a
-- league at that hall already shows anyone (0227's league_found_json). Never
-- the venue account's own name or id, who put the event there, when, or
-- anything about staff or members.
--
-- No link, a venue account with no hall page and a hidden hall page all answer
-- null, so the answer says nothing about a hidden page or about an account
-- that was never listed. runout_server can't read hall pages (0190), so the
-- read is a security definer function granted to runout_server alone.
--
-- Not held for Sunny: it only adds one read function, no table, column or
-- audit action. Safe to run more than once.
--
-- To take it back: drop function public.server_event_hall_public(text).

do $migration$
begin
  create or replace function public.server_event_hall_public(p_event_id text)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select jsonb_build_object(
      'id', v.id,
      'name', v.name,
      'addressLine', v.address_line,
      'city', v.city,
      'region', v.region)
    from public.event_venues e
    join public.venue_profiles v on v.venue_id = e.venue_id
    where e.event_id = p_event_id
      and not v.hidden
    limit 1
  $fn$;

  revoke all on function public.server_event_hall_public(text) from public, anon, authenticated, runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.server_event_hall_public(text) from service_role';
  end if;
  grant execute on function public.server_event_hall_public(text) to runout_server;
end
$migration$;
