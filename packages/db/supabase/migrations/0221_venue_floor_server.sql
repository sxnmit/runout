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
-- BUILDER NOTE: 0006's triggers read auth.uid() and venue.has_role, so each
-- function that writes venue.sessions must name p_user as the signed-in user
-- for its own transaction first (set_config('request.jwt.claim.sub', p_user,
-- true)), or open_session refuses it as not on the staff. Every reply is one
-- jsonb object (or null for "no such row at this venue"), with ids as text.
--
-- TEST-FIRST SHAPE (Team C Tester): the names, arguments and grants are what
-- the tests check; every body below is a stub that raises 0A000 until the
-- Builder writes it.
--
-- What each function is for:
--   server_floor_read           any staff: the venue's clock, currency, time zone, tax and peak hours; its tables, rates, and every open tab and table time
--   server_floor_tab            any staff: one tab and all its table time, open and ended; null when the venue has no such tab
--   server_floor_table_add      owner or manager: a new table
--   server_floor_table_change   owner or manager: a table's number, name, size and status (all four, as the server decided them); null when the venue has no such table
--   server_floor_rate_add       owner or manager: a new rate, in the venue's currency
--   server_floor_rate_change    owner or manager: a rate's label, prices, on or off and order; null when the venue has no such rate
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
  create or replace function public.server_floor_read(p_venue uuid, p_user uuid)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS1: public.server_floor_read is not built yet' using errcode = 'feature_not_supported';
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
    raise exception 'POS1: public.server_floor_tab is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

  create or replace function public.server_floor_table_add(p_venue uuid, p_user uuid, p_number integer, p_name text, p_size text, p_status text)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS1: public.server_floor_table_add is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

  create or replace function public.server_floor_table_change(p_venue uuid, p_user uuid, p_table uuid, p_number integer, p_name text, p_size text, p_status text)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS1: public.server_floor_table_change is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

  create or replace function public.server_floor_rate_add(p_venue uuid, p_user uuid, p_label text, p_hourly_cents integer, p_peak_hourly_cents integer, p_active boolean, p_sort_order integer)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS1: public.server_floor_rate_add is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

  create or replace function public.server_floor_rate_change(p_venue uuid, p_user uuid, p_rate uuid, p_label text, p_hourly_cents integer, p_peak_hourly_cents integer, p_active boolean, p_sort_order integer)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS1: public.server_floor_rate_change is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

  create or replace function public.server_floor_start(p_venue uuid, p_user uuid, p_table uuid, p_rate uuid, p_label text, p_tab uuid)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS1: public.server_floor_start is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

  create or replace function public.server_floor_end(p_venue uuid, p_user uuid, p_session uuid)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS1: public.server_floor_end is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

  create or replace function public.server_floor_move(p_venue uuid, p_user uuid, p_session uuid, p_table uuid, p_rate uuid)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS1: public.server_floor_move is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

  create or replace function public.server_floor_tab_open(p_venue uuid, p_user uuid, p_label text)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS1: public.server_floor_tab_open is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

  create or replace function public.server_floor_tab_rename(p_venue uuid, p_user uuid, p_tab uuid, p_label text)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS1: public.server_floor_tab_rename is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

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
