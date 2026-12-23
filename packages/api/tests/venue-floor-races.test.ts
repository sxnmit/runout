// POS1 real races on Postgres 16, one connection per caller, connected as
// runout_server the way the deployed server is. PGlite is one connection, so
// it can't race; these can. Written test-first by the Team C Tester.
//
//   Acceptance 2: two staff start the same table at once: exactly one gets it,
//   the other gets TABLE_IN_USE, and nothing else is written.
//   Acceptance 5: start, move, end and close (the old path's close, as there
//   is no close route before POS4) at once, 50 rounds: no deadlock, no server
//   error, and 0006's invariants hold after every round.
//
// As in venue-races.test.ts, a holder connection can lock the table's row
// first, so every caller is seen waiting on a lock before it lets go and the
// race is certain rather than likely. Postgres does not promise which waiter
// goes first, so these assert only what the design guarantees.
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder. Run it under
// flock -o /tmp/team/heavy.lock (NOTES.md).

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { postgresStore } from "@runout/db/server";
import { TABLE_IN_USE } from "@runout/domain/venue-floor";
import { handleVenueFloor, type VenueFloorDeps } from "../src/server/index.ts";
import type { MoveTableTimeReply, StartTableTimeReply } from "../src/venue-floor-contract.ts";
import { HALL, ISSUER, JWKS, LIMITS_SECRET, MANAGER, OWNER, R_STD, SEED_SQL, send, STAFF, T1, T2, T5, T6, type Sent } from "./venue-floor-shared.ts";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real floor races";

let cluster: Cluster | null = null;
let databases = 0;

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("floor_race_base");
  cluster.psqlFile("floor_race_base", supabaseLike(`alter role runout_server login;\n${SEED_SQL}`));
});

after(() => {
  cluster?.stop();
  setTimeout(() => process.exit(process.exitCode ?? 0), 500).unref();
});

/** A fresh copy of the seeded database with `count` callers, each with its own server connection. */
function arena(count: number) {
  const { dir, port } = cluster as Cluster;
  const database = `floor_race_${++databases}`;
  cluster!.createDatabase(database, "floor_race_base");
  const admin = postgres({ host: dir, port, user: "postgres", database, max: 6, onnotice: () => {} });
  const reports: { code: string; kind: string }[] = [];
  const deps: VenueFloorDeps[] = Array.from({ length: count }, () => ({
    store: postgresStore({ host: dir, port, user: "runout_server", database }),
    limits: { secret: LIMITS_SECRET },
    auth: { issuer: ISSUER, jwks: JWKS, secret: null },
    report: (r) => reports.push(r),
  }));
  const call = <T>(caller: number, user: string, method: string, path: string, body?: unknown): Promise<Sent<T>> =>
    send<T>(handleVenueFloor, deps[caller], Date.now(), user, method, path, body);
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
  /** Locks a table's row, as a start does; the returned function lets go. */
  const holdTable = async (tableId: string) => {
    const holder = await admin.reserve();
    await holder`begin`;
    await holder`select 1 from venue.tables where id = ${tableId}::uuid for update`;
    return async () => {
      await holder`commit`;
      holder.release();
    };
  };
  /** 0006's invariants: at most one open table time per table; open table time sits on an open tab; a closed tab has no clock running. */
  const invariants = async (what: string) => {
    const [r] = await admin<{ doubled: number; orphan: number; loose: number }[]>`
      select
        (select count(*)::int from (select table_id from venue.sessions where ended_at is null and table_id is not null group by table_id having count(*) > 1) d) as doubled,
        (select count(*)::int from venue.sessions tt join venue.sessions tab on tab.id = tt.tab_id
          where tt.ended_at is null and tab.ended_at is not null) as orphan,
        (select count(*)::int from venue.sessions tt where tt.table_id is not null and tt.tab_id is null) as loose`;
    assert.deepEqual(r, { doubled: 0, orphan: 0, loose: 0 }, what);
  };
  return { admin, call, closeOld, blocked, holdTable, invariants, reports, close: () => admin.end() };
}

type Arena = ReturnType<typeof arena>;
const V = `/api/v1/venues/${HALL}`;

test("two staff start the same table at once, with the table's row held: exactly one gets it, the other gets TABLE_IN_USE", { skip, timeout: 120_000 }, async () => {
  const a: Arena = arena(2);
  try {
    for (let round = 0; round < 10; round++) {
      const release = await a.holdTable(T1);
      const both = [a.call<StartTableTimeReply>(0, STAFF, "POST", `${V}/table-time`, { tableId: T1, rateId: R_STD, label: `Sam ${round}` }), a.call<StartTableTimeReply>(1, MANAGER, "POST", `${V}/table-time`, { tableId: T1, rateId: R_STD, label: `Pat ${round}` })];
      await a.blocked(2);
      await release();
      const answers = await Promise.all(both);
      const won = answers.filter((x) => x.status === 200);
      const lost = answers.filter((x) => x.status !== 200);
      assert.equal(won.length, 1, `round ${round}: ${JSON.stringify(answers.map((x) => [x.status, x.error?.message]))}`);
      assert.equal(lost[0].status, 409);
      assert.equal(lost[0].error?.code, "conflict");
      assert.equal(lost[0].error?.message, TABLE_IN_USE);
      const [{ open, tabs }] = await a.admin<{ open: number; tabs: number }[]>`
        select (select count(*)::int from venue.sessions where table_id = ${T1}::uuid and ended_at is null) as open,
               (select count(*)::int from venue.sessions where table_id is null and ended_at is null) as tabs`;
      assert.deepEqual({ open, tabs }, { open: 1, tabs: 1 }, `round ${round}: the loser left no tab behind`);
      // End it and close its tab, ready for the next round.
      const w = won[0].data;
      assert.equal((await a.call(0, STAFF, "POST", `${V}/table-time/${w.tableTime.tableTimeId}/end`)).status, 200);
      await a.closeOld(STAFF, w.tab.tabId);
    }
    assert.deepEqual(a.reports, [], "no server error reported");
  } finally {
    await a.close();
  }
});

test("two staff start the same table at once without a holder, 20 times: never two clocks on one table", { skip, timeout: 120_000 }, async () => {
  const a: Arena = arena(2);
  try {
    for (let round = 0; round < 20; round++) {
      const answers = await Promise.all([
        a.call<StartTableTimeReply>(0, STAFF, "POST", `${V}/table-time`, { tableId: T2, rateId: R_STD }),
        a.call<StartTableTimeReply>(1, OWNER, "POST", `${V}/table-time`, { tableId: T2, rateId: R_STD }),
      ]);
      const won = answers.filter((x) => x.status === 200);
      assert.equal(won.length, 1, `round ${round}: ${JSON.stringify(answers.map((x) => [x.status, x.error?.message]))}`);
      assert.equal(answers.find((x) => x.status !== 200)?.error?.message, TABLE_IN_USE);
      await a.invariants(`round ${round}`);
      await a.call(0, STAFF, "POST", `${V}/table-time/${won[0].data.tableTime.tableTimeId}/end`);
    }
    assert.deepEqual(a.reports, []);
  } finally {
    await a.close();
  }
});

test("start, move, end and close at once, 50 rounds: no deadlock, no server error, and the floor's rules hold every round", { skip, timeout: 300_000 }, async () => {
  const a: Arena = arena(4);
  const statuses = new Map<string, number>();
  const count = (k: string) => statuses.set(k, (statuses.get(k) ?? 0) + 1);
  try {
    for (let round = 0; round < 50; round++) {
      // Sam plays on T5 on his own tab; Lee is about to start on T6 on the same tab.
      const sam = await a.call<StartTableTimeReply>(0, STAFF, "POST", `${V}/table-time`, { tableId: T5, rateId: R_STD, label: "Sam" });
      assert.equal(sam.status, 200, JSON.stringify(sam.error));
      const tabId = sam.data.tab.tabId;
      const ops: Promise<unknown>[] = [
        // Sam moves to T6 while Lee starts on T6 on the same tab: one of them gets T6.
        a.call<MoveTableTimeReply>(0, STAFF, "POST", `${V}/table-time/${sam.data.tableTime.tableTimeId}/move`, { tableId: T6 }).then((x) => count(`move ${x.status}`)),
        a.call<StartTableTimeReply>(1, MANAGER, "POST", `${V}/table-time`, { tableId: T6, rateId: R_STD, label: "Lee", tabId }).then((x) => count(`start ${x.status}`)),
        // Someone ends Sam's table time, and the old path closes the tab, at the same moment.
        a.call(2, OWNER, "POST", `${V}/table-time/${sam.data.tableTime.tableTimeId}/end`).then((x) => count(`end ${x.status}`)),
        a.closeOld(STAFF, tabId).then(
          () => count("close ok"),
          (e: { code?: string; message?: string }) => {
            assert.notEqual(e.code, "40P01", `round ${round}: the old path's close deadlocked`);
            count(`close refused ${e.code}`);
          },
        ),
        // And a floor read, which must never wait on or hold up the others.
        a.call(3, STAFF, "GET", `${V}/floor`).then((x) => count(`floor ${x.status}`)),
      ];
      await Promise.all(ops);
      await a.invariants(`round ${round}`);
      // Clean up for the next round: whatever still runs ends with its tab.
      const [{ open }] = await a.admin<{ open: number }[]>`select count(*)::int as open from venue.sessions where id = ${tabId}::uuid and ended_at is null`;
      if (open) await a.closeOld(STAFF, tabId);
      await a.invariants(`round ${round}, after clean-up`);
      const [{ running }] = await a.admin<{ running: number }[]>`select count(*)::int as running from venue.sessions where ended_at is null`;
      assert.equal(running, 0, `round ${round}: nothing left running`);
    }
    const allowed = /^(move|start|end) (200|404|409)$|^floor 200$|^close (ok|refused P0001)$/;
    for (const k of statuses.keys()) assert.match(k, allowed, `an answer outside the rules: ${k} (${JSON.stringify([...statuses])})`);
    assert.deepEqual(a.reports, [], "no server error (a deadlock answers 503 and is reported): none may happen");
  } finally {
    await a.close();
  }
});
