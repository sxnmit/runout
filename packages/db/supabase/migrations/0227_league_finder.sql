-- Leagues near a player (GET /api/v1/leagues/near): the leagues with a season
-- open for sign-up or running, found by their hall's location like the venue
-- finder (0190) finds halls. Numbered 0227, the next free number after 0226
-- (0223 to 0225 are held for the point of sale), so it runs after 0120
-- (leagues) and 0190/0191 (hall pages and their link to a venue account).
--
-- A league's hall is league.leagues.venue_id (0120, no reference). It may
-- hold a hall page's id (public.venue_profiles.id) or a venue account's id
-- (venue.venues.id, which 0191 links to at most one hall page); both are
-- matched, the venue account's hall page first. A hidden hall page never
-- shows, and neither does an archived league or one without a hall.
--
-- What comes back is public only: the league's name, the hall's public
-- address (what the finder shows), and each open or running season's
-- settings and team count. No key, code, contact field, player or account id.
-- runout_server can't read hall pages directly (0190), so both reads are
-- security definer functions granted to runout_server alone.
--
-- A page holds at most 50 leagues; the functions return up to 51, so the
-- server can tell whether another page follows without a second count.
--
-- Safe to run more than once.

create index if not exists leagues_venue_id on league.leagues (venue_id) where venue_id is not null;

do $migration$
begin
  -- One league as the public sees it in a list: p_km is null for a city search.
  create or replace function public.league_found_json(p_league league.leagues, p_hall public.venue_profiles, p_km double precision)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select jsonb_build_object(
      'id', p_league.id,
      'name', p_league.name,
      'distanceKm', case when p_km is null then null else round(p_km::numeric, 2) end,
      'hall', jsonb_build_object(
        'id', p_hall.id,
        'name', p_hall.name,
        'addressLine', p_hall.address_line,
        'city', p_hall.city,
        'region', p_hall.region,
        'country', p_hall.country),
      'seasons', coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', s.id,
            'name', s.name,
            'gameType', s.game_type,
            'status', s.status,
            'startsOn', to_char(s.starts_on, 'YYYY-MM-DD'),
            'weekday', s.weekday,
            'rosterMin', s.roster_min,
            'rosterMax', s.roster_max,
            'teams', (select count(*) from league.teams t where t.season_id = s.id and t.withdrawn_at is null))
          order by s.starts_on, s.id)
        from league.seasons s
        where s.league_id = p_league.id and s.status in ('open', 'running')), '[]'::jsonb))
  $fn$;

  -- Leagues whose hall is within p_radius_km of the point, nearest first
  -- (then by league id, so pages never overlap), p_limit from p_offset.
  create or replace function public.server_league_find_near(p_lat double precision, p_lng double precision, p_radius_km double precision, p_limit integer, p_offset integer)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select coalesce(jsonb_agg(public.league_found_json(x.l, x.v, x.km) order by x.km, x.id), '[]'::jsonb)
    from (
      select m.l, m.v, m.km, m.id
      from (
        select distinct on (l.id) l as l, v as v, d.km, l.id
        from public.venue_profiles v
        join league.leagues l on l.venue_id in (v.id, v.venue_id)
        cross join lateral (select public.venue_distance_km(p_lat, p_lng, v.latitude, v.longitude) as km) d
        where not v.hidden and v.latitude is not null and v.longitude is not null
          and v.latitude between p_lat - p_radius_km / 110.574 and p_lat + p_radius_km / 110.574
          and d.km <= p_radius_km
          and l.archived_at is null
          and exists (select 1 from league.seasons s where s.league_id = l.id and s.status in ('open', 'running'))
        order by l.id, coalesce(l.venue_id = v.venue_id, false) desc, v.id
      ) m
      order by m.km, m.id
      limit greatest(1, least(p_limit, 51)) offset greatest(0, p_offset)
    ) x
  $fn$;

  -- Leagues whose hall is in the city (0190's city key), by hall name, then
  -- league name and id, p_limit from p_offset.
  create or replace function public.server_league_find_city(p_city_key text, p_limit integer, p_offset integer)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select coalesce(jsonb_agg(public.league_found_json(x.l, x.v, null) order by x.hall, x.name, x.id), '[]'::jsonb)
    from (
      select m.l, m.v, m.hall, m.name, m.id
      from (
        select distinct on (l.id) l as l, v as v, v.name as hall, l.name, l.id
        from public.venue_profiles v
        join league.leagues l on l.venue_id in (v.id, v.venue_id)
        where not v.hidden and v.city_key = p_city_key
          and l.archived_at is null
          and exists (select 1 from league.seasons s where s.league_id = l.id and s.status in ('open', 'running'))
        order by l.id, coalesce(l.venue_id = v.venue_id, false) desc, v.id
      ) m
      order by m.hall, m.name, m.id
      limit greatest(1, least(p_limit, 51)) offset greatest(0, p_offset)
    ) x
  $fn$;

  revoke all on function public.league_found_json(league.leagues, public.venue_profiles, double precision) from public, anon, authenticated, runout_server;
  revoke all on function public.server_league_find_near(double precision, double precision, double precision, integer, integer) from public, anon, authenticated, runout_server;
  revoke all on function public.server_league_find_city(text, integer, integer) from public, anon, authenticated, runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.league_found_json(league.leagues, public.venue_profiles, double precision) from service_role';
    execute 'revoke all on function public.server_league_find_near(double precision, double precision, double precision, integer, integer) from service_role';
    execute 'revoke all on function public.server_league_find_city(text, integer, integer) from service_role';
  end if;
  grant execute on function public.server_league_find_near(double precision, double precision, double precision, integer, integer) to runout_server;
  grant execute on function public.server_league_find_city(text, integer, integer) to runout_server;
end
$migration$;
