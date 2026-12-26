-- Venue finder (build scope Dec 17, migrations 0190-0199): the public profile
-- of a pool hall, who owns it, and the events it posts. Run after 0100
-- (accounts: account_roles and account_is_admin). Safe to run more than once.
--
--   venue_profiles        name, address, city (and the finder's city key),
--                         coordinates typed in by staff (no geocoding service),
--                         time zone, weekly hours, tables by size, photo
--                         addresses (pictures stay where they are hosted),
--                         contact, about, and whether it is hidden
--   venue_profile_owners  who may change a profile: the venue staff account
--                         that listed it (more owners later)
--   venue_events          upcoming events a venue posts, optionally pointing
--                         at a Runout event's public page
--
-- Not the same as venue.venues (0005): that is a venue's private running of
-- the room (tables, rates, sessions, staff roles), seen only by its staff.
-- A profile is what the public sees. Linking the two is left for later.
--
-- Nothing here is for the Data API: row level security is on with no policy
-- and anon and authenticated hold nothing. The server reaches these tables
-- only through the server_venue_* functions below, as runout_server, with the
-- caller's verified user id. The rules are the server's
-- (packages/domain/src/venue-finder.ts); each function that changes a venue
-- repeats the "owner with the venue staff role, or an admin" check as a bug
-- guard (42501), as 0100's functions do. Distance is the haversine formula,
-- the same as the domain's distanceKm. Everything is in one DO block so it
-- applies all at once or not at all.

do $migration$
begin
  -- -------------------------------------------------------------------------
  -- Tables
  -- -------------------------------------------------------------------------

  create table if not exists public.venue_profiles (
    id uuid primary key default gen_random_uuid(),
    name text not null check (char_length(name) between 1 and 80),
    address_line text not null check (char_length(address_line) between 1 and 120),
    city text not null check (char_length(city) between 1 and 60),
    -- Lower case, no accents or punctuation (the domain's cityKey): what the finder matches.
    city_key text not null check (char_length(city_key) between 1 and 60),
    region text not null default '' check (char_length(region) <= 60),
    postal_code text not null default '' check (char_length(postal_code) <= 12),
    country text not null default 'CA' check (country ~ '^[A-Z]{2}$'),
    latitude double precision check (latitude between -90 and 90),
    longitude double precision check (longitude between -180 and 180),
    timezone text not null default 'America/Toronto' check (char_length(timezone) between 1 and 64),
    -- Seven entries, Monday first: null (closed) or {"open": "HH:MM", "close": "HH:MM"}.
    hours jsonb not null default '[null,null,null,null,null,null,null]'::jsonb
      check (jsonb_typeof(hours) = 'array' and jsonb_array_length(hours) = 7),
    -- {"9ft": n, "8ft": n, "7ft": n, "bar_box": n}
    tables jsonb not null default '{}'::jsonb check (jsonb_typeof(tables) = 'object'),
    -- https addresses only (checked by the domain), at most 8.
    photos jsonb not null default '[]'::jsonb check (jsonb_typeof(photos) = 'array' and jsonb_array_length(photos) <= 8),
    phone text not null default '' check (char_length(phone) <= 30),
    email text not null default '' check (char_length(email) <= 254),
    website text not null default '' check (char_length(website) <= 500),
    about text not null default '' check (char_length(about) <= 1000),
    hidden boolean not null default false,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    check ((latitude is null) = (longitude is null))
  );
  create index if not exists venue_profiles_city on public.venue_profiles (city_key) where not hidden;
  create index if not exists venue_profiles_latitude on public.venue_profiles (latitude) where not hidden and latitude is not null;

  create table if not exists public.venue_profile_owners (
    venue_id uuid not null references public.venue_profiles (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    added_at timestamptz not null default now(),
    primary key (venue_id, user_id)
  );
  create index if not exists venue_profile_owners_user on public.venue_profile_owners (user_id);

  create table if not exists public.venue_events (
    id uuid primary key default gen_random_uuid(),
    venue_id uuid not null references public.venue_profiles (id) on delete cascade,
    title text not null check (char_length(title) between 1 and 80),
    starts_at timestamptz not null,
    ends_at timestamptz,
    -- A Runout event's id; no foreign key, so a deleted event just loses its link.
    event_id text check (event_id ~ '^[a-z0-9]{6,16}$'),
    note text not null default '' check (char_length(note) <= 300),
    created_by uuid references auth.users (id) on delete set null,
    created_at timestamptz not null default now(),
    check (ends_at is null or ends_at > starts_at)
  );
  create index if not exists venue_events_venue on public.venue_events (venue_id, starts_at);

  alter table public.venue_profiles enable row level security;
  alter table public.venue_profile_owners enable row level security;
  alter table public.venue_events enable row level security;
  revoke all on public.venue_profiles, public.venue_profile_owners, public.venue_events from public, anon, authenticated;

  -- -------------------------------------------------------------------------
  -- Helpers (no execute for anyone; the server_* functions call them as owner)
  -- -------------------------------------------------------------------------

  -- Kilometres between two points: haversine, as the domain's distanceKm.
  create or replace function public.venue_distance_km(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
  returns double precision
  language sql
  immutable
  set search_path = ''
  as $fn$
    select 2 * 6371.0088 * asin(least(1, sqrt(
      power(sin(radians(lat2 - lat1) / 2), 2)
      + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))))
  $fn$;

  -- Owner with the venue staff role, or an admin: who may change a venue.
  create or replace function public.venue_may_change(p_user uuid, p_venue uuid)
  returns boolean
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select public.account_is_admin(p_user)
        or (exists (select 1 from public.venue_profile_owners o where o.venue_id = p_venue and o.user_id = p_user)
            and exists (select 1 from public.account_roles r where r.user_id = p_user and r.role = 'venue_staff'))
  $fn$;

  -- What the public sees of a profile (no owners).
  create or replace function public.venue_profile_json(v public.venue_profiles)
  returns jsonb
  language sql
  stable
  set search_path = ''
  as $fn$
    select jsonb_build_object(
      'id', v.id, 'name', v.name, 'addressLine', v.address_line, 'city', v.city, 'cityKey', v.city_key,
      'region', v.region, 'postalCode', v.postal_code, 'country', v.country,
      'latitude', v.latitude, 'longitude', v.longitude, 'timezone', v.timezone,
      'hours', v.hours, 'tables', v.tables, 'photos', v.photos,
      'phone', v.phone, 'email', v.email, 'website', v.website, 'about', v.about,
      'hidden', v.hidden, 'createdAt', v.created_at, 'updatedAt', v.updated_at)
  $fn$;

  -- -------------------------------------------------------------------------
  -- Reads
  -- -------------------------------------------------------------------------

  -- One profile with its owners' ids (for the server's owner check, never
  -- sent on) and its upcoming events at p_now. Null: no such venue.
  create or replace function public.server_venue_profile_get(p_venue uuid, p_now timestamptz)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select public.venue_profile_json(v) || jsonb_build_object(
      'owners', coalesce((select jsonb_agg(o.user_id order by o.added_at) from public.venue_profile_owners o where o.venue_id = v.id), '[]'::jsonb),
      'events', coalesce((
        select jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title, 'startsAt', e.starts_at, 'endsAt', e.ends_at, 'eventId', e.event_id, 'note', e.note) order by e.starts_at, e.id)
        from (select * from public.venue_events e
              where e.venue_id = v.id and coalesce(e.ends_at, e.starts_at + interval '6 hours') >= p_now
              order by e.starts_at, e.id limit 50) e), '[]'::jsonb))
    from public.venue_profiles v where v.id = p_venue
  $fn$;

  -- The venues a user owns, hidden ones too, by name.
  create or replace function public.server_venue_profiles_owned(p_user uuid)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select coalesce(jsonb_agg(public.venue_profile_json(v) order by lower(v.name), v.id), '[]'::jsonb)
    from public.venue_profiles v
    where exists (select 1 from public.venue_profile_owners o where o.venue_id = v.id and o.user_id = p_user)
  $fn$;

  -- Listed venues in one city (by city key), by name, with how many events
  -- are coming up at each.
  create or replace function public.server_venue_find_city(p_city_key text, p_now timestamptz, p_limit integer)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select coalesce(jsonb_agg(x.j order by x.n, x.id), '[]'::jsonb)
    from (
      select v.id, lower(v.name) as n, public.venue_profile_json(v) || jsonb_build_object(
        'distanceKm', null,
        'upcomingEvents', (select count(*) from public.venue_events e where e.venue_id = v.id and coalesce(e.ends_at, e.starts_at + interval '6 hours') >= p_now)) as j
      from public.venue_profiles v
      where not v.hidden and v.city_key = p_city_key
      order by lower(v.name), v.id
      limit greatest(1, least(p_limit, 50))
    ) x
  $fn$;

  -- Listed venues with coordinates within p_radius_km of a point, nearest
  -- first. A latitude band narrows the rows before the distance is worked out.
  create or replace function public.server_venue_find_near(p_lat double precision, p_lng double precision, p_radius_km double precision, p_now timestamptz, p_limit integer)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select coalesce(jsonb_agg(x.j order by x.d, x.id), '[]'::jsonb)
    from (
      select v.id, d.km as d, public.venue_profile_json(v) || jsonb_build_object(
        'distanceKm', round(d.km::numeric, 2),
        'upcomingEvents', (select count(*) from public.venue_events e where e.venue_id = v.id and coalesce(e.ends_at, e.starts_at + interval '6 hours') >= p_now)) as j
      from public.venue_profiles v
      cross join lateral (select public.venue_distance_km(p_lat, p_lng, v.latitude, v.longitude) as km) d
      where not v.hidden and v.latitude is not null
        and v.latitude between p_lat - p_radius_km / 110.574 and p_lat + p_radius_km / 110.574
        and d.km <= p_radius_km
      order by d.km, v.id
      limit greatest(1, least(p_limit, 50))
    ) x
  $fn$;

  -- -------------------------------------------------------------------------
  -- Changes
  -- -------------------------------------------------------------------------

  -- A new venue, owned by the caller (who holds venue staff). {status}:
  -- created (with id) or too-many (they own p_max already).
  create or replace function public.server_venue_profile_create(p_user uuid, p_doc jsonb, p_max integer)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_id uuid;
  begin
    if not exists (select 1 from public.account_roles r where r.user_id = p_user and r.role = 'venue_staff') then
      raise exception 'only venue staff can list a venue' using errcode = '42501';
    end if;
    -- One lock per user, so two creates at once can't both pass the count.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('venue_profile_create:' || p_user::text, 0));
    if (select count(*) from public.venue_profile_owners o where o.user_id = p_user) >= p_max then
      return jsonb_build_object('status', 'too-many');
    end if;
    insert into public.venue_profiles (name, address_line, city, city_key, region, postal_code, country, latitude, longitude,
                                       timezone, hours, tables, photos, phone, email, website, about)
    values (p_doc ->> 'name', p_doc ->> 'addressLine', p_doc ->> 'city', p_doc ->> 'cityKey', p_doc ->> 'region',
            p_doc ->> 'postalCode', p_doc ->> 'country', (p_doc ->> 'latitude')::double precision,
            (p_doc ->> 'longitude')::double precision, p_doc ->> 'timezone', p_doc -> 'hours', p_doc -> 'tables',
            p_doc -> 'photos', p_doc ->> 'phone', p_doc ->> 'email', p_doc ->> 'website', p_doc ->> 'about')
    returning id into v_id;
    insert into public.venue_profile_owners (venue_id, user_id) values (v_id, p_user);
    return jsonb_build_object('status', 'created', 'id', v_id);
  end
  $fn$;

  -- Replaces a venue's profile. False: no such venue.
  create or replace function public.server_venue_profile_update(p_user uuid, p_venue uuid, p_doc jsonb)
  returns boolean
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    perform 1 from public.venue_profiles v where v.id = p_venue for update;
    if not found then
      return false;
    end if;
    if not public.venue_may_change(p_user, p_venue) then
      raise exception 'only the venue''s owner or an admin can change it' using errcode = '42501';
    end if;
    update public.venue_profiles set
      name = p_doc ->> 'name', address_line = p_doc ->> 'addressLine', city = p_doc ->> 'city', city_key = p_doc ->> 'cityKey',
      region = p_doc ->> 'region', postal_code = p_doc ->> 'postalCode', country = p_doc ->> 'country',
      latitude = (p_doc ->> 'latitude')::double precision, longitude = (p_doc ->> 'longitude')::double precision,
      timezone = p_doc ->> 'timezone', hours = p_doc -> 'hours', tables = p_doc -> 'tables', photos = p_doc -> 'photos',
      phone = p_doc ->> 'phone', email = p_doc ->> 'email', website = p_doc ->> 'website', about = p_doc ->> 'about',
      updated_at = now()
    where id = p_venue;
    return true;
  end
  $fn$;

  -- Hides a venue from the finder and its public page, or lists it again. False: no such venue.
  create or replace function public.server_venue_profile_set_hidden(p_user uuid, p_venue uuid, p_hidden boolean)
  returns boolean
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    perform 1 from public.venue_profiles v where v.id = p_venue for update;
    if not found then
      return false;
    end if;
    if not public.venue_may_change(p_user, p_venue) then
      raise exception 'only the venue''s owner or an admin can hide it' using errcode = '42501';
    end if;
    update public.venue_profiles set hidden = p_hidden, updated_at = now() where id = p_venue;
    return true;
  end
  $fn$;

  -- Deletes a venue with its owners and events. False: no such venue.
  create or replace function public.server_venue_profile_delete(p_user uuid, p_venue uuid)
  returns boolean
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    perform 1 from public.venue_profiles v where v.id = p_venue for update;
    if not found then
      return false;
    end if;
    if not public.venue_may_change(p_user, p_venue) then
      raise exception 'only the venue''s owner or an admin can delete it' using errcode = '42501';
    end if;
    delete from public.venue_profiles where id = p_venue;
    return true;
  end
  $fn$;

  -- Posts an event. {status}: added (with id), no-venue, or too-many (p_max
  -- upcoming already). Old events past p_now are cleared from this venue first.
  create or replace function public.server_venue_event_add(p_user uuid, p_venue uuid, p_doc jsonb, p_now timestamptz, p_max integer)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_id uuid;
  begin
    perform 1 from public.venue_profiles v where v.id = p_venue for update;
    if not found then
      return jsonb_build_object('status', 'no-venue');
    end if;
    if not public.venue_may_change(p_user, p_venue) then
      raise exception 'only the venue''s owner or an admin can post its events' using errcode = '42501';
    end if;
    delete from public.venue_events e
     where e.venue_id = p_venue and coalesce(e.ends_at, e.starts_at + interval '6 hours') < p_now - interval '30 days';
    if (select count(*) from public.venue_events e where e.venue_id = p_venue and coalesce(e.ends_at, e.starts_at + interval '6 hours') >= p_now) >= p_max then
      return jsonb_build_object('status', 'too-many');
    end if;
    insert into public.venue_events (venue_id, title, starts_at, ends_at, event_id, note, created_by)
    values (p_venue, p_doc ->> 'title', (p_doc ->> 'startsAt')::timestamptz, (p_doc ->> 'endsAt')::timestamptz,
            p_doc ->> 'eventId', coalesce(p_doc ->> 'note', ''), p_user)
    returning id into v_id;
    return jsonb_build_object('status', 'added', 'id', v_id);
  end
  $fn$;

  -- Removes one of a venue's events. False: no such venue or event.
  create or replace function public.server_venue_event_delete(p_user uuid, p_venue uuid, p_event uuid)
  returns boolean
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    perform 1 from public.venue_profiles v where v.id = p_venue for update;
    if not found then
      return false;
    end if;
    if not public.venue_may_change(p_user, p_venue) then
      raise exception 'only the venue''s owner or an admin can remove its events' using errcode = '42501';
    end if;
    delete from public.venue_events e where e.id = p_event and e.venue_id = p_venue;
    return found;
  end
  $fn$;

  -- -------------------------------------------------------------------------
  -- Who may run them: runout_server only. One revoke per function, by name:
  -- Supabase's default privileges grant anon and authenticated execute on a
  -- new function directly, so revoking from public alone would not do.
  -- -------------------------------------------------------------------------

  revoke all on function public.venue_distance_km(double precision, double precision, double precision, double precision) from public, anon, authenticated, runout_server;
  revoke all on function public.venue_may_change(uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.venue_profile_json(public.venue_profiles) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_profile_get(uuid, timestamptz) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_profiles_owned(uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_find_city(text, timestamptz, integer) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_find_near(double precision, double precision, double precision, timestamptz, integer) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_profile_create(uuid, jsonb, integer) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_profile_update(uuid, uuid, jsonb) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_profile_set_hidden(uuid, uuid, boolean) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_profile_delete(uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_event_add(uuid, uuid, jsonb, timestamptz, integer) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_event_delete(uuid, uuid, uuid) from public, anon, authenticated, runout_server;

  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.venue_distance_km(double precision, double precision, double precision, double precision) from service_role';
    execute 'revoke all on function public.venue_may_change(uuid, uuid) from service_role';
    execute 'revoke all on function public.venue_profile_json(public.venue_profiles) from service_role';
    execute 'revoke all on function public.server_venue_profile_get(uuid, timestamptz) from service_role';
    execute 'revoke all on function public.server_venue_profiles_owned(uuid) from service_role';
    execute 'revoke all on function public.server_venue_find_city(text, timestamptz, integer) from service_role';
    execute 'revoke all on function public.server_venue_find_near(double precision, double precision, double precision, timestamptz, integer) from service_role';
    execute 'revoke all on function public.server_venue_profile_create(uuid, jsonb, integer) from service_role';
    execute 'revoke all on function public.server_venue_profile_update(uuid, uuid, jsonb) from service_role';
    execute 'revoke all on function public.server_venue_profile_set_hidden(uuid, uuid, boolean) from service_role';
    execute 'revoke all on function public.server_venue_profile_delete(uuid, uuid) from service_role';
    execute 'revoke all on function public.server_venue_event_add(uuid, uuid, jsonb, timestamptz, integer) from service_role';
    execute 'revoke all on function public.server_venue_event_delete(uuid, uuid, uuid) from service_role';
  end if;

  grant execute on function public.server_venue_profile_get(uuid, timestamptz) to runout_server;
  grant execute on function public.server_venue_profiles_owned(uuid) to runout_server;
  grant execute on function public.server_venue_find_city(text, timestamptz, integer) to runout_server;
  grant execute on function public.server_venue_find_near(double precision, double precision, double precision, timestamptz, integer) to runout_server;
  grant execute on function public.server_venue_profile_create(uuid, jsonb, integer) to runout_server;
  grant execute on function public.server_venue_profile_update(uuid, uuid, jsonb) to runout_server;
  grant execute on function public.server_venue_profile_set_hidden(uuid, uuid, boolean) to runout_server;
  grant execute on function public.server_venue_profile_delete(uuid, uuid) to runout_server;
  grant execute on function public.server_venue_event_add(uuid, uuid, jsonb, timestamptz, integer) to runout_server;
  grant execute on function public.server_venue_event_delete(uuid, uuid, uuid) to runout_server;
end
$migration$;
