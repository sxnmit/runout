// The accounts store on a real Postgres 16, through the same pooled
// connection the deployed server uses (postgresStore). That connection sends
// every parameter as text (packages/db/src/server.ts, asText), so each call
// into 0100's functions has to cast every parameter itself. PGlite infers
// types, so the PGlite tests can't see a missing cast; this file can. Every
// accounts store call is run once here, with its main answers.
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder (CI's races job
// sets it): see packages/db/src/cluster.ts.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { postgresStore } from "@runout/db/server";
import postgres from "postgres";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real Postgres checks";
const U1 = "0a000000-0000-4000-8000-0000000000d1";
const U2 = "0a000000-0000-4000-8000-0000000000d2";
const P = "0a000000-0000-4000-8000-0000000000b1";
const R = "0a000000-0000-4000-8000-0000000000e1";
const CODE = "0123456789abcdef0123456789abcdef";
const HASH = createHash("sha256").update(CODE).digest("hex");
let cluster: Cluster | null = null;

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("acc");
  cluster.psqlFile(
    "acc",
    supabaseLike(`alter role runout_server login;
      insert into auth.users (id) values ('${U1}'), ('${U2}');
      insert into public.players (id, name, phone, phone_key) values ('${P}', 'Ada', '416-555-0101', '+14165550101');
      insert into public.tournaments (id, state) values ('ev1', '{"name":"Test"}');
      insert into public.registrations (id, event_id, player_id, name, phone, status) values ('${R}', 'ev1', '${P}', 'Ada', '416-555-0101', 'confirmed');
      insert into public.signup_codes (registration_id, code_hash) values ('${R}', '${HASH}');
      `),
  );
});
after(() => cluster?.stop());

test("every accounts store call runs on real Postgres: casts on every parameter", { skip }, async () => {
  const { dir, port } = cluster as Cluster;
  const store = postgresStore({ host: dir, port, user: "runout_server", database: "acc" });
  const a = store.accounts!;
  const c = [{ kind: "terms", version: "2026-12-17", granted: true }, { kind: "privacy", version: "2026-12-17", granted: true }];
  assert.equal(await a.create(U1, "Ada", c), true);
  assert.equal(await a.create(U1, "Ada", c), false);
  assert.equal(await a.create("0a000000-0000-4000-8000-0000000000ff", "Nobody", c), "no-user");
  assert.equal(await a.create(U2, "Ben", c), true);
  assert.equal((await a.get(U1))?.displayName, "Ada");
  assert.equal(await a.update(U1, "Ada L"), true);
  assert.equal(await a.consent(U1, "marketing", "2026-12-17", false), true);
  const wrong = await a.linkPlayer(U1, "ev1", "ffffffffffffffffffffffffffffffff");
  assert.equal(wrong.status, "not-found");
  const linked = await a.linkPlayer(U1, "ev1", CODE);
  assert.equal(linked.status, "linked");
  assert.equal((await a.linkPlayer(U1, "ev1", CODE)).status, "already");
  assert.equal((await a.linkPlayer(U2, "ev1", CODE)).status, "taken");
  const doc = await a.exportData(U1);
  assert.ok(doc && Array.isArray(doc.players) && (doc.players as unknown[]).length === 1, JSON.stringify(doc));
  assert.equal(await a.unlinkPlayer(U1, P), true);
  assert.equal(await a.unlinkPlayer(U1, P), false);
  // Roles: no admin yet, so a role change from U1 is refused; then U1 is made
  // the first admin by hand, as on staging (one SQL line).
  await assert.rejects(a.setRole(U1, U2, "director", true));
  const admin = postgres({ host: dir, port, user: "postgres", database: "acc", max: 1, onnotice: () => {} });
  await admin`insert into public.account_roles (user_id, role) values (${U1}, 'admin')`;
  await admin.end();
  assert.equal(await a.setRole(U1, U2, "director", true), "changed");
  assert.equal(await a.setRole(U1, U2, "director", true), "unchanged");
  assert.equal(await a.setRole(U1, U1, "admin", false), "last-admin");
  const audit = await a.readAudit(U1, 10, null);
  assert.ok(audit.length > 3);
  assert.equal((await a.readAudit(U1, 10, audit[1].id)).length > 0, true);
  // 0229's admin screens: a search by name (an email needs auth.users' real column, empty here) and the filtered page with nulls and values.
  assert.deepEqual((await a.findAccounts(U1, "ben")).map((x) => [x.userId, x.roles]), [[U2, ["director"]]]);
  assert.deepEqual(await a.findAccounts(U1, "nobody@example.com"), []);
  const all = await a.auditPage(U1, 10, null, { action: null, account: null });
  assert.equal(all.entries.length, audit.length);
  const granted = await a.auditPage(U1, 10, all.entries[0].id + 1, { action: "role.granted", account: U2 });
  assert.deepEqual(granted.entries.map((e) => [e.action, e.actorName, e.subjectName]), [["role.granted", "Ada L", "Ben"]]);
  assert.equal(await a.delete(U1), "last-admin");
  // The retention job purges with no actor; nothing is that old here.
  assert.equal(await a.purgeAudit(null, new Date(Date.now() - 800 * 24 * 60 * 60 * 1000)), 0);
  const del = await a.delete(U2);
  assert.ok(del === "deleted" || del === "queued");
  assert.equal(await a.get(U2), null);
  // The retention run also empties account_deletions (D-A09): a queued id whose auth user is gone leaves.
  const owner = postgres({ host: dir, port, user: "postgres", database: "acc", max: 1, onnotice: () => {} });
  await owner`insert into public.account_deletions (user_id) values ('0a000000-0000-4000-8000-0000000000fe')`;
  assert.equal(await a.purgeAudit(null, new Date(Date.now() - 800 * 24 * 60 * 60 * 1000)), 0);
  assert.equal((await owner`select count(*)::int as n from public.account_deletions`)[0].n, 0);
  await owner.end();
});
