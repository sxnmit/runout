// The push hooks in handle() (PH8): after a save commits, the notifier hears
// the saved copy; after a sign-up change commits, it hears who was let off
// the waiting list. Called through handle() against PGlite built from the
// real migrations, as runout_server, with a fake notifier or the real
// notifier over a fake push store and a fake sender. No real push is sent.
// The push can never change the answer: a notifier that throws or hangs
// leaves the save at 200 with the same revision, and the answer comes first.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { addPlayer, createTournament, start, type Tournament } from "@runout/domain/engine";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import type { PushStore, PushTarget } from "@runout/db/push";
import { handle, type Deps, type ErrorReport, type RequestLog } from "../src/server/index.ts";
import { createNotifier, tableMessage, tableCalls, type Notifier } from "../src/server/push-triggers.ts";
import type { PushMessage, PushSender } from "../src/server/push-send.ts";
import type { ApiError } from "../src/contract.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const KEY = "k".repeat(24);
const WRONG = "w".repeat(24);

let n = 11;
const rng = () => ((n = (n * 1664525 + 1013904223) % 4294967296) / 4294967296);

const regId = (i: number) => `aaaaaaa${i}-0000-4000-8000-000000000000`;

/** Six players from sign-ups on three tables: a running event with matches on tables 1, 2 and 3. */
function running(): Tournament {
  let t = createTournament({ name: "Thursday 9-Ball", tables: 3 }, rng);
  for (const [i, name] of ["Ann", "Ben", "Cy", "Di", "Ed", "Flo"].entries()) t = addPlayer(t, { name, rating: 600, registrationId: regId(i) }, rng);
  return start(t, rng);
}

type Sent = { status: number; body: { data?: unknown; error?: ApiError } };

/** A notifier that records what it was told; `hold` makes every call wait until released; `fail` makes it throw. */
function recorder(opts: { hold?: boolean; fail?: boolean } = {}) {
  const heard: { kind: "saved" | "promoted"; eventId: string; arg: unknown }[] = [];
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  const on = async (kind: "saved" | "promoted", eventId: string, arg: unknown) => {
    heard.push({ kind, eventId, arg });
    if (opts.hold) await held;
    if (opts.fail) throw Object.assign(new Error(`ExponentPushToken[secret-token-1] ${regId(1)}`), { code: "XX000" });
  };
  const notifier: Notifier = { saved: (id, e) => on("saved", id, e), promoted: (id, ids) => on("promoted", id, ids) };
  return { notifier, heard, release };
}

async function setup(extra: Partial<Deps> = {}) {
  const pg = await freshDatabase();
  const logs: RequestLog[] = [];
  const reports: ErrorReport[] = [];
  const deps: Deps = { store: pgliteStore(pg), limits: { secret: LIMITS_SECRET }, log: (l) => logs.push(l), report: (r) => reports.push(r), ...extra };
  const send = async (method: string, path: string, body?: unknown, { key = KEY as string | null, saveId }: { key?: string | null; saveId?: string } = {}): Promise<Sent> => {
    const headers: Record<string, string> = { "x-real-ip": "203.0.113.7" };
    if (key !== null) headers.authorization = `Bearer ${key}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    if (saveId) headers["idempotency-key"] = saveId;
    const response = await handle(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
    return { status: response.status, body: await response.json() };
  };
  const put = (t: unknown, baseRev: number, o: { key?: string | null; saveId?: string } = {}) => send("PUT", `/api/v1/events/${(t as { id: string }).id}`, { event: t, baseRev }, o);
  return { pg, deps, send, put, logs, reports };
}

/** Like the database's server_push_claim: once per event and key, tokens of those sign-ups. */
function fakePushStore(tokens: Record<string, string>): PushStore & { claims: number } {
  const claimed = new Set<string>();
  const store = {
    claims: 0,
    putToken: async () => true,
    deleteToken: async () => true,
    forgetEvent: async () => 0,
    forgetTokens: async (t: string[]) => t.length,
    async claim(eventId: string, claims: { key: string; registrationIds: string[] }[]) {
      store.claims += 1;
      const out: PushTarget[] = [];
      for (const c of claims) {
        if (claimed.has(`${eventId}|${c.key}`)) continue;
        claimed.add(`${eventId}|${c.key}`);
        for (const r of c.registrationIds) if (tokens[r]) out.push({ key: c.key, registrationId: r, token: tokens[r], eventName: "Thursday 9-Ball" });
      }
      return out;
    },
  };
  return store;
}

function fakeSender() {
  const sent: PushMessage[][] = [];
  const sender: PushSender = {
    async send(messages) {
      sent.push(messages);
      return { sent: messages.length, failed: 0, deadTokens: [] };
    },
  };
  return { sender, sent };
}

/** Lets queued microtasks and deferred work settle. */
const settle = () => new Promise((r) => setImmediate(r));

// ---------------------------------------------------------------------------
// Saves
// ---------------------------------------------------------------------------

test("a save that puts a match on table 3 sends 'Your match is on table 3' to both players; the same copy saved again sends nothing", async () => {
  const t = running();
  const tokens = Object.fromEntries(t.players.map((p, i) => [p.registrationId!, `ExponentPushToken[token-player-${i}]`]));
  const { sender, sent } = fakeSender();
  const push = fakePushStore(tokens);
  const { put, pg } = await setup({ notify: createNotifier({ push, sender }) });

  const first = await put(t, 0, { saveId: "save-first" });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  await settle();
  assert.equal(sent.length, 1);
  const onThree = t.matches.find((m) => m.table === 3)!;
  const call = tableCalls(t).find((c) => c.table === 3)!;
  assert.equal(call.matchId, onThree.id);
  const toThree = sent[0].filter((m) => m.title === "Your match is on table 3");
  assert.deepEqual(
    toThree.map((m) => m.to).sort(),
    [onThree.a, onThree.b].map((pid) => tokens[t.players.find((p) => p.id === pid)!.registrationId!]).sort(),
  );
  assert.deepEqual(toThree[0], tableMessage(call, call.players[0], "Thursday 9-Ball", toThree[0].to, t.id));
  assert.equal(sent[0].length, 6, "three tables, two players each");

  // The same copy again (a new save id, the next base revision): claimed already, nothing sent.
  const again = await put({ ...t, updatedAt: t.updatedAt + 1 }, 1, { saveId: "save-again" });
  assert.equal(again.status, 200);
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(push.claims, 2);
  await pg.close();
});

test("the notifier hears the saved copy once per committed save, under the event's id", async () => {
  const t = running();
  const { notifier, heard } = recorder();
  const { put, pg } = await setup({ notify: notifier });
  assert.equal((await put(t, 0)).status, 200);
  await settle();
  assert.equal(heard.length, 1);
  assert.equal(heard[0].kind, "saved");
  assert.equal(heard[0].eventId, t.id);
  assert.deepEqual(heard[0].arg, JSON.parse(JSON.stringify(t)));
  await pg.close();
});

test("a wrong-key, stale, malformed or refused save notifies nothing", async () => {
  const t = running();
  const { notifier, heard } = recorder();
  const { put, send, pg } = await setup({ notify: notifier });
  assert.equal((await put(t, 0)).status, 200);
  await settle();
  heard.length = 0;
  assert.equal((await put(t, 1, { key: WRONG })).status, 403);
  assert.equal((await put(t, 0)).status, 409, "stale");
  assert.equal((await send("PUT", `/api/v1/events/${t.id}`, { event: { ...t, id: "otherid1" }, baseRev: 1 })).status, 400, "id does not match the address");
  assert.equal((await send("PUT", `/api/v1/events/${t.id}`, { event: { ...t, seed: "" }, baseRev: 1 })).status, 400, "not a director copy");
  assert.equal((await put(t, 1, { key: null })).status, 401);
  await settle();
  assert.deepEqual(heard, []);
  await pg.close();
});

test("a notifier that throws: the save still answers 200 with its revision, and the error is reported by code only", async () => {
  const t = running();
  const { notifier } = recorder({ fail: true });
  const { put, row, reports, logs, pg } = await (async () => {
    const s = await setup({ notify: notifier });
    return { ...s, row: async () => (await s.pg.query<{ rev: number }>("select rev from public.tournaments where id = $1", [t.id])).rows[0] };
  })();
  const sent = await put(t, 0);
  assert.deepEqual(sent, { status: 200, body: { data: { rev: 1 } } });
  await settle();
  assert.equal((await row()).rev, 1);
  assert.deepEqual(
    reports.map((r) => ({ route: r.route, kind: r.kind, code: r.code })),
    [{ route: "PUT /api/v1/events/:id", kind: "internal", code: "XX000" }],
  );
  const text = JSON.stringify({ reports, logs });
  assert.ok(!text.includes("ExponentPushToken"), "no token in a report or log");
  assert.ok(!text.includes(regId(1)), "no registration id in a report or log");
  await pg.close();
});

test("with no defer, a notifier that never finishes does not hold the answer", async () => {
  const t = running();
  const { notifier, heard, release } = recorder({ hold: true });
  const { put, pg } = await setup({ notify: notifier });
  const sent = await put(t, 0);
  assert.deepEqual(sent, { status: 200, body: { data: { rev: 1 } } });
  assert.equal(heard.length, 1, "started, still running");
  release();
  await settle();
  await pg.close();
});

test("with defer, the push work runs only after the answer is made, and a deferred failure is reported", async () => {
  const t = running();
  const queue: (() => Promise<void>)[] = [];
  const { notifier, heard } = recorder({ fail: true });
  const { put, reports, pg } = await setup({ notify: notifier, defer: (work) => void queue.push(work) });
  const sent = await put(t, 0);
  assert.equal(sent.status, 200);
  await settle();
  assert.equal(heard.length, 0, "nothing ran before the deferred work is started");
  assert.equal(queue.length, 1);
  await queue[0]();
  assert.equal(heard.length, 1);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].kind, "internal");
  await pg.close();
});

test("a defer that throws is reported; the save still answers 200", async () => {
  const t = running();
  const { notifier } = recorder();
  const { put, reports, pg } = await setup({
    notify: notifier,
    defer: () => {
      throw new Error("after() outside a request");
    },
  });
  assert.deepEqual(await put(t, 0), { status: 200, body: { data: { rev: 1 } } });
  assert.equal(reports.length, 1);
  await pg.close();
});

test("no notifier (push off): saves answer as before and nothing is deferred", async () => {
  const t = running();
  const queue: unknown[] = [];
  for (const notify of [undefined, null]) {
    const { put, pg } = await setup({ notify, defer: (w) => void queue.push(w) });
    assert.deepEqual(await put(t, 0), { status: 200, body: { data: { rev: 1 } } });
    await pg.close();
  }
  assert.equal(queue.length, 0);
});

// ---------------------------------------------------------------------------
// Sign-up changes that let people off the waiting list
// ---------------------------------------------------------------------------

async function asAnon<T>(pg: PGlite, run: () => Promise<T>): Promise<T> {
  await pg.exec("set role anon");
  try {
    return await run();
  } finally {
    await pg.exec("reset role");
  }
}

/** An event saved the old way with sign-ups open at `cap`. */
async function signupEvent(pg: PGlite, id: string, cap: number | null) {
  await asAnon(pg, async () => {
    const pub = { id, name: "Thursday 9-Ball", date: "2026-12-17", entryFee: 30, status: "setup", updatedAt: 1 };
    await pg.query("select public.save_tournament($1, $2, $3, $4, 0)", [id, KEY, JSON.stringify(pub), JSON.stringify(pub)]);
    await pg.query("select public.set_signup($1, $2, true, $3)", [id, KEY, cap]);
  });
}

async function signUp(pg: PGlite, id: string, name: string, phone: string) {
  await asAnon(pg, () => pg.query("select public.register_player($1, $2, $3, $4, 640, 5, '12410')", [id, name, phone, `${name.toLowerCase()}@example.com`]));
  const { rows } = await pg.query<{ id: string }>("select r.id from public.registrations r where r.event_id = $1 and r.phone = $2 and r.source = 'signup'", [id, phone]);
  return rows[0].id;
}

test("raising the cap with two waiting tells the notifier both promoted sign-ups; the reply is unchanged", async () => {
  const { notifier, heard } = recorder();
  const { pg, send, logs, reports } = await setup({ notify: notifier });
  await signupEvent(pg, "push0001", 1);
  await signUp(pg, "push0001", "Ann", "416-555-0101");
  const ben = await signUp(pg, "push0001", "Ben", "416-555-0102");
  const cy = await signUp(pg, "push0001", "Cy", "416-555-0103");
  const sent = await send("PUT", "/api/v1/events/push0001/signup-settings", { open: true, cap: 3 });
  assert.equal(sent.status, 200);
  assert.ok(!JSON.stringify(sent.body).includes("promoted"), "the reply does not carry the promoted ids");
  await settle();
  assert.deepEqual(heard, [{ kind: "promoted", eventId: "push0001", arg: [ben, cy] }]);
  const text = JSON.stringify({ logs, reports });
  for (const secret of [ben, cy, "555", "example.com"]) assert.ok(!text.includes(secret));
  await pg.close();
});

test("a cap change that promotes nobody, or closing sign-ups, notifies nothing", async () => {
  const { notifier, heard } = recorder();
  const { pg, send } = await setup({ notify: notifier });
  await signupEvent(pg, "push0002", 1);
  await signUp(pg, "push0002", "Ann", "416-555-0101");
  await signUp(pg, "push0002", "Ben", "416-555-0102");
  assert.equal((await send("PUT", "/api/v1/events/push0002/signup-settings", { open: true, cap: 1 })).status, 200);
  assert.equal((await send("PUT", "/api/v1/events/push0002/signup-settings", { open: false, cap: 1 })).status, 200);
  assert.equal((await send("PUT", "/api/v1/events/push0002/signup-settings", { open: true, cap: 5 }, { key: WRONG })).status, 403);
  await settle();
  assert.deepEqual(heard, []);
  await pg.close();
});

test("removing a confirmed sign-up lets the first waiting one off the list, and the notifier hears it", async () => {
  const { notifier, heard } = recorder();
  const { pg, send } = await setup({ notify: notifier });
  await signupEvent(pg, "push0003", 1);
  const ann = await signUp(pg, "push0003", "Ann", "416-555-0101");
  const ben = await signUp(pg, "push0003", "Ben", "416-555-0102");
  await signUp(pg, "push0003", "Cy", "416-555-0103");
  const sent = await send("PATCH", `/api/v1/events/push0003/signups/${ann}`, { status: "withdrawn" });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.deepEqual(sent.body, { data: null });
  await settle();
  assert.deepEqual(heard, [{ kind: "promoted", eventId: "push0003", arg: [ben] }]);
  await pg.close();
});

test("a status change that promotes nobody, or is refused, notifies nothing", async () => {
  const { notifier, heard } = recorder();
  const { pg, send } = await setup({ notify: notifier });
  await signupEvent(pg, "push0004", 2);
  const ann = await signUp(pg, "push0004", "Ann", "416-555-0101");
  const ben = await signUp(pg, "push0004", "Ben", "416-555-0102");
  // Both confirmed, nobody waiting: confirming again or removing one lets nobody off the list.
  assert.equal((await send("PATCH", `/api/v1/events/push0004/signups/${ben}`, { status: "confirmed" })).status, 200);
  assert.equal((await send("PATCH", `/api/v1/events/push0004/signups/${ben}`, { status: "withdrawn" })).status, 200);
  assert.equal((await send("PATCH", `/api/v1/events/push0004/signups/${ann}`, { status: "withdrawn" }, { key: WRONG })).status, 403);
  assert.equal((await send("PATCH", "/api/v1/events/push0004/signups/00000000-0000-4000-8000-000000000000", { status: "withdrawn" })).status, 404);
  await settle();
  assert.deepEqual(heard, []);
  await pg.close();
});

test("a promotion with a notifier that throws still answers 200 and is reported", async () => {
  const { notifier } = recorder({ fail: true });
  const { pg, send, reports } = await setup({ notify: notifier });
  await signupEvent(pg, "push0005", 1);
  await signUp(pg, "push0005", "Ann", "416-555-0101");
  await signUp(pg, "push0005", "Ben", "416-555-0102");
  assert.equal((await send("PUT", "/api/v1/events/push0005/signup-settings", { open: true, cap: 2 })).status, 200);
  await settle();
  assert.deepEqual(reports.map((r) => [r.route, r.kind, r.code]), [["PUT /api/v1/events/:id/signup-settings", "internal", "XX000"]]);
  await pg.close();
});
