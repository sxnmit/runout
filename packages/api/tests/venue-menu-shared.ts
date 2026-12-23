// Shared by the POS3 menu and order tests: venue-menu-routes.test.ts (PGlite),
// venue-menu-postgres.test.ts and venue-menu-races.test.ts (real Postgres 16).
// Not a test file by itself (no .test. in the name). Written test-first by the
// Team C Tester; the contract is ../src/venue-menu-contract.ts. Built on the
// floor's harness (venue-floor-shared.ts): the same venue, staff, tables,
// rates and signed tokens, plus a menu written by SQL as the database's owner
// with fixed ids.

import assert from "node:assert/strict";
import { orderSubtotalCents } from "@runout/domain/venue";
import { NO_SUCH_VENUE } from "@runout/domain/venue-floor";
import { ITEM_HIDDEN, LINE_ALREADY_REMOVED, MENU_MANAGERS_ONLY, notEnoughStock, TAB_CLOSED, VOID_REASON_NEEDED } from "@runout/domain/venue-menu";
import { handleVenueMenu } from "../src/server/index.ts";
import type { FloorTab } from "../src/venue-floor-contract.ts";
import type { MenuItemReply, MenuReply, TabLineReply } from "../src/venue-menu-contract.ts";
import {
  closeTabOldPath,
  ELSEWHERE,
  floor,
  HALL,
  MANAGER,
  MISSING,
  ok,
  openTab,
  OTHER_OWNER,
  OUTSIDER,
  OWNER,
  R_STD,
  readTab,
  refused,
  send,
  STAFF,
  start,
  T1,
  type FloorEnv,
  type Sent,
} from "./venue-floor-shared.ts";

export const I_COLA = "33000000-0000-4000-8000-000000000001"; // $3.00, unlimited, Drinks
export const I_BEER = "33000000-0000-4000-8000-000000000002"; // $7.50, 5 in stock, Drinks
export const I_WINGS = "33000000-0000-4000-8000-000000000003"; // $12.99, 1 in stock, Food
export const I_HIDDEN = "33000000-0000-4000-8000-000000000004"; // $5.00, hidden, Food
export const I_ELSE = "33000000-0000-4000-8000-000000000009"; // Elsewhere's, $2.50

/** The hall's menu and Elsewhere's one item, as the database's owner writes them (currency left out: the venue's is filled in). Add after SEED_SQL. */
export const MENU_SEED_SQL = `
  insert into venue.menu_items (id, venue_id, name, category, price_cents, available, stock_quantity, sort_order) values
    ('${I_COLA}', '${HALL}', 'Cola', 'Drinks', 300, true, null, 0),
    ('${I_BEER}', '${HALL}', 'Beer', 'Drinks', 750, true, 5, 1),
    ('${I_WINGS}', '${HALL}', 'Wings', 'Food', 1299, true, 1, 2),
    ('${I_HIDDEN}', '${HALL}', 'Old special', 'Food', 500, false, null, 3),
    ('${I_ELSE}', '${ELSEWHERE}', 'Their cola', 'Drinks', 250, true, null, 0);
`;

export const V = `/api/v1/venues/${HALL}`;
export const menuPath = (venue = HALL) => `/api/v1/venues/${venue}/menu`;
export const linesPath = (tabId: string, venue = HALL) => `/api/v1/venues/${venue}/tabs/${tabId}/lines`;

/** A menu or order route, as `user` (null: no token), at the env's clock. */
export const menuCall = <T>(env: FloorEnv, user: string | null, method: string, path: string, body?: unknown, raw?: { text: string; contentType: string | null }): Promise<Sent<T>> =>
  send<T>(handleVenueMenu, env.deps, env.now(), user, method, path, body, raw);

export const readMenu = (env: FloorEnv, user: string, venue = HALL) => menuCall<MenuReply>(env, user, "GET", menuPath(venue));
export const addItem = (env: FloorEnv, user: string, body: Record<string, unknown>, venue = HALL) => menuCall<MenuItemReply>(env, user, "POST", menuPath(venue), body);
export const changeItem = (env: FloorEnv, user: string, id: string, body: Record<string, unknown>, venue = HALL) =>
  menuCall<MenuItemReply>(env, user, "PATCH", `${menuPath(venue)}/${id}`, body);
export const addLine = (env: FloorEnv, user: string, tabId: string, body: Record<string, unknown>, venue = HALL) =>
  menuCall<TabLineReply>(env, user, "POST", linesPath(tabId, venue), body);
/** Voids a line: DELETE with its reason (decisions.md, Dec 23 POS3: a reason is required). */
export const removeLine = (env: FloorEnv, user: string, tabId: string, lineId: string, venue = HALL, reason: unknown = "Rang up by mistake") =>
  menuCall<TabLineReply>(env, user, "DELETE", `${linesPath(tabId, venue)}/${lineId}`, { reason });
/** Changes a line's quantity: PATCH with { quantity } (decisions.md, Dec 23 POS3). */
export const changeLine = (env: FloorEnv, user: string, tabId: string, lineId: string, body: Record<string, unknown>, venue = HALL) =>
  menuCall<TabLineReply>(env, user, "PATCH", `${linesPath(tabId, venue)}/${lineId}`, body);

/** Opens a walk-up tab through the floor routes and returns its id. */
export async function newTab(env: FloorEnv, label = "Walk-up", user = STAFF, venue = HALL): Promise<string> {
  return (await ok(openTab(env, user, label, venue), `open ${label}`)).tab.tabId;
}

/** An item's stock count as the database has it. */
export async function stockOf(env: FloorEnv, item: string): Promise<number | null> {
  const rows = await env.admin("select stock_quantity as s from venue.menu_items where id = $1::uuid", [item]);
  return rows[0].s === null ? null : Number(rows[0].s);
}

/**
 * Puts a table time's start at `startedMs`, as the database's owner (0006
 * lets nobody else): table time starts on the database's clock, the test's
 * clock is START (Dec 11), so without this the running total is 0.
 */
export async function pinStartedAt(env: FloorEnv, tableTimeId: string, startedMs: number) {
  await env.admin("alter table venue.sessions disable trigger change_session");
  await env.admin("alter table venue.sessions disable trigger keep_ended_session");
  await env.admin("update venue.sessions set started_at = $2::timestamptz where id = $1::uuid", [tableTimeId, new Date(startedMs).toISOString()]);
  await env.admin("alter table venue.sessions enable trigger keep_ended_session");
  await env.admin("alter table venue.sessions enable trigger change_session");
}

/** The quantity log (venue.order_line_changes), oldest first. */
export async function lineChanges(env: FloorEnv): Promise<[line: string, from: number, to: number, by: string | null][]> {
  const rows = await env.admin("select line_id::text as line, from_quantity as f, to_quantity as t, changed_by::text as by from venue.order_line_changes order by changed_at, id");
  return rows.map((r) => [String(r.line), Number(r.f), Number(r.t), r.by === null ? null : String(r.by)]);
}

export async function lineCount(env: FloorEnv): Promise<number> {
  return Number((await env.admin("select count(*)::int as n from venue.order_lines"))[0].n);
}

/** Every row of the menu tables, as text: what "nothing written" compares. */
export async function menuRows(env: FloorEnv): Promise<string> {
  const rows = await env.admin(
    `select (select coalesce(jsonb_agg(to_jsonb(m) order by m.id), '[]') from venue.menu_items m)::text as items,
            (select coalesce(jsonb_agg(to_jsonb(l) order by l.id), '[]') from venue.order_lines l)::text as lines`,
  );
  return JSON.stringify(rows[0]);
}

/** A tab's lines add up: itemsCents is orderSubtotalCents over them, each lineCents is quantity times unit price. */
export function assertTabAddsUp(tab: FloorTab, what: string) {
  for (const l of tab.lines) assert.equal(l.lineCents, l.quantity * l.unitPriceCents, `${what}: ${l.name}'s line`);
  assert.equal(tab.itemsCents, orderSubtotalCents(tab.lines), `${what}: itemsCents`);
  assert.ok(tab.lines.every((l) => l.removedAt === null), `${what}: only lines still on the tab are listed`);
}

// ---------------------------------------------------------------------------
// POS3 acceptance, run on PGlite and on Postgres 16 (each case on a fresh
// database: SEED_SQL + MENU_SEED_SQL)
// ---------------------------------------------------------------------------

export type MenuCase = [name: string, run: (env: FloorEnv) => Promise<void>];

export const MENU_CASES: MenuCase[] = [
  [
    "the menu: any staff reads every item, shown and hidden, by sort order, in the venue's currency; another venue's items are not there",
    async (env) => {
      for (const user of [OWNER, MANAGER, STAFF]) {
        const m = await ok(readMenu(env, user), `menu as ${user}`);
        assert.equal(m.venueId, HALL);
        assert.equal(m.currency, "CAD");
        assert.deepEqual(
          m.items.map((i) => [i.menuItemId, i.name, i.category, i.priceCents, i.currency, i.available, i.stockQuantity, i.sortOrder]),
          [
            [I_COLA, "Cola", "Drinks", 300, "CAD", true, null, 0],
            [I_BEER, "Beer", "Drinks", 750, "CAD", true, 5, 1],
            [I_WINGS, "Wings", "Food", 1299, "CAD", true, 1, 2],
            [I_HIDDEN, "Old special", "Food", 500, "CAD", false, null, 3],
          ],
        );
      }
      const theirs = await ok(readMenu(env, OTHER_OWNER, ELSEWHERE), "Elsewhere's menu");
      assert.deepEqual(theirs.items.map((i) => i.menuItemId), [I_ELSE]);
    },
  ],
  [
    "a manager adds an item: the name trimmed, shown, unlimited and in the venue's currency unless said otherwise; it is on the menu at once",
    async (env) => {
      const { item } = await ok(addItem(env, MANAGER, { name: "  Nachos  ", priceCents: 1100 }), "add");
      assert.deepEqual({ ...item, menuItemId: "x" }, {
        menuItemId: "x",
        name: "Nachos",
        category: null,
        priceCents: 1100,
        currency: "CAD",
        available: true,
        stockQuantity: null,
        sortOrder: 0,
      });
      const full = await ok(addItem(env, OWNER, { name: "Fries", category: " Food ", priceCents: 600, available: false, stockQuantity: 12, sortOrder: 9 }), "add all");
      assert.deepEqual([full.item.category, full.item.available, full.item.stockQuantity, full.item.sortOrder], ["Food", false, 12, 9]);
      const m = await ok(readMenu(env, STAFF), "menu");
      assert.ok(m.items.some((i) => i.menuItemId === item.menuItemId && i.name === "Nachos"));
      assert.equal(m.items.at(-1)?.menuItemId, full.item.menuItemId, "sort order 9 comes last");
    },
  ],
  [
    "a manager changes an item: fields left out keep their values; category null clears it; stockQuantity null is unlimited; a number sets the count outright",
    async (env) => {
      const priced = await ok(changeItem(env, MANAGER, I_BEER, { priceCents: 800 }), "price");
      assert.deepEqual([priced.item.name, priced.item.category, priced.item.priceCents, priced.item.stockQuantity, priced.item.available], ["Beer", "Drinks", 800, 5, true]);
      const cleared = await ok(changeItem(env, MANAGER, I_BEER, { category: null }), "clear category");
      assert.equal(cleared.item.category, null);
      const unlimited = await ok(changeItem(env, OWNER, I_BEER, { stockQuantity: null }), "unlimited");
      assert.equal(unlimited.item.stockQuantity, null);
      const counted = await ok(changeItem(env, OWNER, I_BEER, { stockQuantity: 24 }), "count");
      assert.equal(counted.item.stockQuantity, 24);
      assert.equal(await stockOf(env, I_BEER), 24);
      const hidden = await ok(changeItem(env, MANAGER, I_BEER, { available: false }), "hide");
      assert.deepEqual([hidden.item.available, hidden.item.priceCents, hidden.item.stockQuantity], [false, 800, 24]);
      await refused(changeItem(env, MANAGER, MISSING, { priceCents: 1 }), 404, "not-found", "no such item", undefined, "itemId");
      await refused(changeItem(env, MANAGER, I_ELSE, { priceCents: 1 }), 404, "not-found", "another venue's item", undefined, "itemId");
      await refused(changeItem(env, MANAGER, "not-a-uuid", { priceCents: 1 }), 404, "not-found", "not an id", undefined, "itemId");
      assert.equal(Number((await env.admin("select price_cents from venue.menu_items where id = $1::uuid", [I_ELSE]))[0].price_cents), 250, "theirs untouched");
    },
  ],
  [
    "roles: staff get 403 on the menu's changes and write nothing; someone not on the staff gets 404 for the venue on every route",
    async (env) => {
      const tab = await newTab(env);
      const before = await menuRows(env);
      await refused(addItem(env, STAFF, { name: "Mine", priceCents: 1 }), 403, "forbidden", "staff add", MENU_MANAGERS_ONLY);
      await refused(changeItem(env, STAFF, I_COLA, { priceCents: 1 }), 403, "forbidden", "staff change", MENU_MANAGERS_ONLY);
      assert.equal(await menuRows(env), before, "nothing written");
      for (const user of [OUTSIDER, OTHER_OWNER]) {
        const sends: [string, Promise<Sent<unknown>>][] = [
          ["menu", readMenu(env, user)],
          ["add item", addItem(env, user, { name: "X", priceCents: 1 })],
          ["change item", changeItem(env, user, I_COLA, { priceCents: 1 })],
          ["add line", addLine(env, user, tab, { menuItemId: I_COLA })],
          ["remove line", removeLine(env, user, tab, MISSING)],
        ];
        for (const [what, sent] of sends) {
          const s = await refused(sent, 404, "not-found", `${what} as ${user}`, NO_SUCH_VENUE);
          assert.deepEqual(s.error?.fields, [], `${what}: no field, so nothing says what exists`);
        }
      }
      const s = await refused(readMenu(env, STAFF, "30000000-0000-4000-8000-0000000000ff"), 404, "not-found", "no such venue", NO_SUCH_VENUE);
      assert.deepEqual(s.error?.fields, []);
      assert.equal(await menuRows(env), before, "nothing written");
    },
  ],
  [
    "staff put two beers on a tab: the line copies the name and price, stock goes down, and the tab's total shows on the tab and on the floor",
    async (env) => {
      const tab = await newTab(env, "Sam");
      const r = await ok(addLine(env, STAFF, tab, { menuItemId: I_BEER, quantity: 2 }), "two beers");
      assert.deepEqual(
        [r.line.tabId, r.line.menuItemId, r.line.name, r.line.quantity, r.line.unitPriceCents, r.line.currency, r.line.lineCents, r.line.removedAt],
        [tab, I_BEER, "Beer", 2, 750, "CAD", 1500, null],
      );
      assert.ok(!Number.isNaN(Date.parse(r.line.addedAt)), "addedAt is an instant");
      assert.equal(r.item.stockQuantity, 3, "the reply's item has the stock after the step");
      assert.equal(await stockOf(env, I_BEER), 3);
      assert.equal(r.tab.tabId, tab);
      assert.deepEqual(r.tab.lines.map((l) => l.lineId), [r.line.lineId]);
      assert.equal(r.tab.itemsCents, 1500);
      assertTabAddsUp(r.tab, "add reply");
      const one = await ok(addLine(env, MANAGER, tab, { menuItemId: I_COLA }), "a cola, quantity left out");
      assert.equal(one.line.quantity, 1);
      assert.equal(one.tab.itemsCents, 1800);
      assert.deepEqual(one.tab.lines.map((l) => l.name), ["Beer", "Cola"], "oldest first");
      const read = await ok(readTab(env, STAFF, tab), "GET the tab");
      assert.equal(read.tab.itemsCents, 1800);
      assert.deepEqual(read.tab.lines, one.tab.lines);
      const f = await ok(floor(env, STAFF), "the floor");
      const onFloor = f.tabs.find((t) => t.tabId === tab);
      assert.ok(onFloor, "the open tab is on the floor");
      assert.equal(onFloor.itemsCents, 1800);
      assertTabAddsUp(onFloor, "floor");
      assert.equal(onFloor.tableCents, 0, "no table time yet");
    },
  ],
  [
    "a tab with table time and food: the floor's tab shows both totals, and starting table time on it keeps its lines",
    async (env) => {
      const tab = await newTab(env, "Lee");
      await ok(addLine(env, STAFF, tab, { menuItemId: I_WINGS }), "wings");
      const s = await ok(start(env, STAFF, { tableId: T1, rateId: R_STD, tabId: tab }), "table time on the tab");
      assert.equal(s.tab.itemsCents, 1299, "the start reply's tab carries its lines");
      assert.deepEqual(s.tab.lines.map((l) => l.menuItemId), [I_WINGS]);
      // Table time starts on the database's clock (today); put it at the test's clock first.
      await pinStartedAt(env, s.tableTime.tableTimeId, env.now());
      env.setNow(env.now() + 30 * 60_000);
      const f = await ok(floor(env, STAFF), "the floor half an hour on");
      const t = f.tabs.find((x) => x.tabId === tab);
      assert.ok(t);
      assert.equal(t.itemsCents, 1299);
      assert.ok(t.tableCents > 0, "and its table time so far");
    },
  ],
  [
    "stock: never below zero; asking for more than is left says how many are left; unlimited never runs out; a manager's new count lets staff add again",
    async (env) => {
      const tab = await newTab(env);
      await ok(addLine(env, STAFF, tab, { menuItemId: I_WINGS }), "the last wings");
      const before = await menuRows(env);
      await refused(addLine(env, STAFF, tab, { menuItemId: I_WINGS }), 409, "conflict", "sold out", notEnoughStock(0));
      await refused(addLine(env, STAFF, tab, { menuItemId: I_BEER, quantity: 6 }), 409, "conflict", "six of five", notEnoughStock(5));
      assert.equal(await menuRows(env), before, "a refused add writes nothing and takes no stock");
      await ok(addLine(env, STAFF, tab, { menuItemId: I_BEER, quantity: 5 }), "all five");
      assert.equal(await stockOf(env, I_BEER), 0);
      await ok(addLine(env, STAFF, tab, { menuItemId: I_COLA, quantity: 99 }), "99 colas");
      await ok(addLine(env, STAFF, tab, { menuItemId: I_COLA, quantity: 99 }), "99 more");
      assert.equal(await stockOf(env, I_COLA), null, "unlimited stays unlimited");
      await ok(changeItem(env, MANAGER, I_WINGS, { stockQuantity: 2 }), "a delivery");
      await ok(addLine(env, STAFF, tab, { menuItemId: I_WINGS, quantity: 2 }), "wings again");
      assert.equal(await stockOf(env, I_WINGS), 0);
      const neg = await env.admin("select count(*)::int as n from venue.menu_items where stock_quantity < 0");
      assert.equal(Number(neg[0].n), 0);
    },
  ],
  [
    "hidden items: can't be added (409), lines already on a tab stay when an item is hidden, and showing it again lets staff add it",
    async (env) => {
      const tab = await newTab(env);
      const before = await menuRows(env);
      await refused(addLine(env, STAFF, tab, { menuItemId: I_HIDDEN }), 409, "conflict", "hidden", ITEM_HIDDEN);
      assert.equal(await menuRows(env), before);
      const cola = await ok(addLine(env, STAFF, tab, { menuItemId: I_COLA }), "cola");
      await ok(changeItem(env, MANAGER, I_COLA, { available: false }), "hide cola");
      const read = await ok(readTab(env, STAFF, tab), "the tab");
      assert.deepEqual(read.tab.lines.map((l) => l.lineId), [cola.line.lineId], "the line stays");
      await refused(addLine(env, STAFF, tab, { menuItemId: I_COLA }), 409, "conflict", "now hidden", ITEM_HIDDEN);
      await ok(changeItem(env, MANAGER, I_HIDDEN, { available: true }), "show the special");
      await ok(addLine(env, STAFF, tab, { menuItemId: I_HIDDEN }), "the special");
    },
  ],
  [
    "a closed tab takes no lines and gives none back (409), and its stock is untouched",
    async (env) => {
      const tab = await newTab(env);
      const beer = await ok(addLine(env, STAFF, tab, { menuItemId: I_BEER, quantity: 2 }), "beers");
      await closeTabOldPath(env, STAFF, tab);
      const before = await menuRows(env);
      await refused(addLine(env, STAFF, tab, { menuItemId: I_COLA }), 409, "conflict", "add to closed", TAB_CLOSED);
      await refused(removeLine(env, MANAGER, tab, beer.line.lineId), 409, "conflict", "take off a closed tab", TAB_CLOSED);
      assert.equal(await menuRows(env), before, "nothing written, no stock moved");
      assert.equal(await stockOf(env, I_BEER), 3);
      const read = await ok(readTab(env, STAFF, tab), "a closed tab still reads");
      assert.equal(read.tab.itemsCents, 1500, "with what was on it");
    },
  ],
  [
    "taking a line off: any staff, stock goes back, the line leaves the tab's total but keeps its row; a second take-off is 409",
    async (env) => {
      const tab = await newTab(env);
      const beer = await ok(addLine(env, STAFF, tab, { menuItemId: I_BEER, quantity: 3 }), "three beers");
      await ok(addLine(env, STAFF, tab, { menuItemId: I_COLA }), "a cola");
      assert.equal(await stockOf(env, I_BEER), 2);
      const off = await ok(removeLine(env, STAFF, tab, beer.line.lineId), "take the beers off");
      assert.equal(off.line.lineId, beer.line.lineId);
      assert.ok(off.line.removedAt && !Number.isNaN(Date.parse(off.line.removedAt)), "the reply's line says when it came off");
      assert.equal(off.item.stockQuantity, 5, "all three back");
      assert.equal(await stockOf(env, I_BEER), 5);
      assert.deepEqual(off.tab.lines.map((l) => l.name), ["Cola"]);
      assert.equal(off.tab.itemsCents, 300);
      assertTabAddsUp(off.tab, "remove reply");
      const kept = await env.admin("select removed_by::text as by, removed_at is not null as off, quantity from venue.order_lines where id = $1::uuid", [beer.line.lineId]);
      assert.deepEqual(kept.map((r) => [r.by, r.off, Number(r.quantity)]), [[STAFF, true, 3]], "the row stays, with who took it off");
      const before = await menuRows(env);
      await refused(removeLine(env, MANAGER, tab, beer.line.lineId), 409, "conflict", "twice", LINE_ALREADY_REMOVED);
      assert.equal(await menuRows(env), before, "a second take-off puts nothing back");
      // An item made unlimited since takes nothing back.
      const cola = (await ok(readTab(env, STAFF, tab), "tab")).tab.lines[0];
      await ok(changeItem(env, MANAGER, I_WINGS, { stockQuantity: 1 }), "wings");
      const wings = await ok(addLine(env, STAFF, tab, { menuItemId: I_WINGS }), "wings");
      await ok(changeItem(env, MANAGER, I_WINGS, { stockQuantity: null }), "wings unlimited now");
      await ok(removeLine(env, STAFF, tab, wings.line.lineId), "wings off");
      assert.equal(await stockOf(env, I_WINGS), null, "unlimited stays unlimited");
      assert.equal(cola.name, "Cola");
    },
  ],
  [
    "voids: any staff voids a line with a reason; the line keeps its row with who, when and why (cleaned), and the reason is never in the reply",
    async (env) => {
      const tab = await newTab(env);
      const beer = await ok(addLine(env, STAFF, tab, { menuItemId: I_BEER, quantity: 2 }), "beers");
      const cola = await ok(addLine(env, STAFF, tab, { menuItemId: I_COLA }), "cola");
      const wings = await ok(addLine(env, STAFF, tab, { menuItemId: I_WINGS }), "wings");
      const off = await ok(removeLine(env, STAFF, tab, beer.line.lineId, HALL, "  Rang up twice  "), "staff void");
      assert.equal(off.item.stockQuantity, 5, "both beers back");
      assert.ok(off.line.removedAt && !Number.isNaN(Date.parse(off.line.removedAt)));
      assert.ok(!JSON.stringify(off).includes("Rang up twice"), "the reason is for the venue's records, not the reply");
      assert.ok(!JSON.stringify(off).includes(STAFF), "nor who voided it");
      await ok(removeLine(env, MANAGER, tab, cola.line.lineId, HALL, "Spilled"), "manager void");
      await ok(removeLine(env, OWNER, tab, wings.line.lineId, HALL, "Sent back"), "owner void");
      const rows = await env.admin(
        `select id::text as id, removed_by::text as by, removed_reason as reason, removed_at is not null as off from venue.order_lines where tab_id = $1::uuid order by added_at, id`,
        [tab],
      );
      assert.deepEqual(
        rows.map((r) => [r.id, r.by, r.reason, r.off]),
        [
          [beer.line.lineId, STAFF, "Rang up twice", true],
          [cola.line.lineId, MANAGER, "Spilled", true],
          [wings.line.lineId, OWNER, "Sent back", true],
        ],
      );
      assert.deepEqual((await ok(readTab(env, STAFF, tab), "tab")).tab.lines, [], "all three off the tab");
    },
  ],
  [
    "a void needs a reason: none, blank or over 120 characters is 400 naming reason; a paid line (its tab closed) is 409; someone not on the staff is 404; nothing is written",
    async (env) => {
      const tab = await newTab(env);
      const beer = await ok(addLine(env, STAFF, tab, { menuItemId: I_BEER }), "beer");
      const before = await menuRows(env);
      const path = `${linesPath(tab)}/${beer.line.lineId}`;
      for (const [what, sent, field] of [
        ["an empty body", menuCall(env, STAFF, "DELETE", path, {}), "reason"],
        ["a null reason", removeLine(env, STAFF, tab, beer.line.lineId, HALL, null), "reason"],
        ["a number", removeLine(env, STAFF, tab, beer.line.lineId, HALL, 5), "reason"],
        ["the reason and a quantity", menuCall(env, STAFF, "DELETE", path, { reason: "Why", quantity: 1 }), undefined],
      ] as const) {
        await refused(sent, 400, "invalid", what, undefined, field);
      }
      for (const blank of ["", "   ", "\u3000\n"]) {
        await refused(removeLine(env, MANAGER, tab, beer.line.lineId, HALL, blank), 400, "invalid", `blank ${JSON.stringify(blank)}`, VOID_REASON_NEEDED, "reason");
      }
      await refused(removeLine(env, STAFF, tab, beer.line.lineId, HALL, "x".repeat(121)), 400, "invalid", "too long", "A reason can be at most 120 characters.", "reason");
      await refused(menuCall(env, STAFF, "DELETE", path), 415, "unsupported-media-type", "no body at all");
      for (const user of [OUTSIDER, OTHER_OWNER]) {
        const s = await refused(removeLine(env, user, tab, beer.line.lineId), 404, "not-found", `void as ${user}`, NO_SUCH_VENUE);
        assert.deepEqual(s.error?.fields, []);
      }
      assert.equal(await menuRows(env), before, "nothing written, no stock moved");
      await closeTabOldPath(env, STAFF, tab);
      await refused(removeLine(env, OWNER, tab, beer.line.lineId), 409, "conflict", "a paid line", TAB_CLOSED);
      assert.equal(await menuRows(env), before, "a paid line stays as it was");
    },
  ],
  [
    "quantity edits: any staff sets an open tab's line to a new quantity; stock follows, the price stays, the tab's total updates, and each change is logged with who",
    async (env) => {
      const tab = await newTab(env);
      const beer = await ok(addLine(env, STAFF, tab, { menuItemId: I_BEER }), "a beer");
      await ok(changeItem(env, MANAGER, I_BEER, { priceCents: 900 }), "beer costs more now");
      const up = await ok(changeLine(env, STAFF, tab, beer.line.lineId, { quantity: 3 }), "three");
      assert.deepEqual(
        [up.line.lineId, up.line.quantity, up.line.unitPriceCents, up.line.lineCents, up.line.removedAt],
        [beer.line.lineId, 3, 750, 2250, null],
        "the price copied when it was added",
      );
      assert.equal(up.item.stockQuantity, 2, "two more taken");
      assert.equal(await stockOf(env, I_BEER), 2);
      assert.equal(up.tab.itemsCents, 2250);
      assertTabAddsUp(up.tab, "edit reply");
      const down = await ok(changeLine(env, MANAGER, tab, beer.line.lineId, { quantity: 1 }), "back to one");
      assert.equal(down.item.stockQuantity, 4);
      assert.equal(down.tab.itemsCents, 750);
      await ok(changeLine(env, OWNER, tab, beer.line.lineId, { quantity: 5 }), "five: all that's left");
      assert.equal(await stockOf(env, I_BEER), 0);
      const same = await ok(changeLine(env, STAFF, tab, beer.line.lineId, { quantity: 5 }), "the same again");
      assert.equal(same.line.quantity, 5);
      assert.deepEqual(await lineChanges(env), [
        [beer.line.lineId, 1, 3, STAFF],
        [beer.line.lineId, 3, 1, MANAGER],
        [beer.line.lineId, 1, 5, OWNER],
      ], "one row per change; the same quantity again writes none");
      const read = await ok(readTab(env, STAFF, tab), "GET the tab");
      assert.deepEqual(read.tab.lines.map((l) => [l.lineId, l.quantity]), [[beer.line.lineId, 5]]);
      const f = await ok(floor(env, STAFF), "the floor");
      assert.equal(f.tabs.find((t) => t.tabId === tab)?.itemsCents, 3750);
      // Unlimited: no count to move.
      const cola = await ok(addLine(env, STAFF, tab, { menuItemId: I_COLA }), "cola");
      await ok(changeLine(env, STAFF, tab, cola.line.lineId, { quantity: 99 }), "99 colas");
      assert.equal(await stockOf(env, I_COLA), null);
    },
  ],
  [
    "quantity edits are refused and write nothing: more than is left (409), more of a hidden item (409), a paid line or a voided one (409), out of range (400), another tab's line (404), not on the staff (404)",
    async (env) => {
      const tab = await newTab(env);
      const other = await newTab(env, "Other");
      const wings = await ok(addLine(env, STAFF, tab, { menuItemId: I_WINGS }), "the last wings");
      const beer = await ok(addLine(env, STAFF, tab, { menuItemId: I_BEER, quantity: 2 }), "two beers");
      const before = await menuRows(env);
      const log = (await lineChanges(env)).length;
      await refused(changeLine(env, STAFF, tab, wings.line.lineId, { quantity: 2 }), 409, "conflict", "sold out", notEnoughStock(0));
      await refused(changeLine(env, STAFF, tab, beer.line.lineId, { quantity: 6 }), 409, "conflict", "four more with three left", notEnoughStock(3));
      for (const [what, body, field] of [
        ["quantity 0 (void it instead)", { quantity: 0 }, "quantity"],
        ["quantity 100", { quantity: 100 }, "quantity"],
        ["quantity 1.5", { quantity: 1.5 }, "quantity"],
        ["quantity as text", { quantity: "2" }, "quantity"],
        ["no quantity", {}, "quantity"],
        ["a price", { quantity: 2, unitPriceCents: 1 }, undefined],
        ["another item", { quantity: 2, menuItemId: I_COLA }, undefined],
      ] as const) {
        await refused(changeLine(env, STAFF, tab, beer.line.lineId, body), 400, "invalid", what, undefined, field);
      }
      await refused(changeLine(env, STAFF, other, beer.line.lineId, { quantity: 1 }), 404, "not-found", "a line of another tab", undefined, "lineId");
      await refused(changeLine(env, STAFF, tab, MISSING, { quantity: 1 }), 404, "not-found", "no such line", undefined, "lineId");
      for (const user of [OUTSIDER, OTHER_OWNER]) {
        const s = await refused(changeLine(env, user, tab, beer.line.lineId, { quantity: 1 }), 404, "not-found", `edit as ${user}`, NO_SUCH_VENUE);
        assert.deepEqual(s.error?.fields, []);
      }
      assert.equal(await menuRows(env), before, "nothing written, no stock moved");
      // Hidden: no more of it, but fewer is fine.
      await ok(changeItem(env, MANAGER, I_BEER, { available: false }), "hide beer");
      await refused(changeLine(env, STAFF, tab, beer.line.lineId, { quantity: 3 }), 409, "conflict", "more of a hidden item", ITEM_HIDDEN);
      await ok(changeLine(env, STAFF, tab, beer.line.lineId, { quantity: 1 }), "fewer of a hidden item");
      // A voided line, then a paid one.
      await ok(removeLine(env, STAFF, tab, wings.line.lineId), "void the wings");
      await refused(changeLine(env, STAFF, tab, wings.line.lineId, { quantity: 1 }), 409, "conflict", "a voided line", LINE_ALREADY_REMOVED);
      await closeTabOldPath(env, STAFF, tab);
      const paid = await menuRows(env);
      await refused(changeLine(env, MANAGER, tab, beer.line.lineId, { quantity: 2 }), 409, "conflict", "a paid line", TAB_CLOSED);
      assert.equal(await menuRows(env), paid, "a paid line stays as it was");
      assert.equal((await lineChanges(env)).length, log + 1, "only the one edit that went through is logged");
    },
  ],
  [
    "lines are on this venue's tabs only: another tab's line, another venue's tab or item, a table time's id or no such row is 404 naming the field",
    async (env) => {
      const tab = await newTab(env, "Ours");
      const other = await newTab(env, "Also ours");
      const theirs = await newTab(env, "Theirs", OTHER_OWNER, ELSEWHERE);
      const tt = await ok(start(env, STAFF, { tableId: T1, rateId: R_STD }), "table time");
      const line = await ok(addLine(env, STAFF, tab, { menuItemId: I_COLA }), "cola");
      const before = await menuRows(env);
      await refused(addLine(env, STAFF, theirs, { menuItemId: I_COLA }), 404, "not-found", "their tab by our address", undefined, "tabId");
      await refused(addLine(env, OTHER_OWNER, theirs, { menuItemId: I_COLA }, ELSEWHERE), 404, "not-found", "our item on their tab", undefined, "menuItemId");
      await refused(addLine(env, STAFF, tab, { menuItemId: I_ELSE }), 404, "not-found", "their item on our tab", undefined, "menuItemId");
      await refused(addLine(env, STAFF, tab, { menuItemId: MISSING }), 404, "not-found", "no such item", undefined, "menuItemId");
      await refused(addLine(env, STAFF, MISSING, { menuItemId: I_COLA }), 404, "not-found", "no such tab", undefined, "tabId");
      await refused(addLine(env, STAFF, "not-a-uuid", { menuItemId: I_COLA }), 404, "not-found", "not an id", undefined, "tabId");
      await refused(addLine(env, STAFF, tt.tableTime.tableTimeId, { menuItemId: I_COLA }), 404, "not-found", "a table time is not a tab", undefined, "tabId");
      await refused(removeLine(env, STAFF, other, line.line.lineId), 404, "not-found", "a line of another tab", undefined, "lineId");
      await refused(removeLine(env, STAFF, tab, MISSING), 404, "not-found", "no such line", undefined, "lineId");
      await refused(removeLine(env, OTHER_OWNER, theirs, line.line.lineId, ELSEWHERE), 404, "not-found", "our line by their address", undefined, "lineId");
      assert.equal(await menuRows(env), before, "nothing written");
    },
  ],
  [
    "prices are copied: a price or name change after an add changes no line; the next add takes the new price",
    async (env) => {
      const tab = await newTab(env);
      await ok(addLine(env, STAFF, tab, { menuItemId: I_COLA, quantity: 2 }), "two at $3");
      await ok(changeItem(env, MANAGER, I_COLA, { name: "Coca-Cola", priceCents: 350 }), "new name and price");
      const later = await ok(addLine(env, STAFF, tab, { menuItemId: I_COLA }), "one at $3.50");
      assert.deepEqual(
        later.tab.lines.map((l) => [l.name, l.quantity, l.unitPriceCents, l.lineCents]),
        [
          ["Cola", 2, 300, 600],
          ["Coca-Cola", 1, 350, 350],
        ],
      );
      assert.equal(later.tab.itemsCents, 950);
    },
  ],
  [
    "strict bodies: no caller can send its own price, currency, venue or who-added; prices, quantities and names out of range are 400 with the field",
    async (env) => {
      const tab = await newTab(env);
      const before = await menuRows(env);
      for (const [what, sent, field] of [
        ["line with a price", addLine(env, STAFF, tab, { menuItemId: I_COLA, unitPriceCents: 1 }), undefined],
        ["line with a currency", addLine(env, STAFF, tab, { menuItemId: I_COLA, currency: "USD" }), undefined],
        ["line with a venue", addLine(env, STAFF, tab, { menuItemId: I_COLA, venueId: HALL }), undefined],
        ["line with who added", addLine(env, STAFF, tab, { menuItemId: I_COLA, addedBy: OWNER }), undefined],
        ["quantity 0", addLine(env, STAFF, tab, { menuItemId: I_COLA, quantity: 0 }), "quantity"],
        ["quantity 100", addLine(env, STAFF, tab, { menuItemId: I_COLA, quantity: 100 }), "quantity"],
        ["quantity 1.5", addLine(env, STAFF, tab, { menuItemId: I_COLA, quantity: 1.5 }), "quantity"],
        ["no item", addLine(env, STAFF, tab, {}), "menuItemId"],
        ["item not an id", addLine(env, STAFF, tab, { menuItemId: "cola" }), "menuItemId"],
        ["item with a currency", addItem(env, MANAGER, { name: "X", priceCents: 100, currency: "USD" }), undefined],
        ["item with a venue", addItem(env, MANAGER, { name: "X", priceCents: 100, venueId: ELSEWHERE }), undefined],
        ["price below 0", addItem(env, MANAGER, { name: "X", priceCents: -1 }), "priceCents"],
        ["price over $10,000", addItem(env, MANAGER, { name: "X", priceCents: 1_000_001 }), "priceCents"],
        ["price in dollars", addItem(env, MANAGER, { name: "X", priceCents: 3.5 }), "priceCents"],
        ["stock below 0", addItem(env, MANAGER, { name: "X", priceCents: 100, stockQuantity: -1 }), "stockQuantity"],
        ["no name", addItem(env, MANAGER, { name: "   ", priceCents: 100 }), "name"],
        ["long name", addItem(env, MANAGER, { name: "x".repeat(61), priceCents: 100 }), "name"],
        ["long category", addItem(env, MANAGER, { name: "X", category: "y".repeat(41), priceCents: 100 }), "category"],
        ["empty change", changeItem(env, MANAGER, I_COLA, {}), undefined],
        ["change to no name", changeItem(env, MANAGER, I_COLA, { name: "" }), "name"],
        ["change with an id", changeItem(env, MANAGER, I_COLA, { menuItemId: I_BEER }), undefined],
      ] as const) {
        await refused(sent, 400, "invalid", what, undefined, field);
      }
      const named = await refused(addItem(env, MANAGER, { name: "", priceCents: 100 }), 400, "invalid", "the name's words");
      assert.equal(named.error?.message, "Give the item a name.");
      assert.equal(await menuRows(env), before, "nothing written");
    },
  ],
  [
    "money is in the venue's currency throughout: items, lines and the tab",
    async (env) => {
      const tab = await newTab(env);
      const { item } = await ok(addItem(env, MANAGER, { name: "Chips", priceCents: 400 }), "chips");
      const r = await ok(addLine(env, STAFF, tab, { menuItemId: item.menuItemId }), "chips on the tab");
      assert.deepEqual([item.currency, r.line.currency, r.item.currency, r.tab.currency], ["CAD", "CAD", "CAD", "CAD"]);
      const stored = await env.admin("select distinct currency from venue.order_lines");
      assert.deepEqual(stored.map((x) => x.currency), ["CAD"]);
    },
  ],
];
