-- Runout v6: table sessions and bar tabs.
-- Run 0001 to 0005 first, then this. Safe to run more than once.
--
-- One table, venue.sessions. A row with a table is table time; a row with no
-- table is a tab (food and drink with no table). A row is open until ended_at
-- is set. A table is in use when it has an open session, and the unique index
-- below allows only one.
--
-- Ported from Chalk's sessions and its start session, end session and start
-- tab actions, with these changes:
--   - The price is snapshotted from the rate when the session starts and never
--     read from the rate again, as in Chalk. Here the database does it, so no
--     caller can pass its own price, and the price columns never change after.
--   - Starting locks the table's row, so two staff tapping the same table at
--     once cannot both open a session (Chalk had no guard). The unique index
--     is the backstop if anything gets past the lock.
--   - The start and end times come from the database's clock, not the device.
--   - Money is whole cents plus a currency code. The currency is the rate's,
--     which is always the venue's (0005), and a tab takes the venue's. The
--     venue's currency can't change while a session or tab is open.
--   - Nothing is deleted: a session is a record of money owed. Ending is the
--     only change, besides renaming. A table with sessions on record can be
--     set inactive but not deleted.
--
-- The app calls start_session, start_tab and end_session. They run as the
-- caller (security invoker), so the policies below decide who can. The rules
-- themselves live in the triggers, so an insert or update made any other way
-- follows them too. The insert trigger runs as its owner only because a
-- staff member has no right to lock a table's row; it checks their role at the
-- table's venue itself before doing anything.
--
-- Who can do what: any staff of the venue (owner, manager or staff) can see
-- its sessions, start one, rename one and end one.

create table if not exists venue.sessions (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venue.venues (id) on delete cascade,
  -- Null for a tab.
  table_id uuid references venue.tables (id),
  -- The rate it started on. Null for a tab, or once that rate is deleted: the
  -- price below is kept either way.
  rate_id uuid references venue.rates (id) on delete set null,
  -- Copied from the rate at the start. Null for a tab.
  hourly_cents integer check (hourly_cents >= 0),
  peak_hourly_cents integer check (peak_hourly_cents >= 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  -- The player's name on table time (optional), or the tab's name.
  label text check (length(label) between 1 and 60),
  opened_by uuid references auth.users (id) on delete set null,
  started_at timestamptz not null default now(),
  -- Null while the session is open.
  ended_at timestamptz,
  closed_by uuid references auth.users (id) on delete set null,
  -- walk_in, or match when a tournament match put players on the table. The
  -- event and match are set only by the tournament link (P3-12).
  source text not null default 'walk_in' check (source in ('walk_in', 'match')),
  event_id text references public.tournaments (id) on delete set null,
  match_id text,
  check (table_id is not null or (rate_id is null and hourly_cents is null and peak_hourly_cents is null and label is not null)),
  check (table_id is null or hourly_cents is not null),
  check (ended_at is null or ended_at >= started_at),
  check (closed_by is null or ended_at is not null),
  check (match_id is null or event_id is not null)
);

-- One open session per table.
create unique index if not exists sessions_one_open_per_table on venue.sessions (table_id)
  where ended_at is null and table_id is not null;
create index if not exists sessions_venue_started on venue.sessions (venue_id, started_at);
create index if not exists sessions_table_id on venue.sessions (table_id);
create index if not exists sessions_rate_id on venue.sessions (rate_id);

-- ---------------------------------------------------------------------------
-- Rules
-- ---------------------------------------------------------------------------

-- Before a session is added: checks the caller, the table and the rate, locks
-- the table, and fills in the venue, the price, who opened it and when.
create or replace function venue.open_session()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_table venue.tables;
  v_rate venue.rates;
begin
  new.label := nullif(btrim(new.label), '');
  if length(new.label) > 60 then
    raise exception 'A name can be at most 60 characters.';
  end if;
  new.opened_by := auth.uid();
  new.started_at := now();
  new.ended_at := null;
  new.closed_by := null;

  if new.table_id is null then
    if new.rate_id is not null then
      raise exception 'A tab has no table, so it takes no rate.';
    end if;
    if not venue.has_role(new.venue_id, array['owner', 'manager', 'staff']) then
      raise exception 'You are not on this venue''s staff.';
    end if;
    if new.label is null then
      raise exception 'Give the tab a name.';
    end if;
    select v.currency into new.currency from venue.venues v where v.id = new.venue_id;
    new.hourly_cents := null;
    new.peak_hourly_cents := null;
    return new;
  end if;

  -- Locked until the session is saved, so a second start on this table waits
  -- here and then sees the first one.
  select * into v_table from venue.tables t where t.id = new.table_id for update;
  if not found or not venue.has_role(v_table.venue_id, array['owner', 'manager', 'staff'])
     or (new.venue_id is not null and new.venue_id <> v_table.venue_id) then
    raise exception 'That table was not found.';
  end if;
  new.venue_id := v_table.venue_id;
  if v_table.status = 'inactive' then
    raise exception 'Table % is inactive. Make it available before starting a session.', v_table.number;
  end if;
  if v_table.status = 'maintenance' then
    raise exception 'Table % is under maintenance. Make it available before starting a session.', v_table.number;
  end if;
  if exists (select 1 from venue.sessions s where s.table_id = new.table_id and s.ended_at is null) then
    raise exception 'Table % already has a session running. End it before starting a new one.', v_table.number;
  end if;

  if new.rate_id is null then
    raise exception 'Pick a rate for table %.', v_table.number;
  end if;
  select * into v_rate from venue.rates r where r.id = new.rate_id and r.venue_id = v_table.venue_id;
  if not found then
    raise exception 'That rate was not found. Pick one of this venue''s rates.';
  end if;
  if not v_rate.active then
    raise exception 'The rate "%" is turned off. Pick another rate.', v_rate.label;
  end if;
  new.hourly_cents := v_rate.hourly_cents;
  new.peak_hourly_cents := v_rate.peak_hourly_cents;
  new.currency := v_rate.currency;
  return new;
end;
$$;

drop trigger if exists open_session on venue.sessions;
create trigger open_session
  before insert on venue.sessions
  for each row execute function venue.open_session();

-- Before a session changes: an ended session stays as it ended, the price,
-- table and start never change, and ending stamps the database's clock and
-- who ended it, whatever time the caller sent.
create or replace function venue.change_session()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.venue_id, new.table_id, new.hourly_cents, new.peak_hourly_cents, new.currency, new.started_at)
     is distinct from (old.venue_id, old.table_id, old.hourly_cents, old.peak_hourly_cents, old.currency, old.started_at)
     or (new.rate_id is distinct from old.rate_id and new.rate_id is not null) then
    raise exception 'A session''s table, price and start time cannot change.';
  end if;
  if old.ended_at is not null
     and (new.ended_at is distinct from old.ended_at or new.label is distinct from old.label) then
    if old.table_id is null then
      raise exception 'This tab is already closed.';
    end if;
    raise exception 'This session has already ended.';
  end if;
  if old.ended_at is null then
    new.label := nullif(btrim(new.label), '');
    if length(new.label) > 60 then
      raise exception 'A name can be at most 60 characters.';
    end if;
    if old.table_id is null and new.label is null then
      raise exception 'A tab needs a name.';
    end if;
    if new.ended_at is not null then
      new.ended_at := now();
      new.closed_by := auth.uid();
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists change_session on venue.sessions;
create trigger change_session
  before update on venue.sessions
  for each row execute function venue.change_session();

-- Any update that names ended_at or label on an ended session is refused, even
-- one that would write the same values: now() doesn't move inside a
-- transaction, so a second end there would otherwise go through silently. It
-- fires only for updates that name those columns, so deleting a rate, event or
-- user can still clear its link on an ended session.
create or replace function venue.keep_ended_session()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.table_id is null then
    raise exception 'This tab is already closed.';
  end if;
  raise exception 'This session has already ended.';
end;
$$;

drop trigger if exists keep_ended_session on venue.sessions;
create trigger keep_ended_session
  before update of ended_at, label on venue.sessions
  for each row when (old.ended_at is not null)
  execute function venue.keep_ended_session();

-- A table with sessions on record keeps them: it can be set inactive, not
-- deleted. Deleting the whole venue still takes its tables and sessions.
create or replace function venue.keep_table_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from venue.sessions s where s.table_id = old.id) then
    return old;
  end if;
  perform 1 from venue.venues v where v.id = old.venue_id;
  if not found then
    delete from venue.sessions s where s.table_id = old.id;
    return old;
  end if;
  raise exception 'Table % has sessions on record. Set it to inactive instead of deleting it.', old.number;
end;
$$;

drop trigger if exists keep_table_history on venue.tables;
create trigger keep_table_history
  before delete on venue.tables
  for each row execute function venue.keep_table_history();

-- A venue's currency stays put while it has a session or tab open, since each
-- open one is billed in the currency it started in. 0005's check_venue already
-- refuses while the venue has rates; this covers open sessions whose rate was
-- deleted, and open tabs, which have no rate.
create or replace function venue.keep_open_currency()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from venue.sessions s where s.venue_id = new.id and s.ended_at is null) then
    raise exception 'This venue has sessions or tabs open in %. End them before changing its currency.', old.currency;
  end if;
  return new;
end;
$$;

drop trigger if exists keep_open_currency on venue.venues;
create trigger keep_open_currency
  before update of currency on venue.venues
  for each row when (new.currency is distinct from old.currency)
  execute function venue.keep_open_currency();

-- ---------------------------------------------------------------------------
-- What the app calls
-- ---------------------------------------------------------------------------

-- Starts table time on this table at this rate, with an optional player name.
-- Returns the session's id.
create or replace function venue.start_session(table_id uuid, rate_id uuid, label text default null)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into venue.sessions (table_id, rate_id, label)
  values (start_session.table_id, start_session.rate_id, start_session.label)
  returning id into v_id;
  return v_id;
exception
  when unique_violation then
    raise exception 'That table already has a session running. End it before starting a new one.';
end;
$$;

-- Opens a tab with this name at the venue. Returns the tab's id.
create or replace function venue.start_tab(venue_id uuid, label text)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into venue.sessions (venue_id, label)
  values (start_tab.venue_id, start_tab.label)
  returning id into v_id;
  return v_id;
end;
$$;

-- Ends a session or closes a tab, now. Returns the ended row, with the price
-- it started at, for the bill.
create or replace function venue.end_session(session_id uuid)
returns venue.sessions
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_row venue.sessions;
begin
  -- Locked first, so a second end waits for the first and then sees it ended.
  -- Checking here rather than trusting the update: now() is the same for every
  -- statement in a transaction, so a second end could set the same time again.
  select * into v_row from venue.sessions s where s.id = end_session.session_id for update;
  if not found then
    raise exception 'That session was not found.';
  end if;
  if v_row.ended_at is not null then
    if v_row.table_id is null then
      raise exception 'This tab is already closed.';
    end if;
    raise exception 'This session has already ended.';
  end if;
  update venue.sessions s set ended_at = now()
   where s.id = end_session.session_id
  returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table venue.sessions enable row level security;

drop policy if exists sessions_read on venue.sessions;
create policy sessions_read on venue.sessions for select to authenticated
  using (venue.has_role(venue_id, array['owner', 'manager', 'staff']));
drop policy if exists sessions_start on venue.sessions;
create policy sessions_start on venue.sessions for insert to authenticated
  with check (venue.has_role(venue_id, array['owner', 'manager', 'staff']));
drop policy if exists sessions_change on venue.sessions;
create policy sessions_change on venue.sessions for update to authenticated
  using (venue.has_role(venue_id, array['owner', 'manager', 'staff']))
  with check (venue.has_role(venue_id, array['owner', 'manager', 'staff']));

-- ---------------------------------------------------------------------------
-- Grants. Taken back first, by name, then authenticated gets only the columns
-- a start, a rename and an end need: the triggers fill in the rest.
-- ---------------------------------------------------------------------------

revoke all on venue.sessions from public, anon, authenticated;

grant select on venue.sessions to authenticated;
grant insert (venue_id, table_id, rate_id, label) on venue.sessions to authenticated;
grant update (label, ended_at) on venue.sessions to authenticated;

revoke all on function venue.open_session() from public, anon, authenticated;
revoke all on function venue.change_session() from public, anon, authenticated;
revoke all on function venue.keep_ended_session() from public, anon, authenticated;
revoke all on function venue.keep_table_history() from public, anon, authenticated;
revoke all on function venue.keep_open_currency() from public, anon, authenticated;
revoke all on function venue.start_session(uuid, uuid, text) from public, anon, authenticated;
revoke all on function venue.start_tab(uuid, text) from public, anon, authenticated;
revoke all on function venue.end_session(uuid) from public, anon, authenticated;

grant execute on function venue.start_session(uuid, uuid, text) to authenticated;
grant execute on function venue.start_tab(uuid, text) to authenticated;
grant execute on function venue.end_session(uuid) to authenticated;
