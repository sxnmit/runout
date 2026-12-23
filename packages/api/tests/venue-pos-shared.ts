// Shared by the POS4 cash checkout tests: venue-pos-routes.test.ts (PGlite),
// venue-pos-postgres.test.ts and venue-pos-races.test.ts (real Postgres 16).
// Not a test file by itself (no .test. in the name). Written test-first by the
// Team C Tester; the contract is ../src/venue-pos-contract.ts. Built on the
// floor's and the menu's harnesses (venue-floor-shared.ts, venue-menu-shared.ts):
// the same venue, staff, tables, rates, menu and signed tokens. Elsewhere
// keeps its money in USD here, so "the venue's currency" means something.
//
// Money rules the domain does not have yet (cash rounding, tips on cash,
// change, a $0 tab, refunds, discounts, split bills) are questions in the
// contract, not cases: every checkout here sends tipCents 0, and every tab
// has something on it.

import assert from "node:assert/strict";
import { businessDayOf, checkoutTotals, tableTimeCents } from "@runout/domain/venue";
import { NO_SUCH_VENUE } from "@runout/domain/venue-floor";
import { TAB_CLOSED } from "@runout/domain/venue-menu";
import { IDEMPOTENCY_KEY_USED, STALE_TOTAL, TAB_PAID } from "@runout/domain/venue-pos";
import { handleVenuePos } from "../src/server/index.ts";
import type { CheckoutReply, Receipt, ReceiptReply } from "../src/venue-pos-contract.ts";
import {
  closeTabOldPath,
  ELSEWHERE,
  end,
  floor,
  HALL,
  MANAGER,
  MISSING,
  ok,
  OTHER_OWNER,
  OUTSIDER,
  OWNER,
  R_STD,
  readTab,
  refused,
  renameTab,
  send,
  STAFF,
  start,
  T1,
  T2,
  type FloorEnv,
  type Sent,
} from "./venue-floor-shared.ts";
import { addLine, changeLine, I_BEER, I_COLA, I_ELSE, MENU_SEED_SQL, newTab, removeLine } from "./venue-menu-shared.ts";

/** Elsewhere in USD (it has no rates, tabs or items yet), then the menu (Elsewhere's one item takes USD). Add after SEED_SQL. */
export const POS_SEED_SQL = `update venue.venues set currency = 'USD' where id = '${ELSEWHERE}';\n${MENU_SEED_SQL}`;

export const V = `/api/v1/venues/${HALL}`;
export const checkoutPath = (tabId: string, venue = HALL) => `/api/v1/venues/${venue}/tabs/${tabId}/checkout`;
export const paymentPath = (paymentId: string, venue = HALL) => `/api/v1/venues/${venue}/payments/${paymentId}`;

/** A checkout or receipt route, as `user` (null: no token), at the env's clock. */
export const posCall = <T>(env: FloorEnv, user: string | null, method: string, path: string, body?: unknown, raw?: { text: string; contentType: string | null }): Promise<Sent<T>> =>
  send<T>(handleVenuePos, env.deps, env.now(), user, method, path, body, raw);

/** A cash checkout body: no tip (Q4 in the contract), the total the screen showed, the screen's key. */
export const cash = (expectTotalCents: number, idempotencyKey: string) => ({ method: "cash", tipCents: 0, expectTotalCents, idempotencyKey });

export const checkout = (env: FloorEnv, user: string, tabId: string, body: Record<string, unknown>, venue = HALL) =>
  posCall<CheckoutReply>(env, user, "POST", checkoutPath(tabId, venue), body);
export const receiptOf = (env: FloorEnv, user: string, paymentId: string, venue = HALL) => posCall<ReceiptReply>(env, user, "GET", paymentPath(paymentId, venue));

/** Friday Dec 11 2026, 19:30 to 21:00 in Toronto: an hour begun at 19:30 at $12, then half an hour begun in peak (20:30) at $18. */
export const PLAY_START = Date.parse("2026-12-12T00:30:00Z");
export const PLAY_END = Date.parse("2026-12-12T02:00:00Z");
export const PLAYED_CENTS = 2100;

/**
 * Puts a table time's start and end at the given instants, as the database's
 * owner (0006 lets nobody else): table time runs on the database's clock, so
 * without this its cents depend on when the test ran.
 */
export async function pinTableTime(env: FloorEnv, tableTimeId: string, startedMs: number, endedMs: number | null) {
  await env.admin("alter table venue.sessions disable trigger change_session");
  await env.admin("alter table venue.sessions disable trigger keep_ended_session");
  await env.admin("update venue.sessions set started_at = $2::timestamptz, ended_at = $3::timestamptz where id = $1::uuid", [
    tableTimeId,
    new Date(startedMs).toISOString(),
    endedMs === null ? null : new Date(endedMs).toISOString(),
  ]);
  await env.admin("alter table venue.sessions enable trigger keep_ended_session");
  await env.admin("alter table venue.sessions enable trigger change_session");
}

export type BilledTab = { tabId: string; tableTimeId: string; tableCents: number; itemsCents: number; taxCents: number; totalCents: number };

/**
 * A tab with table time on `table` that ran PLAY_START to PLAY_END (ended,
 * pinned) and two beers on two lines: $21.00 + $15.00, 13% tax on $36.00
 * rounded once ($4.68; per part it would be $4.69), $40.68 in all. Totals from
 * the domain's checkoutTotals, which is what the server must use.
 */
export async function billedTab(env: FloorEnv, label = "Sam", table = T1, user = STAFF): Promise<BilledTab> {
  const started = await ok(start(env, user, { tableId: table, rateId: R_STD, label }), `start ${label}`);
  const tabId = started.tab.tabId;
  const tableTimeId = started.tableTime.tableTimeId;
  await ok(end(env, user, tableTimeId), `end ${label}'s table time`);
  await pinTableTime(env, tableTimeId, PLAY_START, PLAY_END);
  await ok(addLine(env, user, tabId, { menuItemId: I_BEER }), "beer 1");
  await ok(addLine(env, user, tabId, { menuItemId: I_BEER }), "beer 2");
  const tableCents = tableTimeCents({ startMs: PLAY_START, endMs: PLAY_END, rate: { hourlyCents: 1200, peakHourlyCents: 1800 }, tz: "America/Toronto", schedule: [{ startDay: 5, startHour: 20, endDay: 6, endHour: 2 }] });
  assert.equal(tableCents, PLAYED_CENTS, "the fixture's table time");
  const t = checkoutTotals({ tableCents, itemsCents: 1500, taxRateBp: 1300, tipCents: 0 });
  assert.deepEqual([t.taxCents, t.totalCents], [468, 4068], "the fixture's totals");
  return { tabId, tableTimeId, tableCents, itemsCents: 1500, taxCents: t.taxCents, totalCents: t.totalCents };
}

/** A walk-up tab with one cola ($3.00 + 13% = $3.39). */
export async function colaTab(env: FloorEnv, label = "Cola", user = STAFF, venue = HALL): Promise<{ tabId: string; totalCents: number }> {
  const tabId = await newTab(env, label, user, venue);
  await ok(addLine(env, user, tabId, { menuItemId: venue === HALL ? I_COLA : I_ELSE }, venue), `${label}'s drink`);
  return { tabId, totalCents: venue === HALL ? 339 : 250 };
}

/** Every row of the ledger tables, as text: what "nothing written" compares. */
export async function posRows(env: FloorEnv): Promise<string> {
  const rows = await env.admin(
    `select (select coalesce(jsonb_agg(to_jsonb(p) order by p.id), '[]') from venue.payments p)::text as payments,
            (select coalesce(jsonb_agg(to_jsonb(l) order by l.id), '[]') from venue.ledger_entries l)::text as ledger`,
  );
  return JSON.stringify(rows[0]);
}

/** Every row a tab's change could touch: the ledger tables, sessions and lines. */
export async function allRows(env: FloorEnv): Promise<string> {
  const rows = await env.admin(
    `select (select coalesce(jsonb_agg(to_jsonb(s) order by s.id), '[]') from venue.sessions s)::text as sessions,
            (select coalesce(jsonb_agg(to_jsonb(l) order by l.id), '[]') from venue.order_lines l)::text as lines,
            (select coalesce(jsonb_agg(to_jsonb(m) order by m.id), '[]') from venue.menu_items m)::text as items`,
  );
  return JSON.stringify(rows[0]) + (await posRows(env));
}

export async function paymentCount(env: FloorEnv): Promise<number> {
  return Number((await env.admin("select count(*)::int as n from venue.payments"))[0].n);
}

/** A payment's ledger rows as [kind, cents, currency, business day]. */
export async function ledgerOf(env: FloorEnv, paymentId: string): Promise<[string, number, string, string][]> {
  const rows = await env.admin(
    `select kind, amount_cents::int as c, currency, business_day::text as d from venue.ledger_entries where payment_id = $1::uuid
      order by array_position(array['table_time', 'item', 'tax', 'tip'], kind), id`,
    [paymentId],
  );
  return rows.map((r) => [String(r.kind), Number(r.c), String(r.currency), String(r.d)]);
}

/** The receipt's numbers add up, and agree with the ledger rows. */
export async function assertReceiptAddsUp(env: FloorEnv, r: Receipt, what: string) {
  assert.equal(r.subtotalCents, r.tableCents + r.itemsCents, `${what}: subtotal`);
  assert.equal(r.totalCents, r.subtotalCents + r.taxCents + r.tipCents, `${what}: total`);
  assert.equal(r.itemsCents, r.lines.reduce((s, l) => s + l.lineCents, 0), `${what}: items are the lines`);
  assert.equal(r.tableCents, r.tableTimes.reduce((s, t) => s + t.cents, 0), `${what}: table time is its stretches`);
  const ledger = await ledgerOf(env, r.paymentId);
  assert.equal(ledger.reduce((s, [, c]) => s + c, 0), r.totalCents, `${what}: the ledger rows add up to the payment`);
  const byKind = Object.fromEntries(ledger.map(([k, c]) => [k, c]));
  assert.deepEqual([byKind.table_time ?? 0, byKind.item ?? 0, byKind.tax ?? 0, byKind.tip ?? 0], [r.tableCents, r.itemsCents, r.taxCents, r.tipCents], `${what}: one row per kind`);
  assert.ok(ledger.every(([k, c]) => c !== 0 && ["table_time", "item", "tax", "tip"].includes(k)), `${what}: no zero rows, only POS4's kinds`);
  assert.ok(ledger.every(([, , cur, day]) => cur === r.currency && day === r.businessDay), `${what}: currency and business day on every row`);
}

// ---------------------------------------------------------------------------
// POS4 acceptance, run on PGlite and on Postgres 16 (each case on a fresh
// database: SEED_SQL + POS_SEED_SQL)
// ---------------------------------------------------------------------------

export type PosCase = [name: string, run: (env: FloorEnv) => Promise<void>];

export const POS_CASES: PosCase[] = [
  [
    "staff take cash: the total is checkoutTotals (tax on table time plus items, rounded once), one payment, ledger rows adding up to it, the tab closed",
    async (env) => {
      const tab = await billedTab(env);
      const paid = await ok(checkout(env, STAFF, tab.tabId, cash(tab.totalCents, "checkout-sam-1")), "cash");
      const r = paid.receipt;
      assert.equal(paid.replayed, false);
      assert.deepEqual(
        [r.tableCents, r.itemsCents, r.subtotalCents, r.taxRateBp, r.taxCents, r.tipCents, r.totalCents],
        [2100, 1500, 3600, 1300, 468, 0, 4068],
        "taxed once on $36.00 ($4.68, not $4.69 per part), never on a tip",
      );
      assert.deepEqual([r.method, r.status, r.currency, r.venueId, r.tabId, r.tabLabel], ["cash", "succeeded", "CAD", HALL, tab.tabId, "Sam"]);
      await assertReceiptAddsUp(env, r, "receipt");
      assert.deepEqual((await ledgerOf(env, r.paymentId)).map(([k, c]) => [k, c]), [["table_time", 2100], ["item", 1500], ["tax", 468]], "no tip row");
      const [p] = await env.admin("select amount_cents::int as a, currency, method, status, tab_id::text as tab, created_by::text as by from venue.payments");
      assert.deepEqual(p, { a: 4068, currency: "CAD", method: "cash", status: "succeeded", tab: tab.tabId, by: STAFF }, "who took it is stored");
      const t = await ok(readTab(env, STAFF, tab.tabId), "the tab after");
      assert.ok(t.tab.endedAt !== null, "the tab is closed");
      assert.ok(t.tab.tableTimes.every((x) => x.endedAt !== null), "no clock runs on it");
      const f = await ok(floor(env, MANAGER), "floor");
      assert.ok(!f.tabs.some((x) => x.tabId === tab.tabId), "no longer an open tab on the floor");
      assert.equal(f.tables.find((x) => x.tableId === T1)?.tableTimeId, null, "its table is free");
    },
  ],
  [
    "any staff role takes cash (staff, manager, owner); no role is 404 NO_SUCH_VENUE for the tab and its receipt, and nothing is written",
    async (env) => {
      const tabs = [await colaTab(env, "A"), await colaTab(env, "B"), await colaTab(env, "C"), await colaTab(env, "D")];
      const before = await posRows(env);
      for (const user of [OUTSIDER, OTHER_OWNER]) {
        await refused(checkout(env, user, tabs[3].tabId, cash(339, `nobody-${user.slice(-2)}-1`)), 404, "not-found", `${user} at the hall`, NO_SUCH_VENUE);
      }
      await refused(checkout(env, OUTSIDER, tabs[3].tabId, cash(339, "nobody-at-all-1"), "30000000-0000-4000-8000-0000000000ff"), 404, "not-found", "no such venue", NO_SUCH_VENUE);
      assert.equal(await posRows(env), before, "nothing written");
      const ids: string[] = [];
      for (const [i, user] of [STAFF, MANAGER, OWNER].entries()) {
        const paid = await ok(checkout(env, user, tabs[i].tabId, cash(339, `role-pays-${i}-1`)), `${user} takes cash`);
        ids.push(paid.receipt.paymentId);
      }
      for (const user of [STAFF, MANAGER, OWNER]) for (const id of ids) await ok(receiptOf(env, user, id), `${user} reads ${id}`);
      for (const user of [OUTSIDER, OTHER_OWNER]) {
        const s = await refused(receiptOf(env, user, ids[0]), 404, "not-found", `${user} reads a hall receipt`, NO_SUCH_VENUE);
        assert.deepEqual(s.error?.fields, [], "no field: the venue itself isn't theirs");
      }
    },
  ],
  [
    "a stale screen: an expected total off by a cent either way is 409 STALE_TOTAL naming expectTotalCents, nothing is written; the right one pays",
    async (env) => {
      const tab = await billedTab(env);
      const before = await allRows(env);
      for (const wrong of [tab.totalCents - 1, tab.totalCents + 1, 0, 1500 + 2100]) {
        await refused(checkout(env, STAFF, tab.tabId, cash(wrong, `stale-${wrong}-try`)), 409, "conflict", `expect ${wrong}`, STALE_TOTAL, "expectTotalCents");
      }
      assert.equal(await allRows(env), before, "no payment, no ledger row, the tab open, nothing else moved");
      // A line added on another phone since the screen loaded: the old total is stale too.
      await ok(addLine(env, MANAGER, tab.tabId, { menuItemId: I_COLA }), "a cola from the other phone");
      await refused(checkout(env, STAFF, tab.tabId, cash(tab.totalCents, "stale-after-add")), 409, "conflict", "a line added since", STALE_TOTAL, "expectTotalCents");
      const newTotal = checkoutTotals({ tableCents: tab.tableCents, itemsCents: tab.itemsCents + 300, taxRateBp: 1300, tipCents: 0 }).totalCents;
      const paid = await ok(checkout(env, STAFF, tab.tabId, cash(newTotal, "stale-after-add")), "the new total, same key: a refused try kept no key");
      assert.equal(paid.receipt.totalCents, newTotal);
      assert.equal(paid.replayed, false);
    },
  ],
  [
    "closing ends running table time first: with the clock running the try is stale, the clock stays stopped (Q1), the tab's new total then pays",
    async (env) => {
      const started = await ok(start(env, STAFF, { tableId: T2, rateId: R_STD, label: "Running" }), "start");
      const tabId = started.tab.tabId;
      await pinTableTime(env, started.tableTime.tableTimeId, Date.now() - 90 * 60_000, null);
      await ok(addLine(env, STAFF, tabId, { menuItemId: I_COLA }), "cola");
      await refused(checkout(env, STAFF, tabId, cash(339, "running-1")), 409, "conflict", "the clock's cents weren't on the screen", STALE_TOTAL, "expectTotalCents");
      assert.equal(await paymentCount(env), 0, "nothing paid");
      const [stopped] = await env.admin("select ended_at is not null as ended, ended_at::text as at from venue.sessions where id = $1::uuid", [started.tableTime.tableTimeId]);
      assert.equal(stopped.ended, true, "the table time was ended by the checkout and stays ended");
      const t = await ok(readTab(env, STAFF, tabId), "read the tab again");
      assert.equal(t.tab.endedAt, null, "the tab itself is still open");
      assert.ok(t.tab.tableCents > 0, "90 minutes of table time");
      const total = checkoutTotals({ tableCents: t.tab.tableCents, itemsCents: t.tab.itemsCents, taxRateBp: 1300, tipCents: 0 }).totalCents;
      const paid = await ok(checkout(env, STAFF, tabId, cash(total, "running-2")), "the total as the tab now reads");
      assert.equal(paid.receipt.tableCents, t.tab.tableCents);
      const [after] = await env.admin("select ended_at::text as at from venue.sessions where id = $1::uuid", [started.tableTime.tableTimeId]);
      assert.equal(after.at, stopped.at, "billed to where the first try stopped it");
      const [running] = await env.admin("select count(*)::int as n from venue.sessions where tab_id = $1::uuid and ended_at is null", [tabId]);
      assert.equal(running.n, 0);
    },
  ],
  [
    "the same key sent twice returns the first payment (replayed) and writes nothing new; the tab's close time is unchanged",
    async (env) => {
      const tab = await billedTab(env);
      const first = await ok(checkout(env, STAFF, tab.tabId, cash(tab.totalCents, "retry-me-1")), "first");
      const rows = await allRows(env);
      for (const user of [STAFF, MANAGER]) {
        const again = await ok(checkout(env, user, tab.tabId, cash(tab.totalCents, "retry-me-1")), `again as ${user}`);
        assert.equal(again.replayed, true);
        assert.deepEqual(again.receipt, first.receipt, "the very same receipt");
      }
      assert.equal(await allRows(env), rows, "no payment, no ledger row, no change to the tab");
      assert.equal(await paymentCount(env), 1);
    },
  ],
  [
    "a used key for another tab, or with another expected total, is 409 IDEMPOTENCY_KEY_USED naming idempotencyKey; nothing is written",
    async (env) => {
      const tab = await billedTab(env);
      const other = await colaTab(env);
      await ok(checkout(env, STAFF, tab.tabId, cash(tab.totalCents, "used-key-1")), "first");
      const rows = await allRows(env);
      await refused(checkout(env, STAFF, other.tabId, cash(other.totalCents, "used-key-1")), 409, "conflict", "another tab", IDEMPOTENCY_KEY_USED, "idempotencyKey");
      await refused(checkout(env, STAFF, tab.tabId, cash(tab.totalCents + 100, "used-key-1")), 409, "conflict", "another total", IDEMPOTENCY_KEY_USED, "idempotencyKey");
      assert.equal(await allRows(env), rows);
      await ok(checkout(env, STAFF, other.tabId, cash(other.totalCents, "used-key-2")), "a new key pays the other tab");
    },
  ],
  [
    "a key is the venue's own: Elsewhere's owner pays Elsewhere's tab with the same key, in Elsewhere's currency (USD)",
    async (env) => {
      const ours = await colaTab(env);
      const theirs = await colaTab(env, "Theirs", OTHER_OWNER, ELSEWHERE);
      const a = await ok(checkout(env, STAFF, ours.tabId, cash(ours.totalCents, "shared-key-1")), "ours");
      const b = await ok(checkout(env, OTHER_OWNER, theirs.tabId, cash(theirs.totalCents, "shared-key-1"), ELSEWHERE), "theirs");
      assert.notEqual(a.receipt.paymentId, b.receipt.paymentId);
      assert.equal(b.replayed, false);
      assert.deepEqual([a.receipt.currency, b.receipt.currency, b.receipt.taxCents], ["CAD", "USD", 0]);
      const rows = await env.admin(
        `select v.id::text as venue, v.currency as want,
                (select string_agg(distinct currency, ',') from venue.payments p where p.venue_id = v.id) as payments,
                (select string_agg(distinct currency, ',') from venue.ledger_entries l where l.venue_id = v.id) as ledger
           from venue.venues v order by v.id`,
      );
      for (const r of rows) assert.deepEqual([r.payments, r.ledger], [r.want, r.want], `every row at ${r.venue} is in its currency`);
    },
  ],
  [
    "a second checkout of a paid tab with a new key is 409 TAB_PAID; a tab the old path closed unpaid is 409 TAB_CLOSED; nothing is written",
    async (env) => {
      const tab = await billedTab(env);
      await ok(checkout(env, STAFF, tab.tabId, cash(tab.totalCents, "pay-once-1")), "pay");
      const rows = await allRows(env);
      for (const user of [STAFF, OWNER]) {
        await refused(checkout(env, user, tab.tabId, cash(tab.totalCents, `pay-twice-${user.slice(-2)}`)), 409, "conflict", `again as ${user}`, TAB_PAID);
      }
      assert.equal(await allRows(env), rows);
      const old = await colaTab(env, "Closed the old way");
      await closeTabOldPath(env, STAFF, old.tabId);
      await refused(checkout(env, STAFF, old.tabId, cash(old.totalCents, "old-closed-1")), 409, "conflict", "closed with no payment", TAB_CLOSED);
      assert.equal(await paymentCount(env), 1);
    },
  ],
  [
    "a paid tab can't change: no line added, voided or edited (TAB_CLOSED), no rename, no table time on it; nothing moves",
    async (env) => {
      const tab = await billedTab(env);
      const lines = (await ok(readTab(env, STAFF, tab.tabId), "lines")).tab.lines;
      await ok(checkout(env, STAFF, tab.tabId, cash(tab.totalCents, "closed-for-good")), "pay");
      const rows = await allRows(env);
      await refused(addLine(env, STAFF, tab.tabId, { menuItemId: I_COLA }), 409, "conflict", "add", TAB_CLOSED);
      await refused(removeLine(env, MANAGER, tab.tabId, lines[0].lineId), 409, "conflict", "void", TAB_CLOSED);
      await refused(changeLine(env, OWNER, tab.tabId, lines[1].lineId, { quantity: 3 }), 409, "conflict", "edit", TAB_CLOSED);
      await refused(renameTab(env, STAFF, tab.tabId, "Someone else"), 409, "conflict", "rename");
      await refused(start(env, STAFF, { tableId: T2, rateId: R_STD, tabId: tab.tabId }), 409, "conflict", "table time on a paid tab");
      assert.equal(await allRows(env), rows, "the tab, its lines, the stock and the ledger as they were");
      const t = await ok(readTab(env, STAFF, tab.tabId), "still readable");
      assert.deepEqual(t.tab.lines.map((l) => l.lineId), lines.map((l) => l.lineId));
    },
  ],
  [
    "not found: no such tab, a table time's id, Hall's tab through Elsewhere (404 naming tabId); no such payment, Hall's through Elsewhere (paymentId)",
    async (env) => {
      const tab = await billedTab(env);
      for (const [what, id] of [["missing", MISSING], ["a table time", tab.tableTimeId], ["not a UUID", "tab-1"]]) {
        await refused(checkout(env, STAFF, id, cash(100, "not-found-1")), 404, "not-found", what, undefined, "tabId");
      }
      await refused(checkout(env, OTHER_OWNER, tab.tabId, cash(tab.totalCents, "wrong-venue-1"), ELSEWHERE), 404, "not-found", "Hall's tab at Elsewhere", undefined, "tabId");
      assert.equal(await paymentCount(env), 0);
      const paid = await ok(checkout(env, STAFF, tab.tabId, cash(tab.totalCents, "found-1")), "pay");
      for (const [what, id] of [["missing", MISSING], ["the tab's id", tab.tabId], ["not a UUID", "pay-1"]]) {
        await refused(receiptOf(env, STAFF, id), 404, "not-found", what, undefined, "paymentId");
      }
      await refused(receiptOf(env, OTHER_OWNER, paid.receipt.paymentId, ELSEWHERE), 404, "not-found", "Hall's payment at Elsewhere", undefined, "paymentId");
    },
  ],
  [
    "the receipt: any staff reads the checkout's receipt again, with the venue, the lines and table time as billed, the database's time and the business day",
    async (env) => {
      const tab = await billedTab(env);
      const paid = await ok(checkout(env, STAFF, tab.tabId, cash(tab.totalCents, "receipt-1")), "pay");
      const r = (await ok(receiptOf(env, MANAGER, paid.receipt.paymentId), "read")).receipt;
      assert.deepEqual(r, paid.receipt, "the same as the checkout answered");
      assert.deepEqual([r.venueName, r.timezone], ["Shy Lounge", "America/Toronto"]);
      assert.deepEqual(r.lines.map((l) => [l.name, l.quantity, l.unitPriceCents, l.lineCents]), [["Beer", 1, 750, 750], ["Beer", 1, 750, 750]]);
      assert.deepEqual(
        r.tableTimes.map((t) => [t.tableId, t.label, t.hourlyCents, t.peakHourlyCents, Date.parse(t.startedAt), Date.parse(t.endedAt), t.cents]),
        [[T1, "Sam", 1200, 1800, PLAY_START, PLAY_END, 2100]],
      );
      const paidMs = Date.parse(r.paidAt);
      assert.ok(Math.abs(paidMs - Date.now()) < 120_000, "paidAt is the database's clock (today), not the test's (Dec 11)");
      assert.equal(r.businessDay, businessDayOf(paidMs, "America/Toronto", 3), "the venue's business day at paidAt");
      await assertReceiptAddsUp(env, r, "receipt");
      const text = JSON.stringify(r);
      for (const who of [STAFF, MANAGER, OWNER]) assert.ok(!text.includes(who), "no user id on a receipt");
    },
  ],
  [
    "a receipt is as written: a later price, tax rate or business-day cutoff change changes neither it nor the ledger",
    async (env) => {
      const tab = await billedTab(env);
      const paid = await ok(checkout(env, STAFF, tab.tabId, cash(tab.totalCents, "as-written-1")), "pay");
      const ledger = await posRows(env);
      await env.admin(`update venue.menu_items set price_cents = 900 where id = '${I_BEER}'`);
      await env.admin(`update venue.rates set hourly_cents = 5000 where id = '${R_STD}'`);
      await env.admin(`update venue.venues set tax_rate_bp = 500, day_cutoff_hour = 6 where id = '${HALL}'`);
      assert.deepEqual((await ok(receiptOf(env, STAFF, paid.receipt.paymentId), "read")).receipt, paid.receipt);
      assert.equal(await posRows(env), ledger);
    },
  ],
];
