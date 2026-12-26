-- The leagues played at a hall, for the hall's public page (GET
-- /api/v1/leagues/at/:hallId). Numbered 0237, the next free number after 0236;
-- it needs 0227 (league_found_json, the public shape of a league in a list),
-- 0190 (hall pages) and 0191 (a hall page's link to a venue account).
--
-- Exactly the leagues "Leagues near you" (0227) would show for this hall: a
-- league whose hall (league.leagues.venue_id) is the hall page itself or the
-- venue account linked to it, that isn't archived and has a season open for
-- sign-up or running; never one on a hidden hall page. What comes back is
-- 0227's public shape with no distance: the league's name, the hall's public
-- address and each open or running season's settings and team count. No key,
-- code, contact field, player or account id.
--
-- No such hall page, a hidden one and a hall with no such league all answer
-- the same empty list, so the answer says nothing about a hidden page.
-- runout_server can't read hall pages (0190), so the read is a security
-- definer function granted to runout_server alone. At most 50 leagues, by
-- name then id.
--
-- Not held for Sunny: it only adds one read function, no table, column or
-- audit action. Safe to run more than once.
--
-- To take it back: drop function public.server_league_find_hall(uuid, integer).

do $migration$
begin
  create or replace function public.server_league_find_hall(p_hall uuid, p_limit integer)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select coalesce(jsonb_agg(public.league_found_json(x.l, x.v, null) order by x.sort_name, x.id), '[]'::jsonb)
    from (
      select l as l, v as v, lower(l.name) as sort_name, l.id
      from public.venue_profiles v
      join league.leagues l on l.venue_id = v.id or (v.venue_id is not null and l.venue_id = v.venue_id)
      where v.id = p_hall
        and not v.hidden
        and l.archived_at is null
        and exists (select 1 from league.seasons s where s.league_id = l.id and s.status in ('open', 'running'))
      order by lower(l.name), l.id
      limit greatest(1, least(coalesce(p_limit, 50), 50))
    ) x
  $fn$;

  revoke all on function public.server_league_find_hall(uuid, integer) from public, anon, authenticated, runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.server_league_find_hall(uuid, integer) from service_role';
  end if;
  grant execute on function public.server_league_find_hall(uuid, integer) to runout_server;
end
$migration$;
