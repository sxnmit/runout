// Memberships follow-ups on a real Postgres 16, through the pooled
// connections the deployed server uses (membershipsStore and postgresStore
// from @runout/db/server), which send every parameter as text: a missing cast
// or a list not sent as JSON fails here and not on PGlite. Off unless
// RUNOUT_PG_BIN names a Postgres 16 bin folder (CI's races job sets it).

import test, { after, before } from "node:test";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { membershipsSeedSql } from "@runout/db/local";
import { membershipsStore, postgresStore } from "@runout/db/server";
import { START } from "./memberships-shared.ts";
import { deleteAccountJourney, depsFor, eventPriceJourney, followupSeed } from "./memberships-followups-shared.ts";
import { hallJourney } from "./memberships-hall-shared.ts";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real Postgres checks";
let cluster: Cluster | null = null;

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("price");
  cluster.psqlFile("price", supabaseLike(`alter role runout_server login;\n${membershipsSeedSql(followupSeed())}`));
  // Roles are cluster-wide and supabaseLike makes them, so the second database is a copy of the first.
  cluster.createDatabase("del", "price");
  cluster.createDatabase("hall", "price");
});
after(() => {
  cluster?.stop();
  // A store's idle pooled connections can keep the process alive (NOTES.md).
  setTimeout(() => process.exit(process.exitCode ?? 0), 500).unref();
});

const target = (database: string) => ({ host: (cluster as Cluster).dir, port: (cluster as Cluster).port, user: "runout_server", database });

test("member prices on an event run on real Postgres: every new store call cast", { skip, timeout: 120_000 }, async () => {
  const clock = { now: START };
  await eventPriceJourney(depsFor(membershipsStore(target("price")), clock), clock);
});

test("a director's event at a hall runs on real Postgres: every 0243 call cast", { skip, timeout: 120_000 }, async () => {
  const clock = { now: START };
  await hallJourney(depsFor(membershipsStore(target("hall")), clock), clock);
});

test("deleting an account cancels its subscription first, on real Postgres", { skip, timeout: 120_000 }, async () => {
  await deleteAccountJourney({ memberships: membershipsStore(target("del")), main: postgresStore(target("del")) }, { now: START });
});
