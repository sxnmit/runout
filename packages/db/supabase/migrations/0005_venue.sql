-- Runout v5: venues, their staff, invites, tables and rates.
-- Run 0001 to 0004 first, then this. Safe to run more than once.
--
-- Ported from Chalk's venues, venue_members, venue_invites, tables and rates,
-- with these changes:
--   - Everything lives in its own schema, venue, not public. Nothing here is
--     for anon: a venue is only seen by people signed in as its staff.
--   - Row level security is on for every table from the start. Each policy
--     asks venue.my_role / venue.has_role, which read venue.staff as the
--     function's owner. No policy on staff reads staff through RLS, which is
--     what made Chalk's policies recurse.
--   - Money is whole cents plus a currency code (2050 and CAD for $20.50),
--     never numeric dollars. A rate's currency is always its venue's, and is
--     filled from the venue when left out.
--   - A table's status is available, inactive or maintenance. Whether it is in
--     use comes from an open session (0006), so it is not stored twice.
--   - Invites keep a hash of the token, never the token, and no email: nothing
--     here sends mail. The token is shown once, to the owner who made it.
--   - No users table, subscriptions or custom access token hook: staff point at
--     auth.users, and roles are looked up per venue when a policy runs.
--
-- Who can do what (through the app's signed-in role, authenticated):
--   any staff     read their venue, its staff, tables and rates
--   manager       also change the venue's settings, tables and rates
--   owner         also change roles, remove staff, make and cancel invites,
--                 and delete the venue
-- A venue always keeps at least one owner.

create schema if not exists venue;

revoke all on schema venue from public, anon;
grant usage on schema venue to authenticated;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists venue.venues (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 80),
  -- An IANA name like America/Toronto, checked against the database's list
  -- by venue.check_venue below.
  timezone text not null,
  currency text not null default 'CAD' check (currency ~ '^[A-Z]{3}$'),
  -- Basis points: 1300 is 13%.
  tax_rate_bp integer not null default 0 check (tax_rate_bp between 0 and 10000),
  -- The hour a business day ends, in the venue's time zone: with 3, a game at
  -- 1am counts toward the day before.
  day_cutoff_hour integer not null default 3 check (day_cutoff_hour between 0 and 23),
  -- ISO weekdays, 1 Monday to 7 Sunday.
  peak_days integer[] not null default '{}' check (peak_days <@ array[1, 2, 3, 4, 5, 6, 7]),
  -- Peak runs from the start hour up to the end hour. An end before the start
  -- runs past midnight (20 to 2 is 8pm to 2am). Both set or neither.
  peak_start_hour integer check (peak_start_hour between 0 and 23),
  peak_end_hour integer check (peak_end_hour between 0 and 23),
  created_at timestamptz not null default now(),
  check ((peak_start_hour is null) = (peak_end_hour is null)),
  check (peak_start_hour <> peak_end_hour),
  -- So a rate can point at its venue and currency together (rates below).
  unique (id, currency)
);

create table if not exists venue.staff (
  venue_id uuid not null references venue.venues (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'manager', 'staff')),
  created_at timestamptz not null default now(),
  primary key (venue_id, user_id)
);
create index if not exists staff_user_id on venue.staff (user_id);

create table if not exists venue.invites (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venue.venues (id) on delete cascade,
  role text not null check (role in ('owner', 'manager', 'staff')),
  -- sha256 of the token, in hex. The token itself is never stored.
  token_hash text not null unique,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id) on delete set null,
  check (accepted_by is null or accepted_at is not null)
);
create index if not exists invites_venue_id on venue.invites (venue_id);

create table if not exists venue.tables (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venue.venues (id) on delete cascade,
  -- The number on the table, which a tournament calls ("table 4").
  number integer not null check (number between 1 and 999),
  name text check (length(name) <= 40),
  size text not null default '9ft' check (size in ('9ft', '8ft', '7ft', 'bar_box')),
  status text not null default 'available' check (status in ('available', 'inactive', 'maintenance')),
  created_at timestamptz not null default now(),
  unique (venue_id, number)
);

create table if not exists venue.rates (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null,
  label text not null check (length(btrim(label)) between 1 and 40),
  hourly_cents integer not null check (hourly_cents >= 0),
  -- Null when this rate has no peak price.
  peak_hourly_cents integer check (peak_hourly_cents >= 0),
  -- Always the venue's currency. Left out, venue.fill_rate_currency fills it
  -- from the venue; the key below refuses any other.
  currency text not null,
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  foreign key (venue_id, currency) references venue.venues (id, currency) on delete cascade
);
create index if not exists rates_venue_id on venue.rates (venue_id, currency);
-- Earlier runs of this script gave currency a CAD default, which would fill
-- it before the trigger below could take the venue's.
alter table venue.rates alter column currency drop default;

-- ---------------------------------------------------------------------------
-- Roles. Every policy below goes through these two. They read staff as the
-- function's owner, so a policy on staff never reads staff through RLS.
-- ---------------------------------------------------------------------------

-- The signed-in user's role at the venue, or null when they are not staff there.
create or replace function venue.my_role(venue_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select s.role from venue.staff s
   where s.venue_id = my_role.venue_id and s.user_id = auth.uid()
$$;

-- Whether the signed-in user has one of these roles at the venue.
create or replace function venue.has_role(venue_id uuid, roles text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(venue.my_role(has_role.venue_id) = any (has_role.roles), false)
$$;

-- ---------------------------------------------------------------------------
-- Checks that need more than a column constraint
-- ---------------------------------------------------------------------------

create or replace function venue.check_venue()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then
    raise exception 'Unknown time zone "%". Use a name like America/Toronto.', new.timezone;
  end if;
  if tg_op = 'UPDATE' and new.currency <> old.currency
     and exists (select 1 from venue.rates r where r.venue_id = new.id) then
    raise exception 'This venue has rates in %. Remove them before changing its currency, then add them again in %.', old.currency, new.currency;
  end if;
  return new;
end;
$$;

drop trigger if exists check_venue on venue.venues;
create trigger check_venue
  before insert or update on venue.venues
  for each row execute function venue.check_venue();

-- A rate takes its venue's currency when none is given, and one that doesn't
-- match gets a plain message rather than the foreign key's. It reads the venue
-- as the caller, so someone who isn't staff there learns nothing from it; the
-- policies and the key still refuse their row.
create or replace function venue.fill_rate_currency()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_currency text;
begin
  select v.currency into v_currency from venue.venues v where v.id = new.venue_id;
  if not found then
    return new;
  end if;
  if new.currency is null then
    new.currency := v_currency;
  elsif new.currency <> v_currency then
    raise exception 'This venue charges in %, so its rates must be in % too, not %.', v_currency, v_currency, new.currency;
  end if;
  return new;
end;
$$;

drop trigger if exists fill_rate_currency on venue.rates;
create trigger fill_rate_currency
  before insert or update of venue_id, currency on venue.rates
  for each row execute function venue.fill_rate_currency();

-- A venue always keeps at least one owner. The venue row is locked first, so
-- two owners stepping down at once cannot both pass the check. Deleting the
-- venue itself removes its staff, owners included.
create or replace function venue.keep_an_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.role <> 'owner' or (tg_op = 'UPDATE' and new.role = 'owner') then
    return null;
  end if;
  perform 1 from venue.venues v where v.id = old.venue_id for update;
  if not found then
    return null;
  end if;
  if not exists (select 1 from venue.staff s where s.venue_id = old.venue_id and s.role = 'owner') then
    raise exception 'A venue needs at least one owner. Make someone else an owner first.';
  end if;
  return null;
end;
$$;

drop trigger if exists keep_an_owner on venue.staff;
create trigger keep_an_owner
  after update or delete on venue.staff
  for each row execute function venue.keep_an_owner();

-- ---------------------------------------------------------------------------
-- What the app calls
-- ---------------------------------------------------------------------------

-- Makes a venue and the caller its owner, together. Returns the venue's id.
create or replace function venue.create_venue(name text, timezone text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_id uuid;
begin
  if v_user is null then
    raise exception 'Sign in to create a venue.';
  end if;
  insert into venue.venues (name, timezone)
  values (btrim(create_venue.name), create_venue.timezone)
  returning id into v_id;
  insert into venue.staff (venue_id, user_id, role) values (v_id, v_user, 'owner');
  return v_id;
end;
$$;

-- An invite to join the venue with this role, for an owner only. Returns the
-- token, once: only its hash is kept. It works once, within 7 days.
create or replace function venue.create_invite(venue_id uuid, role text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not venue.has_role(create_invite.venue_id, array['owner']) then
    raise exception 'Only an owner of this venue can invite people.';
  end if;
  if create_invite.role is null or create_invite.role not in ('owner', 'manager', 'staff') then
    raise exception 'An invite is for an owner, a manager or staff.';
  end if;
  insert into venue.invites (venue_id, role, token_hash, created_by)
  values (create_invite.venue_id, create_invite.role, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), auth.uid());
  return v_token;
end;
$$;

-- Joins the venue with the invite's role and uses the invite up. Returns the
-- venue's id.
create or replace function venue.accept_invite(token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_invite venue.invites;
begin
  if v_user is null then
    raise exception 'Sign in to accept an invite.';
  end if;
  select * into v_invite from venue.invites i
   where i.token_hash = encode(sha256(convert_to(coalesce(accept_invite.token, ''), 'UTF8')), 'hex')
   for update;
  if not found then
    raise exception 'This invite link is not valid. Ask the venue for a new one.';
  end if;
  if v_invite.accepted_at is not null then
    raise exception 'This invite has already been used. Ask the venue for a new one.';
  end if;
  if v_invite.expires_at <= now() then
    raise exception 'This invite has expired. Ask the venue for a new one.';
  end if;
  if exists (select 1 from venue.staff s where s.venue_id = v_invite.venue_id and s.user_id = v_user) then
    raise exception 'You are already on this venue''s staff.';
  end if;
  insert into venue.staff (venue_id, user_id, role) values (v_invite.venue_id, v_user, v_invite.role);
  update venue.invites set accepted_at = now(), accepted_by = v_user where id = v_invite.id;
  return v_invite.venue_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table venue.venues enable row level security;
alter table venue.staff enable row level security;
alter table venue.invites enable row level security;
alter table venue.tables enable row level security;
alter table venue.rates enable row level security;

drop policy if exists venues_read on venue.venues;
create policy venues_read on venue.venues for select to authenticated
  using (venue.has_role(id, array['owner', 'manager', 'staff']));
drop policy if exists venues_change on venue.venues;
create policy venues_change on venue.venues for update to authenticated
  using (venue.has_role(id, array['owner', 'manager']))
  with check (venue.has_role(id, array['owner', 'manager']));
drop policy if exists venues_delete on venue.venues;
create policy venues_delete on venue.venues for delete to authenticated
  using (venue.has_role(id, array['owner']));

drop policy if exists staff_read on venue.staff;
create policy staff_read on venue.staff for select to authenticated
  using (venue.has_role(venue_id, array['owner', 'manager', 'staff']));
drop policy if exists staff_change on venue.staff;
create policy staff_change on venue.staff for update to authenticated
  using (venue.has_role(venue_id, array['owner']))
  with check (venue.has_role(venue_id, array['owner']));
drop policy if exists staff_delete on venue.staff;
create policy staff_delete on venue.staff for delete to authenticated
  using (venue.has_role(venue_id, array['owner']));

drop policy if exists invites_read on venue.invites;
create policy invites_read on venue.invites for select to authenticated
  using (venue.has_role(venue_id, array['owner']));
drop policy if exists invites_delete on venue.invites;
create policy invites_delete on venue.invites for delete to authenticated
  using (venue.has_role(venue_id, array['owner']));

drop policy if exists tables_read on venue.tables;
create policy tables_read on venue.tables for select to authenticated
  using (venue.has_role(venue_id, array['owner', 'manager', 'staff']));
drop policy if exists tables_add on venue.tables;
create policy tables_add on venue.tables for insert to authenticated
  with check (venue.has_role(venue_id, array['owner', 'manager']));
drop policy if exists tables_change on venue.tables;
create policy tables_change on venue.tables for update to authenticated
  using (venue.has_role(venue_id, array['owner', 'manager']))
  with check (venue.has_role(venue_id, array['owner', 'manager']));
drop policy if exists tables_delete on venue.tables;
create policy tables_delete on venue.tables for delete to authenticated
  using (venue.has_role(venue_id, array['owner', 'manager']));

drop policy if exists rates_read on venue.rates;
create policy rates_read on venue.rates for select to authenticated
  using (venue.has_role(venue_id, array['owner', 'manager', 'staff']));
drop policy if exists rates_add on venue.rates;
create policy rates_add on venue.rates for insert to authenticated
  with check (venue.has_role(venue_id, array['owner', 'manager']));
drop policy if exists rates_change on venue.rates;
create policy rates_change on venue.rates for update to authenticated
  using (venue.has_role(venue_id, array['owner', 'manager']))
  with check (venue.has_role(venue_id, array['owner', 'manager']));
drop policy if exists rates_delete on venue.rates;
create policy rates_delete on venue.rates for delete to authenticated
  using (venue.has_role(venue_id, array['owner', 'manager']));

-- ---------------------------------------------------------------------------
-- Grants. Everything is taken back first, by name, in case a default grant
-- handed it out, then authenticated gets what the policies above filter.
-- New venues, staff and invites come only through the functions above.
-- ---------------------------------------------------------------------------

revoke all on venue.venues, venue.staff, venue.invites, venue.tables, venue.rates from public, anon, authenticated;

grant select, delete on venue.venues to authenticated;
grant update (name, timezone, currency, tax_rate_bp, day_cutoff_hour, peak_days, peak_start_hour, peak_end_hour)
  on venue.venues to authenticated;
grant select, delete on venue.staff to authenticated;
grant update (role) on venue.staff to authenticated;
grant select, delete on venue.invites to authenticated;
grant select, insert, update, delete on venue.tables to authenticated;
grant select, insert, update, delete on venue.rates to authenticated;

revoke all on function venue.my_role(uuid) from public, anon, authenticated;
revoke all on function venue.has_role(uuid, text[]) from public, anon, authenticated;
revoke all on function venue.check_venue() from public, anon, authenticated;
revoke all on function venue.keep_an_owner() from public, anon, authenticated;
revoke all on function venue.fill_rate_currency() from public, anon, authenticated;
revoke all on function venue.create_venue(text, text) from public, anon, authenticated;
revoke all on function venue.create_invite(uuid, text) from public, anon, authenticated;
revoke all on function venue.accept_invite(text) from public, anon, authenticated;

grant execute on function venue.my_role(uuid) to authenticated;
grant execute on function venue.has_role(uuid, text[]) to authenticated;
grant execute on function venue.create_venue(text, text) to authenticated;
grant execute on function venue.create_invite(uuid, text) to authenticated;
grant execute on function venue.accept_invite(text) to authenticated;
