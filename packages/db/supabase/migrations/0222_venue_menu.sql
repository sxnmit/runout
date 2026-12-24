-- POS3 (journey 10, /tmp/team/pos-slices.md; issue #55 on the server path):
-- the venue's menu and the food and drink on a tab, through our own server
-- routes (packages/api/src/server/venue-menu-handle.ts). The contract, with
-- every rule, is packages/api/src/venue-menu-contract.ts; the rules
-- themselves are TypeScript (packages/domain/src/venue-menu.ts), and the
-- functions and checks here are the database's backstop, worded the same way.
--
-- Three new tables, all server path only (as 0017, Sunny's box 8: runout_server
-- still has nothing in the venue schema, not even usage; anon and
-- authenticated get nothing either). Row level security on, no policy.
--   venue.menu_items   what a venue sells: name, category, price in whole
--                      cents, always in the venue's currency (filled in when
--                      left out, and held to the venue by a key, so the
--                      venue's currency can't change while it has items, as
--                      0005 does for rates), shown or hidden, a stock count
--                      (null is unlimited, never below zero) and an order.
--                      Never deleted (hidden instead); can't be deleted while
--                      a line names it.
--   venue.order_lines  an item on a tab: the item's name and unit price
--                      copied when it was added, how many (1 to 99), who added
--                      it and when (the database's clock). A void sets
--                      removed_at, removed_by and removed_reason (why, 1 to
--                      120 characters, always with removed_at); the row stays.
--   venue.order_line_changes
--                      every change to a line's quantity: from, to, who and
--                      when. Append only (no grant to anyone, no function
--                      updates or deletes a row).
--
-- Everything goes through the functions below, in public: security definer,
-- search_path '', every name written out in full; each takes the user the
-- server verified (p_user) and checks that user's venue role itself
-- (venue.server_require_role, 42501 otherwise). Execute for runout_server only.
--
-- Lock order, added to 0006's: venue > table > rate > tab > order line >
-- menu item > table time. Adding a line locks the tab (for share, so a close
-- in progress makes it wait, then refuses it) and then the item (for update,
-- so two adds of the last one at once never take the count below zero; the
-- column's check is the backstop). Taking a line off locks the tab (for
-- share), the line (for update) and then its item (for update); a quantity
-- edit locks the same, in the same order. A menu change locks only the item,
-- by its update.
--
-- What each function is for:
--   server_menu_read          any staff: the venue's currency and every menu item, shown and hidden
--   server_menu_item_add      owner or manager: a new item in the venue's currency
--   server_menu_item_change   owner or manager: an item's name, category, price, shown or hidden, stock or order (null keeps a field, '' clears the category, a stock below 0 makes it unlimited); null when the venue has no such item
--   server_tab_line_add       any staff: an item on an open tab, its stock taken in the same step; the line, the item after and the tab
--   server_tab_line_remove    any staff: void a line on an open tab with a reason (who, when and why kept on the line), its stock put back; null when the tab has no such line
--   server_tab_line_change    any staff: set a line's quantity on an open tab, stock following, one venue.order_line_changes row per change; null when the tab has no such line
--   server_tab_lines          any staff: the lines on the given tabs of this venue (not those taken off), oldest first; other ids are left out
-- Refusals use @runout/domain/venue-menu's words (TAB_CLOSED, ITEM_HIDDEN,
-- notEnoughStock, LINE_ALREADY_REMOVED, VOID_REASON_NEEDED); a tab or item the venue doesn't have
-- raises 'No such tab at this venue.' or 'No such menu item at this venue.'
-- (P0002), which the server answers as not-found naming the field.
--
-- Nothing of 0221 is replaced: the floor's tabs get their lines from
-- server_tab_lines, called by the store in the same transaction as the floor
-- function (0221 run again on its own would undo a replacement).
--
-- Voids and quantity edits (decisions.md, Dec 23 POS3): any staff may void a
-- line still on an open tab, with a required reason; any staff may change its
-- quantity while the tab is open. A closed tab's lines are paid (POS4 closes
-- tabs at checkout), so neither is allowed there.
--
-- Depends on 0005, 0006, 0017 and 0221. Adds only: no table, column or row
-- from before 0222 is changed, and nothing changes for anon or authenticated. One DO
-- block, so it applies all at once or not at all; no begin/commit of its own
-- (the staging apply job wraps each file). Safe to run more than once, also
-- over an earlier draft of 0222 (its void without a reason is dropped, its
-- order_lines gains the reason column and checks).

do $migration$
begin
  -- ---------------------------------------------------------------------------
  -- Tables
  -- ---------------------------------------------------------------------------

  create table if not exists venue.menu_items (
    id uuid primary key default gen_random_uuid(),
    venue_id uuid not null,
    name text not null,
    category text,
    price_cents integer not null,
    -- Always the venue's. Left out, venue.fill_menu_item_currency fills it in.
    currency text not null,
    available boolean not null default true,
    -- Null is unlimited.
    stock_quantity integer,
    sort_order integer not null default 0,
    created_at timestamptz not null default now(),
    -- So a line can point at its item and venue together.
    constraint menu_items_id_venue_id_key unique (id, venue_id),
    -- The venue's currency, held by a key: the venue's can't change while it has items.
    constraint menu_items_venue_currency foreign key (venue_id, currency) references venue.venues (id, currency) on delete cascade,
    constraint menu_items_name_length check (char_length(name) between 1 and 60),
    constraint menu_items_category_length check (category is null or char_length(category) between 1 and 40),
    constraint menu_items_price_range check (price_cents between 0 and 1000000),
    constraint menu_items_stock_not_negative check (stock_quantity is null or stock_quantity >= 0)
  );
  create index if not exists menu_items_by_venue on venue.menu_items (venue_id, sort_order);

  create table if not exists venue.order_lines (
    id uuid primary key default gen_random_uuid(),
    venue_id uuid not null,
    -- The tab (a session with no table) this line is on.
    tab_id uuid not null,
    menu_item_id uuid not null,
    -- Copied from the item when the line was added; a later change to the item changes no line.
    name text not null,
    unit_price_cents integer not null,
    currency text not null,
    quantity integer not null,
    added_by uuid references auth.users (id) on delete set null,
    added_at timestamptz not null default now(),
    removed_by uuid references auth.users (id) on delete set null,
    -- Null while the line is on the tab.
    removed_at timestamptz,
    -- Why it was voided (cleaned as a tab's name is), set together with removed_at.
    removed_reason text,
    -- So a quantity change can point at its line and venue together.
    constraint order_lines_id_venue_id_key unique (id, venue_id),
    constraint order_lines_tab_at_venue foreign key (tab_id, venue_id) references venue.sessions (id, venue_id),
    -- No action, not cascade: an item with a line on record can't be deleted.
    constraint order_lines_item_at_venue foreign key (menu_item_id, venue_id) references venue.menu_items (id, venue_id),
    constraint order_lines_venue_currency foreign key (venue_id, currency) references venue.venues (id, currency) on delete cascade,
    constraint order_lines_quantity_range check (quantity between 1 and 99),
    constraint order_lines_price_range check (unit_price_cents between 0 and 1000000),
    constraint order_lines_removed_after_added check (removed_at is null or removed_at >= added_at),
    constraint order_lines_removed_by_when_removed check (removed_by is null or removed_at is not null),
    constraint order_lines_reason_when_removed check ((removed_at is null) = (removed_reason is null)),
    constraint order_lines_reason_length check (removed_reason is null or char_length(removed_reason) between 1 and 120)
  );
  -- Over an earlier draft of 0222 (no reason column yet): add it and its checks.
  alter table venue.order_lines add column if not exists removed_reason text;
  if not exists (select 1 from pg_catalog.pg_constraint where conrelid = 'venue.order_lines'::regclass and conname = 'order_lines_id_venue_id_key') then
    alter table venue.order_lines add constraint order_lines_id_venue_id_key unique (id, venue_id);
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint where conrelid = 'venue.order_lines'::regclass and conname = 'order_lines_reason_when_removed') then
    -- Not valid: a draft's earlier voids had no reason; every new write is held to it.
    alter table venue.order_lines add constraint order_lines_reason_when_removed check ((removed_at is null) = (removed_reason is null)) not valid;
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint where conrelid = 'venue.order_lines'::regclass and conname = 'order_lines_reason_length') then
    alter table venue.order_lines add constraint order_lines_reason_length check (removed_reason is null or char_length(removed_reason) between 1 and 120);
  end if;
  create index if not exists order_lines_on_tab on venue.order_lines (tab_id, added_at) where removed_at is null;
  create index if not exists order_lines_by_item on venue.order_lines (menu_item_id, venue_id);

  create table if not exists venue.order_line_changes (
    id uuid primary key default gen_random_uuid(),
    venue_id uuid not null,
    line_id uuid not null,
    from_quantity integer not null,
    to_quantity integer not null,
    changed_by uuid references auth.users (id) on delete set null,
    changed_at timestamptz not null default now(),
    -- A line of the same venue. Lines go only with their venue (0005's
    -- venues_delete, which cascades), and this row goes with its line, so the
    -- owner can still delete the venue once a quantity has changed.
    constraint order_line_changes_line_at_venue foreign key (line_id, venue_id) references venue.order_lines (id, venue_id) on delete cascade,
    constraint order_line_changes_from_range check (from_quantity between 1 and 99),
    constraint order_line_changes_to_range check (to_quantity between 1 and 99),
    constraint order_line_changes_a_change check (from_quantity <> to_quantity)
  );
  create index if not exists order_line_changes_by_line on venue.order_line_changes (line_id, changed_at);
  -- Over an earlier draft of 0222 (the line key without cascade): put it back with cascade.
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'venue.order_line_changes'::regclass
      and conname = 'order_line_changes_line_at_venue'
      and confdeltype = 'c'
  ) then
    alter table venue.order_line_changes drop constraint if exists order_line_changes_line_at_venue;
    alter table venue.order_line_changes add constraint order_line_changes_line_at_venue
      foreign key (line_id, venue_id) references venue.order_lines (id, venue_id) on delete cascade;
  end if;

  alter table venue.menu_items enable row level security;
  alter table venue.order_lines enable row level security;
  alter table venue.order_line_changes enable row level security;
  revoke all on table venue.menu_items from public, anon, authenticated, runout_server;
  revoke all on table venue.order_lines from public, anon, authenticated, runout_server;
  revoke all on table venue.order_line_changes from public, anon, authenticated, runout_server;

  -- ---------------------------------------------------------------------------
  -- The tables' own guards, for any write (owner only)
  -- ---------------------------------------------------------------------------

  -- An item takes its venue's currency when none is given, as 0005's fill_rate_currency.
  create or replace function venue.fill_menu_item_currency()
  returns trigger
  language plpgsql
  set search_path = ''
  as $fn$
  declare
    v_currency text;
  begin
    select v.currency into v_currency from venue.venues v where v.id = new.venue_id;
    if v_currency is null then
      raise exception 'That venue was not found.';
    end if;
    if new.currency is null then
      new.currency := v_currency;
    elsif new.currency <> v_currency then
      raise exception 'This venue charges in %, so its menu must be in % too, not %.', v_currency, v_currency, new.currency;
    end if;
    return new;
  end;
  $fn$;

  drop trigger if exists fill_menu_item_currency on venue.menu_items;
  create trigger fill_menu_item_currency
    before insert or update of venue_id, currency on venue.menu_items
    for each row execute function venue.fill_menu_item_currency();

  -- A line goes on a tab, never on a table time's own row (its tab is the bill).
  create or replace function venue.check_order_line_tab()
  returns trigger
  language plpgsql
  set search_path = ''
  as $fn$
  begin
    if exists (select 1 from venue.sessions s where s.id = new.tab_id and s.table_id is not null) then
      raise exception 'Food and drink go on a tab, not on table time.';
    end if;
    return new;
  end;
  $fn$;

  drop trigger if exists check_order_line_tab on venue.order_lines;
  create trigger check_order_line_tab
    before insert or update of tab_id on venue.order_lines
    for each row execute function venue.check_order_line_tab();

  -- ---------------------------------------------------------------------------
  -- Helpers: one row as the server reads it, times in milliseconds since 1970
  -- (as 0221's venue.server_floor_ms). Owner only.
  -- ---------------------------------------------------------------------------

  create or replace function venue.server_menu_item_json(p_row venue.menu_items)
  returns jsonb
  language sql
  stable
  set search_path = ''
  as $fn$
    select pg_catalog.jsonb_build_object(
      'menuItemId', p_row.id::text,
      'name', p_row.name,
      'category', p_row.category,
      'priceCents', p_row.price_cents,
      'currency', p_row.currency,
      'available', p_row.available,
      'stockQuantity', p_row.stock_quantity,
      'sortOrder', p_row.sort_order
    )
  $fn$;

  create or replace function venue.server_menu_line_json(p_row venue.order_lines)
  returns jsonb
  language sql
  stable
  set search_path = ''
  as $fn$
    select pg_catalog.jsonb_build_object(
      'lineId', p_row.id::text,
      'tabId', p_row.tab_id::text,
      'menuItemId', p_row.menu_item_id::text,
      'name', p_row.name,
      'quantity', p_row.quantity,
      'unitPriceCents', p_row.unit_price_cents,
      'currency', p_row.currency,
      'addedAtMs', pg_catalog.floor(extract(epoch from p_row.added_at) * 1000)::bigint,
      'removedAtMs', pg_catalog.floor(extract(epoch from p_row.removed_at) * 1000)::bigint
    )
  $fn$;

  -- The lines still on the given tabs of one venue, oldest first.
  create or replace function venue.server_menu_lines_json(p_venue uuid, p_tabs uuid[])
  returns jsonb
  language sql
  stable
  set search_path = ''
  as $fn$
    select coalesce(
      (select pg_catalog.jsonb_agg(venue.server_menu_line_json(l) order by l.added_at, l.id)
         from venue.order_lines l
        where l.venue_id = p_venue and l.tab_id = any (p_tabs) and l.removed_at is null),
      '[]'::jsonb)
  $fn$;

  -- A tab as 0221 reads it, with its lines. In plpgsql, so it names 0221's
  -- helper only when it runs (a database built without 0221 still takes 0222).
  create or replace function venue.server_menu_tab_json(p_venue uuid, p_tab uuid)
  returns jsonb
  language plpgsql
  stable
  set search_path = ''
  as $fn$
  begin
    return venue.server_floor_tab_json(p_tab) || pg_catalog.jsonb_build_object('lines', venue.server_menu_lines_json(p_venue, array[p_tab]));
  end;
  $fn$;

  -- ---------------------------------------------------------------------------
  -- The menu
  -- ---------------------------------------------------------------------------

  -- Any staff: a plain read, it never waits on an add or a change.
  create or replace function public.server_menu_read(p_venue uuid, p_user uuid)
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
        'items', coalesce(
          (select pg_catalog.jsonb_agg(venue.server_menu_item_json(m) order by m.sort_order, m.id) from venue.menu_items m where m.venue_id = v.id),
          '[]'::jsonb)
      )
        from venue.venues v where v.id = p_venue
    );
  end;
  $fn$;

  -- Owner or manager. No currency: fill_menu_item_currency takes the venue's.
  create or replace function public.server_menu_item_add(p_venue uuid, p_user uuid, p_name text, p_category text, p_price_cents integer, p_available boolean, p_stock_quantity integer, p_sort_order integer)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_row venue.menu_items;
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager']);
    insert into venue.menu_items (venue_id, name, category, price_cents, available, stock_quantity, sort_order)
    values (p_venue, p_name, nullif(p_category, ''), p_price_cents, coalesce(p_available, true), p_stock_quantity, coalesce(p_sort_order, 0))
    returning * into v_row;
    return venue.server_menu_item_json(v_row);
  end;
  $fn$;

  -- Owner or manager. Only the fields the server names change: each value is
  -- taken from the row as this update finds it, after any add or change made
  -- at the same moment has let go of it, so a stock count taken by an add is
  -- never undone by a price change, and two changes to different fields both
  -- stay. A count given outright replaces the count.
  create or replace function public.server_menu_item_change(p_venue uuid, p_user uuid, p_item uuid, p_name text, p_category text, p_price_cents integer, p_available boolean, p_stock_quantity integer, p_sort_order integer)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_row venue.menu_items;
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager']);
    update venue.menu_items m
       set name = coalesce(p_name, m.name),
           category = case when p_category is null then m.category else nullif(p_category, '') end,
           price_cents = coalesce(p_price_cents, m.price_cents),
           available = coalesce(p_available, m.available),
           stock_quantity = case when p_stock_quantity is null then m.stock_quantity when p_stock_quantity < 0 then null else p_stock_quantity end,
           sort_order = coalesce(p_sort_order, m.sort_order)
     where m.id = p_item and m.venue_id = p_venue
    returning m.* into v_row;
    if not found then
      return null;
    end if;
    return venue.server_menu_item_json(v_row);
  end;
  $fn$;

  -- ---------------------------------------------------------------------------
  -- Lines on a tab (any staff)
  -- ---------------------------------------------------------------------------

  create or replace function public.server_tab_line_add(p_venue uuid, p_user uuid, p_tab uuid, p_item uuid, p_quantity integer)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_tab venue.sessions;
    v_item venue.menu_items;
    v_line venue.order_lines;
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager', 'staff']);
    -- The tab first (for share): a close in progress holds its row, so this waits and then sees it closed.
    select * into v_tab from venue.sessions s where s.id = p_tab and s.venue_id = p_venue and s.table_id is null for share;
    if not found then
      raise exception 'No such tab at this venue.' using errcode = 'no_data_found';
    end if;
    if v_tab.ended_at is not null then
      raise exception 'That tab is closed. Nothing can be added to it or taken off it.';
    end if;
    -- Then the item (for update): two adds of the last one wait for each other here.
    select * into v_item from venue.menu_items m where m.id = p_item and m.venue_id = p_venue for update;
    if not found then
      raise exception 'No such menu item at this venue.' using errcode = 'no_data_found';
    end if;
    if not v_item.available then
      raise exception 'That item is hidden on the menu right now.';
    end if;
    if v_item.stock_quantity is not null and v_item.stock_quantity < p_quantity then
      if v_item.stock_quantity <= 0 then
        raise exception 'That item is sold out.';
      end if;
      raise exception 'Only % left.', v_item.stock_quantity;
    end if;
    if v_item.stock_quantity is not null then
      update venue.menu_items m set stock_quantity = m.stock_quantity - p_quantity where m.id = v_item.id returning m.* into v_item;
    end if;
    insert into venue.order_lines (venue_id, tab_id, menu_item_id, name, unit_price_cents, currency, quantity, added_by)
    values (p_venue, p_tab, v_item.id, v_item.name, v_item.price_cents, v_item.currency, p_quantity, p_user)
    returning * into v_line;
    return pg_catalog.jsonb_build_object(
      'line', venue.server_menu_line_json(v_line),
      'item', venue.server_menu_item_json(v_item),
      'tab', venue.server_menu_tab_json(p_venue, p_tab)
    );
  end;
  $fn$;

  -- An earlier draft's void took no reason; only the one below stays.
  drop function if exists public.server_tab_line_remove(uuid, uuid, uuid, uuid);

  -- Any staff: void a line still on an open tab. The reason is cleaned as
  -- @runout/domain/venue-menu's checkVoidReason cleans it (tidyLabel's spaces
  -- off both ends, 1 to 120 characters).
  create or replace function public.server_tab_line_remove(p_venue uuid, p_user uuid, p_tab uuid, p_line uuid, p_reason text)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_tab venue.sessions;
    v_line venue.order_lines;
    v_item venue.menu_items;
    v_reason text;
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager', 'staff']);
    v_reason := pg_catalog.regexp_replace(
      coalesce(p_reason, ''),
      '^\ufeff?[\t\n\u000b\f\r \u0085\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]*|[\t\n\u000b\f\r \u0085\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]+$',
      '', 'g');
    if v_reason = '' then
      raise exception 'Say why this line is coming off the tab.';
    end if;
    if pg_catalog.char_length(v_reason) > 120 then
      raise exception 'A reason can be at most 120 characters.';
    end if;
    select * into v_tab from venue.sessions s where s.id = p_tab and s.venue_id = p_venue and s.table_id is null for share;
    if not found then
      raise exception 'No such tab at this venue.' using errcode = 'no_data_found';
    end if;
    if v_tab.ended_at is not null then
      raise exception 'That tab is closed. Nothing can be added to it or taken off it.';
    end if;
    -- The line (for update): two voids of one line wait for each other here, and the second sees it off.
    select * into v_line from venue.order_lines l where l.id = p_line and l.tab_id = p_tab and l.venue_id = p_venue for update;
    if not found then
      return null;
    end if;
    if v_line.removed_at is not null then
      raise exception 'That line was already taken off the tab.';
    end if;
    -- Then its item (for update): the stock goes back, unless the item is unlimited by now.
    update venue.menu_items m
       set stock_quantity = case when m.stock_quantity is null then null else m.stock_quantity + v_line.quantity end
     where m.id = v_line.menu_item_id and m.venue_id = p_venue
    returning m.* into v_item;
    update venue.order_lines l set removed_at = now(), removed_by = p_user, removed_reason = v_reason where l.id = v_line.id returning l.* into v_line;
    return pg_catalog.jsonb_build_object(
      'line', venue.server_menu_line_json(v_line),
      'item', venue.server_menu_item_json(v_item),
      'tab', venue.server_menu_tab_json(p_venue, p_tab)
    );
  end;
  $fn$;

  -- Any staff: a line's new quantity while its tab is open (decisions.md, Dec
  -- 23 POS3). The unit price stays the one copied when it was added. Raising
  -- takes the difference from stock as an add does (hidden first, then not
  -- enough left); lowering gives it back unless the item is unlimited by now,
  -- and is never refused for stock or for being hidden. One
  -- venue.order_line_changes row per change; the same quantity again writes
  -- nothing. Locks as a void: the tab (for share), the line, then the item.
  create or replace function public.server_tab_line_change(p_venue uuid, p_user uuid, p_tab uuid, p_line uuid, p_quantity integer)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_tab venue.sessions;
    v_line venue.order_lines;
    v_item venue.menu_items;
    v_more integer;
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager', 'staff']);
    if p_quantity is null or p_quantity < 1 or p_quantity > 99 then
      raise exception 'A line holds 1 to 99 of an item.';
    end if;
    select * into v_tab from venue.sessions s where s.id = p_tab and s.venue_id = p_venue and s.table_id is null for share;
    if not found then
      raise exception 'No such tab at this venue.' using errcode = 'no_data_found';
    end if;
    if v_tab.ended_at is not null then
      raise exception 'That tab is closed. Nothing can be added to it or taken off it.';
    end if;
    select * into v_line from venue.order_lines l where l.id = p_line and l.tab_id = p_tab and l.venue_id = p_venue for update;
    if not found then
      return null;
    end if;
    if v_line.removed_at is not null then
      raise exception 'That line was already taken off the tab.';
    end if;
    v_more := p_quantity - v_line.quantity;
    if v_more = 0 then
      select * into v_item from venue.menu_items m where m.id = v_line.menu_item_id and m.venue_id = p_venue;
    elsif v_more > 0 then
      select * into v_item from venue.menu_items m where m.id = v_line.menu_item_id and m.venue_id = p_venue for update;
      if not v_item.available then
        raise exception 'That item is hidden on the menu right now.';
      end if;
      if v_item.stock_quantity is not null and v_item.stock_quantity < v_more then
        if v_item.stock_quantity <= 0 then
          raise exception 'That item is sold out.';
        end if;
        raise exception 'Only % left.', v_item.stock_quantity;
      end if;
      if v_item.stock_quantity is not null then
        update venue.menu_items m set stock_quantity = m.stock_quantity - v_more where m.id = v_item.id returning m.* into v_item;
      end if;
    else
      update venue.menu_items m
         set stock_quantity = case when m.stock_quantity is null then null else m.stock_quantity - v_more end
       where m.id = v_line.menu_item_id and m.venue_id = p_venue
      returning m.* into v_item;
    end if;
    if v_more <> 0 then
      insert into venue.order_line_changes (venue_id, line_id, from_quantity, to_quantity, changed_by, changed_at)
      values (p_venue, v_line.id, v_line.quantity, p_quantity, p_user, pg_catalog.clock_timestamp());
      update venue.order_lines l set quantity = p_quantity where l.id = v_line.id returning l.* into v_line;
    end if;
    return pg_catalog.jsonb_build_object(
      'line', venue.server_menu_line_json(v_line),
      'item', venue.server_menu_item_json(v_item),
      'tab', venue.server_menu_tab_json(p_venue, p_tab)
    );
  end;
  $fn$;

  -- Any staff: a plain read for the floor's tabs, in the same transaction as the floor function.
  create or replace function public.server_tab_lines(p_venue uuid, p_user uuid, p_tabs uuid[])
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager', 'staff']);
    return venue.server_menu_lines_json(p_venue, coalesce(p_tabs, array[]::uuid[]));
  end;
  $fn$;

  -- ---------------------------------------------------------------------------
  -- Grants
  -- ---------------------------------------------------------------------------

  -- The guards and helpers are their owner's alone.
  revoke all on function venue.fill_menu_item_currency() from public, anon, authenticated, runout_server;
  revoke all on function venue.check_order_line_tab() from public, anon, authenticated, runout_server;
  revoke all on function venue.server_menu_item_json(venue.menu_items) from public, anon, authenticated, runout_server;
  revoke all on function venue.server_menu_line_json(venue.order_lines) from public, anon, authenticated, runout_server;
  revoke all on function venue.server_menu_lines_json(uuid, uuid[]) from public, anon, authenticated, runout_server;
  revoke all on function venue.server_menu_tab_json(uuid, uuid) from public, anon, authenticated, runout_server;

  -- Supabase's default privileges hand every new function in public to anon,
  -- authenticated and service_role, so each is taken back by name.
  revoke all on function public.server_menu_read(uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_menu_item_add(uuid, uuid, text, text, integer, boolean, integer, integer) from public, anon, authenticated, runout_server;
  revoke all on function public.server_menu_item_change(uuid, uuid, uuid, text, text, integer, boolean, integer, integer) from public, anon, authenticated, runout_server;
  revoke all on function public.server_tab_line_add(uuid, uuid, uuid, uuid, integer) from public, anon, authenticated, runout_server;
  revoke all on function public.server_tab_line_remove(uuid, uuid, uuid, uuid, text) from public, anon, authenticated, runout_server;
  revoke all on function public.server_tab_line_change(uuid, uuid, uuid, uuid, integer) from public, anon, authenticated, runout_server;
  revoke all on function public.server_tab_lines(uuid, uuid, uuid[]) from public, anon, authenticated, runout_server;
  grant execute on function public.server_menu_read(uuid, uuid) to runout_server;
  grant execute on function public.server_menu_item_add(uuid, uuid, text, text, integer, boolean, integer, integer) to runout_server;
  grant execute on function public.server_menu_item_change(uuid, uuid, uuid, text, text, integer, boolean, integer, integer) to runout_server;
  grant execute on function public.server_tab_line_add(uuid, uuid, uuid, uuid, integer) to runout_server;
  grant execute on function public.server_tab_line_remove(uuid, uuid, uuid, uuid, text) to runout_server;
  grant execute on function public.server_tab_line_change(uuid, uuid, uuid, uuid, integer) to runout_server;
  grant execute on function public.server_tab_lines(uuid, uuid, uuid[]) to runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on table venue.menu_items from service_role';
    execute 'revoke all on table venue.order_lines from service_role';
    execute 'revoke all on table venue.order_line_changes from service_role';
    execute 'revoke all on function venue.fill_menu_item_currency() from service_role';
    execute 'revoke all on function venue.check_order_line_tab() from service_role';
    execute 'revoke all on function venue.server_menu_item_json(venue.menu_items) from service_role';
    execute 'revoke all on function venue.server_menu_line_json(venue.order_lines) from service_role';
    execute 'revoke all on function venue.server_menu_lines_json(uuid, uuid[]) from service_role';
    execute 'revoke all on function venue.server_menu_tab_json(uuid, uuid) from service_role';
    execute 'revoke all on function public.server_menu_read(uuid, uuid) from service_role';
    execute 'revoke all on function public.server_menu_item_add(uuid, uuid, text, text, integer, boolean, integer, integer) from service_role';
    execute 'revoke all on function public.server_menu_item_change(uuid, uuid, uuid, text, text, integer, boolean, integer, integer) from service_role';
    execute 'revoke all on function public.server_tab_line_add(uuid, uuid, uuid, uuid, integer) from service_role';
    execute 'revoke all on function public.server_tab_line_remove(uuid, uuid, uuid, uuid, text) from service_role';
    execute 'revoke all on function public.server_tab_line_change(uuid, uuid, uuid, uuid, integer) from service_role';
    execute 'revoke all on function public.server_tab_lines(uuid, uuid, uuid[]) from service_role';
  end if;
end;
$migration$;
