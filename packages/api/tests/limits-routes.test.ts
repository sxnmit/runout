// The request limits through the routes (logic migration slice 3A), called
// through handle() against PGlite built from the real migrations, as
// runout_server, with a clock the tests move. Each limit: the request past it
// is 429 with Retry-After and a plain message, nothing is done, and another
// caller is not affected.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { addPlayer, createTournament, type Tournament } from "@runout/domain/engine";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import { StoreUnavailable, type Store } from "@runout/db/server";
import { handle, type Deps, type ErrorReport, type RequestLog } from "../src/server/index.ts";
import type { ApiError } from "../src/contract.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const KEY = "k".repeat(24);
const WRONG = "w".repeat(24);
const ANN = "203.0.113.7";
const BO = "198.51.100.20";

let n = 11;
const rng = () => ((n = (n * 1664525 + 1013904223) % 4294967296) / 4294967296);
const tournament = (name = "Thursday 9-Ball"): Tournament => addPlayer(createTournament({ name }, rng), { name: "Ann", rating: 600 }, rng);

type Sent = { status: number; headers: Headers; body: { data?: { rev?: number | null }; error?: ApiError } };

/** A database, a clock the test moves (starting at `start`), and senders that say which address they come from. */
async function setup(start: string, opts: { store?: (pg: PGlite) => Store; limits?: Deps["limits"] } = {}) {
  const pg = await freshDatabase();
  let clock = Date.parse(start);
  const logs: RequestLog[] = [];
  const store = opts.store ? opts.store(pg) : pgliteStore(pg);
  const deps: Deps = { store, limits: opts.limits === undefined ? { secret: LIMITS_SECRET } : opts.limits, now: () => clock, log: (l) => logs.push(l) };
  const send = async (method: string, path: string, { from = ANN, key = KEY as string | null, body }: { from?: string; key?: string | null; body?: unknown } = {}): Promise<Sent> => {
    const headers: Record<string, string> = { "content-type": "application/json", "x-real-ip": from };
    if (key !== null) headers.authorization = `Bearer ${key}`;
    const response = await handle(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  const put = (t: Tournament, baseRev: number, o: { from?: string; key?: string } = {}) => send("PUT", `/api/v1/events/${t.id}`, { ...o, body: { event: t, baseRev } });
  const get = (id: string, o: { from?: string; key?: string } = {}) => send("GET", `/api/v1/events/${id}`, o);
  const rev = (id: string, path = `/api/v1/events/${id}/rev`) => send("GET", path, { key: null });
  const tick = (ms: number) => void (clock += ms);
  const at = (iso: string) => void (clock = Date.parse(iso));
  const counters = async () =>
    (await pg.query<{ bucket: string; count: number }>("select bucket, count from public.api_limits order by bucket, window_start")).rows;
  const events = async () => (await pg.query<{ id: string }>("select id from public.tournaments")).rows.length;
  return { pg, send, put, get, rev, tick, at, counters, events, logs, deps };
}

/** Asserts a 429 with a Retry-After of `seconds` (whole seconds, as text) and returns its message. */
function limited(sent: Sent, seconds: number): string {
  assert.equal(sent.status, 429, JSON.stringify(sent.body));
  assert.equal(sent.body.error?.code, "rate-limited");
  assert.equal(sent.headers.get("retry-after"), String(seconds));
  assert.equal(sent.headers.get("cache-control"), "no-store");
  assert.ok(sent.headers.get("x-request-id"));
  return sent.body.error?.message ?? "";
}

// ---------------------------------------------------------------------------
// Creating events
// ---------------------------------------------------------------------------

test("the 11th new event from one caller in an hour is refused, nothing is stored for it, and another caller can still create", async () => {
  const { put, events, tick, pg } = await setup("2026-12-14T21:10:00Z");
  const first = tournament("First");
  assert.equal((await put(first, 0)).status, 200);
  for (let i = 1; i < 10; i++) {
    tick(60_000);
    assert.equal((await put(tournament(), 0)).status, 200);
  }
  tick(11 * 60_000); // 21:30; the hour ends at 22:00
  const eleventh = tournament("One too many");
  const message = limited(await put(eleventh, 0), 30 * 60);
  assert.equal(message, "Too many new events were made from this connection. Nothing was saved. Try again in 30 minutes.");
  assert.equal(await events(), 10);
  assert.equal((await put(tournament(), 0, { from: BO })).status, 200, "a different caller is unaffected");
  assert.equal((await put({ ...first, name: "Renamed" }, 1)).status, 200, "saving an event it already made is not a new event");
  tick(30 * 60_000);
  assert.equal((await put(eleventh, 0)).status, 200, "the next hour, the same caller creates again");
  await pg.close();
});

test("the 31st new event from one caller in a day is refused until midnight UTC, and refused tries are not counted", async () => {
  const { put, at, counters, pg } = await setup("2026-12-14T00:05:00Z");
  for (const hour of ["00", "01", "02"]) {
    at(`2026-12-14T${hour}:05:00Z`);
    for (let i = 0; i < 10; i++) assert.equal((await put(tournament(), 0)).status, 200);
    // The refused 11th of each hour, tried a few times, never counts toward the day.
    for (let i = 0; i < 3; i++) assert.equal((await put(tournament(), 0)).status, 429);
  }
  at("2026-12-14T21:00:00Z");
  const message = limited(await put(tournament("Thirty-first"), 0), 3 * 3600);
  assert.equal(message, "Too many new events were made from this connection. Nothing was saved. Try again in 3 hours.");
  assert.equal((await put(tournament(), 0, { from: BO })).status, 200, "a different caller is unaffected");
  const day = (await counters()).filter((c) => c.bucket.startsWith("create-day:"));
  assert.deepEqual(day.map((c) => c.count).sort(), [1, 30]);
  at("2026-12-15T00:00:00Z");
  assert.equal((await put(tournament(), 0)).status, 200, "a new day");
  await pg.close();
});

// ---------------------------------------------------------------------------
// Saves
// ---------------------------------------------------------------------------

test("the 121st save of one event in a minute is refused and changes nothing; another event saves, and the next minute this one does", async () => {
  const { put, get, tick, pg } = await setup("2026-12-14T21:37:00Z");
  let t = tournament();
  for (let rev = 0; rev < 120; rev++) {
    t = { ...t, name: `Save ${rev + 1}` };
    assert.equal((await put(t, rev)).status, 200, `save ${rev + 1}`);
  }
  tick(42_500);
  const refused = { ...t, name: "Save 121" };
  const message = limited(await put(refused, 120), 18);
  assert.equal(message, "This event is being saved too often. Nothing was saved. Try again in a minute.");
  const stored = await get(t.id);
  assert.equal(stored.body.data?.rev, 120);
  assert.equal((stored.body.data as { event: Tournament }).event.name, "Save 120");
  assert.equal((await put(tournament(), 0)).status, 200, "another event is unaffected");
  tick(17_500);
  assert.equal((await put(refused, 120)).status, 200);
  await pg.close();
});

test("a save or a new event over its limit writes nothing: it is refused before either copy is written", async () => {
  const writes: string[] = [];
  const watching = (pg: PGlite): Store => {
    const inner = pgliteStore(pg);
    return {
      ...inner,
      withEventLocked: (id, fn, beforeLock) =>
        inner.withEventLocked(
          id,
          (row, write) =>
            fn(row, {
              ...write,
              create: (w) => (writes.push(`create ${id}`), write.create(w)),
              update: (w) => (writes.push(`update ${id}`), write.update(w)),
            }),
          beforeLock,
        ),
    };
  };
  const { put, tick, pg } = await setup("2026-12-14T21:10:00Z", { store: watching });
  let t = tournament();
  for (let rev = 0; rev < 120; rev++) {
    t = { ...t, name: `Save ${rev + 1}` };
    assert.equal((await put(t, rev)).status, 200);
  }
  writes.length = 0;
  assert.equal((await put({ ...t, name: "Save 121" }, 120)).status, 429);
  assert.deepEqual(writes, [], "the 121st save wrote neither copy");

  tick(60_000);
  for (let i = 1; i < 10; i++) assert.equal((await put(tournament(), 0)).status, 200);
  writes.length = 0;
  assert.equal((await put(tournament("One too many"), 0)).status, 429);
  assert.deepEqual(writes, [], "the 11th new event of the hour inserted nothing");
  await pg.close();
});

test("130 saves of one event at once after its first count exactly: 119 are judged, 11 are refused, and the counter says 120", async () => {
  const { put, counters, pg } = await setup("2026-12-14T21:37:00Z");
  const t = tournament();
  assert.equal((await put(t, 0)).status, 200);
  const results = await Promise.all(Array.from({ length: 130 }, (_, i) => put({ ...t, name: `Burst ${i}` }, 1)));
  const statuses = results.map((r) => r.status);
  assert.equal(statuses.filter((s) => s === 429).length, 11, "the first save used one of the 120");
  assert.equal(statuses.filter((s) => s === 200).length, 1, "one of the burst saves on revision 1");
  assert.equal(statuses.filter((s) => s === 409).length, 118, "the rest are stale, and counted");
  assert.deepEqual((await counters()).filter((c) => c.bucket.startsWith("save:")).map((c) => c.count), [120]);
  await pg.close();
});

// ---------------------------------------------------------------------------
// Wrong director keys
// ---------------------------------------------------------------------------

test("after 10 wrong keys in a minute, that caller's wrong keys on that event are 429 for 5 minutes, uncounted, while the right key still loads and saves", async () => {
  const { put, get, tick, counters, pg } = await setup("2026-12-14T21:37:00Z");
  const t = tournament();
  assert.equal((await put(t, 0)).status, 200);
  const other = tournament("Other event");
  assert.equal((await put(other, 0)).status, 200);
  // GET and PUT share the count: five of each.
  for (let i = 0; i < 5; i++) {
    assert.equal((await get(t.id, { key: WRONG })).status, 403);
    assert.equal((await put({ ...t, name: "Taken" }, 1, { key: WRONG })).status, 403);
  }
  const message = limited(await get(t.id, { key: WRONG }), 300);
  assert.equal(message, "Too many wrong director keys were tried for this event from this connection. Try again in 5 minutes.");
  assert.match(limited(await put({ ...t, name: "Taken" }, 1, { key: WRONG }), 300), /Nothing was saved\./);

  // The director on the same connection (one venue wifi) is not locked out.
  const loaded = await get(t.id);
  assert.equal(loaded.status, 200, "the right key loads during the block");
  assert.equal(loaded.body.data?.rev, 1);
  assert.equal((await put({ ...t, name: "Mine" }, 1)).status, 200, "the right key saves during the block");
  assert.equal((await get(t.id, { from: BO })).body.data?.rev, 2, "and the save is stored");
  assert.equal((await get(t.id, { from: BO })).status, 200, "the director on another connection is unaffected");
  assert.equal((await get(other.id)).status, 200, "the same caller on another event is unaffected");
  assert.equal((await get(t.id, { from: BO, key: WRONG })).status, 403, "a second caller's wrong key is its own count: 403, not 429");

  // Wrong keys during the block are not counted (the minute's count stays at 10).
  const wrongKeyCounts = async () => (await counters()).filter((c) => c.bucket.startsWith(`wrong-key:${t.id}:`)).map((c) => c.count).sort((x, y) => x - y);
  assert.deepEqual(await wrongKeyCounts(), [1, 10], "the second caller's one, the blocked caller's ten");
  tick(299_000);
  limited(await get(t.id, { key: WRONG }), 1);
  assert.equal((await get(t.id)).status, 200);
  tick(1_000);
  assert.equal((await get(t.id, { key: WRONG })).status, 403, "after 5 minutes a wrong key is counted again");
  assert.equal((await put({ ...t, name: "Mine again" }, 2)).status, 200);
  await pg.close();
});

test("50 wrong keys from one caller at once: exactly 10 are 403 and 40 are 429, even though all 50 started before the block", async () => {
  const { put, get, counters, pg } = await setup("2026-12-14T21:37:00Z");
  const t = tournament();
  assert.equal((await put(t, 0)).status, 200);
  // Started together, every one passes the block check before any wrong key is counted.
  const sent = await Promise.all(Array.from({ length: 50 }, (_, i) => (i % 2 ? get(t.id, { key: WRONG }) : put({ ...t, name: "Taken" }, 1, { key: WRONG }))));
  assert.equal(sent.filter((s) => s.status === 403 && s.body.error?.code === "wrong-key").length, 10);
  const refused = sent.filter((s) => s.status === 429);
  assert.equal(refused.length, 40);
  for (const s of refused) limited(s, 300);
  const rows = (await counters()).filter((c) => /^(wrong-key|key-block):/.test(c.bucket));
  assert.deepEqual(
    rows.map((c) => [c.bucket.split(":")[0], c.count]),
    [
      ["key-block", 1],
      ["wrong-key", 50],
    ],
    "all 50 counted, one block row (from the 10th)",
  );
  limited(await get(t.id, { key: WRONG }), 300);
  assert.equal((await counters()).find((c) => c.bucket.startsWith("wrong-key:"))?.count, 50, "the next wrong key meets the block and is not counted");
  assert.equal((await get(t.id)).status, 200, "the right key still loads");
  await pg.close();
});

test("a wrong key whose count fails (the database dropped after the key check) is still 403 wrong-key, and the failure is reported", async () => {
  const flaky = (pg: PGlite): Store => {
    const inner = pgliteStore(pg);
    // The block check (no counters) works; the wrong key's count fails.
    return { ...inner, limit: (c) => (c.counters.length > 0 ? Promise.reject(new StoreUnavailable("57P01")) : inner.limit(c)) };
  };
  const { put, get, deps, pg } = await setup("2026-12-14T21:37:00Z", { store: flaky });
  const reports: ErrorReport[] = [];
  deps.report = (r) => reports.push(r);
  const t = tournament();
  assert.equal((await put(t, 0)).status, 200);
  for (const sent of [await get(t.id, { key: WRONG }), await put({ ...t, name: "Taken" }, 1, { key: WRONG })]) {
    assert.equal(sent.status, 403);
    assert.equal(sent.body.error?.code, "wrong-key");
  }
  assert.deepEqual(
    reports.map((r) => [r.route, r.kind, r.code]),
    [
      ["GET /api/v1/events/:id", "unavailable", "57P01"],
      ["PUT /api/v1/events/:id", "unavailable", "57P01"],
    ],
  );
  await pg.close();
});

test("9 wrong keys a minute never block, and an unknown event's id counts like a wrong key", async () => {
  const { get, tick, pg } = await setup("2026-12-14T21:37:00Z");
  for (let minute = 0; minute < 3; minute++) {
    for (let i = 0; i < 9; i++) assert.equal((await get("nosuchevent1", { key: WRONG })).status, 403);
    tick(60_000);
  }
  for (let i = 0; i < 10; i++) assert.equal((await get("nosuchevent1", { key: WRONG })).status, 403);
  assert.equal((await get("nosuchevent1", { key: WRONG })).status, 429);
  await pg.close();
});

// ---------------------------------------------------------------------------
// The counter table
// ---------------------------------------------------------------------------

test("the counters hold hashes, never the address, and nothing logged holds it either", async () => {
  const { put, get, counters, logs, pg } = await setup("2026-12-14T21:37:00Z");
  const t = tournament();
  await put(t, 0);
  await get(t.id, { key: WRONG });
  const buckets = (await counters()).map((c) => c.bucket);
  assert.equal(buckets.length, 4, buckets.join("\n"));
  for (const bucket of buckets) {
    assert.match(bucket, /^(save:[a-z0-9]+|(create-hour|create-day):[A-Za-z0-9_-]{43}|wrong-key:[a-z0-9]+:[A-Za-z0-9_-]{43})$/);
    assert.ok(!bucket.includes("203.0.113"));
  }
  assert.ok(!JSON.stringify(logs).includes("203.0.113"));
  await pg.close();
});

test("rows go an hour after their window ends, during ordinary requests", async () => {
  const { put, get, tick, counters, pg } = await setup("2026-12-14T21:37:00Z");
  const t = tournament();
  await put(t, 0);
  await get(t.id, { key: WRONG });
  assert.equal((await counters()).length, 4);
  tick(23 * 60_000 + 60 * 60_000); // 22:00 + 1 hour: the minute rows ended at 21:38, the hour at 22:00
  await get(t.id);
  assert.deepEqual((await counters()).map((c) => c.bucket.split(":")[0]), ["create-day", "create-hour"], "minute rows gone, the hour ended less than an hour ago");
  tick(60_000);
  await get(t.id);
  assert.deepEqual((await counters()).map((c) => c.bucket.split(":")[0]), ["create-day"]);
  await pg.close();
});

// ---------------------------------------------------------------------------
// Without the secret
// ---------------------------------------------------------------------------

test("without the limits' secret every route answers use-legacy and reaches no database", async () => {
  const untouchable: Store = {
    withEventLocked: () => Promise.reject(new Error("reached")),
    loadEvent: () => Promise.reject(new Error("reached")),
    readRev: () => Promise.reject(new Error("reached")),
    limit: () => Promise.reject(new Error("reached")),
    readSignupSummary: () => Promise.reject(new Error("reached")),
    withSignupLocked: () => Promise.reject(new Error("reached")),
    loadSignups: () => Promise.reject(new Error("reached")),
    withSignupAdmin: () => Promise.reject(new Error("reached")),
    createVenue: () => Promise.reject(new Error("reached")),
    withVenueLocked: () => Promise.reject(new Error("reached")),
    withInviteLocked: () => Promise.reject(new Error("reached")),
  };
  const { put, get, rev, send, pg } = await setup("2026-12-14T21:37:00Z", { store: () => untouchable, limits: null });
  const t = tournament();
  const signup = await send("POST", `/api/v1/events/${t.id}/signups`, {
    key: null,
    body: { name: "Ann", phone: "416-555-0101", email: "", fargoRating: null, skill: null, fargoId: "" },
  });
  const summary = await send("GET", `/api/v1/events/${t.id}/signup`, { key: null });
  // The director's sign-up routes (slice 4) follow the same switch.
  const list = await send("GET", `/api/v1/events/${t.id}/signups`);
  const settings = await send("PUT", `/api/v1/events/${t.id}/signup-settings`, { body: { open: true, cap: 8 } });
  const status = await send("PATCH", `/api/v1/events/${t.id}/signups/00000000-0000-4000-8000-000000000001`, { body: { status: "withdrawn" } });
  for (const sent of [await put(t, 0), await get(t.id), await rev(t.id), signup, summary, list, settings, status]) {
    assert.equal(sent.status, 503);
    assert.equal(sent.body.error?.code, "use-legacy");
    assert.equal(sent.headers.get("retry-after"), null);
  }
  await pg.close();
});

// ---------------------------------------------------------------------------
// GET /api/v1/events/:id/rev
// ---------------------------------------------------------------------------

test("revision reads are bounded per instance: many requests in a second are one read, a save here is seen at once", async () => {
  let reads = 0;
  const counting = (pg: PGlite): Store => {
    const inner = pgliteStore(pg);
    return { ...inner, readRev: (id) => (reads++, inner.readRev(id)) };
  };
  const { put, rev, tick, pg } = await setup("2026-12-14T21:37:00Z", { store: counting });
  const t = tournament();
  await put(t, 0);
  // What Next.js hands the handler for "/rev", "/rev?" and "/rev?&" alike: the plain address.
  const answers = await Promise.all(Array.from({ length: 40 }, () => rev(t.id)));
  assert.deepEqual(new Set(answers.map((a) => a.body.data?.rev)), new Set([1]));
  assert.equal(reads, 1);
  tick(500);
  await rev(t.id);
  assert.equal(reads, 1, "within the second");
  await put({ ...t, name: "Changed" }, 1);
  assert.equal((await rev(t.id)).body.data?.rev, 2, "a save on this instance is seen at once");
  assert.equal(reads, 2);
  tick(1_000);
  await rev(t.id);
  assert.equal(reads, 3, "after the second, read again");
  // A query string the handler does see is still refused before any read.
  assert.equal((await rev(t.id, `/api/v1/events/${t.id}/rev?x=1`)).status, 400);
  assert.equal(reads, 3);
  await pg.close();
});
