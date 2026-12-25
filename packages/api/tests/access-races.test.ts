// Real races for device access (0232, docs/decisions/0041-get-my-events-back.md) on a real
// Postgres 16, with one connection per caller, connected as runout_server the way the deployed
// server is. PGlite is a single connection, so it cannot race; these can. Off unless
// RUNOUT_PG_BIN names a Postgres 16 bin folder (CI's races job sets it).
//
// As in the other race files, a holder connection takes the lock both callers need first, both
// are seen waiting on a lock, and then the holder lets go, so each race is certain rather than
// likely. Postgres does not promise which waiter goes first, so these assert only what the
// design guarantees:
//   - two accounts linking one event at once: exactly one owns it, the other hears "taken";
//   - two devices of one account getting their events back at once at 9 devices: exactly one
//     gets in, the other hears "too many devices", and the account ends with 10;
//   - one device recovering twice at once: it ends with exactly one key per thing, and the
//     keys of the answer that went last are the ones that work.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { postgresStore } from "@runout/db/server";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real races";

const ANN = "0b000000-0000-4000-8000-0000000000a1";
const BOB = "0b000000-0000-4000-8000-0000000000b2";
const RUNS = 10;
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const freshKey = () => `rk1_${randomBytes(32).toString("base64url")}`;

let cluster: Cluster | null = null;
let databases = 0;

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("base");
  const events = Array.from({ length: RUNS }, (_, i) => `('race${String(i).padStart(4, "0")}', '{"name":"Race ${i}"}')`).join(", ");
  const keys = Array.from({ length: RUNS }, (_, i) => `('race${String(i).padStart(4, "0")}', '${sha(`key-${i}-0123456789abcdef`)}')`).join(", ");
  cluster.psqlFile(
    "base",
    supabaseLike(`alter role runout_server login;
      insert into auth.users (id) values ('${ANN}'), ('${BOB}');
      insert into public.accounts (user_id, display_name) values ('${ANN}', 'Ann'), ('${BOB}', 'Bob');
      insert into public.tournaments (id, state) values ${events};
      insert into public.tournament_keys (id, key_hash) values ${keys};`),
  );
});

after(() => cluster?.stop());

function arena() {
  const { dir, port } = cluster as Cluster;
  const database = `access_race_${++databases}`;
  cluster?.createDatabase(database, "base");
  const target = { host: dir, port, user: "runout_server", database };
  const admin = postgres({ host: dir, port, user: "postgres", database, max: 4, onnotice: () => {} });
  const blocked = async (waiting: number) => {
    for (let i = 0; i < 400; i++) {
      const [{ count: seen }] = await admin<{ count: number }[]>`
        select count(*)::int as count from pg_stat_activity where datname = ${database} and wait_event_type = 'Lock'`;
      if (seen >= waiting) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.fail(`${waiting} callers never all waited on a lock`);
  };
  const hold = async (sql: string, params: string[] = []) => {
    const holder = await admin.reserve();
    await holder`begin`;
    await holder.unsafe(sql, params);
    return async (how: "commit" | "rollback" = "commit") => {
      await holder.unsafe(how);
      holder.release();
    };
  };
  // One store, so one pool, per caller: the two calls really run on two connections.
  const callers = () => [postgresStore(target).access!, postgresStore(target).access!];
  return { admin, blocked, hold, callers, end: () => admin.end() };
}

test("two accounts link one event at once: exactly one owns it (run 10 times)", { skip, timeout: 120_000 }, async () => {
  const a = arena();
  const [ann, bob] = a.callers();
  for (let run = 0; run < RUNS; run++) {
    const id = `race${String(run).padStart(4, "0")}`;
    const hash = sha(`key-${run}-0123456789abcdef`);
    // The holder writes an owner for this event and holds it: both claims wait on the unique index.
    const release = await a.hold("insert into access.owners (account_id, event_id) values ($1::uuid, $2)", [ANN, id]);
    const both = Promise.all([ann.claim(ANN, "event", id, hash), bob.claim(BOB, "event", id, hash)]);
    await a.blocked(2);
    await release("rollback");
    const answers = (await both).sort();
    assert.deepEqual(answers, ["claimed", "taken"], `run ${run}: ${answers}`);
    const owners = await a.admin`select account_id from access.owners where event_id = ${id}`;
    assert.equal(owners.length, 1);
  }
  await a.end();
});

test("two devices of one account recover at once at 9 devices: one gets in, the account ends with 10", { skip, timeout: 120_000 }, async () => {
  const a = arena();
  const [one, two] = a.callers();
  assert.equal(await one.claim(ANN, "event", "race0000", sha("key-0-0123456789abcdef")), "claimed");
  for (let i = 0; i < 9; i++) assert.equal((await one.recover(ANN, null, "phone", [sha(freshKey())])).status, "ok");
  const release = await a.hold("select pg_advisory_xact_lock(hashtext('runout.access.' || $1))", [ANN]);
  const both = Promise.all([one.recover(ANN, null, "phone", [sha(freshKey())]), two.recover(ANN, null, "browser", [sha(freshKey())])]);
  await a.blocked(2);
  await release("commit");
  const statuses = (await both).map((r) => r.status).sort();
  assert.deepEqual(statuses, ["ok", "too-many-devices"]);
  const [{ n }] = await a.admin<{ n: number }[]>`select count(*)::int as n from access.devices where account_id = ${ANN}`;
  assert.equal(n, 10);
  await a.end();
});

test("one device recovers twice at once: one key per thing, and the last answer's keys are the ones that work", { skip, timeout: 120_000 }, async () => {
  const a = arena();
  const [one, two] = a.callers();
  for (const run of [1, 2, 3]) assert.equal(await one.claim(ANN, "event", `race${String(run).padStart(4, "0")}`, sha(`key-${run}-0123456789abcdef`)), "claimed");
  const first = await one.recover(ANN, null, "phone", [sha(freshKey())]);
  assert.equal(first.status, "ok");
  const device = (first as { deviceId: string }).deviceId;
  const keysA = [freshKey(), freshKey(), freshKey()];
  const keysB = [freshKey(), freshKey(), freshKey()];
  const release = await a.hold("select pg_advisory_xact_lock(hashtext('runout.access.' || $1))", [ANN]);
  const both = Promise.all([one.recover(ANN, device, "phone", keysA.map(sha)), two.recover(ANN, device, "phone", keysB.map(sha))]);
  await a.blocked(2);
  await release("commit");
  const answers = await both;
  assert.deepEqual(answers.map((r) => r.status), ["ok", "ok"]);
  const [{ n }] = await a.admin<{ n: number }[]>`select count(*)::int as n from access.grants where device_id = ${device}`;
  assert.equal(n, 3, "one key per thing, never two sets");
  const works = async (keys: string[]) => (await Promise.all(keys.map((k, i) => one.resolve(sha(k), { event: `race${String(3 - i).padStart(4, "0")}` })))).filter(Boolean).length;
  const [a1, b1] = [await works(keysA), await works(keysB)];
  assert.deepEqual([a1, b1].sort(), [0, 3], `exactly one answer's keys work (${a1}, ${b1})`);
  const [{ devices }] = await a.admin<{ devices: number }[]>`select count(*)::int as devices from access.devices where account_id = ${ANN}`;
  assert.equal(devices, 1);
  await a.end();
});

test("every access store call runs on real Postgres: casts on every parameter", { skip, timeout: 60_000 }, async () => {
  const a = arena();
  const [store] = a.callers();
  assert.equal(await store.claim(BOB, "event", "race0005", sha("key-5-0123456789abcdef")), "claimed");
  assert.equal(await store.claim(BOB, "league", "0b000000-0000-4000-8000-000000000999", sha("x")), "wrong-key");
  const got = await store.recover(BOB, null, "browser", [sha(freshKey()), sha(freshKey())]);
  assert.equal(got.status, "ok");
  const list = await store.list(BOB);
  assert.deepEqual(list.owned, [{ kind: "event", id: "race0005", name: "Race 5" }]);
  assert.equal(list.devices.length, 1);
  assert.match(list.devices[0].createdAt, /^\d{4}-\d{2}-\d{2}/);
  assert.equal(await store.resolve(sha("nothing"), { league: "0b000000-0000-4000-8000-000000000999" }), null);
  assert.equal(await store.resolve(sha("nothing"), { league: "not-a-uuid" }), null, "never reaches the uuid cast");
  assert.equal(await store.removeDevice(BOB, list.devices[0].id), true);
  assert.equal(await store.removeDevice(BOB, list.devices[0].id), false);
  await a.end();
});
