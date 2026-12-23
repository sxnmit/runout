-- POS3 (journey 10, /tmp/team/pos-slices.md; issue #55 on the server path):
-- the venue's menu and the food and drink on a tab, through our own server
-- routes (packages/api/src/server/venue-menu-handle.ts). The contract, with
-- every rule, is packages/api/src/venue-menu-contract.ts.
--
-- TEST-FIRST STUB (Team C Tester). This file gives the shape only: the six
-- public functions with their arguments, security definer, search_path '',
-- execute for runout_server only; every body raises 0A000. The Builder adds,
-- in this same DO block:
--   - venue.menu_items and venue.order_lines (columns, checks, keys and
--     indexes in the contract), row level security on, no policy, no grant to
--     anon, authenticated or runout_server (runout_server still has nothing in
--     the venue schema: 0017, Sunny's box 8);
--   - the menu item's currency kept to its venue's, as 0005 keeps a rate's,
--     so the venue's currency can't change while it has menu items;
--   - the bodies below, each checking the caller's role first with
--     venue.server_require_role (42501), taking locks in the contract's order
--     (venue > table > rate > tab > order line > menu item > table time), and
--     refusing in @runout/domain/venue-menu's words;
--   - nothing of 0221 replaced: the floor's tabs get their lines from
--     server_tab_lines, called by the store in the same transaction as the
--     floor function (0221 run again on its own would undo a replacement, and
--     packages/db/tests/venue-floor-server.test.ts reruns it).
--
-- What each function is for:
--   server_menu_read          any staff: the venue's currency and every menu item, shown and hidden
--   server_menu_item_add      owner or manager: a new item in the venue's currency
--   server_menu_item_change   owner or manager: an item's name, category, price, shown or hidden, stock or order (null keeps a field, '' clears the category, a stock below 0 makes it unlimited); null when the venue has no such item
--   server_tab_line_add       any staff: an item on an open tab, its stock taken in the same step; the line, the item after and the tab
--   server_tab_line_remove    any staff: a line off an open tab, its stock put back; null when the tab has no such line
--   server_tab_lines          any staff: the lines on the given tabs of this venue (not those taken off), oldest first; other ids are left out
--
-- Depends on 0005, 0006, 0017 and 0221. Adds only: no existing table, column
-- or row is changed, and nothing changes for anon or authenticated. One DO
-- block, so it applies all at once or not at all; no begin/commit of its own
-- (the staging apply job wraps each file). Safe to run more than once.

do $migration$
begin
  create or replace function public.server_menu_read(p_venue uuid, p_user uuid)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS3: public.server_menu_read is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

  create or replace function public.server_menu_item_add(p_venue uuid, p_user uuid, p_name text, p_category text, p_price_cents integer, p_available boolean, p_stock_quantity integer, p_sort_order integer)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS3: public.server_menu_item_add is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

  create or replace function public.server_menu_item_change(p_venue uuid, p_user uuid, p_item uuid, p_name text, p_category text, p_price_cents integer, p_available boolean, p_stock_quantity integer, p_sort_order integer)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS3: public.server_menu_item_change is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

  create or replace function public.server_tab_line_add(p_venue uuid, p_user uuid, p_tab uuid, p_item uuid, p_quantity integer)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS3: public.server_tab_line_add is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

  create or replace function public.server_tab_line_remove(p_venue uuid, p_user uuid, p_tab uuid, p_line uuid)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS3: public.server_tab_line_remove is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

  create or replace function public.server_tab_lines(p_venue uuid, p_user uuid, p_tabs uuid[])
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS3: public.server_tab_lines is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

  -- Supabase's default privileges hand every new function in public to anon,
  -- authenticated and service_role, so each is taken back by name.
  revoke all on function public.server_menu_read(uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_menu_item_add(uuid, uuid, text, text, integer, boolean, integer, integer) from public, anon, authenticated, runout_server;
  revoke all on function public.server_menu_item_change(uuid, uuid, uuid, text, text, integer, boolean, integer, integer) from public, anon, authenticated, runout_server;
  revoke all on function public.server_tab_line_add(uuid, uuid, uuid, uuid, integer) from public, anon, authenticated, runout_server;
  revoke all on function public.server_tab_line_remove(uuid, uuid, uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_tab_lines(uuid, uuid, uuid[]) from public, anon, authenticated, runout_server;
  grant execute on function public.server_menu_read(uuid, uuid) to runout_server;
  grant execute on function public.server_menu_item_add(uuid, uuid, text, text, integer, boolean, integer, integer) to runout_server;
  grant execute on function public.server_menu_item_change(uuid, uuid, uuid, text, text, integer, boolean, integer, integer) to runout_server;
  grant execute on function public.server_tab_line_add(uuid, uuid, uuid, uuid, integer) to runout_server;
  grant execute on function public.server_tab_line_remove(uuid, uuid, uuid, uuid) to runout_server;
  grant execute on function public.server_tab_lines(uuid, uuid, uuid[]) to runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.server_menu_read(uuid, uuid) from service_role';
    execute 'revoke all on function public.server_menu_item_add(uuid, uuid, text, text, integer, boolean, integer, integer) from service_role';
    execute 'revoke all on function public.server_menu_item_change(uuid, uuid, uuid, text, text, integer, boolean, integer, integer) from service_role';
    execute 'revoke all on function public.server_tab_line_add(uuid, uuid, uuid, uuid, integer) from service_role';
    execute 'revoke all on function public.server_tab_line_remove(uuid, uuid, uuid, uuid) from service_role';
    execute 'revoke all on function public.server_tab_lines(uuid, uuid, uuid[]) from service_role';
  end if;
end;
$migration$;
