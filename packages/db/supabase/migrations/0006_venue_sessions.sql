-- Runout v6: table sessions and bar tabs.
-- Run 0001 to 0005 first, then this. Safe to run more than once.
--
-- One table, venue.sessions, holds two kinds of row:
--   - A tab (no table): the bill. Food, drink and table time are charged to
--     it, and checkout (P3-9, P3-10) pays it. It needs a name.
--   - Table time (a table): one stretch of play on one table, at a price
--     copied from the rate when it started. It always belongs to a tab, in
--     tab_id. Starting table time without a tab opens one for it.
-- A row is open until ended_at is set. A table is in use when it has open
-- table time, and the unique index below allows only one.
--
-- Because the clock and the bill are separate rows:
--   - Ending table time stops the clock and leaves its tab open, so a group
--     that stops playing can keep drinking on the same bill.
--   - Moving players to another table (move_session) ends the table time
--     here and starts it there, on the same tab, in one step.
--   - A walk-up tab can get a table later: start table time on that tab.
--   - Closing a tab ends any table time still running on it.
--
-- Ported from Chalk's sessions and its start session, end session and start
-- tab actions, with these changes:
--   - The price is snapshotted from the rate when table time starts and never
--     read from the rate again, as in Chalk. Here the database does it, so no
--     caller can pass its own price. The venue's time zone and peak hours are
--     snapshotted with it, so changing the peak hours later re-prices
--     nothing, open or ended.
--   - Starting locks the table's row, so two staff tapping the same table at
--     once cannot both open a session (Chalk had no guard). The unique index
--     is the backstop if anything gets past the lock.
--   - The start and end times come from the database's clock, not the device.
--   - Money is whole cents plus a currency code. The currency is the rate's,
--     which is always the venue's (0005), and a tab takes the venue's. The
--     venue's currency can't change while a session or tab is open.
--   - Nothing is deleted: a session is a record of money owed. Ending is the
--     only change, besides renaming. A table with sessions on record can be
--     set inactive but not deleted or moved to another venue, and a table with
--     table time running stays available until it ends.
--
-- The app calls start_session, start_tab, end_session and move_session.
-- The first three run as the caller (security invoker), so the policies below
-- decide who can. The rules themselves live in the triggers, so an insert or
-- update made any other way follows them too. The insert trigger runs as its
-- owner only because a staff member has no right to lock a table's row or to
-- open the tab that new table time goes on; it checks their role at the
-- table's venue before doing either. move_session runs as its owner for the
-- same reason (it locks the new table first) and so it can carry a match's
-- tournament link to the new table; it checks the caller's role first.
--
-- Who can do what: any staff of the venue (owner, manager or staff) can see
-- its sessions and tabs, start, rename, move and end them.
--
-- Lock order. Every function and trigger here takes row locks in this order,
-- and anything added later (checkout in P3-9/#56, voids, the floor screen's
-- actions in #55) must too, or two staff acting at once can deadlock:
--   1. the venue          (for key share: a start or a new tab)
--   2. the table          (for update: a start or a move onto it)
--   3. the rate           (for key share: a start or a move on it)
--   4. the tab            (for share to add table time to it; for no key
--                          update to close or rename it)
--   5. the table time     (to end it: end_session, a move, or a tab closing)
-- Skip what you don't need, but never take an earlier one after a later one.
-- So: never lock a tab while holding its table time, and lock a tab before
-- ending its table time. Deleting a rate locks the rate, then the table time
-- that names it (on delete set null), which is why the rate comes before
-- the table time. Deleting a user or an event clears its links on sessions
-- in no set order; both are rare admin steps.

-- So a session can point at its table and venue together (below), and a
-- table can never sit at one venue while its sessions sit at another.
do $$
begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'tables_id_venue_id_key' and conrelid = 'venue.tables'::regclass) then
    alter table venue.tables add constraint tables_id_venue_id_key unique (id, venue_id);
  end if;
end;
$$;

create table if not exists venue.sessions (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venue.venues (id) on delete cascade,
  -- Null for a tab.
  table_id uuid,
  -- For table time, the tab it is billed to. Null for a tab.
  tab_id uuid,
  -- The rate it started on. Null for a tab, or once that rate is deleted: the
  -- price below is kept either way.
  rate_id uuid references venue.rates (id) on delete set null,
  -- Copied from the rate at the start. Null for a tab.
  hourly_cents integer check (hourly_cents >= 0),
  peak_hourly_cents integer check (peak_hourly_cents >= 0),
  -- Copied from the venue at the start of table time, so the bill prices peak
  -- time by the schedule that was up when play began. Null for a tab.
  timezone text,
  peak_days integer[],
  peak_start_hour integer,
  peak_end_hour integer,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  -- The player's name on table time (optional), or the tab's name.
  label text check (length(label) between 1 and 60),
  opened_by uuid references auth.users (id) on delete set null,
  started_at timestamptz not null default now(),
  -- Null while the session is open.
  ended_at timestamptz,
  closed_by uuid references auth.users (id) on delete set null,
  -- walk_in, or match when a tournament match put players on the table. The
  -- event and match are set only by the tournament link (P3-12). match_id is
  -- the match's id in the event JSON (public.matches.json_id), which stays the
  -- same from save to save; it is cleared when the event is deleted.
  source text not null default 'walk_in' check (source in ('walk_in', 'match')),
  event_id text references public.tournaments (id) on delete set null,
  match_id text,
  constraint sessions_id_venue_id_key unique (id, venue_id),
  constraint sessions_table_at_venue foreign key (table_id, venue_id) references venue.tables (id, venue_id),
  constraint sessions_tab_at_venue foreign key (tab_id, venue_id) references venue.sessions (id, venue_id),
  constraint sessions_tab_or_table_time check (
    (table_id is null and tab_id is null and rate_id is null and hourly_cents is null and peak_hourly_cents is null
       and timezone is null and peak_days is null and peak_start_hour is null and peak_end_hour is null and label is not null)
    or (table_id is not null and tab_id is not null and hourly_cents is not null and timezone is not null and peak_days is not null
       and (peak_start_hour is null) = (peak_end_hour is null))
  ),
  constraint sessions_end_after_start check (ended_at is null or ended_at >= started_at),
  constraint sessions_closed_when_ended check (closed_by is null or ended_at is not null),
  constraint sessions_match_has_event check (match_id is null or event_id is not null)
);

-- One open session per table.
create unique index if not exists sessions_one_open_per_table on venue.sessions (table_id)
  where ended_at is null and table_id is not null;
create index if not exists sessions_venue_started on venue.sessions (venue_id, started_at);
-- What's open at a venue right now: the floor screen and the currency check.
create index if not exists sessions_open_by_venue on venue.sessions (venue_id) where ended_at is null;
create index if not exists sessions_table_id on venue.sessions (table_id);
create index if not exists sessions_tab_id on venue.sessions (tab_id);
create index if not exists sessions_rate_id on venue.sessions (rate_id);

-- ---------------------------------------------------------------------------
-- Rules
-- ---------------------------------------------------------------------------

-- A name with the spaces, tabs and line breaks at either end taken off, or
-- null when nothing is left.
create or replace function venue.tidy_label(label text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(pg_catalog.regexp_replace(tidy_label.label, '^\s+|\s+$', '', 'g'), '')
$$;

-- Before a session is added: checks the caller, the table, the rate and the
-- tab, locks what a racing change could move, and fills in the venue, the
-- price and peak schedule, the tab, who opened it and when.
create or replace function venue.open_session()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_venue venue.venues;
  v_table venue.tables;
  v_rate venue.rates;
  v_tab venue.sessions;
begin
  new.label := venue.tidy_label(new.label);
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
    if new.tab_id is not null then
      raise exception 'Only table time goes on a tab. Pick a table.';
    end if;
    if new.venue_id is null then
      raise exception 'Pick a venue.';
    end if;
    if not venue.has_role(new.venue_id, array['owner', 'manager', 'staff']) then
      raise exception 'You are not on this venue''s staff.';
    end if;
    if new.label is null then
      raise exception 'Give the tab a name.';
    end if;
    -- Waits for a currency change in flight, then reads the new currency.
    select * into v_venue from venue.venues v where v.id = new.venue_id for key share;
    new.currency := v_venue.currency;
    new.hourly_cents := null;
    new.peak_hourly_cents := null;
    new.timezone := null;
    new.peak_days := null;
    new.peak_start_hour := null;
    new.peak_end_hour := null;
    return new;
  end if;

  -- The caller's role is checked on a plain read, before anything is locked,
  -- so someone outside the venue can't hold up its tables.
  select * into v_table from venue.tables t where t.id = new.table_id;
  if not found or not venue.has_role(v_table.venue_id, array['owner', 'manager', 'staff'])
     or (new.venue_id is not null and new.venue_id <> v_table.venue_id) then
    raise exception 'That table was not found.';
  end if;
  -- Locked in this order: the venue (against a currency change), then the
  -- table, which a second start on it waits for and then sees this one.
  select * into v_venue from venue.venues v where v.id = v_table.venue_id for key share;
  select * into v_table from venue.tables t where t.id = new.table_id for update;
  if not found or v_table.venue_id <> v_venue.id then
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
  -- Locked so a delete in flight finishes first and this sees the rate gone,
  -- and a delete that comes second waits for this start (it then clears the
  -- rate on this row and keeps the price). Turning a rate off or repricing it
  -- doesn't wait on this lock.
  select * into v_rate from venue.rates r where r.id = new.rate_id and r.venue_id = v_table.venue_id
     for key share;
  if not found then
    raise exception 'That rate was not found. Pick one of this venue''s rates.';
  end if;
  if not v_rate.active then
    raise exception 'The rate "%" is turned off. Pick another rate.', v_rate.label;
  end if;
  new.hourly_cents := v_rate.hourly_cents;
  new.peak_hourly_cents := v_rate.peak_hourly_cents;
  new.currency := v_rate.currency;
  new.timezone := v_venue.timezone;
  new.peak_days := v_venue.peak_days;
  new.peak_start_hour := v_venue.peak_start_hour;
  new.peak_end_hour := v_venue.peak_end_hour;

  if new.tab_id is null then
    -- A tab of its own, named after the player or the table. It goes through
    -- this trigger too, so it follows the tab rules above.
    insert into venue.sessions (venue_id, label)
    values (new.venue_id, coalesce(new.label, 'Table ' || v_table.number))
    returning id into new.tab_id;
  else
    -- Locked so the tab can't close while this table time is being added.
    select * into v_tab from venue.sessions s
     where s.id = new.tab_id and s.venue_id = new.venue_id and s.table_id is null
       for share;
    if not found then
      raise exception 'That tab was not found. Pick an open tab at this venue.';
    end if;
    if v_tab.ended_at is not null then
      raise exception 'The tab "%" is closed. Pick an open tab, or start the table on a new one.', v_tab.label;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists open_session on venue.sessions;
create trigger open_session
  before insert on venue.sessions
  for each row execute function venue.open_session();

-- Before a session changes: the price, table, tab, schedule and start never
-- change; who opened or closed it and its tournament link can only be
-- cleared (when that user or event is deleted); ending stamps the database's
-- clock and who ended it, whatever time the caller sent. An ended session's
-- end and name are kept by keep_ended_session below.
create or replace function venue.change_session()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.venue_id, new.table_id, new.tab_id, new.hourly_cents, new.peak_hourly_cents, new.currency,
      new.timezone, new.peak_days, new.peak_start_hour, new.peak_end_hour, new.started_at)
     is distinct from
     (old.venue_id, old.table_id, old.tab_id, old.hourly_cents, old.peak_hourly_cents, old.currency,
      old.timezone, old.peak_days, old.peak_start_hour, old.peak_end_hour, old.started_at)
     or (new.rate_id is distinct from old.rate_id and new.rate_id is not null) then
    raise exception 'A session''s table, tab, price and start time can''t change. To change tables, move the session: that ends it here and starts it on the new table, on the same tab.';
  end if;
  if (new.opened_by is distinct from old.opened_by and new.opened_by is not null)
     or (new.closed_by is distinct from old.closed_by and new.closed_by is not null)
     or new.source is distinct from old.source
     or (new.event_id is distinct from old.event_id and new.event_id is not null)
     or (new.match_id is distinct from old.match_id and new.match_id is not null) then
    raise exception 'Who opened or closed a session, and the tournament match it came from, can''t be changed.';
  end if;
  -- Deleting the event clears event_id; the match went with it.
  if new.event_id is null then
    new.match_id := null;
  end if;
  if old.ended_at is null then
    new.label := venue.tidy_label(new.label);
    if length(new.label) > 60 then
      raise exception 'A name can be at most 60 characters.';
    end if;
    if old.table_id is null and new.label is null then
      raise exception 'A tab needs a name.';
    end if;
    if new.ended_at is not null then
      -- Never before the start, even in a transaction that began before the
      -- session did (now() is when the transaction began).
      new.ended_at := greatest(now(), old.started_at);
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
-- user can still clear its link on an ended session. This is the one place an
-- ended session is refused; end_session relies on it.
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

-- Closing a tab ends the table time still running on it, in the same step, so
-- checkout never leaves a clock running on a paid bill.
create or replace function venue.end_tab_table_time()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update venue.sessions s set ended_at = now()
   where s.tab_id = new.id and s.ended_at is null;
  return null;
end;
$$;

drop trigger if exists end_tab_table_time on venue.sessions;
create trigger end_tab_table_time
  after update of ended_at on venue.sessions
  for each row when (old.ended_at is null and new.ended_at is not null and new.table_id is null)
  execute function venue.end_tab_table_time();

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

-- A table with sessions on record stays at its venue, since they are billed
-- there; and a table with table time running stays available until it ends,
-- so the floor never shows it both in use and out of service. A start on the
-- table holds its row, so a change made at the same moment waits for the
-- start and then sees it. The caller can update the table only as a manager
-- or owner of its venue, so the sessions it reads here are all visible to them.
create or replace function venue.check_table_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.venue_id is distinct from old.venue_id
     and exists (select 1 from venue.sessions s where s.table_id = old.id) then
    raise exception 'Table % has sessions on record at this venue, so it can''t move to another one. Add it there as a new table.', old.number;
  end if;
  if new.status <> 'available' and new.status is distinct from old.status
     and exists (select 1 from venue.sessions s where s.table_id = old.id and s.ended_at is null) then
    raise exception 'Table % has a session running. End it or move it to another table before setting the table to %.', old.number, new.status;
  end if;
  return new;
end;
$$;

drop trigger if exists check_table_change on venue.tables;
create trigger check_table_change
  before update of venue_id, status on venue.tables
  for each row execute function venue.check_table_change();

-- A venue's currency stays put while it has a session or tab open, since each
-- open one is billed in the currency it started in. 0005's check_venue already
-- refuses while the venue has rates; this covers open sessions whose rate was
-- deleted, and open tabs, which have no rate. Only a manager or owner can
-- change the currency, and they can read every session at their venue.
create or replace function venue.keep_open_currency()
returns trigger
language plpgsql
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

-- Before this version start_session took no tab.
drop function if exists venue.start_session(uuid, uuid, text);

-- Starts table time on this table at this rate, with an optional player name,
-- on this open tab, or on a new tab of its own when none is given. Returns
-- the table time's id; its tab_id is the bill.
create or replace function venue.start_session(table_id uuid, rate_id uuid, label text default null, tab_id uuid default null)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if start_session.table_id is null then
    raise exception 'Pick a table.';
  end if;
  insert into venue.sessions (table_id, rate_id, label, tab_id)
  values (start_session.table_id, start_session.rate_id, start_session.label, start_session.tab_id)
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

-- Ends table time, or closes a tab and any table time still running on it,
-- now. Returns the ended row, with the price it started at, for the bill. A
-- second end waits for the first on the row's lock and is then refused by
-- keep_ended_session.
create or replace function venue.end_session(session_id uuid)
returns venue.sessions
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_row venue.sessions;
begin
  update venue.sessions s set ended_at = now()
   where s.id = end_session.session_id
  returning * into v_row;
  if not found then
    raise exception 'That session was not found.';
  end if;
  return v_row;
end;
$$;

-- Moves players to another table at the same venue, on the same tab: ends
-- this table time and starts it on the new table, with the same name and
-- tournament match, at this rate or else the rate it was on, priced as that
-- rate is now. All or nothing: if the new table can't start, the old one
-- keeps running. A tab named after its table ("Table 1", as start_session
-- names a tab when no name is given) is renamed after the new table.
-- Returns the new table time's id.
--
-- It runs as its owner so it can take its locks in the order the header
-- gives (venue, table, rate, tab, then the table time) and copy the match
-- link, which the caller can't write. The caller's role is checked on a plain
-- read before anything is locked.
create or replace function venue.move_session(session_id uuid, table_id uuid, rate_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old venue.sessions;
  v_tab venue.sessions;
  v_from venue.tables;
  v_to venue.tables;
  v_rate uuid;
  v_id uuid;
begin
  select * into v_old from venue.sessions s where s.id = move_session.session_id;
  if not found or not venue.has_role(v_old.venue_id, array['owner', 'manager', 'staff']) then
    raise exception 'That session was not found.';
  end if;
  if v_old.table_id is null then
    raise exception 'A tab has no table to move. Start a table on the tab instead.';
  end if;
  if move_session.table_id is null then
    raise exception 'Pick a table.';
  end if;
  if move_session.table_id = v_old.table_id then
    raise exception 'Pick a different table to move to.';
  end if;
  select * into v_to from venue.tables t where t.id = move_session.table_id;
  if not found or not venue.has_role(v_to.venue_id, array['owner', 'manager', 'staff']) then
    raise exception 'That table was not found.';
  end if;
  if v_to.venue_id <> v_old.venue_id then
    raise exception 'Players can only move to a table at this venue.';
  end if;
  v_rate := coalesce(move_session.rate_id, v_old.rate_id);

  -- 1 to 4: the venue, the new table, the rate, the tab. The insert below
  -- takes the same ones again in the same order, so it waits on nothing new.
  perform 1 from venue.venues v where v.id = v_old.venue_id for key share;
  select * into v_to from venue.tables t where t.id = move_session.table_id for update;
  if v_to.venue_id <> v_old.venue_id then
    raise exception 'Players can only move to a table at this venue.';
  end if;
  perform 1 from venue.rates r where r.id = v_rate for key share;
  select * into v_tab from venue.sessions t where t.id = v_old.tab_id for no key update;
  if v_tab.ended_at is not null then
    raise exception 'The tab "%" is closed, so there is no table time to move. Start the table on a new tab instead.', v_tab.label;
  end if;
  -- 5: the table time, last.
  select * into v_old from venue.sessions s where s.id = move_session.session_id for no key update;
  if v_old.ended_at is not null then
    raise exception 'This session has already ended. Start a table on its tab instead.';
  end if;

  select * into v_from from venue.tables t where t.id = v_old.table_id;
  if v_tab.label = 'Table ' || v_from.number then
    update venue.sessions t set label = 'Table ' || v_to.number where t.id = v_tab.id;
  end if;
  update venue.sessions s set ended_at = now() where s.id = v_old.id;
  -- Through the start trigger, which checks the caller, the table, the rate
  -- and the tab as for any start, and prices it.
  insert into venue.sessions (table_id, rate_id, label, tab_id, source, event_id, match_id)
  values (move_session.table_id, v_rate, v_old.label, v_old.tab_id, v_old.source, v_old.event_id, v_old.match_id)
  returning id into v_id;
  return v_id;
exception
  when unique_violation then
    raise exception 'That table already has a session running. End it before starting a new one.';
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
grant insert (venue_id, table_id, tab_id, rate_id, label) on venue.sessions to authenticated;
grant update (label, ended_at) on venue.sessions to authenticated;

revoke all on function venue.tidy_label(text) from public, anon, authenticated;
revoke all on function venue.open_session() from public, anon, authenticated;
revoke all on function venue.change_session() from public, anon, authenticated;
revoke all on function venue.keep_ended_session() from public, anon, authenticated;
revoke all on function venue.end_tab_table_time() from public, anon, authenticated;
revoke all on function venue.keep_table_history() from public, anon, authenticated;
revoke all on function venue.check_table_change() from public, anon, authenticated;
revoke all on function venue.keep_open_currency() from public, anon, authenticated;
revoke all on function venue.start_session(uuid, uuid, text, uuid) from public, anon, authenticated;
revoke all on function venue.start_tab(uuid, text) from public, anon, authenticated;
revoke all on function venue.end_session(uuid) from public, anon, authenticated;
revoke all on function venue.move_session(uuid, uuid, uuid) from public, anon, authenticated;

-- tidy_label is called by change_session, which runs as the caller.
grant execute on function venue.tidy_label(text) to authenticated;
grant execute on function venue.start_session(uuid, uuid, text, uuid) to authenticated;
grant execute on function venue.start_tab(uuid, text) to authenticated;
grant execute on function venue.end_session(uuid) to authenticated;
grant execute on function venue.move_session(uuid, uuid, uuid) to authenticated;
