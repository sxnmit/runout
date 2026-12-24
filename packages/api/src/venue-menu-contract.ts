// The menu and order routes' contract (POS3, /tmp/team/pos-slices.md, issue
// #55 on the server path): the reply shapes the server
// (server/venue-menu-handle.ts) sends and the web menu page and the phone's
// "add to tab" screen read. Written test-first by the Team C Tester; the tests
// are packages/api/tests/venue-menu-*.test.ts. Errors use contract.ts's codes
// and shape. Signed in, venue staff only (owner, manager or staff; changing
// the menu: owner or manager):
//
//   GET    /api/v1/venues/:venueId/menu                          every item, shown and hidden, by sortOrder, then name, then id
//   POST   /api/v1/venues/:venueId/menu                          { name, priceCents, category?, available?, stockQuantity?, sortOrder? } (owner, manager)
//   PATCH  /api/v1/venues/:venueId/menu/:itemId                  any of those, at least one (owner, manager); stockQuantity null is unlimited
//   POST   /api/v1/venues/:venueId/tabs/:tabId/lines             { menuItemId, quantity? } put an item on an open tab (quantity 1 when left out)
//   PATCH  /api/v1/venues/:venueId/tabs/:tabId/lines/:lineId     { quantity } change an unpaid line's quantity on an open tab; stock follows; logged
//   DELETE /api/v1/venues/:venueId/tabs/:tabId/lines/:lineId     { reason } void an unpaid line on an open tab; its stock goes back; logged
//
// The floor routes (POS1, venue-floor-contract.ts) gain the lines: every
// FloorTab (GET /floor's open tabs, GET /tabs/:tabId, and the tab in every
// floor reply) carries `lines` (on the tab, oldest first) and `itemsCents`
// (orderSubtotalCents over them). Nothing else in POS1's replies changes, and
// 0222 replaces no 0221 function: the store reads the lines with
// server_tab_lines in the same transaction as the floor call.
//
// Answers (as the tests read them):
//   401 not-signed-in; 404 not-found with no `fields` for a venue the caller is
//   not on the staff of (or that does not exist: the same answer,
//   NO_SUCH_VENUE); 403 forbidden for staff changing the menu
//   (MENU_MANAGERS_ONLY); 400 invalid (strict bodies: an unknown key, a
//   currency, a unit price, a venue or a who-added is refused; a price or
//   quantity out of range; a void with no reason, a blank one or one over
//   MAX_VOID_REASON characters, naming `reason`; a void sent with no body at
//   all is 415, as any route that takes JSON); 404 not-found with `fields[0].path` naming itemId,
//   tabId, menuItemId or lineId when the venue has no such row (a table time's
//   id is not a tab); 409 conflict when the rules say no as things stand:
//   TAB_CLOSED, ITEM_HIDDEN, notEnoughStock(left), LINE_ALREADY_REMOVED,
//   VENUE_ARCHIVED (@runout/domain/venue-floor: 0224 archived the venue while
//   the step ran; later calls are not-found, since its staff are gone); 503
//   use-legacy without the server's database, limits secret or sign-in keys
//   (or a store without its menu part, Store.menu, as POS1's Store.floor).
//   Every answer carries no-store. Menu and order requests count in the floor's
//   own per-user counter (floor:<user>, FLOOR_ACTIONS_PER_MINUTE), because the
//   same counter phone sends both.
//
// The rules (each one has a test):
//   - Money is whole cents plus the venue's currency. An item's currency is
//     always its venue's (as 0005's rates: the venue's currency can't change
//     while it has menu items). A line copies the item's name and unit price
//     when it is added; changing or hiding the item later changes no line.
//   - Stock: stockQuantity null is unlimited. Adding takes the quantity off the
//     count in the same transaction as the line, under the item's row lock, so
//     two adds at once never take it below zero (the column's check is the
//     backstop). Taking a line off puts its quantity back, unless the item is
//     unlimited by then. A manager's PATCH sets the count outright.
//   - Voids (decisions.md, Dec 23 POS3; assumed, on the Waiting page for
//     Sunny): any staff of the venue (owner, manager or staff) can void a line
//     that is still on an open tab. A reason is required (cleaned as a tab's
//     name is, 1 to MAX_VOID_REASON characters; nothing left is
//     VOID_REASON_NEEDED). The line keeps its row with removed_at,
//     removed_by and removed_reason: who, when and why, for the venue's own
//     records. The reason and who are never in a reply or the request log.
//   - Quantity edits (decisions.md, Dec 23 POS3): any staff can set a line's
//     quantity (a whole number, 1 to MAX_LINE_QUANTITY; to take it to 0, void
//     it) while the tab is open and the line still on it. The unit price stays
//     the one copied when it was added. Raising takes the difference from
//     stock under the item's row lock, by addLine's rules (hidden first, then
//     notEnoughStock(left)); lowering puts the difference back unless the item
//     is unlimited by then, and is never refused for stock or hidden. Every
//     change writes one venue.order_line_changes row (from, to, who, when);
//     the same quantity again answers 200 and writes nothing.
//   - "Paid": until POS4, a line is paid when its tab is closed (POS4 closes a
//     tab at checkout), so a void or an edit of a paid line is TAB_CLOSED.
//   - No line goes on, or comes off, a closed tab (a tab closes at checkout,
//     POS4; until then only the old path's close). Lines are on tabs only, never
//     on a table time's own row (its tab is the bill).
//   - Nothing is deleted. A menu item is hidden (available false), never
//     deleted, and a line taken off keeps its row with removed_at and
//     removed_by (who took it off, for the venue's own records; never in a
//     reply). No route deletes an item.
//   - Lock order, added to 0006's: venue > table > rate > tab > order line >
//     menu item > table time. Adding: the tab (for share, so a close waits),
//     then the item (for update). Taking off: the tab (for share), the line
//     (for update), then its item (for update). A quantity edit: the same as
//     taking off. A menu change: the item only.
//
// Data (0222_venue_menu.sql, server path only: nothing for anon,
// authenticated or runout_server in the venue schema; everything through
// public.server_menu_*, public.server_tab_line_* and public.server_tab_lines
// (server_tab_line_remove takes p_reason text; server_tab_line_change takes
// p_line and p_quantity),
// security definer, search_path '', runout_server only, each checking the
// caller's role with venue.server_require_role; 0222 replaces no 0221
// function):
//   venue.menu_items  id, venue_id, name, category (null), price_cents (0 to
//                     MAX_ITEM_CENTS), currency (left out: the venue's, as
//                     0005's fill_rate_currency; any other refused),
//                     available (default true), stock_quantity (null or >= 0),
//                     sort_order (default 0), created_at (default now()).
//                     Unique (id, venue_id) for the lines' key.
//   venue.order_lines id, venue_id, tab_id ((tab_id, venue_id) -> a session of
//                     that venue), menu_item_id ((menu_item_id, venue_id) -> an
//                     item of that venue, no delete while a line names it),
//                     name and unit_price_cents copied, currency, quantity (1
//                     to MAX_LINE_QUANTITY), added_by and removed_by (null,
//                     on delete set null), added_at (default now()),
//                     removed_at (null while on the tab), removed_reason
//                     (null while on the tab, 1 to MAX_VOID_REASON
//                     characters once off: set together with removed_at).
//   venue.order_line_changes
//                     id, venue_id, line_id (a line of that venue),
//                     from_quantity and to_quantity (1 to MAX_LINE_QUANTITY,
//                     never equal), changed_by (null, on delete set null),
//                     changed_at (default now()). Append only.
//   All three tables: row level security on, no policy.
// CI: add packages/api/tests/venue-menu-postgres.test.ts and
// venue-menu-races.test.ts to ci.yml's races job, as POS1 did.
//
// Not in this slice (POS3's screens, for a later slice of their own):
//   web  apps/venue/app/menu: list, add, edit, hide, sort, optional stock count (owner, manager)
//   phone app/venue/[venueId]/tab/[tabId]/add.tsx: categories, tap to add, quantity; void a line (with a reason) and change its quantity on the tab screen
//   e2e  a manager adds an item on the web, staff add two to a tab on the phone, the tab total shows
//
// Questions for the lead (decisions.md, Dec 23 POS3, answers what is answered):
//   Q1 Answered: adds take no idempotency key (no route here uses one); the
//      phone and web disable the add button while saving. Revisit if QA finds
//      duplicates.
//   Q2 Answered (decisions.md, Dec 23 POS3): any staff voids an unpaid line,
//      with a required reason, logged with who and when. Assumed (medium), on
//      the Waiting page for Sunny.
//   Q3 Discounts, comps and happy-hour prices on items: money rules, not
//      built; on the Waiting page.
//   Q4 Splitting one tab's lines across bills or payers: not built; on the
//      Waiting page.
//   Q5 Different tax rates for food and drink: not built (checkoutTotals has
//      one rate for the whole tab; menu prices are before tax); on the Waiting
//      page.
//   Q6 Answered (decisions.md, Dec 23 POS3): a line's quantity can be changed
//      in place while the tab is open and the line unpaid, logged.

import { z } from "zod";
import { Uuid } from "./contract.ts";
import type { FloorTab } from "./venue-floor-contract.ts";

/** The longest text any field takes before it is cleaned (the body itself is capped at 2 KB). */
const TEXT = z.string().max(2_000);
/** Postgres's integer. */
const INT_MAX = 2_147_483_647;
/** MAX_ITEM_CENTS in @runout/domain/venue-menu. */
const price = z.number().int().min(0).max(1_000_000);
const stock = z.number().int().min(0).max(INT_MAX);
const atLeastOne = (x: object) => Object.keys(x).length > 0;

/** POST .../menu: a name and a price in whole cents; the currency is always the venue's. */
export const AddMenuItemBody = z.strictObject({
  name: TEXT,
  priceCents: price,
  category: TEXT.nullable().optional(),
  available: z.boolean().optional(),
  /** Null or left out: unlimited. */
  stockQuantity: stock.nullable().optional(),
  sortOrder: z.number().int().min(-INT_MAX).max(INT_MAX).optional(),
});
export type AddMenuItemBody = z.infer<typeof AddMenuItemBody>;

/** PATCH .../menu/:itemId: any of those, at least one. Fields left out keep their values; category null clears it; stockQuantity null makes it unlimited. */
export const ChangeMenuItemBody = AddMenuItemBody.partial().refine(atLeastOne, {
  message: "Name at least one of name, priceCents, category, available, stockQuantity and sortOrder.",
});
export type ChangeMenuItemBody = z.infer<typeof ChangeMenuItemBody>;

/** POST .../tabs/:tabId/lines: which item and how many (1 to MAX_LINE_QUANTITY, 1 when left out). The price is always the item's. */
export const AddLineBody = z.strictObject({
  menuItemId: Uuid,
  quantity: z.number().int().min(1).max(99).optional(),
});
export type AddLineBody = z.infer<typeof AddLineBody>;

/** PATCH .../tabs/:tabId/lines/:lineId: the line's new quantity (1 to MAX_LINE_QUANTITY). Nothing else: not the price, not the item. */
export const ChangeLineBody = z.strictObject({
  quantity: z.number().int().min(1).max(99),
});
export type ChangeLineBody = z.infer<typeof ChangeLineBody>;

/** DELETE .../tabs/:tabId/lines/:lineId: why the line is voided (cleaned and checked by checkVoidReason: 1 to MAX_VOID_REASON characters). */
export const VoidLineBody = z.strictObject({
  reason: TEXT,
});
export type VoidLineBody = z.infer<typeof VoidLineBody>;

export type MenuItem = {
  menuItemId: string;
  name: string;
  category: string | null;
  priceCents: number;
  /** Always the venue's. */
  currency: string;
  /** False: hidden, so nothing new can be added; lines already on tabs stay. */
  available: boolean;
  /** Null is unlimited. */
  stockQuantity: number | null;
  sortOrder: number;
};

/** One line on a tab, with the name and price copied when it was added. */
export type TabLine = {
  lineId: string;
  tabId: string;
  menuItemId: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  currency: string;
  /** lineCents: quantity times unit price. */
  lineCents: number;
  /** ISO instant from the database's clock. */
  addedAt: string;
  /** Null while it is on the tab; set in the reply that took it off. */
  removedAt: string | null;
};

/** FloorTab (POS1) with POS3's lines: what every floor reply's tab is once POS3 is in. */
export type TabWithLines = FloorTab;

/** GET /menu. */
export type MenuReply = {
  venueId: string;
  currency: string;
  /** Shown and hidden, by sortOrder, then name (by code point), then id. */
  items: MenuItem[];
};

/** POST /menu, PATCH /menu/:itemId. */
export type MenuItemReply = { item: MenuItem };

/** POST /tabs/:tabId/lines, PATCH and DELETE .../lines/:lineId: the line, the item with its stock after the step, and the whole tab. */
export type TabLineReply = { line: TabLine; item: MenuItem; tab: TabWithLines; asOf: string };
