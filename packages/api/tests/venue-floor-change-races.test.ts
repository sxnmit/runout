// POS1 fix (Reviewer on PR 357): two changes to one table or one rate at the
// same moment, each naming a different field, must both stay. Before the fix
// the route read the whole row and wrote every field back, so the second
// write put the first one's field back (a rate's turn-off undone, both 200).
// Real Postgres 16, one connection per caller as runout_server, as in
// venue-floor-races.test.ts: a holder locks the row first and lets go only
// once both callers wait on it, so the race is certain, not likely. Postgres
// doesn't promise which waiter goes first, so each case runs both orders.
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder. Run it under
// flock -o /tmp/team/heavy.lock (NOTES.md).

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { postgresStore } from "@runout/db/server";
import { handleVenueFloor, type VenueFloorDeps } from "../src/server/index.ts";
import type { FloorRateReply, FloorTableReply } from "../src/venue-floor-contract.ts";
import { HALL, ISSUER, JWKS, LIMITS_SECRET, MANAGER, OWNER, R_CHEAP, R_STD, SEED_SQL, send, T1, T2, type Sent } from "./venue-floor-shared.ts";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real floor change races";

let cluster: Cluster | null = null;
let databases = 0;

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("floor_change_base");
  cluster.psqlFile("floor_change_base", supabaseLike(`alter role runout_server login;\n${SEED_SQL}`));
});

after(() => {
  cluster?.stop();
  setTimeout(() => process.exit(process.exitCode ?? 0), 500).unref();
});

/** A fresh copy of the seeded database with two callers, each with its own server connection. */
function arena() {
  const { dir, port } = cluster as Cluster;
  const database = `floor_change_${++databases}`;
  cluster!.createDatabase(database, "floor_change_base");
  const admin = postgres({ host: dir, port, user: "postgres", database, max: 4, onnotice: () => {} });
  const reports: unknown[] = [];
  const deps: VenueFloorDeps[] = [0, 1].map(() => ({
    store: postgresStore({ host: dir, port, user: "runout_server", database }),
    limits: { secret: LIMITS_SECRET },
    auth: { issuer: ISSUER, jwks: JWKS, secret: null },
    report: (r) => reports.push(r),
  }));
  const call = <T>(caller: number, user: string, method: string, path: string, body?: unknown): Promise<Sent<T>> =>
    send<T>(handleVenueFloor, deps[caller], Date.now(), user, method, path, body);
  /** Waits until `waiting` connections are blocked on a lock, or fails after 10 seconds. */
  const blocked = async (waiting: number) => {
    for (let i = 0; i < 200; i++) {
      const [{ count }] = await admin<{ count: number }[]>`
        select count(*)::int as count from pg_stat_activity where datname = ${database} and wait_event_type = 'Lock'`;
      if (count >= waiting) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail(`${waiting} callers never all waited on a lock`);
  };
  /** Locks one row of venue.tables or venue.rates; the returned function lets go. */
  const hold = async (table: "tables" | "rates", id: string) => {
    const holder = await admin.reserve();
    await holder`begin`;
    await holder.unsafe(`select 1 from venue.${table} where id = $1::uuid for update`, [id]);
    return async () => {
      await holder`commit`;
      holder.release();
    };
  };
  return { admin, call, blocked, hold, reports, close: () => admin.end() };
}

const V = `/api/v1/venues/${HALL}`;

for (const order of ["price first", "turn-off first"] as const) {
  test(`rate: a price change and a turn-off at the same moment both stay (${order} sent)`, { skip, timeout: 120_000 }, async () => {
    const a = arena();
    try {
      const letGo = await a.hold("rates", R_STD);
      const price = () => a.call<FloorRateReply>(0, MANAGER, "PATCH", `${V}/rates/${R_STD}`, { hourlyCents: 1500 });
      const off = () => a.call<FloorRateReply>(1, OWNER, "PATCH", `${V}/rates/${R_STD}`, { active: false });
      const both = order === "price first" ? [price(), off()] : [off(), price()];
      await a.blocked(2);
      await letGo();
      const answers = await Promise.all(both);
      assert.deepEqual(answers.map((x) => x.status), [200, 200]);
      const [r] = await a.admin<{ hourly_cents: number; peak_hourly_cents: number | null; active: boolean }[]>`
        select hourly_cents, peak_hourly_cents, active from venue.rates where id = ${R_STD}::uuid`;
      assert.deepEqual(r, { hourly_cents: 1500, peak_hourly_cents: 1800, active: false }, "both changes stay, and the peak price nobody named is kept");
      // Whoever went second saw the first one's change in its reply.
      const last = answers.find((x) => x.data.rate.hourlyCents === 1500 && x.data.rate.active === false);
      assert.ok(last, "one reply shows the row with both changes");
      assert.deepEqual(a.reports, []);
    } finally {
      await a.close();
    }
  });
}

for (const order of ["name first", "status first"] as const) {
  test(`table: a new name and a status change at the same moment both stay (${order} sent)`, { skip, timeout: 120_000 }, async () => {
    const a = arena();
    try {
      const letGo = await a.hold("tables", T2);
      const rename = () => a.call<FloorTableReply>(0, MANAGER, "PATCH", `${V}/tables/${T2}`, { name: "Front" });
      const repair = () => a.call<FloorTableReply>(1, OWNER, "PATCH", `${V}/tables/${T2}`, { status: "maintenance" });
      const both = order === "name first" ? [rename(), repair()] : [repair(), rename()];
      await a.blocked(2);
      await letGo();
      const answers = await Promise.all(both);
      assert.deepEqual(answers.map((x) => x.status), [200, 200]);
      const [t] = await a.admin<{ number: number; name: string | null; size: string; status: string }[]>`
        select number, name, size, status from venue.tables where id = ${T2}::uuid`;
      assert.deepEqual(t, { number: 2, name: "Front", size: "9ft", status: "maintenance" });
      assert.deepEqual(a.reports, []);
    } finally {
      await a.close();
    }
  });
}

test("a name or a peak price sent as null still takes it away, and fields left out stay (one caller)", { skip, timeout: 120_000 }, async () => {
  const a = arena();
  try {
    assert.equal((await a.call(0, MANAGER, "PATCH", `${V}/tables/${T1}`, { name: "Corner" })).status, 200);
    const cleared = await a.call<FloorTableReply>(0, MANAGER, "PATCH", `${V}/tables/${T1}`, { name: null });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.data.table.name, null);
    const noPeak = await a.call<FloorRateReply>(0, MANAGER, "PATCH", `${V}/rates/${R_STD}`, { peakHourlyCents: null });
    assert.equal(noPeak.status, 200);
    assert.deepEqual([noPeak.data.rate.peakHourlyCents, noPeak.data.rate.hourlyCents, noPeak.data.rate.label, noPeak.data.rate.active], [null, 1200, "Standard", true]);
    const relabel = await a.call<FloorRateReply>(0, MANAGER, "PATCH", `${V}/rates/${R_CHEAP}`, { label: "Mornings" });
    assert.deepEqual([relabel.data.rate.label, relabel.data.rate.hourlyCents, relabel.data.rate.sortOrder], ["Mornings", 800, 2]);
    const [t] = await a.admin<{ name: string | null }[]>`select name from venue.tables where id = ${T1}::uuid`;
    assert.equal(t.name, null, "stored as null, never an empty name");
  } finally {
    await a.close();
  }
});
