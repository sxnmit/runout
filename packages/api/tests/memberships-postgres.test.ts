// The membership routes on a real Postgres 16, through the same pooled
// connection the deployed server uses (membershipsStore from
// @runout/db/server). That connection sends every parameter as text
// (packages/db/src/server.ts, asText), so every SQL call needs its own casts
// and lists or objects must go as JSON text. PGlite infers types and can't see
// a missing cast; this file can (tonight's bug class in rankings, drills and
// leagues). The whole journey runs once here, touching every store call.
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder (CI's races job sets
// it; on this machine /usr/lib/postgresql/16/bin), and SKIPS (TODO) until
// handleMemberships and membershipsStore exist. Seeding by psql as superuser
// writes the venues and staff the way staging has them.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { baseSeed, fakeBilling, fullJourney, ISSUER, JWKS, LIMITS_SECRET, START, WEBHOOK_SECRET, type Handler, type MembershipsDeps } from "./memberships-shared.ts";

type Cluster = { dir: string; port: number; psqlFile(db: string, sql: string): void; createDatabase(name: string): void; stop(): void };
type ClusterModule = { startCluster(bin: string): Cluster; supabaseLike(extra?: string): string };
type DbServer = { membershipsStore?: (target: { host: string; port: number; user: string; database: string }) => unknown };

const BIN = process.env.RUNOUT_PG_BIN;
const server = (await import("../src/server/index.ts" as string).catch(() => ({}))) as { handleMemberships?: Handler };
const db = (await import("@runout/db/server" as string).catch(() => ({}))) as DbServer;
const built = typeof server.handleMemberships === "function" && typeof db.membershipsStore === "function";
const skip = !built
  ? "TODO(memberships): handleMemberships and membershipsStore (@runout/db/server) not built yet (contract: /tmp/team/memberships-contract.md)"
  : BIN
    ? false
    : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real Postgres checks";

let cluster: Cluster | null = null;
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

before(async () => {
  if (skip) return;
  const { startCluster, supabaseLike } = (await import("@runout/db/cluster" as string)) as ClusterModule;
  cluster = startCluster(BIN!);
  cluster.createDatabase("mem");
  const seed = baseSeed();
  const users = seed.users.map((u) => `(${q(u.id)})`).join(", ");
  const venues = seed.venues
    .map((v) => `insert into venue.venues (id, name, timezone, currency) values (${q(v.id)}, ${q(v.name)}, 'America/Toronto', ${q(v.currency ?? "CAD")});`)
    .join("\n");
  const staff = seed.venues
    .flatMap((v) => v.staff.map((s) => `insert into venue.staff (venue_id, user_id, role) values (${q(v.id)}, ${q(s.userId)}, ${q(s.role)});`))
    .join("\n");
  cluster.psqlFile("mem", supabaseLike(`alter role runout_server login;\ninsert into auth.users (id) values ${users};\n${venues}\n${staff}\n`));
});
after(() => {
  cluster?.stop();
  // A store's idle pooled connections can keep the process alive (NOTES.md).
  setTimeout(() => process.exit(process.exitCode ?? 0), 500).unref();
});

test("the whole membership journey runs on real Postgres: casts on every parameter, lists as JSON", { skip, timeout: 120_000 }, async () => {
  const { dir, port } = cluster as Cluster;
  const clock = { now: START };
  const deps: MembershipsDeps = {
    store: db.membershipsStore!({ host: dir, port, user: "runout_server", database: "mem" }),
    billing: fakeBilling(),
    webhookSecret: WEBHOOK_SECRET,
    limits: { secret: LIMITS_SECRET },
    auth: { issuer: ISSUER, jwks: JWKS, secret: null },
    now: () => clock.now,
    report: (r) => assert.fail(`server error reported: ${JSON.stringify(r)}`),
  };
  await fullJourney(server.handleMemberships!, deps, clock);
});
