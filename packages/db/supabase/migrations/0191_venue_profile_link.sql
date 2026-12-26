-- Venue finder, part 2 (#344): link a hall's public profile (0190's
-- venue_profiles) to the venue account that runs the room (0005's
-- venue.venues), which owns the membership plans (0180). With the link a
-- hall's page can show that hall's plans. 0190 left this for later.
--
--   venue_profiles.venue_id   the venue account behind this hall, or null
--                             (most halls today). One venue account backs at
--                             most one hall page. Deleting the venue account
--                             clears the link; deleting the hall page leaves
--                             the venue account alone.
--
-- Who may set it: the hall page's owner (0190's venue_may_change: an owner
-- with the venue staff role, or an admin) who is ALSO an owner or manager of
-- that venue account (the same people who make its plans, 0180). Clearing it
-- needs only the first. The server checks both first
-- (packages/api/src/server/venue-finder.ts); server_venue_profile_link
-- checks again under locks, so a staff change at the same moment can't slip
-- through:
--   1. the hall page's row, for update (one link change per hall at a time)
--   2. a transaction lock on the venue account's id (one hall per venue
--      account at a time, so two halls can't both take it)
--   3. the venue account's row, for share: waits for a staff change that
--      holds it (0017's server_venue_lock and keep_an_owner lock it), then
--      the role is read in a new statement, as it is after that change.
-- A unique index backs rule 2.
--
-- Row level security stays on with no policy and anon and authenticated
-- hold nothing on the table (0190), so the Data API can't set the column;
-- the server's login reaches it only through the function below.
--
-- Adds only: no existing row changes (every hall starts unlinked). Safe to
-- run more than once. Depends on 0005, 0017, 0100, 0180 and 0190.
--
-- To take it back (nothing else reads the column):
--   drop function if exists public.server_venue_profile_link(uuid, uuid, uuid);
--   then re-run 0190's create or replace of public.venue_profile_json (it
--   names the column, so run it before the drop below);
--   drop index if exists public.venue_profiles_venue;
--   alter table public.venue_profiles drop column if exists venue_id;

do $migration$
begin
  alter table public.venue_profiles add column if not exists venue_id uuid references venue.venues (id) on delete set null;
  create unique index if not exists venue_profiles_venue on public.venue_profiles (venue_id) where venue_id is not null;

  -- What the public sees of a profile (no owners), now with the venue
  -- account it links to: plans are public by venue account (0180), so the
  -- id gives nothing away.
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
      'hidden', v.hidden, 'createdAt', v.created_at, 'updatedAt', v.updated_at,
      'venueId', v.venue_id)
  $fn$;

  -- Links a hall page to a venue account (p_venue) or clears the link
  -- (p_venue null). {status}: linked, unlinked, no-profile, no-venue (no
  -- such venue account), not-staff (the caller isn't an owner or manager
  -- there, as seen under the lock) or taken (another hall page has it).
  -- Not the hall page's owner or an admin: 42501, a bug guard (the server
  -- asks first).
  create or replace function public.server_venue_profile_link(p_user uuid, p_profile uuid, p_venue uuid)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    perform 1 from public.venue_profiles v where v.id = p_profile for update;
    if not found then
      return jsonb_build_object('status', 'no-profile');
    end if;
    if not public.venue_may_change(p_user, p_profile) then
      raise exception 'only the venue''s owner or an admin can link it' using errcode = '42501';
    end if;
    if p_venue is null then
      update public.venue_profiles set venue_id = null, updated_at = now() where id = p_profile;
      return jsonb_build_object('status', 'unlinked');
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('venue_profile_link:' || p_venue::text, 0));
    perform 1 from venue.venues w where w.id = p_venue for share;
    if not found then
      return jsonb_build_object('status', 'no-venue');
    end if;
    if not exists (select 1 from venue.staff s where s.venue_id = p_venue and s.user_id = p_user and s.role in ('owner', 'manager')) then
      return jsonb_build_object('status', 'not-staff');
    end if;
    if exists (select 1 from public.venue_profiles v where v.venue_id = p_venue and v.id <> p_profile) then
      return jsonb_build_object('status', 'taken');
    end if;
    update public.venue_profiles set venue_id = p_venue, updated_at = now() where id = p_profile;
    return jsonb_build_object('status', 'linked');
  end
  $fn$;

  revoke all on function public.venue_profile_json(public.venue_profiles) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_profile_link(uuid, uuid, uuid) from public, anon, authenticated, runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.venue_profile_json(public.venue_profiles) from service_role';
    execute 'revoke all on function public.server_venue_profile_link(uuid, uuid, uuid) from service_role';
  end if;
  grant execute on function public.server_venue_profile_link(uuid, uuid, uuid) to runout_server;
end
$migration$;
