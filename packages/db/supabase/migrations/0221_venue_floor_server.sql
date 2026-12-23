-- POS1 (journey 10, /tmp/team/pos-slices.md; logic migration slices 6 and 7):
-- the floor's tables, rates, table time and tabs can go through our own server
-- routes (packages/api/src/server/venue-floor-handle.ts) instead of
-- start_session, start_tab, end_session, move_session and the direct writes
-- `authenticated` makes to venue.tables, venue.rates and venue.sessions. The
-- rules live in TypeScript (packages/domain/src/venue-floor.ts); 0006's
-- triggers (open_session, change_session, keep_ended_session,
-- end_tab_table_time, keep_table_history, check_table_change,
-- keep_open_currency) stay as the database's guards, so both paths follow the
-- same rules and the old path works exactly as before.
--
-- As 0017 (Sunny's box 8): runout_server gets nothing in the venue schema,
-- not even usage. Everything goes through the functions below, in public:
-- security definer, search_path '', every name written out in full; each takes
-- the user the server verified (p_user), checks that user's venue role itself
-- (venue.server_require_role, 42501 otherwise) and keeps 0006's lock order
-- (venue > table > rate > tab > table time). Execute for runout_server only.
--
-- 0006's triggers read auth.uid() and venue.has_role, so each function that
-- writes venue.sessions first names p_user as the signed-in user for its own
-- transaction (set_config('request.jwt.claim.sub', p_user, true)): the
-- triggers then check, stamp and refuse exactly as on the old path. Ending and
-- moving go through the same statements end_session and move_session run
-- (move_session itself is called), so both paths answer alike. Every reply is
-- one jsonb object (or null for "no such row at this venue"), with ids as
-- text and times as milliseconds since 1970 (the server turns them into ISO
-- text and adds the running totals).
--
-- Four helpers in the venue schema build those objects (a table, a rate, a
-- stretch of table time, a tab with all its table time). Nobody may run them
-- but their owner, so the server's login still has nothing in that schema.
--
-- What each function is for:
--   server_floor_read           any staff: the venue's clock, currency, time zone, tax and peak hours; its tables, rates, and every open tab and table time
--   server_floor_tab            any staff: one tab and all its table time, open and ended; null when the venue has no such tab
--   server_floor_table_add      owner or manager: a new table
--   server_floor_table_change   owner or manager: a table's number, name, size or status (null keeps a field, '' clears the name); null when the venue has no such table
--   server_floor_rate_add       owner or manager: a new rate, in the venue's currency
--   server_floor_rate_change    owner or manager: a rate's label, prices, on or off or order (null keeps a field, a peak price below 0 clears it); null when the venue has no such rate
--   server_floor_start          any staff: table time on a table, on an open tab or a new one (0006's open_session decides the rest)
--   server_floor_end            any staff: end table time (the tab stays open); null when the venue has no such table time
--   server_floor_move           any staff: end table time here and start it on another table, same tab, in one step (as move_session)
--   server_floor_tab_open       any staff: a walk-up tab with a name
--   server_floor_tab_rename     any staff: a tab's new name; null when the venue has no such tab
--
-- Depends on 0005, 0006, 0012 and 0017. Adds only: no table, column or row is
-- changed, and nothing changes for anon or authenticated. One DO block, so it
-- applies all at once or not at all; no begin/commit of its own (the staging
-- apply job wraps each file). Safe to run more than once.

do $migration$
begin
  -- ---------------------------------------------------------------------------
  -- Helpers: one row as the server reads it. Owner only.
  -- ---------------------------------------------------------------------------

  create or replace function venue.server_floor_ms(p_at timestamptz)
  returns bigint
  language sql
  stable
  set search_path = ''
  as $fn$
    select pg_catalog.floor(extract(epoch from p_at) * 1000)::bigint
  $fn$;

  create or replace function venue.server_floor_table_time_json(p_row venue.sessions)
  returns jsonb
  language sql
  stable
  set search_path = ''
  as $fn$
    select pg_catalog.jsonb_build_object(
      'tableTimeId', p_row.id::text,
      'tableId', p_row.table_id::text,
      'tabId', p_row.tab_id::text,
      'rateId', p_row.rate_id::text,
      'label', p_row.label,
      'hourlyCents', p_row.hourly_cents,
      'peakHourlyCents', p_row.peak_hourly_cents,
      'currency', p_row.currency,
      'timezone', p_row.timezone,
      'peakDays', pg_catalog.to_jsonb(p_row.peak_days),
      'peakStartHour', p_row.peak_start_hour,
      'peakEndHour', p_row.peak_end_hour,
      'startedAtMs', venue.server_floor_ms(p_row.started_at),
      'endedAtMs', venue.server_floor_ms(p_row.ended_at),
      'source', p_row.source
    )
  $fn$;

  -- A tab and every stretch of table time on it, oldest first; null when p_tab is no tab.
  create or replace function venue.server_floor_tab_json(p_tab uuid)
  returns jsonb
  language sql
  stable
  set search_path = ''
  as $fn$
    select pg_catalog.jsonb_build_object(
      'tabId', t.id::text,
      'label', t.label,
      'currency', t.currency,
      'startedAtMs', venue.server_floor_ms(t.started_at),
      'endedAtMs', venue.server_floor_ms(t.ended_at),
      'tableTimes', coalesce(
        (select pg_catalog.jsonb_agg(venue.server_floor_table_time_json(s) order by s.started_at, s.id)
           from venue.sessions s where s.tab_id = t.id),
        '[]'::jsonb)
    )
      from venue.sessions t
     where t.id = p_tab and t.table_id is null
  $fn$;

  create or replace function venue.server_floor_table_json(p_row venue.tables)
  returns jsonb
  language sql
  stable
  set search_path = ''
  as $fn$
    select pg_catalog.jsonb_build_object(
      'tableId', p_row.id::text,
      'number', p_row.number,
      'name', p_row.name,
      'size', p_row.size,
      'status', p_row.status,
      'tableTimeId', (select s.id::text from venue.sessions s where s.table_id = p_row.id and s.ended_at is null limit 1)
    )
  $fn$;

  create or replace function venue.server_floor_rate_json(p_row venue.rates)
  returns jsonb
  language sql
  stable
  set search_path = ''
  as $fn$
    select pg_catalog.jsonb_build_object(
      'rateId', p_row.id::text,
      'label', p_row.label,
      'hourlyCents', p_row.hourly_cents,
      'peakHourlyCents', p_row.peak_hourly_cents,
      'currency', p_row.currency,
      'active', p_row.active,
      'sortOrder', p_row.sort_order
    )
  $fn$;

  -- ---------------------------------------------------------------------------
  -- Reads (any staff). Plain reads: they never wait on a start, a move or an
  -- end, and never hold one up.
  -- ---------------------------------------------------------------------------

  create or replace function public.server_floor_read(p_venue uuid, p_user uuid)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager', 'staff']);
    return (
      select pg_catalog.jsonb_build_object(
        'venueId', v.id::text,
        'currency', v.currency,
        'timezone', v.timezone,
        'taxRateBp', v.tax_rate_bp,
        'tables', coalesce(
          (select pg_catalog.jsonb_agg(venue.server_floor_table_json(t) order by t.number, t.id) from venue.tables t where t.venue_id = v.id),
          '[]'::jsonb),
        'rates', coalesce(
          (select pg_catalog.jsonb_agg(venue.server_floor_rate_json(r) order by r.sort_order, r.id) from venue.rates r where r.venue_id = v.id),
          '[]'::jsonb),
        'tabs', coalesce(
          (select pg_catalog.jsonb_agg(venue.server_floor_tab_json(s.id) order by s.started_at, s.id)
             from venue.sessions s where s.venue_id = v.id and s.table_id is null and s.ended_at is null),
          '[]'::jsonb)
      )
        from venue.venues v where v.id = p_venue
    );
  end;
  $fn$;

  create or replace function public.server_floor_tab(p_venue uuid, p_user uuid, p_tab uuid)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager', 'staff']);
    if not exists (select 1 from venue.sessions s where s.id = p_tab and s.venue_id = p_venue and s.table_id is null) then
      return null;
    end if;
    return venue.server_floor_tab_json(p_tab);
  end;
  $fn$;

  -- ---------------------------------------------------------------------------
  -- Tables and rates (owner or manager). 0005's checks and 0006's
  -- check_table_change still run on every write.
  -- ---------------------------------------------------------------------------

  create or replace function public.server_floor_table_add(p_venue uuid, p_user uuid, p_number integer, p_name text, p_size text, p_status text)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_row venue.tables;
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager']);
    insert into venue.tables (venue_id, number, name, size, status)
    values (p_venue, p_number, p_name, p_size, p_status)
    returning * into v_row;
    return venue.server_floor_table_json(v_row);
  end;
  $fn$;

  create or replace function public.server_floor_table_change(p_venue uuid, p_user uuid, p_table uuid, p_number integer, p_name text, p_size text, p_status text)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_row venue.tables;
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager']);
    -- Only the fields the server names change: null keeps a field as it is
    -- now, and an empty name clears the name. Each value is taken from the
    -- row as this update finds it, after any change made at the same moment
    -- has let go of the row, so two changes to different fields both stay.
    update venue.tables t
       set number = coalesce(p_number, t.number),
           name = case when p_name is null then t.name else nullif(p_name, '') end,
           size = coalesce(p_size, t.size),
           status = coalesce(p_status, t.status)
     where t.id = p_table and t.venue_id = p_venue
    returning t.* into v_row;
    if not found then
      return null;
    end if;
    return venue.server_floor_table_json(v_row);
  end;
  $fn$;

  create or replace function public.server_floor_rate_add(p_venue uuid, p_user uuid, p_label text, p_hourly_cents integer, p_peak_hourly_cents integer, p_active boolean, p_sort_order integer)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_row venue.rates;
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager']);
    -- No currency: 0005's fill_rate_currency takes the venue's.
    insert into venue.rates (venue_id, label, hourly_cents, peak_hourly_cents, active, sort_order)
    values (p_venue, p_label, p_hourly_cents, p_peak_hourly_cents, p_active, p_sort_order)
    returning * into v_row;
    return venue.server_floor_rate_json(v_row);
  end;
  $fn$;

  create or replace function public.server_floor_rate_change(p_venue uuid, p_user uuid, p_rate uuid, p_label text, p_hourly_cents integer, p_peak_hourly_cents integer, p_active boolean, p_sort_order integer)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_row venue.rates;
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager']);
    -- As server_floor_table_change: null keeps a field as it is now, so two
    -- changes to different fields at the same moment both stay. A peak price
    -- below zero (which 0005 never stores) takes the peak price away.
    update venue.rates r
       set label = coalesce(p_label, r.label),
           hourly_cents = coalesce(p_hourly_cents, r.hourly_cents),
           peak_hourly_cents = case when p_peak_hourly_cents is null then r.peak_hourly_cents when p_peak_hourly_cents < 0 then null else p_peak_hourly_cents end,
           active = coalesce(p_active, r.active),
           sort_order = coalesce(p_sort_order, r.sort_order)
     where r.id = p_rate and r.venue_id = p_venue
    returning r.* into v_row;
    if not found then
      return null;
    end if;
    return venue.server_floor_rate_json(v_row);
  end;
  $fn$;

  -- ---------------------------------------------------------------------------
  -- Table time and tabs (any staff), through 0006's triggers as the caller.
  -- ---------------------------------------------------------------------------

  -- As start_session, at this venue only: the start trigger checks the
  -- table, rate and tab, takes the locks in 0006's order and prices it. The
  -- reply is the new table time with its tab under 'tab'.
  create or replace function public.server_floor_start(p_venue uuid, p_user uuid, p_table uuid, p_rate uuid, p_label text, p_tab uuid)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_row venue.sessions;
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager', 'staff']);
    if p_table is null then
      raise exception 'Pick a table.';
    end if;
    perform pg_catalog.set_config('request.jwt.claim.sub', p_user::text, true);
    begin
      insert into venue.sessions (venue_id, table_id, rate_id, label, tab_id)
      values (p_venue, p_table, p_rate, p_label, p_tab)
      returning * into v_row;
    exception
      when unique_violation then
        raise exception 'That table already has a session running. End it before starting a new one.';
    end;
    return venue.server_floor_table_time_json(v_row) || pg_catalog.jsonb_build_object('tab', venue.server_floor_tab_json(v_row.tab_id));
  end;
  $fn$;

  -- As end_session, for table time at this venue only (a tab closes at
  -- checkout, not here). A second end waits for the first on the row's lock
  -- and is refused by keep_ended_session.
  create or replace function public.server_floor_end(p_venue uuid, p_user uuid, p_session uuid)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_row venue.sessions;
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager', 'staff']);
    if not exists (select 1 from venue.sessions s where s.id = p_session and s.venue_id = p_venue and s.table_id is not null) then
      return null;
    end if;
    perform pg_catalog.set_config('request.jwt.claim.sub', p_user::text, true);
    update venue.sessions s set ended_at = now()
     where s.id = p_session
    returning * into v_row;
    return venue.server_floor_table_time_json(v_row);
  end;
  $fn$;

  -- move_session itself, for table time at this venue only: the same locks,
  -- checks, renaming and all-or-nothing. The reply has the ended table time
  -- and the new one.
  create or replace function public.server_floor_move(p_venue uuid, p_user uuid, p_session uuid, p_table uuid, p_rate uuid)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_id uuid;
    v_old venue.sessions;
    v_new venue.sessions;
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager', 'staff']);
    if not exists (select 1 from venue.sessions s where s.id = p_session and s.venue_id = p_venue and s.table_id is not null) then
      return null;
    end if;
    perform pg_catalog.set_config('request.jwt.claim.sub', p_user::text, true);
    v_id := venue.move_session(p_session, p_table, p_rate);
    select * into v_old from venue.sessions s where s.id = p_session;
    select * into v_new from venue.sessions s where s.id = v_id;
    return pg_catalog.jsonb_build_object(
      'ended', venue.server_floor_table_time_json(v_old),
      'started', venue.server_floor_table_time_json(v_new)
    );
  end;
  $fn$;

  -- As start_tab: the start trigger checks the name and takes the venue's currency.
  create or replace function public.server_floor_tab_open(p_venue uuid, p_user uuid, p_label text)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_id uuid;
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager', 'staff']);
    perform pg_catalog.set_config('request.jwt.claim.sub', p_user::text, true);
    insert into venue.sessions (venue_id, label) values (p_venue, p_label) returning id into v_id;
    return venue.server_floor_tab_json(v_id);
  end;
  $fn$;

  -- As the venue app's rename (an update of the label): change_session tidies
  -- and checks it, keep_ended_session refuses a closed tab.
  create or replace function public.server_floor_tab_rename(p_venue uuid, p_user uuid, p_tab uuid, p_label text)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager', 'staff']);
    if not exists (select 1 from venue.sessions s where s.id = p_tab and s.venue_id = p_venue and s.table_id is null) then
      return null;
    end if;
    perform pg_catalog.set_config('request.jwt.claim.sub', p_user::text, true);
    update venue.sessions s set label = p_label where s.id = p_tab;
    return venue.server_floor_tab_json(p_tab);
  end;
  $fn$;

  -- The helpers are their owner's alone.
  revoke all on function venue.server_floor_ms(timestamptz) from public, anon, authenticated, runout_server;
  revoke all on function venue.server_floor_table_time_json(venue.sessions) from public, anon, authenticated, runout_server;
  revoke all on function venue.server_floor_tab_json(uuid) from public, anon, authenticated, runout_server;
  revoke all on function venue.server_floor_table_json(venue.tables) from public, anon, authenticated, runout_server;
  revoke all on function venue.server_floor_rate_json(venue.rates) from public, anon, authenticated, runout_server;

  -- Supabase's default privileges hand every new function in public to anon,
  -- authenticated and service_role, so each is taken back by name.
  revoke all on function public.server_floor_read(uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_floor_tab(uuid, uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_floor_table_add(uuid, uuid, integer, text, text, text) from public, anon, authenticated, runout_server;
  revoke all on function public.server_floor_table_change(uuid, uuid, uuid, integer, text, text, text) from public, anon, authenticated, runout_server;
  revoke all on function public.server_floor_rate_add(uuid, uuid, text, integer, integer, boolean, integer) from public, anon, authenticated, runout_server;
  revoke all on function public.server_floor_rate_change(uuid, uuid, uuid, text, integer, integer, boolean, integer) from public, anon, authenticated, runout_server;
  revoke all on function public.server_floor_start(uuid, uuid, uuid, uuid, text, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_floor_end(uuid, uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_floor_move(uuid, uuid, uuid, uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_floor_tab_open(uuid, uuid, text) from public, anon, authenticated, runout_server;
  revoke all on function public.server_floor_tab_rename(uuid, uuid, uuid, text) from public, anon, authenticated, runout_server;
  grant execute on function public.server_floor_read(uuid, uuid) to runout_server;
  grant execute on function public.server_floor_tab(uuid, uuid, uuid) to runout_server;
  grant execute on function public.server_floor_table_add(uuid, uuid, integer, text, text, text) to runout_server;
  grant execute on function public.server_floor_table_change(uuid, uuid, uuid, integer, text, text, text) to runout_server;
  grant execute on function public.server_floor_rate_add(uuid, uuid, text, integer, integer, boolean, integer) to runout_server;
  grant execute on function public.server_floor_rate_change(uuid, uuid, uuid, text, integer, integer, boolean, integer) to runout_server;
  grant execute on function public.server_floor_start(uuid, uuid, uuid, uuid, text, uuid) to runout_server;
  grant execute on function public.server_floor_end(uuid, uuid, uuid) to runout_server;
  grant execute on function public.server_floor_move(uuid, uuid, uuid, uuid, uuid) to runout_server;
  grant execute on function public.server_floor_tab_open(uuid, uuid, text) to runout_server;
  grant execute on function public.server_floor_tab_rename(uuid, uuid, uuid, text) to runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function venue.server_floor_ms(timestamptz) from service_role';
    execute 'revoke all on function venue.server_floor_table_time_json(venue.sessions) from service_role';
    execute 'revoke all on function venue.server_floor_tab_json(uuid) from service_role';
    execute 'revoke all on function venue.server_floor_table_json(venue.tables) from service_role';
    execute 'revoke all on function venue.server_floor_rate_json(venue.rates) from service_role';
    execute 'revoke all on function public.server_floor_read(uuid, uuid) from service_role';
    execute 'revoke all on function public.server_floor_tab(uuid, uuid, uuid) from service_role';
    execute 'revoke all on function public.server_floor_table_add(uuid, uuid, integer, text, text, text) from service_role';
    execute 'revoke all on function public.server_floor_table_change(uuid, uuid, uuid, integer, text, text, text) from service_role';
    execute 'revoke all on function public.server_floor_rate_add(uuid, uuid, text, integer, integer, boolean, integer) from service_role';
    execute 'revoke all on function public.server_floor_rate_change(uuid, uuid, uuid, text, integer, integer, boolean, integer) from service_role';
    execute 'revoke all on function public.server_floor_start(uuid, uuid, uuid, uuid, text, uuid) from service_role';
    execute 'revoke all on function public.server_floor_end(uuid, uuid, uuid) from service_role';
    execute 'revoke all on function public.server_floor_move(uuid, uuid, uuid, uuid, uuid) from service_role';
    execute 'revoke all on function public.server_floor_tab_open(uuid, uuid, text) from service_role';
    execute 'revoke all on function public.server_floor_tab_rename(uuid, uuid, uuid, text) from service_role';
  end if;
end;
$migration$;
