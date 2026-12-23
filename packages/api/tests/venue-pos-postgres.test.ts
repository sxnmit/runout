// POS4 acceptance on a real Postgres 16: every case of venue-pos-shared.ts
// through the checkout and receipt routes, on the same pooled connection the
// deployed server uses (postgresStore from @runout/db/server), which sends
// every parameter as text, so a missing cast in a 0223 call shows up here and
// never on PGlite. Each case gets its own copy of a seeded database. Written
// test-first by the Team C Tester.
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder (CI's races job
// sets it; on this machine /usr/lib/postgresql/16/bin). Run it under
// flock -o /tmp/team/heavy.lock (NOTES.md).

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { postgresEnv, SEED_SQL, type FloorEnv } from "./venue-floor-shared.ts";
import { POS_CASES, POS_SEED_SQL } from "./venue-pos-shared.ts";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the checkout rules on real Postgres";

let cluster: Cluster | null = null;
let databases = 0;
const envs: FloorEnv[] = [];

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("pos_base");
  cluster.psqlFile("pos_base", supabaseLike(`alter role runout_server login;\n${SEED_SQL}\n${POS_SEED_SQL}`));
});

after(async () => {
  await Promise.all(envs.map((e) => e.close().catch(() => {})));
  cluster?.stop();
  // A store's idle pooled connections can keep the process alive (NOTES.md).
  setTimeout(() => process.exit(process.exitCode ?? 0), 500).unref();
});

for (const [name, run] of POS_CASES) {
  test(`Postgres 16: ${name}`, { skip, timeout: 120_000 }, async () => {
    const env = postgresEnv(cluster as Cluster, "pos_base", `pos_${++databases}`);
    envs.push(env);
    await run(env);
    assert.deepEqual(env.reports, [], "no server error reported");
  });
}
