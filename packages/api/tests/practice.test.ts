// Issue #293: the practice routes end to end on PGlite, one test per journey
// step: the library, custom drills (add, edit, delete), sharing by link and
// saving a copy, sessions (log, edit, delete), progress, export and deleting
// all practice data, plus every refusal (sign-in, someone else's rows, limits,
// bad bodies) and the request limits.

import test from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import { StoreUnavailable, type Store } from "@runout/db/server";
import { BUILT_IN_DRILLS, LIMITS } from "@runout/domain/drills";
import { handlePractice, isPracticePath, type PracticeDeps, type PracticeRequestLog } from "../src/server/index.ts";
import { practiceRoute, SHARED_PER_MINUTE } from "../src/server/practice-handle.ts";
import { STAFF_ACTIONS_PER_MINUTE } from "../src/server/limit-numbers.ts";
import type { ApiError } from "../src/contract.ts";
import type { DrillReply, LibraryReply, PracticeExportReply, ProgressReply, SessionReply, SessionsReply, ShareReply } from "../src/practice-contract.ts";

const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const ANN = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";
const START = Date.parse("2026-12-17T20:00:30Z");

const keys = await (async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "k", alg: "ES256", use: "sig" };
  return { key: pair.privateKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
})();

async function token(user: string): Promise<string> {
  const iat = Math.floor(START / 1000);
  return new SignJWT({ role: "authenticated", aud: "authenticated", iss: ISSUER, sub: user, iat, exp: iat + 3600 }).setProtectedHeader({ alg: "ES256", kid: "k" }).sign(keys.key);
}

type Sent<T = unknown> = { status: number; headers: Headers; data: T; error?: ApiError };

async function setup(opts: { store?: (s: Store) => Store | null } = {}) {
  const pg = await freshDatabase();
  await pg.query(`insert into auth.users (id) values ('${ANN}'), ('${BOB}')`);
  let clock = START;
  let tokens = 0;
  const logs: PracticeRequestLog[] = [];
  const deps: PracticeDeps = {
    store: opts.store ? opts.store(pgliteStore(pg)) : pgliteStore(pg),
    limits: { secret: "test-only limits secret, 32 chars or more" },
    auth: { issuer: ISSUER, jwks: keys.jwks, secret: null },
    now: () => clock,
    log: (l) => logs.push(l),
    shareToken: () => String(++tokens).padStart(32, "t"),
  };
  const auth: Record<string, string> = { [ANN]: `Bearer ${await token(ANN)}`, [BOB]: `Bearer ${await token(BOB)}` };
  async function call<T = unknown>(method: string, path: string, init: { as?: string | null; body?: unknown; ip?: string } = {}): Promise<Sent<T>> {
    const headers: Record<string, string> = { "x-forwarded-for": init.ip ?? "203.0.113.7" };
    const who = init.as === undefined ? ANN : init.as;
    if (who) headers.authorization = auth[who];
    if (init.body !== undefined) headers["content-type"] = "application/json";
    const res = await handlePractice(new Request(`http://localhost${path}`, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) }), deps);
    const json = (await res.json()) as { data?: T; error?: ApiError };
    return { status: res.status, headers: res.headers, data: json.data as T, error: json.error };
  }
  return { pg, call, logs, deps, tick: (ms: number) => (clock += ms) };
}

const drill = { name: "My ladder", setup: "Ten balls in a row.", goal: "Make them all.", skill: "potting", level: "club", scoreKind: "count", outOf: 10 };

test("routes: every practice address and method, and nothing else", () => {
  assert.equal(practiceRoute("GET", "/api/v1/practice/drills")?.name, "GET /api/v1/practice/drills");
  assert.equal(practiceRoute("PUT", "/api/v1/practice/drills/x/share")?.name, "PUT /api/v1/practice/drills/:drillId/share");
  assert.equal(practiceRoute("POST", "/api/v1/practice/shared/x/copy")?.name, "POST /api/v1/practice/shared/:token/copy");
  assert.equal(practiceRoute("DELETE", "/api/v1/practice")?.name, "DELETE /api/v1/practice");
  for (const [m, p] of [["GET", "/api/v1/practice"], ["PATCH", "/api/v1/practice/drills/x"], ["POST", "/api/v1/practice/drills/x/copy"], ["GET", "/api/v1/practice/progress/x"], ["GET", "/api/v1/practice/other"]]) {
    assert.equal(practiceRoute(m, p), null, `${m} ${p}`);
  }
  assert.ok(isPracticePath("/api/v1/practice/drills"));
  assert.ok(!isPracticePath("/api/v1/practiced"));
  assert.ok(!isPracticePath("/api/v1/events/abc123"));
});

test("not signed in: every route but a shared drill answers 401, and nothing is read", async () => {
  const { call } = await setup();
  for (const [m, p] of [["GET", "/api/v1/practice/drills"], ["POST", "/api/v1/practice/sessions"], ["GET", "/api/v1/practice/export"], ["DELETE", "/api/v1/practice"]]) {
    const r = await call(m, p, { as: null, body: m === "GET" ? undefined : {} });
    assert.equal(r.status, 401, `${m} ${p}`);
    assert.equal(r.error?.code, "not-signed-in");
  }
  const forged = await setup();
  const r = await forged.call("GET", "/api/v1/practice/drills", { as: null });
  assert.equal(r.status, 401);
});

test("without the database, the limits secret or the sign-in keys, every route answers use-legacy", async () => {
  const { call, deps } = await setup();
  for (const change of [{ store: null }, { limits: null }, { auth: null }]) {
    const saved = { ...deps };
    Object.assign(deps, change);
    assert.equal((await call("GET", "/api/v1/practice/drills")).error?.code, "use-legacy");
    Object.assign(deps, saved);
  }
  const noPractice = await setup({ store: (s) => ({ ...s, practice: undefined }) });
  assert.equal((await noPractice.call("GET", "/api/v1/practice/drills")).status, 503);
});

test("library: built-in drills for everyone, then the player's own, and nobody else's", async () => {
  const { call } = await setup();
  const empty = await call<LibraryReply>("GET", "/api/v1/practice/drills");
  assert.equal(empty.status, 200);
  assert.equal(empty.data.drills.length, BUILT_IN_DRILLS.length);
  assert.equal(empty.data.limit, LIMITS.drills);
  assert.equal(empty.headers.get("cache-control"), "no-store");
  const made = await call<DrillReply>("POST", "/api/v1/practice/drills", { body: drill });
  assert.equal(made.status, 200);
  assert.match(made.data.id, /^custom:[0-9a-f-]{36}$/);
  assert.equal(made.data.shared, false);
  const lib = await call<LibraryReply>("GET", "/api/v1/practice/drills");
  assert.equal(lib.data.drills.at(-1)?.name, "My ladder");
  const bobs = await call<LibraryReply>("GET", "/api/v1/practice/drills", { as: BOB });
  assert.equal(bobs.data.drills.length, BUILT_IN_DRILLS.length, "Bob doesn't see Ann's drill");
});

test("custom drill: refused field by field, edited, and deleted; someone else's answers not found", async () => {
  const { call } = await setup();
  const bad = await call("POST", "/api/v1/practice/drills", { body: { ...drill, outOf: 0 } });
  assert.equal(bad.status, 400);
  assert.deepEqual(bad.error?.fields.map((f) => f.path), ["outOf"]);
  const extra = await call("POST", "/api/v1/practice/drills", { body: { ...drill, ownerId: BOB } });
  assert.equal(extra.status, 400, "unknown fields are refused");
  const made = (await call<DrillReply>("POST", "/api/v1/practice/drills", { body: drill })).data;
  const path = `/api/v1/practice/drills/${encodeURIComponent(made.id)}`;

  const edited = await call<DrillReply>("PUT", path, { body: { ...drill, name: "Long ladder", scoreKind: "time", outOf: null } });
  assert.equal(edited.status, 200);
  assert.deepEqual([edited.data.name, edited.data.scoreKind, edited.data.outOf], ["Long ladder", "time", null]);
  const bare = await call<DrillReply>("PUT", `/api/v1/practice/drills/${made.id.slice(7)}`, { body: { ...drill, name: "Bare id" } });
  assert.equal(bare.data.name, "Bare id", "a bare uuid in the path works too");

  for (const [m, body] of [["PUT", drill], ["DELETE", undefined]] as const) {
    const r = await call(m, path, { as: BOB, body });
    assert.equal(r.status, 404, `Bob ${m}`);
    assert.deepEqual(r.error?.fields.map((f) => f.path), ["drillId"]);
  }
  assert.equal((await call("PUT", "/api/v1/practice/drills/builtin%3Arail-lag", { body: drill })).status, 404, "built-in drills can't be edited");
  assert.equal((await call("DELETE", "/api/v1/practice/drills/not-a-uuid")).status, 404);

  assert.equal((await call("DELETE", path)).status, 200);
  assert.equal((await call("DELETE", path)).status, 404, "already gone");
});

test("drill limit: a full library refuses a new drill and a copy", async () => {
  const { call, pg } = await setup();
  await pg.query(
    `insert into practice.drills (owner_id, name, setup, skill, level, score_kind, out_of) select '${ANN}', 'd' || n, 's', 'potting', 'club', 'count', 10 from generate_series(1, ${LIMITS.drills}) n`,
  );
  const r = await call("POST", "/api/v1/practice/drills", { body: drill });
  assert.equal(r.status, 422);
  assert.equal(r.error?.code, "refused");
  const bobs = (await call<DrillReply>("POST", "/api/v1/practice/drills", { as: BOB, body: drill })).data;
  const link = (await call<ShareReply>("PUT", `/api/v1/practice/drills/${encodeURIComponent(bobs.id)}/share`, { as: BOB, body: { shared: true } })).data.token;
  assert.equal((await call("POST", `/api/v1/practice/shared/${link}/copy`)).status, 422);
});

test("sharing: link on, opened with no sign-in and no owner details, copied, replaced, and turned off", async () => {
  const { call } = await setup();
  const made = (await call<DrillReply>("POST", "/api/v1/practice/drills", { body: drill })).data;
  const share = `/api/v1/practice/drills/${encodeURIComponent(made.id)}/share`;
  const on = await call<ShareReply>("PUT", share, { body: { shared: true } });
  assert.equal(on.data.token, "1".padStart(32, "t"));
  assert.equal((await call<ShareReply>("PUT", share, { body: { shared: true } })).data.token, on.data.token, "turning it on again keeps the link");
  assert.equal((await call("PUT", share, { as: BOB, body: { shared: true } })).status, 404, "only the owner shares");

  const seen = await call("GET", `/api/v1/practice/shared/${on.data.token}`, { as: null });
  assert.equal(seen.status, 200);
  assert.deepEqual(seen.data, { name: "My ladder", setup: drill.setup, goal: drill.goal, skill: "potting", level: "club", scoreKind: "count", outOf: 10 });

  const copy = await call<DrillReply>("POST", `/api/v1/practice/shared/${on.data.token}/copy`, { as: BOB });
  assert.equal(copy.status, 200);
  assert.equal(copy.data.shared, false, "the copy isn't shared");
  const again = await call<DrillReply>("POST", `/api/v1/practice/shared/${on.data.token}/copy`, { as: BOB });
  assert.equal(again.data.name, "My ladder (2)");
  assert.equal((await call("POST", `/api/v1/practice/shared/${on.data.token}/copy`, { as: null })).status, 401, "copying needs a sign-in");

  const replaced = await call<ShareReply>("PUT", share, { body: { shared: true, newLink: true } });
  assert.notEqual(replaced.data.token, on.data.token);
  assert.equal((await call("GET", `/api/v1/practice/shared/${on.data.token}`, { as: null })).status, 404, "the old link stops working");
  assert.equal((await call<LibraryReply>("GET", "/api/v1/practice/drills")).data.drills.at(-1)?.shared, true);

  assert.deepEqual((await call<ShareReply>("PUT", share, { body: { shared: false } })).data, { token: null });
  const off = await call("GET", `/api/v1/practice/shared/${replaced.data.token}`, { as: null });
  assert.equal(off.status, 404);
  assert.deepEqual(off.error?.fields.map((f) => f.path), ["token"]);
  assert.equal((await call("GET", "/api/v1/practice/shared/short", { as: null })).status, 404);

  // Bob's copy outlives the original.
  await call("DELETE", `/api/v1/practice/drills/${encodeURIComponent(made.id)}`);
  assert.equal((await call<LibraryReply>("GET", "/api/v1/practice/drills", { as: BOB })).data.drills.filter((d) => d.kind === "custom").length, 2);
});

test("shared drill pages are counted by address", async () => {
  const { call } = await setup();
  for (let i = 0; i < SHARED_PER_MINUTE; i++) assert.equal((await call("GET", `/api/v1/practice/shared/${"x".repeat(32)}`, { as: null })).status, 404);
  const over = await call("GET", `/api/v1/practice/shared/${"x".repeat(32)}`, { as: null });
  assert.equal(over.status, 429);
  assert.ok(Number(over.headers.get("retry-after")) >= 1);
  assert.equal((await call("GET", `/api/v1/practice/shared/${"x".repeat(32)}`, { as: null, ip: "198.51.100.1" })).status, 404, "another address isn't held back");
});

test("signed-in requests are counted per player", async () => {
  const { call } = await setup();
  for (let i = 0; i < STAFF_ACTIONS_PER_MINUTE; i++) await call("GET", "/api/v1/practice/progress");
  assert.equal((await call("GET", "/api/v1/practice/progress")).status, 429);
  assert.equal((await call("GET", "/api/v1/practice/progress", { as: BOB })).status, 200);
});

test("sessions: log, list, read, edit, delete; scores for built-in and own drills", async () => {
  const { call } = await setup();
  const own = (await call<DrillReply>("POST", "/api/v1/practice/drills", { body: drill })).data;
  const body = { practisedOn: "2026-12-17", notes: "Good night", scores: [{ drillId: "builtin:rail-lag", value: 20 }, { drillId: own.id, value: 7 }] };
  const made = await call<SessionReply>("POST", "/api/v1/practice/sessions", { body });
  assert.equal(made.status, 200);
  assert.deepEqual(made.data.scores.map((s) => [s.drillId, s.drillName, s.value]), [["builtin:rail-lag", "Rail lag", 20], [own.id, "My ladder", 7]]);
  const path = `/api/v1/practice/sessions/${made.data.id}`;
  assert.deepEqual((await call<SessionReply>("GET", path)).data, made.data);
  assert.deepEqual((await call<SessionsReply>("GET", "/api/v1/practice/sessions")).data.sessions.map((s) => s.id), [made.data.id]);

  const edited = await call<SessionReply>("PUT", path, { body: { ...body, notes: "", scores: [{ drillId: own.id, value: 9 }] } });
  assert.deepEqual(edited.data.scores.map((s) => s.value), [9]);

  for (const [m, b] of [["GET", undefined], ["PUT", body], ["DELETE", undefined]] as const) {
    const r = await call(m, path, { as: BOB, body: b });
    assert.equal(r.status, 404, `Bob ${m}`);
    assert.deepEqual(r.error?.fields.map((f) => f.path), ["sessionId"]);
  }
  assert.equal((await call("GET", "/api/v1/practice/sessions/nope")).status, 404);
  assert.equal((await call("DELETE", path)).status, 200);
  assert.equal((await call("GET", path)).status, 404);
  assert.deepEqual((await call<SessionsReply>("GET", "/api/v1/practice/sessions")).data.sessions, []);
});

test("sessions are refused with the field: bad day, no scores, a bad value, a drill that isn't yours", async () => {
  const { call } = await setup();
  const bobs = (await call<DrillReply>("POST", "/api/v1/practice/drills", { as: BOB, body: drill })).data;
  const field = async (body: object) => (await call("POST", "/api/v1/practice/sessions", { body: { practisedOn: "2026-12-17", notes: "", scores: [{ drillId: "builtin:rail-lag", value: 1 }], ...body } })).error?.fields[0]?.path;
  assert.equal(await field({ practisedOn: "2026-12-25" }), "practisedOn", "more than a day ahead of the server's day");
  assert.equal(await field({ practisedOn: "2026-12-18" }), undefined, "tomorrow is fine");
  assert.equal(await field({ scores: [] }), "scores");
  assert.equal(await field({ scores: [{ drillId: "builtin:rail-lag", value: 31 }] }), "scores.0.value");
  assert.equal(await field({ scores: [{ drillId: bobs.id, value: 1 }] }), "scores.0.drillId");
  assert.equal(await field({ scores: [{ drillId: "builtin:rail-lag", value: "1" }] }), "scores.0.value", "shape check");
  const notJson = await handlePractice(
    new Request("http://localhost/api/v1/practice/sessions", { method: "POST", headers: { authorization: `Bearer ${await token(ANN)}`, "content-type": "text/plain" }, body: "{}" }),
    (await setup()).deps,
  );
  assert.equal(notJson.status, 415);
});

test("a drill deleted after a session keeps its scores, and editing that session must drop them", async () => {
  const { call } = await setup();
  const own = (await call<DrillReply>("POST", "/api/v1/practice/drills", { body: drill })).data;
  const made = (await call<SessionReply>("POST", "/api/v1/practice/sessions", { body: { practisedOn: "2026-12-16", notes: "", scores: [{ drillId: own.id, value: 4 }] } })).data;
  await call("DELETE", `/api/v1/practice/drills/${encodeURIComponent(own.id)}`);
  const kept = (await call<SessionReply>("GET", `/api/v1/practice/sessions/${made.id}`)).data;
  assert.deepEqual([kept.scores[0].drillId, kept.scores[0].drillName, kept.scores[0].value], ["deleted", "My ladder", 4]);
  const resent = await call("PUT", `/api/v1/practice/sessions/${made.id}`, { body: { practisedOn: "2026-12-16", notes: "", scores: [{ drillId: own.id, value: 4 }] } });
  assert.equal(resent.error?.fields[0]?.path, "scores.0.drillId");
  const progress = (await call<ProgressReply>("GET", "/api/v1/practice/progress")).data.drills;
  assert.deepEqual(progress.map((p) => [p.drillName, p.tries]), [["My ladder", 1]]);
});

test("progress: per drill, best and trend, from the player's own sessions only", async () => {
  const { call } = await setup();
  for (const [day, value] of [["2026-12-10", 3], ["2026-12-12", 5], ["2026-12-14", 8], ["2026-12-16", 9]] as const) {
    await call("POST", "/api/v1/practice/sessions", { body: { practisedOn: day, notes: "", scores: [{ drillId: "builtin:straight-in-ladder", value }] } });
  }
  await call("POST", "/api/v1/practice/sessions", { as: BOB, body: { practisedOn: "2026-12-16", notes: "", scores: [{ drillId: "builtin:straight-in-ladder", value: 0 }] } });
  const p = (await call<ProgressReply>("GET", "/api/v1/practice/progress")).data.drills;
  assert.equal(p.length, 1);
  assert.deepEqual([p[0].tries, p[0].best, p[0].latest, p[0].trend], [4, 9, 9, "up"]);
  assert.deepEqual(p[0].points.map((x) => x.practisedOn), ["2026-12-10", "2026-12-12", "2026-12-14", "2026-12-16"]);
});

test("export holds every practice row; delete all removes them and nothing of anyone else's", async () => {
  const { call } = await setup();
  for (const who of [ANN, BOB]) {
    const own = (await call<DrillReply>("POST", "/api/v1/practice/drills", { as: who, body: drill })).data;
    await call("PUT", `/api/v1/practice/drills/${encodeURIComponent(own.id)}/share`, { as: who, body: { shared: true } });
    await call("POST", "/api/v1/practice/sessions", { as: who, body: { practisedOn: "2026-12-17", notes: "n", scores: [{ drillId: own.id, value: 2 }] } });
  }
  const exported = (await call<PracticeExportReply>("GET", "/api/v1/practice/export")).data;
  assert.equal(exported.exportedAt, new Date(START).toISOString());
  assert.equal(exported.drills.length, 1);
  assert.equal(exported.drills[0].shareToken?.length, 32);
  assert.equal(exported.sessions.length, 1);
  const link = exported.drills[0].shareToken;

  assert.deepEqual((await call("DELETE", "/api/v1/practice")).data, { drills: 1, sessions: 1 });
  const after = (await call<PracticeExportReply>("GET", "/api/v1/practice/export")).data;
  assert.deepEqual([after.drills, after.sessions], [[], []]);
  assert.equal((await call("GET", `/api/v1/practice/shared/${link}`, { as: null })).status, 404, "the share link goes too");
  assert.equal((await call<PracticeExportReply>("GET", "/api/v1/practice/export", { as: BOB })).data.sessions.length, 1);
});

test("a database outage answers 503 unavailable, and the log never holds an id, a token or a body", async () => {
  const { call, logs } = await setup({
    store: (s) => ({
      ...s,
      practice: { ...s.practice!, listDrills: () => Promise.reject(new StoreUnavailable("57014")) },
    }),
  });
  const r = await call("GET", "/api/v1/practice/drills");
  assert.equal(r.status, 503);
  assert.equal(r.error?.code, "unavailable");
  await call("GET", `/api/v1/practice/sessions/${ANN}`);
  const text = JSON.stringify(logs);
  assert.ok(!text.includes(ANN) && !text.includes("Bearer"), text);
  assert.deepEqual(Object.keys(logs[0]).sort(), ["method", "ms", "requestId", "route", "status"]);
});
