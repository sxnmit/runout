// POS4 real races on Postgres 16, one connection per caller, connected as
// runout_server the way the deployed server is. PGlite is one connection, so
// it can't race; these can. Written test-first by the Team C Tester.
//
//   Two staff closing the same tab at once record one payment: one gets it,
//   the other TAB_PAID (with a holder on the tab's row, so both are seen
//   waiting before it lets go, and without one, 20 rounds).
//   The same key sent twice at once (a lost reply and a retry, or a double
//   tap) answers the one payment to both.
//   A checkout and a line added at once: never a payment that misses a line
//   on its tab, never a line on a paid tab (the add waits for the checkout's
//   hold on the tab, then is refused; or goes first, and the checkout is
//   stale).
//   Checkouts, adds, voids, edits, starts on the tab, ends, moves and floor
//   reads at once, 50 rounds: no deadlock (the contract's lock order: tab,
//   then its table time), no server error, and every paid tab adds up: its
//   ledger rows sum to its payment, its items are its lines, no clock runs on it.
//
// As in venue-menu-races.test.ts, a holder connection can lock a row first,
// so every caller is seen waiting on a lock before it lets go and the race is
// certain rather than likely. Postgres does not promise which waiter goes
// first, so these assert only what the design guarantees.
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder. Run it under
// flock -o /tmp/team/heavy.lock (NOTES.md).

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { postgresStore } from "@runout/db/server";
import { checkoutTotals } from "@runout/domain/venue";
import { TAB_CLOSED } from "@runout/domain/venue-menu";
import { STALE_TOTAL, TAB_PAID } from "@runout/domain/venue-pos";
import { handleVenueFloor, handleVenueMenu, handleVenuePos, type VenueFloorDeps } from "../src/server/index.ts";
import type { FloorTabReply, StartTableTimeReply } from "../src/venue-floor-contract.ts";
import type { TabLineReply } from "../src/venue-menu-contract.ts";
import type { CheckoutReply } from "../src/venue-pos-contract.ts";
import { HALL, ISSUER, JWKS, LIMITS_SECRET, MANAGER, OWNER, R_STD, SEED_SQL, send, STAFF, T1, T2, T5, T6, type Sent } from "./venue-floor-shared.ts";
import { I_BEER, I_COLA } from "./venue-menu-shared.ts";
import { cashRound, POS_SEED_SQL } from "./venue-pos-shared.ts";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real checkout races";

let cluster: Cluster | null = null;
let databases = 0;

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("pos_race_base");
  // Beer unlimited here: these tabs drink more than the menu's five.
  cluster.psqlFile("pos_race_base", supabaseLike(`alter role runout_server login;\n${SEED_SQL}\n${POS_SEED_SQL}\nupdate venue.menu_items set stock_quantity = null where id = '${I_BEER}';`));
});

after(() => {
  cluster?.stop();
  setTimeout(() => process.exit(process.exitCode ?? 0), 500).unref();
});

const V = `/api/v1/venues/${HALL}`;
const USERS = [STAFF, MANAGER, OWNER];

/** A fresh copy of the seeded database with `count` callers, each with its own server connection. */
function arena(count: number) {
  const { dir, port } = cluster as Cluster;
  const database = `pos_race_${++databases}`;
  cluster!.createDatabase(database, "pos_race_base");
  const admin = postgres({ host: dir, port, user: "postgres", database, max: 6, onnotice: () => {} });
  const reports: { code: string; kind: string }[] = [];
  const deps: VenueFloorDeps[] = Array.from({ length: count }, () => ({
    store: postgresStore({ host: dir, port, user: "runout_server", database }),
    limits: { secret: LIMITS_SECRET },
    auth: { issuer: ISSUER, jwks: JWKS, secret: null },
    report: (r) => reports.push(r),
  }));
  const at = <T>(handler: typeof handleVenuePos) => (caller: number, user: string, method: string, path: string, body?: unknown): Promise<Sent<T>> =>
    send<T>(handler, deps[caller], Date.now(), user, method, path, body);
  const pos = <T>(caller: number, user: string, method: string, path: string, body?: unknown) => at<T>(handleVenuePos)(caller, user, method, path, body);
  const menu = <T>(caller: number, user: string, method: string, path: string, body?: unknown) => at<T>(handleVenueMenu)(caller, user, method, path, body);
  const floor = <T>(caller: number, user: string, method: string, path: string, body?: unknown) => at<T>(handleVenueFloor)(caller, user, method, path, body);
  const checkout = (caller: number, user: string, tabId: string, expectTotalCents: number, idempotencyKey: string) =>
    pos<CheckoutReply>(caller, user, "POST", `${V}/tabs/${tabId}/checkout`, { method: "cash", tipCents: 0, expectTotalCents, tenderedCents: expectTotalCents, idempotencyKey });
  const addLine = (caller: number, user: string, tabId: string, menuItemId: string) =>
    menu<TabLineReply>(caller, user, "POST", `${V}/tabs/${tabId}/lines`, { menuItemId });
  /** A walk-up tab with `beers` beers on it (one line each); its cash total (to 5 cents) with no table time. */
  const beerTab = async (label: string, beers = 1, user = STAFF) => {
    const r = await floor<FloorTabReply>(0, user, "POST", `${V}/tabs`, { label });
    assert.equal(r.status, 200, JSON.stringify(r.error));
    for (let i = 0; i < beers; i++) {
      const l = await addLine(0, user, r.data.tab.tabId, I_BEER);
      assert.equal(l.status, 200, JSON.stringify(l.error));
    }
    return { tabId: r.data.tab.tabId, totalCents: cashRound(checkoutTotals({ tableCents: 0, itemsCents: 750 * beers, taxRateBp: 1300, tipCents: 0 }).totalCents) };
  };
  /** Waits until `waiting` connections are blocked on a lock, or fails after 10 seconds. */
  const blocked = async (waiting: number) => {
    for (let i = 0; i < 200; i++) {
      const [{ count: seen }] = await admin<{ count: number }[]>`
        select count(*)::int as count from pg_stat_activity where datname = ${database} and wait_event_type = 'Lock'`;
      if (seen >= waiting) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail(`${waiting} callers never all waited on a lock`);
  };
  /** Holds the tab's row (for update) in a transaction on its own connection; the returned function commits. */
  const holdTab = async (tabId: string) => {
    const holder = await admin.reserve();
    await holder`begin`;
    await holder`select 1 from venue.sessions where id = ${tabId}::uuid for update`;
    return async () => {
      await holder`commit`;
      holder.release();
    };
  };
  const payments = async (tabId: string) =>
    admin<{ id: string; amount: number; key: string }[]>`
      select id::text, amount_cents::int as amount, idempotency_key as key from venue.payments where tab_id = ${tabId}::uuid and status = 'succeeded'`;
  /** Every paid tab adds up: ledger rows sum to the payment, items are the lines on it, tax is on the subtotal, no clock runs, nothing after it. */
  const everyPaidTabAddsUp = async (what: string) => {
    const rows = await admin<{ tab: string; amount: number; ledger: number; rounding: number; items: number; lines: number; running: number; late: number; per_tab: number; change: number }[]>`
      select p.tab_id::text as tab, p.amount_cents::int as amount, (p.tendered_cents - p.amount_cents - p.change_cents)::int as change,
             (select coalesce(sum(l.amount_cents), 0)::int from venue.ledger_entries l where l.payment_id = p.id and l.kind = 'rounding') as rounding,
             (select coalesce(sum(l.amount_cents), 0)::int from venue.ledger_entries l where l.payment_id = p.id) as ledger,
             (select coalesce(sum(l.amount_cents), 0)::int from venue.ledger_entries l where l.payment_id = p.id and l.kind = 'item') as items,
             (select coalesce(sum(o.quantity * o.unit_price_cents), 0)::int from venue.order_lines o where o.tab_id = p.tab_id and o.removed_at is null) as lines,
             (select count(*)::int from venue.sessions s where s.tab_id = p.tab_id and s.ended_at is null) as running,
             (select count(*)::int from venue.order_lines o where o.tab_id = p.tab_id and (o.added_at > p.succeeded_at or o.removed_at > p.succeeded_at)) as late,
             (select count(*)::int from venue.payments q where q.tab_id = p.tab_id and q.status in ('pending', 'succeeded')) as per_tab
        from venue.payments p where p.status = 'succeeded'`;
    for (const r of rows) {
      assert.equal(r.ledger, r.amount, `${what}: tab ${r.tab}'s ledger adds up to its payment`);
      assert.equal(r.amount, cashRound(r.amount - r.rounding), `${what}: tab ${r.tab}'s cash total is rounded once to 5 cents`);
      assert.equal(r.change, 0, `${what}: tab ${r.tab}'s change is tendered less the total`);
      assert.equal(r.items, r.lines, `${what}: tab ${r.tab}'s items are its lines`);
      assert.equal(r.running, 0, `${what}: no clock runs on paid tab ${r.tab}`);
      assert.equal(r.late, 0, `${what}: no line went on or came off paid tab ${r.tab} after it was paid`);
      assert.equal(r.per_tab, 1, `${what}: one payment for tab ${r.tab}`);
    }
    return rows.length;
  };
  return { admin, pos, menu, floor, checkout, addLine, beerTab, blocked, holdTab, payments, everyPaidTabAddsUp, reports, close: () => admin.end() };
}

type Arena = ReturnType<typeof arena>;

test("two staff close the same tab at once, with the tab's row held: one payment; the other is told the tab is already paid", { skip, timeout: 120_000 }, async () => {
  const a: Arena = arena(2);
  try {
    for (let round = 0; round < 10; round++) {
      const tab = await a.beerTab(`Both ${round}`);
      const release = await a.holdTab(tab.tabId);
      const both = [a.checkout(0, STAFF, tab.tabId, tab.totalCents, `staff-${round}-aaaa`), a.checkout(1, MANAGER, tab.tabId, tab.totalCents, `manager-${round}-bbbb`)];
      await a.blocked(2);
      await release();
      const answers = await Promise.all(both);
      const won = answers.filter((x) => x.status === 200);
      const lost = answers.filter((x) => x.status !== 200);
      assert.equal(won.length, 1, `round ${round}: ${JSON.stringify(answers.map((x) => [x.status, x.error?.message]))}`);
      assert.deepEqual([lost[0].status, lost[0].error?.code, lost[0].error?.message], [409, "conflict", TAB_PAID]);
      const paid = await a.payments(tab.tabId);
      assert.equal(paid.length, 1, `round ${round}: one payment`);
      assert.equal(paid[0].id, won[0].data.receipt.paymentId);
    }
    await a.everyPaidTabAddsUp("held");
    assert.deepEqual(a.reports, [], "no server error reported");
  } finally {
    await a.close();
  }
});

test("three staff close the same tab at once, 20 rounds without a holder: exactly one payment each round", { skip, timeout: 180_000 }, async () => {
  const a: Arena = arena(3);
  try {
    for (let round = 0; round < 20; round++) {
      const tab = await a.beerTab(`Three ${round}`, 2);
      const answers = await Promise.all(USERS.map((u, i) => a.checkout(i, u, tab.tabId, tab.totalCents, `three-${round}-${i}-key`)));
      assert.equal(answers.filter((x) => x.status === 200).length, 1, `round ${round}: ${JSON.stringify(answers.map((x) => [x.status, x.error?.message]))}`);
      for (const x of answers.filter((y) => y.status !== 200)) assert.deepEqual([x.status, x.error?.message], [409, TAB_PAID]);
      assert.equal((await a.payments(tab.tabId)).length, 1);
    }
    assert.equal(await a.everyPaidTabAddsUp("unheld"), 20);
    assert.deepEqual(a.reports, []);
  } finally {
    await a.close();
  }
});

test("the same key twice at once (a lost reply and its retry): both get the one payment; one payment row", { skip, timeout: 120_000 }, async () => {
  const a: Arena = arena(2);
  try {
    for (let round = 0; round < 10; round++) {
      const tab = await a.beerTab(`Retry ${round}`);
      const key = `retry-${round}-same-key`;
      const held = round % 2 === 0;
      const release = held ? await a.holdTab(tab.tabId) : null;
      const both = [a.checkout(0, STAFF, tab.tabId, tab.totalCents, key), a.checkout(1, STAFF, tab.tabId, tab.totalCents, key)];
      if (release) {
        await a.blocked(2);
        await release();
      }
      const answers = await Promise.all(both);
      assert.deepEqual(answers.map((x) => x.status), [200, 200], `round ${round}: ${JSON.stringify(answers.map((x) => [x.status, x.error?.message]))}`);
      assert.equal(answers[0].data.receipt.paymentId, answers[1].data.receipt.paymentId, `round ${round}: the same payment`);
      assert.deepEqual(answers.map((x) => x.data.replayed).sort(), [false, true], `round ${round}: one wrote it, the other was given it`);
      assert.deepEqual((await a.payments(tab.tabId)).map((p) => p.key), [key]);
    }
    await a.everyPaidTabAddsUp("same key");
    assert.deepEqual(a.reports, []);
  } finally {
    await a.close();
  }
});

test("a checkout and a line added at once: the payment never misses a line, and no line goes on a paid tab", { skip, timeout: 120_000 }, async () => {
  const a: Arena = arena(2);
  try {
    for (let round = 0; round < 20; round++) {
      const tab = await a.beerTab(`Add ${round}`);
      const held = round % 2 === 0;
      const release = held ? await a.holdTab(tab.tabId) : null;
      const both = [a.checkout(0, STAFF, tab.tabId, tab.totalCents, `add-race-${round}`), a.addLine(1, MANAGER, tab.tabId, I_COLA)];
      if (release) {
        await a.blocked(2);
        await release();
      }
      const [paid, added] = (await Promise.all(both)) as [Sent<CheckoutReply>, Sent<TabLineReply>];
      const what = `round ${round}: ${JSON.stringify([paid.status, paid.error?.message, added.status, added.error?.message])}`;
      if (paid.status === 200) {
        // The checkout went first: the add waited for it, then was refused.
        assert.deepEqual([added.status, added.error?.message], [409, TAB_CLOSED], what);
        assert.equal(paid.data.receipt.itemsCents, 750, what);
      } else {
        // The add went first: the screen's total no longer stands.
        assert.deepEqual([paid.status, paid.error?.message, added.status], [409, STALE_TOTAL, 200], what);
        assert.equal((await a.payments(tab.tabId)).length, 0, what);
      }
    }
    await a.everyPaidTabAddsUp("checkout vs add");
    assert.deepEqual(a.reports, []);
  } finally {
    await a.close();
  }
});

test("checkouts, adds, voids, edits, starts on the tab, ends, moves and floor reads at once, 50 rounds: no deadlock, every paid tab adds up", { skip, timeout: 300_000 }, async () => {
  const a: Arena = arena(8);
  try {
    const tables = [T1, T2, T5, T6];
    for (let round = 0; round < 50; round++) {
      // Each user's requests stay well under the floor's per-minute count.
      const user = (i: number) => USERS[(round + i) % USERS.length];
      const tab = await a.beerTab(`Mixed ${round}`, 2, user(0));
      const table = tables[round % tables.length];
      const other = tables[(round + 1) % tables.length];
      // Table time on the tab, so the checkout has a clock to stop and the move and end have something to do.
      const started = await a.floor<StartTableTimeReply>(0, user(1), "POST", `${V}/table-time`, { tableId: table, rateId: R_STD, tabId: tab.tabId });
      assert.equal(started.status, 200, JSON.stringify(started.error));
      const tableTimeId = started.data.tableTime.tableTimeId;
      const read = await a.floor<FloorTabReply>(0, user(2), "GET", `${V}/tabs/${tab.tabId}`);
      const [l1, l2] = read.data.tab.lines;
      const answers = await Promise.all([
        a.checkout(1, user(0), tab.tabId, tab.totalCents, `mixed-${round}-1`),
        a.checkout(2, user(1), tab.tabId, tab.totalCents, `mixed-${round}-2`),
        a.addLine(3, user(2), tab.tabId, I_COLA),
        a.menu(4, user(0), "DELETE", `${V}/tabs/${tab.tabId}/lines/${l1.lineId}`, { reason: "Spilled" }),
        a.menu(5, user(1), "PATCH", `${V}/tabs/${tab.tabId}/lines/${l2.lineId}`, { quantity: 2 }),
        round % 2 === 0
          ? a.floor(6, user(2), "POST", `${V}/table-time/${tableTimeId}/move`, { tableId: other })
          : a.floor(6, user(2), "POST", `${V}/table-time/${tableTimeId}/end`),
        a.floor(7, user(0), "GET", `${V}/floor`),
      ]);
      for (const x of answers) {
        assert.ok([200, 409].includes(x.status), `round ${round}: ${x.status} ${JSON.stringify(x.error)}`);
      }
      // Whatever went first, stopping any clock still running (a move may have started one) and
      // paying the tab's total as it then reads always settles it.
      let now = await a.floor<FloorTabReply>(0, user(1), "GET", `${V}/tabs/${tab.tabId}`);
      if (now.data.tab.endedAt === null) {
        for (const t of now.data.tab.tableTimes.filter((x) => x.endedAt === null)) {
          const ended = await a.floor(0, user(1), "POST", `${V}/table-time/${t.tableTimeId}/end`);
          assert.equal(ended.status, 200, `round ${round}: end ${JSON.stringify(ended.error)}`);
        }
        now = await a.floor<FloorTabReply>(0, user(1), "GET", `${V}/tabs/${tab.tabId}`);
        const total = cashRound(checkoutTotals({ tableCents: now.data.tab.tableCents, itemsCents: now.data.tab.itemsCents, taxRateBp: 1300, tipCents: 0 }).totalCents);
        const settle = await a.checkout(0, user(2), tab.tabId, total, `mixed-${round}-settle`);
        assert.equal(settle.status, 200, `round ${round}: settle ${JSON.stringify(settle.error)}`);
      }
      assert.equal((await a.payments(tab.tabId)).length, 1, `round ${round}: one payment`);
    }
    assert.equal(await a.everyPaidTabAddsUp("mixed"), 50);
    assert.deepEqual(a.reports, [], "no deadlock or other server error reported");
    const [{ open }] = await a.admin<{ open: number }[]>`select count(*)::int as open from venue.sessions where table_id is not null and ended_at is null`;
    assert.equal(open, 0, "no table left running");
  } finally {
    await a.close();
  }
});
