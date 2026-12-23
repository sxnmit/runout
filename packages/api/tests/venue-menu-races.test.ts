// POS3 real races on Postgres 16, one connection per caller, connected as
// runout_server the way the deployed server is. PGlite is one connection, so
// it can't race; these can. Written test-first by the Team C Tester.
//
//   #55 "Done when": stock never goes below zero with two adds at once.
//   No line goes on a tab that a close got to first (the close holds the
//   tab's row; an add waits for it, then is refused).
//   Adds and take-offs at once never lose or make stock: what is left plus
//   what is on tabs is always what there was.
//   Add, take off, a menu change, the old path's close and reads at once, 50
//   rounds: no deadlock (the contract's lock order), no server error.
//   Quantity edits (decisions.md, Dec 23 POS3): two raises at once never take
//   stock below zero; raises, lowers, adds, voids and a close at once never
//   lose or make stock, and never deadlock.
//
// As in venue-floor-races.test.ts, a holder connection can lock a row first,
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
import { notEnoughStock, TAB_CLOSED } from "@runout/domain/venue-menu";
import { handleVenueFloor, handleVenueMenu, type VenueFloorDeps } from "../src/server/index.ts";
import type { FloorTabReply } from "../src/venue-floor-contract.ts";
import type { TabLineReply } from "../src/venue-menu-contract.ts";
import { HALL, ISSUER, JWKS, LIMITS_SECRET, MANAGER, OWNER, SEED_SQL, send, STAFF, type Sent } from "./venue-floor-shared.ts";
import { I_BEER, I_WINGS, MENU_SEED_SQL } from "./venue-menu-shared.ts";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real menu races";

let cluster: Cluster | null = null;
let databases = 0;

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("menu_race_base");
  cluster.psqlFile("menu_race_base", supabaseLike(`alter role runout_server login;\n${SEED_SQL}\n${MENU_SEED_SQL}`));
});

after(() => {
  cluster?.stop();
  setTimeout(() => process.exit(process.exitCode ?? 0), 500).unref();
});

const V = `/api/v1/venues/${HALL}`;

/** A fresh copy of the seeded database with `count` callers, each with its own server connection. */
function arena(count: number) {
  const { dir, port } = cluster as Cluster;
  const database = `menu_race_${++databases}`;
  cluster!.createDatabase(database, "menu_race_base");
  const admin = postgres({ host: dir, port, user: "postgres", database, max: 6, onnotice: () => {} });
  const reports: { code: string; kind: string }[] = [];
  const deps: VenueFloorDeps[] = Array.from({ length: count }, () => ({
    store: postgresStore({ host: dir, port, user: "runout_server", database }),
    limits: { secret: LIMITS_SECRET },
    auth: { issuer: ISSUER, jwks: JWKS, secret: null },
    report: (r) => reports.push(r),
  }));
  const menu = <T>(caller: number, user: string, method: string, path: string, body?: unknown): Promise<Sent<T>> =>
    send<T>(handleVenueMenu, deps[caller], Date.now(), user, method, path, body);
  const floor = <T>(caller: number, user: string, method: string, path: string, body?: unknown): Promise<Sent<T>> =>
    send<T>(handleVenueFloor, deps[caller], Date.now(), user, method, path, body);
  const newTab = async (label: string) => {
    const r = await floor<FloorTabReply>(0, STAFF, "POST", `${V}/tabs`, { label });
    assert.equal(r.status, 200, JSON.stringify(r.error));
    return r.data.tab.tabId;
  };
  const addLine = (caller: number, user: string, tabId: string, menuItemId: string, quantity = 1) =>
    menu<TabLineReply>(caller, user, "POST", `${V}/tabs/${tabId}/lines`, { menuItemId, quantity });
  // A void needs a reason (decisions.md, Dec 23 POS3).
  const removeLine = (caller: number, user: string, tabId: string, lineId: string) =>
    menu<TabLineReply>(caller, user, "DELETE", `${V}/tabs/${tabId}/lines/${lineId}`, { reason: "Rang up by mistake" });
  const changeLine = (caller: number, user: string, tabId: string, lineId: string, quantity: number) =>
    menu<TabLineReply>(caller, user, "PATCH", `${V}/tabs/${tabId}/lines/${lineId}`, { quantity });
  /** The old path's close of a tab, as a signed-in user through authenticated, on its own connection. */
  const closeOld = (user: string, tabId: string) =>
    admin.begin(async (tx) => {
      await tx`select set_config('request.jwt.claim.sub', ${user}, true)`;
      await tx`set local role authenticated`;
      await tx`update venue.sessions set ended_at = now() where id = ${tabId}::uuid`;
    });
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
  /** Runs `statement` in a transaction on its own connection and keeps it open; the returned function commits. */
  const hold = async (statement: (tx: postgres.ReservedSql) => Promise<unknown>) => {
    const holder = await admin.reserve();
    await holder`begin`;
    await statement(holder);
    return async () => {
      await holder`commit`;
      holder.release();
    };
  };
  const stock = async (item: string) => {
    const [{ s }] = await admin<{ s: number | null }[]>`select stock_quantity as s from venue.menu_items where id = ${item}::uuid`;
    return s;
  };
  /** What is on tabs (not taken off) of an item, in units. */
  const onTabs = async (item: string) => {
    const [{ n }] = await admin<{ n: number }[]>`select coalesce(sum(quantity), 0)::int as n from venue.order_lines where menu_item_id = ${item}::uuid and removed_at is null`;
    return n;
  };
  const noneBelowZero = async (what: string) => {
    const [{ n }] = await admin<{ n: number }[]>`select count(*)::int as n from venue.menu_items where stock_quantity < 0`;
    assert.equal(n, 0, `${what}: no stock below zero`);
  };
  return { admin, menu, floor, newTab, addLine, removeLine, changeLine, closeOld, blocked, hold, stock, onTabs, noneBelowZero, reports, close: () => admin.end() };
}

type Arena = ReturnType<typeof arena>;

test("two staff add the last wings at once, with the item's row held: exactly one gets it, the other is told it is sold out", { skip, timeout: 120_000 }, async () => {
  const a: Arena = arena(2);
  try {
    for (let round = 0; round < 10; round++) {
      await a.admin`update venue.menu_items set stock_quantity = 1 where id = ${I_WINGS}::uuid`;
      const [t1, t2] = [await a.newTab(`Sam ${round}`), await a.newTab(`Pat ${round}`)];
      const release = await a.hold((tx) => tx`select 1 from venue.menu_items where id = ${I_WINGS}::uuid for update`);
      const both = [a.addLine(0, STAFF, t1, I_WINGS), a.addLine(1, MANAGER, t2, I_WINGS)];
      await a.blocked(2);
      await release();
      const answers = await Promise.all(both);
      const won = answers.filter((x) => x.status === 200);
      const lost = answers.filter((x) => x.status !== 200);
      assert.equal(won.length, 1, `round ${round}: ${JSON.stringify(answers.map((x) => [x.status, x.error?.message]))}`);
      assert.equal(lost[0].status, 409);
      assert.equal(lost[0].error?.code, "conflict");
      assert.equal(lost[0].error?.message, notEnoughStock(0));
      assert.equal(await a.stock(I_WINGS), 0, `round ${round}: none left, not -1`);
      const [{ lines }] = await a.admin<{ lines: number }[]>`
        select count(*)::int as lines from venue.order_lines where menu_item_id = ${I_WINGS}::uuid and tab_id in (${t1}::uuid, ${t2}::uuid)`;
      assert.equal(lines, 1, `round ${round}: one line, on the winner's tab`);
    }
    assert.deepEqual(a.reports, [], "no server error reported");
  } finally {
    await a.close();
  }
});

test("six adds of one at once with three in stock, 20 rounds without a holder: exactly three get one, never below zero", { skip, timeout: 180_000 }, async () => {
  const a: Arena = arena(6);
  try {
    for (let round = 0; round < 20; round++) {
      await a.admin`update venue.menu_items set stock_quantity = 3 where id = ${I_BEER}::uuid`;
      const before = await a.onTabs(I_BEER);
      const tabs = [await a.newTab(`A ${round}`), await a.newTab(`B ${round}`)];
      const answers = await Promise.all(Array.from({ length: 6 }, (_, i) => a.addLine(i, i % 2 ? STAFF : MANAGER, tabs[i % 2], I_BEER)));
      const won = answers.filter((x) => x.status === 200).length;
      assert.equal(won, 3, `round ${round}: ${JSON.stringify(answers.map((x) => [x.status, x.error?.message]))}`);
      for (const x of answers.filter((y) => y.status !== 200)) {
        assert.equal(x.status, 409);
        assert.equal(x.error?.message, notEnoughStock(0));
      }
      assert.equal(await a.stock(I_BEER), 0);
      assert.equal((await a.onTabs(I_BEER)) - before, 3, `round ${round}: three on tabs`);
      await a.noneBelowZero(`round ${round}`);
    }
    assert.deepEqual(a.reports, []);
  } finally {
    await a.close();
  }
});

test("an add and a take-off that wait on a close in progress are refused once the close lands: nothing goes on or comes off a closed tab", { skip, timeout: 120_000 }, async () => {
  const a: Arena = arena(2);
  try {
    await a.admin`update venue.menu_items set stock_quantity = 100 where id = ${I_BEER}::uuid`;
    for (let round = 0; round < 10; round++) {
      const tab = await a.newTab(`Closing ${round}`);
      const line = await a.addLine(0, STAFF, tab, I_BEER);
      assert.equal(line.status, 200, JSON.stringify(line.error));
      const stockBefore = await a.stock(I_BEER);
      // The close (the old path's update of the tab's row) is in progress, not yet committed.
      const release = await a.hold(async (tx) => {
        await tx`select set_config('request.jwt.claim.sub', ${STAFF}, true)`;
        await tx`set local role authenticated`;
        await tx`update venue.sessions set ended_at = now() where id = ${tab}::uuid`;
      });
      const both = [a.addLine(0, STAFF, tab, I_BEER), a.removeLine(1, MANAGER, tab, line.data.line.lineId)];
      await a.blocked(2);
      await release();
      const answers = await Promise.all(both);
      for (const x of answers) {
        assert.equal(x.status, 409, `round ${round}: ${JSON.stringify(x.error)}`);
        assert.equal(x.error?.message, TAB_CLOSED);
      }
      assert.equal(await a.stock(I_BEER), stockBefore, `round ${round}: no stock moved`);
      const [{ n, off }] = await a.admin<{ n: number; off: number }[]>`
        select count(*)::int as n, count(removed_at)::int as off from venue.order_lines where tab_id = ${tab}::uuid`;
      assert.deepEqual({ n, off }, { n: 1, off: 0 }, `round ${round}: the one line stays on the closed tab, as it was`);
    }
    assert.deepEqual(a.reports, []);
  } finally {
    await a.close();
  }
});

test("adds and take-offs at once, 30 rounds: what is left plus what is on tabs is always what there was", { skip, timeout: 180_000 }, async () => {
  const a: Arena = arena(4);
  try {
    await a.admin`update venue.menu_items set stock_quantity = 500 where id = ${I_BEER}::uuid`;
    const total = 500 + (await a.onTabs(I_BEER));
    for (let round = 0; round < 30; round++) {
      const tab = await a.newTab(`Round ${round}`);
      const first = await Promise.all([a.addLine(0, STAFF, tab, I_BEER, 2), a.addLine(1, STAFF, tab, I_BEER, 1), a.addLine(2, STAFF, tab, I_BEER, 3)]);
      for (const x of first) assert.equal(x.status, 200, JSON.stringify(x.error));
      const answers = await Promise.all([
        a.removeLine(0, STAFF, tab, first[0].data.line.lineId),
        a.removeLine(1, MANAGER, tab, first[1].data.line.lineId),
        a.addLine(2, STAFF, tab, I_BEER, 4),
        a.addLine(3, OWNER, tab, I_BEER, 1),
        // The same line taken off twice at once: one 200, one 409.
        a.removeLine(3, STAFF, tab, first[2].data.line.lineId),
        a.removeLine(2, MANAGER, tab, first[2].data.line.lineId),
      ]);
      assert.deepEqual(
        answers.slice(0, 4).map((x) => x.status),
        [200, 200, 200, 200],
        `round ${round}: ${JSON.stringify(answers.map((x) => [x.status, x.error?.message]))}`,
      );
      assert.deepEqual(answers.slice(4).map((x) => x.status).sort(), [200, 409], `round ${round}: one take-off of the same line wins`);
      assert.equal((await a.stock(I_BEER))! + (await a.onTabs(I_BEER)), total, `round ${round}: no stock lost or made`);
      await a.noneBelowZero(`round ${round}`);
    }
    assert.deepEqual(a.reports, []);
  } finally {
    await a.close();
  }
});

test("add, take off, a menu change, the old path's close and reads at once, 50 rounds: no deadlock, no server error, stock adds up", { skip, timeout: 300_000 }, async () => {
  const a: Arena = arena(5);
  const statuses = new Map<string, number>();
  const count = (k: string) => statuses.set(k, (statuses.get(k) ?? 0) + 1);
  try {
    await a.admin`update venue.menu_items set stock_quantity = 1000 where id = ${I_BEER}::uuid`;
    const total = 1000 + (await a.onTabs(I_BEER));
    for (let round = 0; round < 50; round++) {
      const tab = await a.newTab(`Mixed ${round}`);
      const pre = await a.addLine(0, STAFF, tab, I_BEER);
      assert.equal(pre.status, 200, JSON.stringify(pre.error));
      const ops: Promise<unknown>[] = [
        a.addLine(0, STAFF, tab, I_BEER, 2).then((x) => count(`add ${x.status} ${x.status === 200 ? "" : x.error?.message}`.trim())),
        a.removeLine(1, MANAGER, tab, pre.data.line.lineId).then((x) => count(`remove ${x.status} ${x.status === 200 ? "" : x.error?.message}`.trim())),
        a.menu(2, MANAGER, "PATCH", `${V}/menu/${I_BEER}`, { priceCents: 700 + (round % 3) * 25, category: round % 2 ? "Drinks" : null }).then((x) => count(`change ${x.status}`)),
        a.closeOld(STAFF, tab).then(
          () => count("close ok"),
          (e: { code?: string }) => {
            assert.notEqual(e.code, "40P01", `round ${round}: the old path's close deadlocked`);
            count(`close refused ${e.code}`);
          },
        ),
        a.floor(3, STAFF, "GET", `${V}/floor`).then((x) => count(`floor ${x.status}`)),
        a.menu(4, STAFF, "GET", `${V}/menu`).then((x) => count(`menu ${x.status}`)),
      ];
      await Promise.all(ops);
      assert.equal((await a.stock(I_BEER))! + (await a.onTabs(I_BEER)), total, `round ${round}: no stock lost or made`);
      await a.noneBelowZero(`round ${round}`);
      const [{ open }] = await a.admin<{ open: number }[]>`select count(*)::int as open from venue.sessions where id = ${tab}::uuid and ended_at is null`;
      assert.equal(open, 0, `round ${round}: the tab closed`);
    }
    const allowed = new RegExp(`^(add|remove) (200|409 ${TAB_CLOSED.replace(/\./g, "\\.")})$|^(change|floor|menu) 200$|^close ok$`);
    for (const k of statuses.keys()) assert.match(k, allowed, `an answer outside the rules: ${k} (${JSON.stringify([...statuses])})`);
    assert.deepEqual(a.reports, [], "no server error (a deadlock answers 503 and is reported): none may happen");
  } finally {
    await a.close();
  }
});

test("two raises of a line's quantity at once for the last one in stock, with the item's row held: exactly one gets it, the other is told it is sold out", { skip, timeout: 120_000 }, async () => {
  const a: Arena = arena(2);
  try {
    for (let round = 0; round < 10; round++) {
      await a.admin`update venue.menu_items set stock_quantity = 3 where id = ${I_WINGS}::uuid`;
      const [t1, t2] = [await a.newTab(`Sam ${round}`), await a.newTab(`Pat ${round}`)];
      const l1 = await a.addLine(0, STAFF, t1, I_WINGS);
      const l2 = await a.addLine(1, STAFF, t2, I_WINGS);
      assert.deepEqual([l1.status, l2.status], [200, 200]);
      assert.equal(await a.stock(I_WINGS), 1);
      const release = await a.hold((tx) => tx`select 1 from venue.menu_items where id = ${I_WINGS}::uuid for update`);
      const both = [a.changeLine(0, STAFF, t1, l1.data.line.lineId, 2), a.changeLine(1, MANAGER, t2, l2.data.line.lineId, 2)];
      await a.blocked(2);
      await release();
      const answers = await Promise.all(both);
      const won = answers.filter((x) => x.status === 200);
      const lost = answers.filter((x) => x.status !== 200);
      assert.equal(won.length, 1, `round ${round}: ${JSON.stringify(answers.map((x) => [x.status, x.error?.message]))}`);
      assert.equal(lost[0].status, 409);
      assert.equal(lost[0].error?.message, notEnoughStock(0));
      assert.equal(await a.stock(I_WINGS), 0, `round ${round}: none left, not -1`);
      const [{ logged }] = await a.admin<{ logged: number }[]>`
        select count(*)::int as logged from venue.order_line_changes where line_id in (${l1.data.line.lineId}::uuid, ${l2.data.line.lineId}::uuid)`;
      assert.equal(logged, 1, `round ${round}: one change logged, the winner's`);
    }
    assert.deepEqual(a.reports, [], "no server error reported");
  } finally {
    await a.close();
  }
});

test("raises, lowers, adds, voids and the old path's close at once, 30 rounds: stock adds up, never below zero, no deadlock, no server error", { skip, timeout: 240_000 }, async () => {
  const a: Arena = arena(5);
  const statuses = new Map<string, number>();
  const count = (k: string) => statuses.set(k, (statuses.get(k) ?? 0) + 1);
  try {
    await a.admin`update venue.menu_items set stock_quantity = 1000 where id = ${I_BEER}::uuid`;
    const total = 1000 + (await a.onTabs(I_BEER));
    for (let round = 0; round < 30; round++) {
      const tab = await a.newTab(`Edits ${round}`);
      const first = await Promise.all([a.addLine(0, STAFF, tab, I_BEER, 2), a.addLine(1, STAFF, tab, I_BEER, 3), a.addLine(2, STAFF, tab, I_BEER, 1)]);
      for (const x of first) assert.equal(x.status, 200, JSON.stringify(x.error));
      const [l0, l1, l2] = first.map((x) => x.data.line.lineId);
      const said = (what: string) => (x: Sent<unknown>) => count(`${what} ${x.status} ${x.status === 200 ? "" : x.error?.message}`.trim());
      await Promise.all([
        a.changeLine(0, STAFF, tab, l0, 9).then(said("edit")),
        a.changeLine(1, MANAGER, tab, l1, 1).then(said("edit")),
        // The same line raised and voided at once: either order is fine, stock must still add up.
        a.changeLine(2, OWNER, tab, l2, 4).then(said("edit")),
        a.removeLine(3, STAFF, tab, l2).then(said("void")),
        a.addLine(4, STAFF, tab, I_BEER, 2).then(said("add")),
        round % 3 === 0
          ? a.closeOld(STAFF, tab).then(
              () => count("close ok"),
              (e: { code?: string }) => {
                assert.notEqual(e.code, "40P01", `round ${round}: the old path's close deadlocked`);
                count(`close refused ${e.code}`);
              },
            )
          : Promise.resolve(),
      ]);
      assert.equal((await a.stock(I_BEER))! + (await a.onTabs(I_BEER)), total, `round ${round}: no stock lost or made (${JSON.stringify([...statuses])})`);
      await a.noneBelowZero(`round ${round}`);
      // Every logged change matches its line: the last change's to is the line's quantity.
      const mismatched = await a.admin<{ n: number }[]>`
        select count(*)::int as n from venue.order_lines l
          join lateral (select c.to_quantity from venue.order_line_changes c where c.line_id = l.id order by c.changed_at desc, c.id desc limit 1) last on true
         where l.tab_id = ${tab}::uuid and last.to_quantity <> l.quantity`;
      assert.equal(mismatched[0].n, 0, `round ${round}: the log agrees with the lines`);
    }
    const sold = TAB_CLOSED.replace(/\./g, "\\.");
    const allowed = new RegExp(`^(edit|add) (200|409 ${sold}|409 That item is sold out\\.|409 Only \\d+ left\\.)$|^void (200|409 ${sold})$|^edit 409 That line was already taken off the tab\\.$|^close ok$`);
    for (const k of statuses.keys()) assert.match(k, allowed, `an answer outside the rules: ${k} (${JSON.stringify([...statuses])})`);
    assert.deepEqual(a.reports, [], "no server error (a deadlock answers 503 and is reported): none may happen");
  } finally {
    await a.close();
  }
});
