// Real races for the push token route and the push store (PH8, 0200), on a
// real Postgres 16 with one connection per caller, connected as runout_server
// the way the deployed server is. PGlite is a single connection, so it cannot
// race; these can.
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder (CI's races job
// sets it): see packages/db/src/cluster.ts. As in the other race files, a
// holder connection takes the lock both callers need first, both are seen
// waiting on a lock, and then the holder lets go, so each race is certain
// rather than likely. Postgres does not promise which waiter goes first, so
// these assert only what the design guarantees:
//   - a token saved while the same sign-up is cancelled never stays behind;
//   - two claims of one notification at once answer its phones once.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { postgresConnection, postgresStore } from "@runout/db/server";
import { pushStoreOver } from "@runout/db/push";
import { handlePushToken } from "../src/server/push-token.ts";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real races";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const KEY = "k".repeat(24);
const RUNS = 20;

let cluster: Cluster | null = null;
let databases = 0;

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("base");
  cluster.psqlFile("base", supabaseLike("alter role runout_server login;"));
});

after(() => cluster?.stop());

function arena() {
  const { dir, port } = cluster as Cluster;
  const database = `push_race_${++databases}`;
  cluster?.createDatabase(database, "base");
  const target = { host: dir, port, user: "runout_server", database };
  const admin = postgres({ host: dir, port, user: "postgres", database, max: 4, onnotice: () => {} });
  const legacy = postgres({ host: dir, port, user: "postgres", database, max: 4, onnotice: () => {} });
  const asAnon = <T>(fn: (tx: postgres.TransactionSql) => Promise<T>) =>
    legacy.begin(async (tx) => {
      await tx`set local role anon`;
      return fn(tx);
    }) as Promise<T>;
  const event = (id: string) =>
    asAnon(async (tx) => {
      const state = { id, name: "Race night", status: "setup", updatedAt: 1 };
      await tx`select public.save_tournament(${id}, ${KEY}, ${tx.json(state)}, ${tx.json(state)}, 0)`;
      await tx`select public.set_signup(${id}, ${KEY}, true, null)`;
    });
  const signUp = async (id: string, name: string, phone: string) => {
    const [{ r }] = await asAnon((tx) => tx<{ r: { code: string } }[]>`select public.sign_up(${id}, ${name}, ${phone}) as r`);
    const [{ rid }] = await admin<{ rid: string }[]>`select id::text as rid from public.registrations where event_id = ${id} and name = ${name}`;
    return { code: r.code, registrationId: rid };
  };
  /** Waits until `waiting` connections are blocked on a lock, or fails after 10 seconds. */
  const blocked = async (waiting: number) => {
    for (let i = 0; i < 200; i++) {
      const [{ count: seen }] = await admin<{ count: number }[]>`
        select count(*)::int as count from pg_stat_activity where datname = ${database} and wait_event_type = 'Lock'`;
      if (seen >= waiting) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.fail(`${waiting} callers never all waited on a lock`);
  };
  /** Holds `sql` in an open transaction until the returned function lets go (commit, or rollback). */
  const hold = async (sql: string, params: string[] = []) => {
    const holder = await admin.reserve();
    await holder`begin`;
    await holder.unsafe(sql, params);
    return async (how: "commit" | "rollback" = "commit") => {
      await holder.unsafe(how);
      holder.release();
    };
  };
  const end = async () => {
    await admin.end();
    await legacy.end();
  };
  return { target, admin, asAnon, event, signUp, blocked, hold, end };
}

test("a token saved while the same sign-up is cancelled never stays behind (run 20 times)", { skip }, async () => {
  const a = arena();
  await a.event("pushrace1");
  const store = postgresStore(a.target);
  const push = pushStoreOver(postgresConnection(a.target));
  const answers: Record<string, number> = {};
  for (let run = 0; run < RUNS; run++) {
    const me = await a.signUp("pushrace1", `Player ${run}`, `416-555-${String(1000 + run)}`);
    const token = `ExponentPushToken[race${String(run).padStart(8, "0")}xyz]`;
    // Even runs: both wait on the sign-up's row, then race. Odd runs: no holder, plain timing.
    const release = run % 2 === 0 ? await a.hold("select 1 from public.registrations where id = $1::uuid for update", [me.registrationId]) : null;
    const put = handlePushToken(
      new Request("http://localhost/api/v1/events/pushrace1/signups/push-token", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": `192.0.2.${run + 1}` },
        body: JSON.stringify({ code: me.code, token }),
      }),
      { store, push, tokensOn: true, limits: { secret: LIMITS_SECRET } },
    );
    const cancel = a.asAnon((tx) => tx`select public.cancel_signup(${"pushrace1"}, ${me.code})`);
    if (release) {
      await a.blocked(2);
      await release();
    }
    const [answer] = await Promise.all([put, cancel]);
    answers[answer.status] = (answers[answer.status] ?? 0) + 1;
    assert.ok([200, 404].includes(answer.status), `run ${run}: ${answer.status}`);
    const left = await a.admin`select 1 from public.push_tokens where registration_id = ${me.registrationId}::uuid`;
    assert.equal(left.length, 0, `run ${run}: no token left for a withdrawn sign-up (route answered ${answer.status})`);
    const [{ status }] = await a.admin<{ status: string }[]>`select status from public.registrations where id = ${me.registrationId}::uuid`;
    assert.equal(status, "withdrawn");
  }
  assert.equal(Object.values(answers).reduce((x, y) => x + y, 0), RUNS);
  await a.end();
});

test("two claims of one key at once answer its phones once", { skip }, async () => {
  const a = arena();
  await a.event("pushrace2");
  const ann = await a.signUp("pushrace2", "Ann", "416-555-0101");
  const ben = await a.signUp("pushrace2", "Ben", "416-555-0102");
  const pushes = [pushStoreOver(postgresConnection(a.target)), pushStoreOver(postgresConnection(a.target))];
  assert.equal(await pushes[0].putToken("pushrace2", ann.code, "ExponentPushToken[annannannann]"), true);
  assert.equal(await pushes[0].putToken("pushrace2", ben.code, "ExponentPushToken[benbenbenben]"), true);
  for (let run = 0; run < 5; run++) {
    const key = `table:m${run}:3`;
    const claim = [{ key, registrationIds: [ann.registrationId, ben.registrationId] }];
    // The holder writes the same key and holds it: both claims wait on it, then race once it rolls back.
    const release = await a.hold("insert into public.push_sent (event_id, dedupe_key) values ('pushrace2', $1)", [key]);
    const both = Promise.all(pushes.map((p) => p.claim("pushrace2", claim)));
    await a.blocked(2);
    await release("rollback");
    const [first, second] = await both;
    const all = [...first, ...second];
    assert.equal(all.length, 2, `run ${run}: one claim answers both phones, the other nothing`);
    assert.ok(first.length === 0 || second.length === 0, `run ${run}: only one claim won`);
    assert.deepEqual(all.map((t) => t.registrationId).sort(), [ann.registrationId, ben.registrationId].sort());
  }
  await a.end();
});
