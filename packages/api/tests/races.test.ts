// Real races for the save route, on a real Postgres 16 with one connection
// per caller, connected as runout_server the way the deployed server is.
// PGlite is a single connection, so it cannot race; these can.
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder (CI's races job
// sets it): see packages/db/src/cluster.ts. To make the race certain rather
// than likely, a holder connection locks the event's row first, every save is
// seen waiting on that lock, and then the holder lets go.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { addPlayer, createTournament, toPublic, type Tournament } from "@runout/domain/engine";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { postgresStore } from "@runout/db/server";
import { handle } from "../src/server/index.ts";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real races";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const KEY = "k".repeat(24);
const OTHER_KEY = "x".repeat(24);

let cluster: Cluster | null = null;
let databases = 0;

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("base");
  // Login is turned on by hand on a real project; here, with no password, over the local socket only.
  cluster.psqlFile("base", supabaseLike("alter role runout_server login;"));
});

after(() => cluster?.stop());

let n = 7;
const rng = () => ((n = (n * 1664525 + 1013904223) % 4294967296) / 4294967296);
const tournament = (): Tournament => addPlayer(createTournament({ name: "Race night" }, rng), { name: "Ann", rating: 600 }, rng);

/** A fresh database, `count` callers each with their own server connection, and an admin connection. */
function arena(count: number, { timeLimitMs, now }: { timeLimitMs?: number; now?: () => number } = {}) {
  const { dir, port } = cluster as Cluster;
  const database = `api_race_${++databases}`;
  cluster?.createDatabase(database, "base");
  const admin = postgres({ host: dir, port, user: "postgres", database, max: 4, onnotice: () => {} });
  const stores = Array.from({ length: count }, () => postgresStore({ host: dir, port, user: "runout_server", database }, { timeLimitMs }));
  const put = async (caller: number, id: string, body: unknown, opts: { key?: string; saveId?: string; from?: number } = {}) => {
    // Each caller is its own device, with its own address (TEST-NET-1), so the request limits count them apart.
    // `from` sends from another caller's address over this caller's connection (one venue wifi, many connections).
    const headers: Record<string, string> = { authorization: `Bearer ${opts.key ?? KEY}`, "content-type": "application/json", "x-real-ip": `192.0.2.${(opts.from ?? caller) + 1}` };
    if (opts.saveId) headers["idempotency-key"] = opts.saveId;
    const response = await handle(new Request(`http://localhost/api/v1/events/${id}`, { method: "PUT", headers, body: JSON.stringify(body) }), {
      store: stores[caller],
      limits: { secret: LIMITS_SECRET },
      now,
    });
    return { status: response.status, body: (await response.json()) as { data?: { rev: number }; error?: { code: string; rev?: number } } };
  };
  /** Waits until `waiting` connections are blocked on a lock, or fails after 5 seconds. */
  const blocked = async (waiting: number) => {
    for (let i = 0; i < 100; i++) {
      const [{ count: seen }] = await admin<{ count: number }[]>`
        select count(*)::int as count from pg_stat_activity where datname = ${database} and wait_event_type = 'Lock'`;
      if (seen >= waiting) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail(`${waiting} saves never all waited on the event's lock`);
  };
  /** Holds the event's row lock until the returned function is called. */
  const hold = async (id: string) => {
    const holder = await admin.reserve();
    await holder`begin`;
    await holder`select 1 from public.tournaments where id = ${id} for update`;
    return async () => {
      await holder`commit`;
      holder.release();
    };
  };
  const row = async (id: string) =>
    (await admin<{ rev: number; name: string; last_save_id: string | null }[]>`
      select t.rev, k.private ->> 'name' as name, k.last_save_id from public.tournaments t join public.tournament_keys k on k.id = t.id where t.id = ${id}`)[0];
  /** jsonb_typeof of both copies: 'object' unless a driver encoded the JSON twice. */
  const shapes = async (id: string) =>
    (await admin<{ state: string; private: string }[]>`
      select jsonb_typeof(t.state) as state, jsonb_typeof(k.private) as private from public.tournaments t join public.tournament_keys k on k.id = t.id where t.id = ${id}`)[0];
  /** The server-side process id of each runout_server connection waiting on a lock. */
  const waitingPids = async () =>
    (await admin<{ pid: number }[]>`
      select pid from pg_stat_activity where datname = ${database} and usename = 'runout_server' and wait_event_type = 'Lock'`).map((r) => r.pid);
  const close = async () => {
    await admin.end();
  };
  const get = async (caller: number, path: string, key: string | null = KEY) => {
    const headers: Record<string, string> = { "x-real-ip": `192.0.2.${caller + 1}`, ...(key === null ? {} : { authorization: `Bearer ${key}` }) };
    const response = await handle(new Request(`http://localhost${path}`, { method: "GET", headers }), { store: stores[caller], limits: { secret: LIMITS_SECRET }, now });
    return {
      status: response.status,
      body: (await response.json()) as { data?: { event?: { name?: string } | null; rev: number | null }; error?: { code: string } },
    };
  };
  return { admin, stores, put, get, blocked, hold, row, shapes, waitingPids, close };
}

test("race: two saves from the same revision at once, one is saved and the other is told it is stale", { skip }, async () => {
  const { put, blocked, hold, row, shapes, close } = arena(2);
  const t = tournament();
  assert.equal((await put(0, t.id, { event: t, baseRev: 0 })).status, 200);
  assert.deepEqual(await shapes(t.id), { state: "object", private: "object" }, "stored as JSON objects, not JSON text");
  const release = await hold(t.id);
  const a = put(0, t.id, { event: { ...t, name: "From A" }, baseRev: 1 });
  const b = put(1, t.id, { event: { ...t, name: "From B" }, baseRev: 1 });
  await blocked(2);
  await release();
  const results = await Promise.all([a, b]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const winner = results.findIndex((r) => r.status === 200);
  const loser = results[1 - winner];
  assert.deepEqual(results[winner].body, { data: { rev: 2 } });
  assert.equal(loser.body.error?.code, "stale");
  assert.equal(loser.body.error?.rev, 2);
  const stored = await row(t.id);
  assert.equal(stored.rev, 2, "up by exactly one");
  assert.equal(stored.name, winner === 0 ? "From A" : "From B", "the stored copy is the winner's");
  await close();
});

test("race: twenty saves from the same revision at once, exactly one wins", { skip }, async () => {
  const { put, blocked, hold, row, close } = arena(20);
  const t = tournament();
  await put(0, t.id, { event: t, baseRev: 0 });
  const release = await hold(t.id);
  const saves = Array.from({ length: 20 }, (_, i) => put(i, t.id, { event: { ...t, name: `Device ${i}` }, baseRev: 1 }));
  await blocked(20);
  await release();
  const statuses = (await Promise.all(saves)).map((r) => r.status);
  assert.equal(statuses.filter((s) => s === 200).length, 1);
  assert.equal(statuses.filter((s) => s === 409).length, 19);
  assert.equal((await row(t.id)).rev, 2);
  await close();
});

test("race: two first saves of one new id with different keys, one creates it and the other is refused, never a 500, and only the winner is counted", { skip }, async () => {
  const { admin, put, row, close } = arena(2);
  for (let round = 0; round < 10; round++) {
    const t = tournament();
    const results = await Promise.all([put(0, t.id, { event: t, baseRev: 0 }, { key: KEY }), put(1, t.id, { event: { ...t, name: "Other" }, baseRev: 0 }, { key: OTHER_KEY })]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 403], JSON.stringify(results));
    assert.equal((await row(t.id)).rev, 1);
  }
  // Saves are counted before the insert, so the loser counted too, then its
  // insert failed and rolled its counts back: one save and one new event per round.
  const counted = await admin<{ kind: string; total: number; rows: number }[]>`
    select split_part(bucket, ':', 1) as kind, sum(count)::int as total, count(*)::int as rows
      from public.api_limits where bucket like 'save:%' or bucket like 'create-%' group by 1 order by 1`;
  const byKind = Object.fromEntries(counted.map((c) => [c.kind, c.total]));
  assert.equal(byKind.save, 10);
  assert.equal(byKind["create-hour"], 10);
  assert.equal(byKind["create-day"], 10);
  assert.equal(counted.find((c) => c.kind === "save")?.rows, 10, "one save counted per event");
  await close();
});

test("race: the same save sent ten times at once is written once, and every copy is told it was saved", { skip }, async () => {
  const { put, blocked, hold, row, close } = arena(10);
  const t = tournament();
  await put(0, t.id, { event: t, baseRev: 0 });
  const release = await hold(t.id);
  const next = { ...t, name: "Retried" };
  const sends = Array.from({ length: 10 }, (_, i) => put(i, t.id, { event: next, baseRev: 1 }, { saveId: "the-one-save" }));
  await blocked(10);
  await release();
  const results = await Promise.all(sends);
  assert.deepEqual(results.map((r) => r.body), Array(10).fill({ data: { rev: 2 } }));
  assert.deepEqual(await row(t.id), { rev: 2, name: "Retried", last_save_id: "the-one-save" });
  await close();
});

test("race: a save whose reply was lost, sent again while another device saves on top of it, never overwrites the other device's save (#267)", { skip }, async () => {
  const { put, blocked, hold, row, close } = arena(2);
  for (const first of ["phone", "other"] as const) {
    const t = tournament();
    await put(0, t.id, { event: t, baseRev: 0 });
    const lost = { ...t, name: "Lost reply" };
    const saveId = `lost-${first}`;
    // It lands as revision 2, but the phone never reads the answer.
    assert.equal((await put(0, t.id, { event: lost, baseRev: 1 }, { saveId })).status, 200);
    // A second device loaded revision 2 and saves on top of it while the phone sends its save again.
    // Whoever is first in the lock queue goes first.
    const release = await hold(t.id);
    const phone = () => put(0, t.id, { event: lost, baseRev: 1 }, { saveId });
    const other = () => put(1, t.id, { event: { ...lost, name: "Other device" }, baseRev: 2 }, { saveId: `other-${first}` });
    const a = first === "phone" ? phone() : other();
    await blocked(1);
    const b = first === "phone" ? other() : phone();
    await blocked(2);
    await release();
    const [again, theirs] = first === "phone" ? await Promise.all([a, b]) : (await Promise.all([a, b])).reverse();
    assert.deepEqual(theirs.body, { data: { rev: 3 } }, "the other device's save goes through either way");
    if (first === "phone") {
      assert.deepEqual(again.body, { data: { rev: 2 } }, "answered again, not written twice");
      // The phone's newer change goes on top of revision 2 and finds the other device's save: a real conflict.
      const newer = await put(0, t.id, { event: { ...lost, name: "Phone's newer change" }, baseRev: 2 }, { saveId: `newer-${first}` });
      assert.equal(newer.status, 409);
      assert.equal(newer.body.error?.rev, 3);
    } else {
      assert.equal(again.status, 409, "past revision 2 the retry is stale, so the phone shows the conflict");
      assert.equal(again.body.error?.rev, 3);
    }
    assert.deepEqual(await row(t.id), { rev: 3, name: "Other device", last_save_id: `other-${first}` });
  }
  await close();
});

test("race: a save whose reply was lost, sent again from two tabs at once, then the change made after it: written once, never stale (#267)", { skip }, async () => {
  const { put, blocked, hold, row, close } = arena(3);
  const t = tournament();
  await put(0, t.id, { event: t, baseRev: 0 });
  const lost = { ...t, name: "Lost reply" };
  assert.equal((await put(0, t.id, { event: lost, baseRev: 1 }, { saveId: "lost-reply-tabs" })).status, 200);
  const release = await hold(t.id);
  const again = [0, 1, 2].map((i) => put(i, t.id, { event: lost, baseRev: 1 }, { saveId: "lost-reply-tabs", from: 0 }));
  await blocked(3);
  await release();
  assert.deepEqual((await Promise.all(again)).map((r) => r.body), Array(3).fill({ data: { rev: 2 } }));
  const newer = await put(0, t.id, { event: { ...lost, name: "Newer change" }, baseRev: 2 }, { saveId: "newer-change" });
  assert.deepEqual(newer.body, { data: { rev: 3 } });
  assert.deepEqual(await row(t.id), { rev: 3, name: "Newer change", last_save_id: "newer-change" });
  await close();
});

test("race: the old function and the route at once on one event, one saves and the other is stale", { skip }, async () => {
  const { admin, put, blocked, hold, row, close } = arena(1);
  const t = tournament();
  await put(0, t.id, { event: t, baseRev: 0 });
  const release = await hold(t.id);
  const oldEvent = { ...t, name: "Old path" };
  const viaFunction = admin.begin(async (tx) => {
    await tx`set local role anon`;
    const [{ r }] = await tx<{ r: { status: string; rev: number } }[]>`
      select public.save_tournament(${t.id}, ${KEY}, ${tx.json(toPublic(oldEvent))}, ${tx.json(oldEvent)}, 1) as r`;
    return r;
  });
  const viaRoute = put(0, t.id, { event: { ...t, name: "New path" }, baseRev: 1 });
  await blocked(2);
  await release();
  const [fn, route] = await Promise.all([viaFunction, viaRoute]);
  const outcomes = [fn.status, route.status === 200 ? "saved" : route.status === 409 ? "stale" : String(route.status)].sort();
  assert.deepEqual(outcomes, ["saved", "stale"]);
  assert.equal((await row(t.id)).rev, 2);
  await close();
});

test("race: a wrong key against an event another save holds is refused at once, and never takes or waits on the lock", { skip }, async () => {
  const { put, blocked, hold, row, close } = arena(2);
  const t = tournament();
  await put(0, t.id, { event: t, baseRev: 0 });
  const release = await hold(t.id);
  const started = performance.now();
  const wrong = await put(1, t.id, { event: { ...t, name: "Not mine" }, baseRev: 1 }, { key: OTHER_KEY });
  const ms = performance.now() - started;
  assert.equal(wrong.status, 403);
  assert.equal(wrong.body.error?.code, "wrong-key");
  assert.ok(ms < 1000, `answered in ${Math.round(ms)} ms, well under the 2 s lock timeout`);
  // The director's own save still waits its turn and goes through once the row is free.
  const mine = put(0, t.id, { event: { ...t, name: "Mine" }, baseRev: 1 });
  await blocked(1);
  await release();
  assert.deepEqual((await mine).body, { data: { rev: 2 } });
  assert.equal((await row(t.id)).name, "Mine");
  await close();
});

test("race: a connection ended mid-save gives 503 for that save, and the next save on the same server goes through", { skip }, async () => {
  const { admin, put, blocked, hold, row, waitingPids, close } = arena(1);
  const t = tournament();
  await put(0, t.id, { event: t, baseRev: 0 });
  for (let round = 0; round < 3; round++) {
    const rev = (await row(t.id)).rev;
    const release = await hold(t.id);
    const inFlight = put(0, t.id, { event: { ...t, name: `Lost ${round}` }, baseRev: rev });
    await blocked(1);
    const [pid] = await waitingPids();
    await admin`select pg_terminate_backend(${pid})`;
    const lost = await inFlight;
    assert.equal(lost.status, 503, JSON.stringify(lost.body));
    assert.equal(lost.body.error?.code, "unavailable");
    await release();
    assert.equal((await row(t.id)).rev, rev, "the ended save wrote nothing");
    const started = performance.now();
    const next = await put(0, t.id, { event: { ...t, name: `Next ${round}` }, baseRev: rev });
    assert.deepEqual(next.body, { data: { rev: rev + 1 } }, `round ${round}`);
    assert.ok(performance.now() - started < 1000, "no wait for a dead connection");
  }
  await close();
});

test("race: a database that stops answering mid-save gives 503 at the time limit, and the next save opens a new connection", { skip }, async () => {
  const { put, blocked, hold, row, waitingPids, close } = arena(1, { timeLimitMs: 1500 });
  const t = tournament();
  await put(0, t.id, { event: t, baseRev: 0 });
  const release = await hold(t.id);
  const inFlight = put(0, t.id, { event: { ...t, name: "Frozen" }, baseRev: 1 });
  await blocked(1);
  const [pid] = await waitingPids();
  // Freeze that connection's server process: its own statement and lock timeouts cannot fire now.
  process.kill(pid, "SIGSTOP");
  const started = performance.now();
  let frozen: Awaited<typeof inFlight>;
  try {
    frozen = await inFlight;
  } finally {
    process.kill(pid, "SIGCONT");
  }
  const ms = performance.now() - started;
  assert.equal(frozen.status, 503, JSON.stringify(frozen.body));
  assert.equal(frozen.body.error?.code, "unavailable");
  assert.ok(ms < 3000, `answered in ${Math.round(ms)} ms, at the 1.5 s limit, not after TCP gives up`);
  await release();
  assert.deepEqual((await put(0, t.id, { event: { ...t, name: "After" }, baseRev: (await row(t.id)).rev })).status, 200);
  await close();
});

// The three limits are one `select set_config(..., true)` per transaction (store.ts). These show the
// database applies them: the lock wait ends at lock_timeout (2 s), well before the 6 s time limit, and a
// transaction left idle is ended by the database at idle_in_transaction_session_timeout (10 s).
test("race: a save that waits on another's lock past 2 s gets 503 from the lock timeout, and the next save goes through", { skip }, async () => {
  const { put, blocked, hold, row, close } = arena(1);
  const t = tournament();
  await put(0, t.id, { event: t, baseRev: 0 });
  const release = await hold(t.id);
  const started = performance.now();
  const inFlight = put(0, t.id, { event: { ...t, name: "Waited" }, baseRev: 1 });
  await blocked(1);
  const waited = await inFlight;
  const ms = performance.now() - started;
  await release();
  assert.equal(waited.status, 503, JSON.stringify(waited.body));
  assert.equal(waited.body.error?.code, "unavailable");
  assert.ok(ms >= 1800 && ms < 4000, `answered in ${Math.round(ms)} ms: at the 2 s lock timeout, not the 6 s time limit`);
  assert.equal((await row(t.id)).rev, 1, "the refused save wrote nothing");
  assert.equal((await put(0, t.id, { event: { ...t, name: "After" }, baseRev: 1 })).status, 200);
  await close();
});

test("race: a transaction left idle past 10 s is ended by the database, its lock is freed, and the save is unavailable", { skip }, async () => {
  const { dir, port } = cluster as Cluster;
  const { admin, put, row, close } = arena(1);
  const t = tournament();
  await put(0, t.id, { event: t, baseRev: 0 });
  const [{ current_database: database }] = await admin<{ current_database: string }[]>`select current_database()`;
  // A time limit past 10 s, so only the database's own idle timeout can end this transaction.
  const store = postgresStore({ host: dir, port, user: "runout_server", database }, { timeLimitMs: 20000 });
  const started = performance.now();
  await assert.rejects(
    store.withEventLocked(t.id, async (locked, write) => {
      // Hold the row lock and send nothing, like a server instance that froze mid-save.
      await new Promise((r) => setTimeout(r, 11000));
      await write.update({ rev: (locked?.rev ?? 0) + 1, state: {}, priv: {}, saveId: null, saveHash: "s" });
    }),
    (e: unknown) => (e as { name?: string }).name === "StoreUnavailable",
  );
  assert.ok(performance.now() - started < 15000);
  // The database ended the transaction, so the row lock it held is gone.
  const [{ locked }] = await admin<{ locked: number }[]>`
    select count(*)::int as locked from pg_locks l join pg_stat_activity a on a.pid = l.pid where a.usename = 'runout_server' and a.datname = ${database}`;
  assert.equal(locked, 0, "no lock left behind");
  assert.equal((await row(t.id)).rev, 1, "the idle save wrote nothing");
  await close();
});

test("race: 200 loads in parallel during 20 saves never pair a newer revision with an older copy", { skip }, async () => {
  const LOADERS = 20;
  const { put, get, row, close } = arena(1 + LOADERS);
  const t = tournament();
  assert.equal((await put(0, t.id, { event: { ...t, name: "Night 1" }, baseRev: 0 })).status, 200);
  let saving = true;
  const saves = (async () => {
    for (let rev = 1; rev <= 20; rev++) {
      const sent = await put(0, t.id, { event: { ...t, name: `Night ${rev + 1}`, updatedAt: t.updatedAt + rev }, baseRev: rev });
      assert.equal(sent.status, 200, JSON.stringify(sent.body));
    }
    saving = false;
  })();
  // Each loader has its own connection and keeps loading until the saves are
  // done and it has made at least 10 loads: 200 or more in all.
  const loaders = Array.from({ length: LOADERS }, async (_, i) => {
    const answers = [];
    while (saving || answers.length < 10) answers.push(await get(1 + i, `/api/v1/events/${t.id}`));
    return answers;
  });
  const [, ...perLoader] = await Promise.all([saves, ...loaders]);
  const answers = perLoader.flat();
  assert.ok(answers.length >= 200, `${answers.length} loads`);
  const seen = new Set<number>();
  for (const sent of answers) {
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    const rev = sent.body.data?.rev as number;
    assert.equal(sent.body.data?.event?.name, `Night ${rev}`, "the copy is the one stored as that revision");
    seen.add(rev);
  }
  assert.ok(seen.size > 2, `loads saw ${seen.size} revisions while the saves ran`);
  assert.equal((await row(t.id)).rev, 21);
  await close();
});

test("race: a load and a revision read while a save holds the event's lock answer at once, with the last saved copy", { skip }, async () => {
  const { put, get, hold, close } = arena(3);
  const t = tournament();
  await put(0, t.id, { event: { ...t, name: "Saved" }, baseRev: 0 });
  const release = await hold(t.id);
  try {
    const started = Date.now();
    const [load, rev, wrong] = await Promise.all([
      get(1, `/api/v1/events/${t.id}`),
      get(2, `/api/v1/events/${t.id}/rev`, null),
      get(0, `/api/v1/events/${t.id}`, OTHER_KEY),
    ]);
    assert.ok(Date.now() - started < 1000, "nothing waited on the lock");
    assert.equal(load.status, 200);
    assert.equal(load.body.data?.event?.name, "Saved");
    assert.equal(load.body.data?.rev, 1);
    assert.deepEqual(rev.body, { data: { rev: 1 } });
    assert.equal(wrong.status, 403);
  } finally {
    await release();
  }
  await close();
});

// ---------------------------------------------------------------------------
// Request limits (slice 3A)
// ---------------------------------------------------------------------------

test("race: 20 connections counting one bucket 10 times each at once lose no update: the counts are exactly 1 to 200", { skip }, async () => {
  const { admin, stores, close } = arena(20);
  const now = new Date("2026-12-14T21:37:30Z");
  const counter = { bucket: "save:busy", windowStart: new Date("2026-12-14T21:37:00Z"), windowEnd: new Date("2026-12-14T21:38:00Z") };
  const check = { counters: [counter], blocks: [], now, sweepBefore: new Date(now.getTime() - 3_600_000), sweepBatch: 100 };
  const results = await Promise.all(stores.flatMap((store) => Array.from({ length: 10 }, () => store.limit(check))));
  assert.deepEqual(
    results.map((r) => r.counts[0]).sort((a, b) => a - b),
    Array.from({ length: 200 }, (_, i) => i + 1),
  );
  const [{ count }] = await admin<{ count: number }[]>`select count from public.api_limits where bucket = 'save:busy'`;
  assert.equal(count, 200);
  await close();
});

test("race: 130 saves of one event from 20 connections at once: 119 are judged, 11 are refused 429, and the counter says 120", { skip }, async () => {
  const clock = Date.parse("2026-12-14T21:37:10Z");
  const { admin, put, row, close } = arena(20, { now: () => clock });
  const t = tournament();
  assert.equal((await put(0, t.id, { event: t, baseRev: 0 })).status, 200);
  const results = await Promise.all(Array.from({ length: 130 }, (_, i) => put(i % 20, t.id, { event: { ...t, name: `Burst ${i}` }, baseRev: 1 })));
  const statuses = results.map((r) => r.status);
  assert.deepEqual(
    [statuses.filter((s) => s === 200).length, statuses.filter((s) => s === 409).length, statuses.filter((s) => s === 429).length],
    [1, 118, 11],
    JSON.stringify(results.filter((r) => ![200, 409, 429].includes(r.status))),
  );
  const [{ count }] = await admin<{ count: number }[]>`select count from public.api_limits where bucket like 'save:%'`;
  assert.equal(count, 120);
  assert.equal((await row(t.id)).rev, 2);
  await close();
});

test("race: 50 wrong keys from one caller at once over 25 connections: exactly 10 are 403 and 40 are 429, in every round", { skip }, async () => {
  const clock = Date.parse("2026-12-14T21:37:10Z");
  const { admin, put, close } = arena(25, { now: () => clock });
  for (let round = 0; round < 3; round++) {
    const t = tournament();
    assert.equal((await put(0, t.id, { event: t, baseRev: 0 })).status, 200);
    const results = await Promise.all(Array.from({ length: 50 }, (_, i) => put(i % 25, t.id, { event: { ...t, name: "Taken" }, baseRev: 1 }, { key: OTHER_KEY, from: 0 })));
    const statuses = results.map((r) => r.status);
    assert.deepEqual(
      [statuses.filter((s) => s === 403).length, statuses.filter((s) => s === 429).length],
      [10, 40],
      `round ${round}: ${JSON.stringify(results.filter((r) => ![403, 429].includes(r.status)))}`,
    );
    const rows = await admin<{ bucket: string; count: number }[]>`
      select bucket, count from public.api_limits where bucket like ${`wrong-key:${t.id}:%`} or bucket like ${`key-block:${t.id}:%`} order by bucket`;
    assert.deepEqual(
      rows.map((r) => r.bucket.split(":")[0]),
      ["key-block", "wrong-key"],
      `round ${round}: one block row and one wrong-key row`,
    );
    assert.equal(rows[0].count, 1, `round ${round}: one block row, however many were in flight`);
    // Every 403 is counted (counts 1 to 10; the 10th writes the block). A 429
    // is either counted (it passed the block check before the block row was
    // written, and its own count is past 10) or not counted (it met the block
    // row at the start of its request). Which way each goes depends on real
    // scheduling, so the count can be anything from 10 (every 429 met the
    // block) to 50 (all 50 passed the check before the block was written).
    const counted = rows[1].count;
    assert.ok(
      counted >= 10 && counted <= 50,
      `round ${round}: ${counted} wrong keys counted, expected 10 to 50 (wrong keys that meet the block are answered 429 and not counted)`,
    );
    const next = await put(3, t.id, { event: { ...t, name: "Taken" }, baseRev: 1 }, { key: OTHER_KEY, from: 0 });
    assert.equal(next.status, 429, "the next wrong key meets the block");
    const [{ count: after }] = await admin<{ count: number }[]>`select count from public.api_limits where bucket like ${`wrong-key:${t.id}:%`}`;
    assert.equal(after, counted, `round ${round}: the next wrong key met the block and was not counted`);
  }
  await close();
});
