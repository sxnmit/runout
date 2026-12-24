// Shared by the POS4 cash checkout tests: venue-pos-routes.test.ts (PGlite),
// venue-pos-postgres.test.ts and venue-pos-races.test.ts (real Postgres 16).
// Not a test file by itself (no .test. in the name). Written test-first by the
// Team C Tester; the contract is ../src/venue-pos-contract.ts. Built on the
// floor's and the menu's harnesses (venue-floor-shared.ts, venue-menu-shared.ts):
// the same venue, staff, tables, rates, menu and signed tokens. Elsewhere
// keeps its money in USD here, so "the venue's currency" means something.
//
// Cash rounding, tendered and change, and a $0 tab follow decisions.md (Dec
// 24, POS4): a cash total is rounded once, on the final total, to the nearest
// 5 cents (a rounding ledger row), the cash handed over is stored with the
// change, and a $0 tab closes with no payment, logged. Expected cash totals
// here come from cashRound below, an independent reference, never from the
// code under test. Refunds, discounts and split bills are not built.

import assert from "node:assert/strict";
import { businessDayOf, checkoutTotals, tableTimeCents } from "@runout/domain/venue";
import { NO_SUCH_VENUE } from "@runout/domain/venue-floor";
import { TAB_CLOSED } from "@runout/domain/venue-menu";
import { IDEMPOTENCY_KEY_USED, STALE_TOTAL, TAB_PAID } from "@runout/domain/venue-pos";
import { handleVenuePos } from "../src/server/index.ts";
import type { CheckoutReply, EmptyCloseReply, Receipt, ReceiptReply } from "../src/venue-pos-contract.ts";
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

/**
 * A cash total rounded to the nearest 5 cents (decisions.md, Dec 24): the
 * tests' own reference for @runout/domain/venue-pos's cashRoundingCents, so
 * an expected total never comes from the code under test.
 */
export const cashRound = (exactCents: number) => Math.round(exactCents / 5) * 5;

/** A cash checkout body: no tip, the cash total the screen showed, the cash handed over (the exact total when left out), the screen's key. */
export const cash = (expectTotalCents: number, idempotencyKey: string, tenderedCents = expectTotalCents, tipCents = 0) => ({
  method: "cash",
  tipCents,
  expectTotalCents,
  tenderedCents,
  idempotencyKey,
});

export const checkout = (env: FloorEnv, user: string, tabId: string, body: Record<string, unknown>, venue = HALL) =>
  posCall<CheckoutReply>(env, user, "POST", checkoutPath(tabId, venue), body);
/** The same route for a tab that comes to $0: it answers EmptyCloseReply. */
export const closeEmpty = (env: FloorEnv, user: string, tabId: string, body: Record<string, unknown>, venue = HALL) =>
  posCall<EmptyCloseReply>(env, user, "POST", checkoutPath(tabId, venue), body);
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

export type BilledTab = {
  tabId: string;
  tableTimeId: string;
  tableCents: number;
  itemsCents: number;
  taxCents: number;
  /** Before cash rounding: $40.68 (what a card would pay, POS5). */
  exactTotalCents: number;
  roundingCents: number;
  /** The cash total, $40.70: what a cash checkout sends and pays. */
  totalCents: number;
};

/**
 * A tab with table time on `table` that ran PLAY_START to PLAY_END (ended,
 * pinned) and two beers on two lines: $21.00 + $15.00, 13% tax on $36.00
 * rounded once ($4.68; per part it would be $4.69), $40.68 in all, $40.70 in
 * cash (rounded up 2 cents). Totals from the domain's checkoutTotals, which is
 * what the server must use.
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
  assert.deepEqual([t.taxCents, t.totalCents, cashRound(t.totalCents)], [468, 4068, 4070], "the fixture's totals");
  return { tabId, tableTimeId, tableCents, itemsCents: 1500, taxCents: t.taxCents, exactTotalCents: t.totalCents, roundingCents: 2, totalCents: 4070 };
}

/**
 * A walk-up tab with `colas` colas on one line ($3.00 each + 13%; one is
 * $3.39, $3.40 in cash), or Elsewhere's one $2.50 item (USD, no tax, already
 * on 5 cents). totalCents is the cash total.
 */
export async function colaTab(env: FloorEnv, label = "Cola", user = STAFF, venue = HALL, colas = 1): Promise<{ tabId: string; exactTotalCents: number; totalCents: number }> {
  const tabId = await newTab(env, label, user, venue);
  await ok(addLine(env, user, tabId, { menuItemId: venue === HALL ? I_COLA : I_ELSE, ...(colas === 1 ? {} : { quantity: colas }) }, venue), `${label}'s drink`);
  const exactTotalCents = venue === HALL ? checkoutTotals({ tableCents: 0, itemsCents: 300 * colas, taxRateBp: 1300, tipCents: 0 }).totalCents : 250;
  return { tabId, exactTotalCents, totalCents: cashRound(exactTotalCents) };
}

/** Every row of the ledger tables, as text: what "nothing written" compares. */
export async function posRows(env: FloorEnv): Promise<string> {
  const rows = await env.admin(
    `select (select coalesce(jsonb_agg(to_jsonb(p) order by p.id), '[]') from venue.payments p)::text as payments,
            (select coalesce(jsonb_agg(to_jsonb(l) order by l.id), '[]') from venue.ledger_entries l)::text as ledger,
            (select coalesce(jsonb_agg(to_jsonb(c) order by c.id), '[]') from venue.empty_tab_closes c)::text as closes`,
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
      order by array_position(array['table_time', 'item', 'tax', 'tip', 'rounding'], kind), id`,
    [paymentId],
  );
  return rows.map((r) => [String(r.kind), Number(r.c), String(r.currency), String(r.d)]);
}

/** The receipt's numbers add up, and agree with the ledger rows. */
export async function assertReceiptAddsUp(env: FloorEnv, r: Receipt, what: string) {
  assert.equal(r.subtotalCents, r.tableCents + r.itemsCents, `${what}: subtotal`);
  assert.equal(r.totalCents, r.subtotalCents + r.taxCents + r.tipCents + r.roundingCents, `${what}: total`);
  assert.equal(r.totalCents, cashRound(r.subtotalCents + r.taxCents + r.tipCents), `${what}: cash rounded once, on the final total`);
  assert.equal(r.changeCents, r.tenderedCents - r.totalCents, `${what}: change`);
  assert.ok(r.changeCents >= 0, `${what}: tendered covers the total`);
  assert.equal(r.itemsCents, r.lines.reduce((s, l) => s + l.lineCents, 0), `${what}: items are the lines`);
  assert.equal(r.tableCents, r.tableTimes.reduce((s, t) => s + t.cents, 0), `${what}: table time is its stretches`);
  const ledger = await ledgerOf(env, r.paymentId);
  assert.equal(ledger.reduce((s, [, c]) => s + c, 0), r.totalCents, `${what}: the ledger rows add up to the payment`);
  const byKind = Object.fromEntries(ledger.map(([k, c]) => [k, c]));
  assert.deepEqual(
    [byKind.table_time ?? 0, byKind.item ?? 0, byKind.tax ?? 0, byKind.tip ?? 0, byKind.rounding ?? 0],
    [r.tableCents, r.itemsCents, r.taxCents, r.tipCents, r.roundingCents],
    `${what}: one row per kind`,
  );
  assert.equal(new Set(ledger.map(([k]) => k)).size, ledger.length, `${what}: at most one row per kind`);
  assert.ok(ledger.every(([k, c]) => c !== 0 && ["table_time", "item", "tax", "tip", "rounding"].includes(k)), `${what}: no zero rows, only POS4's kinds`);
  assert.ok(ledger.every(([, , cur, day]) => cur === r.currency && day === r.businessDay), `${what}: currency and business day on every row`);
}

// ---------------------------------------------------------------------------
// POS4 acceptance, run on PGlite and on Postgres 16 (each case on a fresh
// database: SEED_SQL + POS_SEED_SQL)
// ---------------------------------------------------------------------------

export type PosCase = [name: string, run: (env: FloorEnv) => Promise<void>];

export const POS_CASES: PosCase[] = [
  [
    "staff take cash: checkoutTotals (tax on table time plus items, rounded once), then the cash total to 5 cents ($40.68 is $40.70), one payment, ledger rows adding up to it, the tab closed",
    async (env) => {
      const tab = await billedTab(env);
      const paid = await ok(checkout(env, STAFF, tab.tabId, cash(4070, "checkout-sam-1", 5000)), "cash: $50 handed over");
      const r = paid.receipt;
      assert.equal(paid.replayed, false);
      assert.deepEqual(
        [r.tableCents, r.itemsCents, r.subtotalCents, r.taxRateBp, r.taxCents, r.tipCents, r.roundingCents, r.totalCents],
        [2100, 1500, 3600, 1300, 468, 0, 2, 4070],
        "taxed once on $36.00 ($4.68, not $4.69 per part), never on a tip; $40.68 rounded up to $40.70 for cash",
      );
      assert.deepEqual([r.tenderedCents, r.changeCents], [5000, 930], "$50.00 handed over, $9.30 change");
      assert.deepEqual([r.method, r.status, r.currency, r.venueId, r.tabId, r.tabLabel], ["cash", "succeeded", "CAD", HALL, tab.tabId, "Sam"]);
      await assertReceiptAddsUp(env, r, "receipt");
      assert.deepEqual(
        (await ledgerOf(env, r.paymentId)).map(([k, c]) => [k, c]),
        [["table_time", 2100], ["item", 1500], ["tax", 468], ["rounding", 2]],
        "no tip row; the rounding is its own row",
      );
      const [p] = await env.admin(
        "select amount_cents::int as a, currency, method, status, tab_id::text as tab, created_by::text as by, tendered_cents::int as tendered, change_cents::int as change from venue.payments",
      );
      assert.deepEqual(p, { a: 4070, currency: "CAD", method: "cash", status: "succeeded", tab: tab.tabId, by: STAFF, tendered: 5000, change: 930 }, "who took it, tendered and change are stored");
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
        await refused(checkout(env, user, tabs[3].tabId, cash(340, `nobody-${user.slice(-2)}-1`)), 404, "not-found", `${user} at the hall`, NO_SUCH_VENUE);
      }
      await refused(checkout(env, OUTSIDER, tabs[3].tabId, cash(340, "nobody-at-all-1"), "30000000-0000-4000-8000-0000000000ff"), 404, "not-found", "no such venue", NO_SUCH_VENUE);
      assert.equal(await posRows(env), before, "nothing written");
      const ids: string[] = [];
      for (const [i, user] of [STAFF, MANAGER, OWNER].entries()) {
        const paid = await ok(checkout(env, user, tabs[i].tabId, cash(340, `role-pays-${i}-1`)), `${user} takes cash`);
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
    "a stale screen: an expected total off by a cent either way, or the exact (unrounded) total, is 409 STALE_TOTAL naming expectTotalCents, nothing is written; the right one pays",
    async (env) => {
      const tab = await billedTab(env);
      const before = await allRows(env);
      for (const wrong of [tab.totalCents - 1, tab.totalCents + 1, tab.exactTotalCents, tab.totalCents - 5, 0, 1500 + 2100]) {
        await refused(checkout(env, STAFF, tab.tabId, cash(wrong, `stale-${wrong}-try`)), 409, "conflict", `expect ${wrong}`, STALE_TOTAL, "expectTotalCents");
      }
      assert.equal(await allRows(env), before, "no payment, no ledger row, the tab open, nothing else moved");
      // A line added on another phone since the screen loaded: the old total is stale too.
      await ok(addLine(env, MANAGER, tab.tabId, { menuItemId: I_COLA }), "a cola from the other phone");
      await refused(checkout(env, STAFF, tab.tabId, cash(tab.totalCents, "stale-after-add")), 409, "conflict", "a line added since", STALE_TOTAL, "expectTotalCents");
      const exact = checkoutTotals({ tableCents: tab.tableCents, itemsCents: tab.itemsCents + 300, taxRateBp: 1300, tipCents: 0 }).totalCents;
      const newTotal = cashRound(exact);
      assert.deepEqual([exact, newTotal], [4407, 4405], "$44.07 is $44.05 in cash");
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
      await refused(checkout(env, STAFF, tabId, cash(340, "running-1")), 409, "conflict", "the clock's cents weren't on the screen", STALE_TOTAL, "expectTotalCents");
      assert.equal(await paymentCount(env), 0, "nothing paid");
      const [stopped] = await env.admin("select ended_at is not null as ended, ended_at::text as at from venue.sessions where id = $1::uuid", [started.tableTime.tableTimeId]);
      assert.equal(stopped.ended, true, "the table time was ended by the checkout and stays ended");
      const t = await ok(readTab(env, STAFF, tabId), "read the tab again");
      assert.equal(t.tab.endedAt, null, "the tab itself is still open");
      assert.ok(t.tab.tableCents > 0, "90 minutes of table time");
      const total = cashRound(checkoutTotals({ tableCents: t.tab.tableCents, itemsCents: t.tab.itemsCents, taxRateBp: 1300, tipCents: 0 }).totalCents);
      const paid = await ok(checkout(env, STAFF, tabId, cash(total, "running-2")), "the cash total as the tab now reads");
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
    "a used key for another tab, or with another expected total or amount handed over, is 409 IDEMPOTENCY_KEY_USED naming idempotencyKey; nothing is written",
    async (env) => {
      const tab = await billedTab(env);
      const other = await colaTab(env);
      await ok(checkout(env, STAFF, tab.tabId, cash(tab.totalCents, "used-key-1")), "first");
      const rows = await allRows(env);
      await refused(checkout(env, STAFF, other.tabId, cash(other.totalCents, "used-key-1")), 409, "conflict", "another tab", IDEMPOTENCY_KEY_USED, "idempotencyKey");
      await refused(checkout(env, STAFF, tab.tabId, cash(tab.totalCents + 100, "used-key-1")), 409, "conflict", "another total", IDEMPOTENCY_KEY_USED, "idempotencyKey");
      await refused(checkout(env, STAFF, tab.tabId, cash(tab.totalCents, "used-key-1", tab.totalCents + 500)), 409, "conflict", "another amount handed over", IDEMPOTENCY_KEY_USED, "idempotencyKey");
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
      const paid = await ok(checkout(env, STAFF, tab.tabId, cash(tab.totalCents, "found-01")), "pay");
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
  [
    "cash rounds once, on the final total with the tip in it, to the nearest 5 cents: x.x1/x.x2 down, x.x3/x.x4 up, x.x5 none (and x.x6 to x.x9 alike), as a signed rounding row; the exact total is stale",
    async (env) => {
      // [colas, tip, exact total with the tip, cash total, rounding]; a cola is $3.39 with tax, the tip is never taxed.
      const CASES: [number, number, number, number, number][] = [
        [1, 2, 341, 340, -1], // x.x1 down
        [1, 3, 342, 340, -2], // x.x2 down
        [1, 4, 343, 345, 2], // x.x3 up
        [1, 5, 344, 345, 1], // x.x4 up
        [1, 6, 345, 345, 0], // x.x5 none
        [4, 0, 1356, 1355, -1], // x.x6 down
        [3, 0, 1017, 1015, -2], // x.x7 down
        [2, 0, 678, 680, 2], // x.x8 up
        [1, 0, 339, 340, 1], // x.x9 up
        [5, 0, 1695, 1695, 0], // x.x5 none, no tip
      ];
      for (const [i, [colas, tip, exact, want, rounding]] of CASES.entries()) {
        const what = `${colas} cola(s), ${tip} cent tip`;
        const tab = await colaTab(env, `Round ${i}`, STAFF, HALL, colas);
        assert.equal(tab.exactTotalCents + tip, exact, `${what}: the fixture`);
        assert.equal(cashRound(exact), want, `${what}: the reference`);
        if (rounding !== 0) {
          await refused(checkout(env, STAFF, tab.tabId, cash(exact, `round-exact-${i}`, exact, tip)), 409, "conflict", `${what}: the unrounded total`, STALE_TOTAL, "expectTotalCents");
        }
        const paid = await ok(checkout(env, STAFF, tab.tabId, cash(want, `round-cash-${i}`, want, tip)), what);
        const r = paid.receipt;
        assert.deepEqual([r.taxCents, r.tipCents, r.roundingCents, r.totalCents], [39 * colas, tip, rounding, want], `${what}: taxed before the tip, rounded after it`);
        await assertReceiptAddsUp(env, r, what);
        const rows = (await ledgerOf(env, r.paymentId)).filter(([k]) => k === "rounding").map(([, c]) => c);
        assert.deepEqual(rows, rounding === 0 ? [] : [rounding], `${what}: ${rounding === 0 ? "no rounding row" : "one signed rounding row"}`);
        const [p] = await env.admin("select amount_cents::int as a from venue.payments where id = $1::uuid", [r.paymentId]);
        assert.equal(p.a, want, `${what}: the payment is the cash total`);
      }
      assert.equal(await paymentCount(env), CASES.length);
    },
  ],
  [
    "cash handed over: at least the total (less is 400 naming tenderedCents, nothing written); tendered and change are stored and on the receipt, and read back the same",
    async (env) => {
      const tab = await colaTab(env); // $3.40 in cash
      const before = await allRows(env);
      for (const short of [0, 335, 339]) {
        await refused(checkout(env, STAFF, tab.tabId, cash(340, `short-${short}-try`, short)), 400, "invalid", `${short} cents handed over`, undefined, "tenderedCents");
      }
      for (const [what, tendered] of [["fractional", 340.5], ["negative", -340], ["as text", "340"], ["null", null]] as const) {
        await refused(checkout(env, STAFF, tab.tabId, { ...cash(340, "tendered-bad-1"), tenderedCents: tendered }), 400, "invalid", `tendered ${what}`, undefined, "tenderedCents");
      }
      await refused(checkout(env, STAFF, tab.tabId, { method: "cash", tipCents: 0, expectTotalCents: 340, idempotencyKey: "tendered-none-1" }), 400, "invalid", "no tendered for cash", undefined, "tenderedCents");
      assert.equal(await allRows(env), before, "nothing paid, the tab open");
      const exact = await ok(checkout(env, STAFF, tab.tabId, cash(340, "short-0-try")), "exact cash: a refused try kept no key");
      assert.deepEqual([exact.receipt.totalCents, exact.receipt.tenderedCents, exact.receipt.changeCents], [340, 340, 0]);
      const twenty = await colaTab(env, "Twenty", STAFF, HALL, 3); // $10.17, $10.15 in cash
      const paid = await ok(checkout(env, MANAGER, twenty.tabId, cash(1015, "tendered-20-1", 2000)), "a $20 bill");
      assert.deepEqual([paid.receipt.totalCents, paid.receipt.tenderedCents, paid.receipt.changeCents], [1015, 2000, 985]);
      await assertReceiptAddsUp(env, paid.receipt, "$20 bill");
      assert.deepEqual((await ok(receiptOf(env, STAFF, paid.receipt.paymentId), "read")).receipt, paid.receipt, "the receipt reads back tendered and change as stored");
      const rows = await env.admin("select amount_cents::int as a, tendered_cents::int as t, change_cents::int as c from venue.payments order by amount_cents");
      assert.deepEqual(rows, [{ a: 340, t: 340, c: 0 }, { a: 1015, t: 2000, c: 985 }]);
    },
  ],
  [
    "a $0 tab (nothing played or ordered, or every line voided) closes with no payment and no ledger row, logged with who and when; its key replays; it is then closed for good",
    async (env) => {
      const empty = await newTab(env, "Nobody played");
      const voided = await colaTab(env, "Changed mind");
      const [line] = (await ok(readTab(env, STAFF, voided.tabId), "lines")).tab.lines;
      await ok(removeLine(env, MANAGER, voided.tabId, line.lineId), "void the only cola");
      const before = await allRows(env);
      await refused(checkout(env, STAFF, empty, cash(5, "empty-stale-1")), 409, "conflict", "a total on the screen for a $0 tab", STALE_TOTAL, "expectTotalCents");
      assert.equal(await allRows(env), before, "nothing written");
      const closed = await ok(closeEmpty(env, STAFF, empty, cash(0, "empty-close-1")), "close the $0 tab");
      assert.equal(closed.receipt, null, "no receipt: nothing was paid");
      assert.equal(closed.replayed, false);
      assert.deepEqual([closed.closed.tabId, closed.closed.tabLabel], [empty, "Nobody played"]);
      assert.ok(Math.abs(Date.parse(closed.closed.closedAt) - Date.now()) < 120_000, "closedAt is the database's clock");
      assert.equal(await paymentCount(env), 0, "no payment row");
      assert.deepEqual(await env.admin("select count(*)::int as n from venue.ledger_entries"), [{ n: 0 }], "no ledger row");
      const log = await env.admin(
        `select c.tab_id::text as tab, c.closed_by::text as by, c.idempotency_key as key, c.closed_at = s.ended_at as same, s.ended_at is not null as ended
           from venue.empty_tab_closes c join venue.sessions s on s.id = c.tab_id`,
      );
      assert.deepEqual(log, [{ tab: empty, by: STAFF, key: "empty-close-1", same: true, ended: true }], "logged: which tab, who, when (the tab's close) and the key");
      assert.equal(JSON.stringify(closed).includes(STAFF), false, "no user id in the reply");
      const rows = await allRows(env);
      const again = await ok(closeEmpty(env, MANAGER, empty, cash(0, "empty-close-1")), "the same key again");
      assert.equal(again.replayed, true);
      assert.deepEqual(again.closed, closed.closed, "the same close");
      assert.equal(await allRows(env), rows, "nothing new written");
      await refused(closeEmpty(env, STAFF, voided.tabId, cash(0, "empty-close-1")), 409, "conflict", "the key on another tab", IDEMPOTENCY_KEY_USED, "idempotencyKey");
      await refused(checkout(env, STAFF, empty, cash(0, "empty-close-2")), 409, "conflict", "a new key on the closed $0 tab", TAB_CLOSED);
      await refused(addLine(env, STAFF, empty, { menuItemId: I_COLA }), 409, "conflict", "a line on it", TAB_CLOSED);
      await refused(renameTab(env, STAFF, empty, "Someone"), 409, "conflict", "a rename");
      assert.equal(await allRows(env), rows, "closed for good");
      const v = await ok(closeEmpty(env, OWNER, voided.tabId, cash(0, "empty-close-3")), "every line voided: $0 too");
      assert.equal(v.receipt, null);
      // A key is used once per venue, across payments and $0 closes.
      const paidTab = await colaTab(env, "Pays");
      await ok(checkout(env, STAFF, paidTab.tabId, cash(paidTab.totalCents, "pay-then-empty")), "a payment");
      const another = await newTab(env, "Another empty");
      await refused(closeEmpty(env, STAFF, another, cash(0, "pay-then-empty")), 409, "conflict", "a payment's key for a $0 close", IDEMPOTENCY_KEY_USED, "idempotencyKey");
      const unpaid = await colaTab(env, "Not yet paid");
      await refused(checkout(env, STAFF, unpaid.tabId, cash(unpaid.totalCents, "empty-close-3")), 409, "conflict", "a $0 close's key for a payment", IDEMPOTENCY_KEY_USED, "idempotencyKey");
      assert.equal(await paymentCount(env), 1);
    },
  ],
];
