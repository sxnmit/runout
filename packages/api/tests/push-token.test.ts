// POST and DELETE /api/v1/events/:id/signups/push-token (PH8), through
// handlePushToken() against PGlite built from the real migrations, as
// runout_server: a phone saves its push token for the sign-up whose private
// code it holds, and forgets it again; everything else is refused, and no
// code, token or sign-up id ever reaches the request log or an error report.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, pgliteConnection, pgliteStore } from "@runout/db/local";
import { pushStoreOver, type PushStore } from "@runout/db/push";
import type { RequestLog, ErrorReport } from "../src/server/handle.ts";
import { handlePushToken, isPushTokenPath, pushTokenLimits, PUSH_TOKEN_PER_MINUTE, type PushTokenDeps } from "../src/server/push-token.ts";
import { createNotifier } from "../src/server/push-triggers.ts";
import { pushTokensOn, quietSender, senderFromEnv } from "../src/server/push-send.ts";
import type { ApiError } from "../src/contract.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const KEY = "k".repeat(24);
const TOKEN = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]";
const TOKEN_2 = "ExpoPushToken[bbbbbbbbbbbbbbbbbbbbbb]";
const START = Date.parse("2026-12-19T01:00:30Z");
const PATH = (id: string) => `/api/v1/events/${id}/signups/push-token`;

type Sent = { status: number; headers: Headers; body: { data?: unknown; error?: ApiError } };

async function event(pg: PGlite, id: string) {
  await pg.exec("set role anon");
  try {
    await pg.query("select public.save_tournament($1, $2, $3, $4, 0)", [id, KEY, JSON.stringify({ id, name: "Thursday", date: "2026-12-17", status: "setup" }), JSON.stringify({ id })]);
    await pg.query("select public.set_signup($1, $2, true, null)", [id, KEY]);
  } finally {
    await pg.exec("reset role");
  }
}

async function signUp(pg: PGlite, id: string, name: string, phone: string) {
  await pg.exec("set role anon");
  let code: string;
  try {
    code = (await pg.query<{ r: { code: string } }>("select public.sign_up($1, $2, $3) as r", [id, name, phone])).rows[0].r.code;
  } finally {
    await pg.exec("reset role");
  }
  const reg = await pg.query<{ id: string }>("select id::text as id from public.registrations where event_id = $1 and name = $2", [id, name]);
  return { code, registrationId: reg.rows[0].id };
}

async function setup(over: Partial<PushTokenDeps> = {}) {
  const pg = await freshDatabase();
  await event(pg, "pusht001");
  const ann = await signUp(pg, "pusht001", "Ann", "416-555-0101");
  let clock = START;
  const logs: RequestLog[] = [];
  const reports: ErrorReport[] = [];
  const push: PushStore = pushStoreOver(pgliteConnection(pg));
  const deps: PushTokenDeps = {
    store: pgliteStore(pg),
    push,
    // On for the tests of what a stored token does; the switch's own tests below turn it off.
    tokensOn: true,
    limits: { secret: LIMITS_SECRET },
    now: () => clock,
    log: (l) => logs.push(l),
    report: (r) => reports.push(r),
    ...over,
  };
  const raw = async (method: string, path: string, body?: string, headers: Record<string, string> = { "content-type": "application/json" }): Promise<Sent> => {
    const response = await handlePushToken(
      new Request(`http://localhost${path}`, { method, headers: { "x-real-ip": "203.0.113.7", ...headers }, body }),
      deps,
    );
    return { status: response.status, headers: response.headers, body: (await response.json()) as Sent["body"] };
  };
  const call = (method: string, body: unknown, id = "pusht001") => raw(method, PATH(id), JSON.stringify(body));
  const tokens = async () => (await pg.query<{ token: string }>("select token from public.push_tokens order by token")).rows.map((r) => r.token);
  return { pg, ann, deps, logs, reports, raw, call, tokens, tick: (ms: number) => (clock += ms) };
}

test("isPushTokenPath matches only the push-token address", () => {
  assert.equal(isPushTokenPath("/api/v1/events/abc123/signups/push-token"), true);
  assert.equal(isPushTokenPath("/api/v1/events/abc123/signups/push-token/"), true);
  assert.equal(isPushTokenPath("/api/v1/events/abc123/signups"), false);
  assert.equal(isPushTokenPath("/api/v1/events/abc123/signups/push-token/x"), false);
  assert.equal(isPushTokenPath("/api/v1/events/abc123/signups/00000000-0000-4000-8000-000000000001"), false);
});

test("POST saves the token for the code's sign-up; a second POST replaces it", async () => {
  const t = await setup();
  const first = await t.call("POST", { code: t.ann.code, token: TOKEN });
  assert.equal(first.status, 200);
  assert.deepEqual(first.body, { data: { saved: true } });
  assert.equal(first.headers.get("cache-control"), "no-store");
  assert.deepEqual(await t.tokens(), [TOKEN]);
  assert.equal((await t.call("POST", { code: t.ann.code, token: TOKEN_2 })).status, 200);
  assert.deepEqual(await t.tokens(), [TOKEN_2]);
  assert.deepEqual(t.logs.map((l) => [l.method, l.route, l.status, l.eventId]), [
    ["POST", "POST /api/v1/events/:id/signups/push-token", 200, "pusht001"],
    ["POST", "POST /api/v1/events/:id/signups/push-token", 200, "pusht001"],
  ]);
  await t.pg.close();
});

test("an unknown code, another event's code or a withdrawn sign-up's code is 404 naming code", async () => {
  const t = await setup();
  await event(t.pg, "pusht002");
  const other = await signUp(t.pg, "pusht002", "Ben", "416-555-0102");
  for (const code of ["0".repeat(32), other.code]) {
    const sent = await t.call("POST", { code, token: TOKEN });
    assert.equal(sent.status, 404);
    assert.equal(sent.body.error?.code, "not-found");
    assert.deepEqual(sent.body.error?.fields.map((f) => f.path), ["code"]);
  }
  await t.pg.exec("set role anon");
  await t.pg.query("select public.cancel_signup($1, $2)", ["pusht001", t.ann.code]);
  await t.pg.exec("reset role");
  assert.equal((await t.call("POST", { code: t.ann.code, token: TOKEN })).status, 404);
  assert.deepEqual(await t.tokens(), []);
  await t.pg.close();
});

test("400 for a bad token, a bad code, extra keys, a bad event id or not JSON; 415 for another content type; 413 for a huge body", async () => {
  const t = await setup();
  const bad: unknown[] = [
    { code: t.ann.code, token: "hello" },
    { code: t.ann.code, token: "ExponentPushToken[short]" },
    { code: t.ann.code, token: `ExponentPushToken[${"a".repeat(101)}]` },
    { code: "ABC", token: TOKEN },
    { code: t.ann.code.toUpperCase(), token: TOKEN },
    { code: t.ann.code, token: TOKEN, name: "Ann" },
    { token: TOKEN },
    [],
    null,
  ];
  for (const body of bad) {
    const sent = await t.call("POST", body);
    assert.equal(sent.status, 400, JSON.stringify(body));
    assert.equal(sent.body.error?.code, "invalid");
  }
  assert.equal((await t.raw("POST", PATH("pusht001"), "{not json")).status, 400);
  assert.equal((await t.call("POST", { code: t.ann.code, token: TOKEN }, "BAD!")).status, 400);
  assert.equal((await t.raw("POST", PATH("pusht001"), JSON.stringify({ code: t.ann.code, token: TOKEN }), { "content-type": "text/plain" })).status, 415);
  assert.equal((await t.raw("POST", PATH("pusht001"), JSON.stringify({ code: t.ann.code, token: "x".repeat(2_000) }))).status, 413);
  assert.equal((await t.call("DELETE", { code: t.ann.code, token: TOKEN })).status, 400, "DELETE takes the code alone");
  assert.deepEqual(await t.tokens(), []);
  await t.pg.close();
});

test("503 use-legacy when the push store, the store or the limits are missing", async () => {
  for (const over of [{ push: null }, { store: null }, { limits: null }] as Partial<PushTokenDeps>[]) {
    const t = await setup(over);
    for (const method of ["POST", "DELETE"]) {
      const sent = await t.call(method, { code: t.ann.code, token: TOKEN });
      assert.equal(sent.status, 503, `${method} ${JSON.stringify(over)}`);
      assert.equal(sent.body.error?.code, "use-legacy");
    }
    await t.pg.close();
  }
});

test("DELETE answers deleted true, then false, so a retry is safe; other methods are 404", async () => {
  const t = await setup();
  await t.call("POST", { code: t.ann.code, token: TOKEN });
  assert.deepEqual((await t.call("DELETE", { code: t.ann.code })).body, { data: { deleted: true } });
  assert.deepEqual((await t.call("DELETE", { code: t.ann.code })).body, { data: { deleted: false } });
  assert.deepEqual((await t.call("DELETE", { code: "f".repeat(32) })).body, { data: { deleted: false } });
  assert.deepEqual(await t.tokens(), []);
  for (const method of ["GET", "PUT", "PATCH"]) {
    const sent = await t.raw(method, PATH("pusht001"), method === "GET" ? undefined : "{}");
    assert.equal(sent.status, 404, method);
    assert.equal(sent.body.error?.code, "not-found");
  }
  assert.equal((await t.raw("POST", "/api/v1/events/pusht001/signups", "{}")).status, 404, "not this route's address");
  assert.equal(t.logs.at(-2)?.route, "PATCH unknown");
  await t.pg.close();
});

test("429 past the limit, counted per caller per event; a malformed call isn't counted", async () => {
  const t = await setup();
  for (let i = 0; i < 5; i++) await t.call("POST", { code: t.ann.code, token: "nope" });
  for (let i = 0; i < PUSH_TOKEN_PER_MINUTE; i++) {
    assert.equal((await t.call("DELETE", { code: "f".repeat(32) })).status, 200, `call ${i + 1}`);
  }
  const over = await t.call("POST", { code: t.ann.code, token: TOKEN });
  assert.equal(over.status, 429);
  assert.equal(over.body.error?.code, "rate-limited");
  assert.ok(Number(over.headers.get("retry-after")) >= 1);
  assert.deepEqual(await t.tokens(), [], "nothing saved past the limit");
  // Another network is its own caller; the next minute starts again.
  const other = await t.raw("POST", PATH("pusht001"), JSON.stringify({ code: t.ann.code, token: TOKEN }), { "content-type": "application/json", "x-real-ip": "198.51.100.9" });
  assert.equal(other.status, 200);
  t.tick(60_000);
  assert.equal((await t.call("POST", { code: t.ann.code, token: TOKEN_2 })).status, 200);
  const limits = pushTokenLimits("pusht001", "caller", START);
  assert.deepEqual(limits.map((l) => [l.bucket, l.max]), [["push-token:pusht001:caller", 20], ["push-token-day:caller", 200]]);
  await t.pg.close();
});

test("a database failure is 503 or 500 with a report of kind and code only; nothing private reaches the log or the report", async () => {
  const t = await setup();
  await t.call("POST", { code: t.ann.code, token: TOKEN });
  const failing: PushStore = {
    putToken: async () => {
      throw Object.assign(new Error(`boom ${t.ann.code} ${TOKEN} ${t.ann.registrationId}`), { code: "XX000" });
    },
    deleteToken: async () => {
      throw Object.assign(new Error("deadlock"), { code: "40P01" });
    },
    claim: async () => [],
    forgetEvent: async () => 0,
    forgetTokens: async () => 0,
  };
  t.deps.push = failing;
  const put = await t.call("POST", { code: t.ann.code, token: TOKEN });
  assert.equal(put.status, 500);
  assert.equal(put.body.error?.code, "internal");
  const del = await t.call("DELETE", { code: t.ann.code });
  assert.equal(del.status, 503);
  assert.deepEqual(t.reports.map((r) => [r.route, r.kind, r.code]), [
    ["POST /api/v1/events/:id/signups/push-token", "internal", "XX000"],
    ["DELETE /api/v1/events/:id/signups/push-token", "unavailable", "40P01"],
  ]);
  const everything = JSON.stringify([t.logs, t.reports, put.body, del.body]);
  for (const secret of [t.ann.code, TOKEN, t.ann.registrationId, "Ann"]) assert.ok(!everything.includes(secret), "nothing private is logged, reported or answered");
  for (const line of t.logs) assert.deepEqual(Object.keys(line).sort(), ["eventId", "method", "ms", "requestId", "route", "status"]);
  await t.pg.close();
});

// The token switch (PUSH_TOKENS_ENABLED): off until Sunny answers how long a token may be
// kept (Waiting page F-3). Off stores nothing; DELETE and the purge keep working.

test("token switch off by default: POST is 503 use-legacy 'not available yet', stores nothing and counts no limit", async () => {
  for (const tokensOn of [undefined, false]) {
    const t = await setup({ tokensOn });
    for (let i = 0; i < PUSH_TOKEN_PER_MINUTE + 5; i++) {
      const sent = await t.call("POST", { code: t.ann.code, token: TOKEN });
      assert.equal(sent.status, 503, String(tokensOn));
      assert.equal(sent.body.error?.code, "use-legacy");
      assert.equal(sent.body.error?.message, "Notifications aren't available here yet.");
      assert.equal(sent.headers.get("cache-control"), "no-store");
    }
    // Refused before the body is read: a malformed call gets the same answer.
    assert.equal((await t.call("POST", { nonsense: true })).status, 503);
    assert.deepEqual(await t.tokens(), []);
    assert.equal(t.logs.at(-1)?.status, 503);
    assert.deepEqual(t.reports, []);
    // None of those were counted: turned on, the very next call is saved, not 429.
    t.deps.tokensOn = true;
    assert.equal((await t.call("POST", { code: t.ann.code, token: TOKEN })).status, 200);
    assert.deepEqual(await t.tokens(), [TOKEN]);
    await t.pg.close();
  }
});

test("token switch on stores as before; turned off again, DELETE still forgets the token", async () => {
  const t = await setup({ tokensOn: true });
  assert.deepEqual((await t.call("POST", { code: t.ann.code, token: TOKEN })).body, { data: { saved: true } });
  assert.deepEqual(await t.tokens(), [TOKEN]);
  t.deps.tokensOn = false;
  assert.equal((await t.call("POST", { code: t.ann.code, token: TOKEN_2 })).status, 503);
  assert.deepEqual(await t.tokens(), [TOKEN], "an off POST changes nothing, not even a replace");
  assert.deepEqual((await t.call("DELETE", { code: t.ann.code })).body, { data: { deleted: true } });
  assert.deepEqual(await t.tokens(), []);
  await t.pg.close();
});

test("pushTokensOn is exactly 'true'; with push on and the switch off the sender is the quiet one", async () => {
  for (const value of [undefined, "", "false", "TRUE", "1", "on", " true"]) {
    assert.equal(pushTokensOn({ PUSH_TOKENS_ENABLED: value }), false, String(value));
    assert.equal(senderFromEnv({ RUNOUT_PUSH: "on", PUSH_TOKENS_ENABLED: value }), quietSender, String(value));
  }
  assert.equal(pushTokensOn({ PUSH_TOKENS_ENABLED: "true" }), true);
  assert.equal(senderFromEnv({ PUSH_TOKENS_ENABLED: "true" }), null, "RUNOUT_PUSH off: no push at all");
  const real = senderFromEnv({ RUNOUT_PUSH: "on", PUSH_TOKENS_ENABLED: "true" });
  assert.ok(real && real !== quietSender);
  const realFetch = globalThis.fetch;
  let fetched = 0;
  globalThis.fetch = (async () => {
    fetched++;
    return Response.json({ data: [] });
  }) as typeof fetch;
  try {
    const to = TOKEN;
    const result = await quietSender.send([{ to, title: "t", body: "b", data: { kind: "promoted", eventId: "pusht001" }, channelId: "calls", sound: "default", priority: "high" }]);
    assert.deepEqual(result, { sent: 0, failed: 0, deadTokens: [] });
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(fetched, 0, "the quiet sender calls nobody");
});

test("switch off: the purge still runs (the daily job, and the claim's small purge on the server path), an ended event still loses its tokens, and nothing is sent", async () => {
  const t = await setup({ tokensOn: true });
  const ben = await signUp(t.pg, "pusht001", "Ben", "416-555-0102");
  await t.call("POST", { code: t.ann.code, token: TOKEN });
  await t.call("POST", { code: ben.code, token: TOKEN_2 });
  t.deps.tokensOn = false;
  const push = t.deps.push!;

  // The daily job (pg_cron runs push_purge() as the owner): a token past 30 days goes.
  await t.pg.query("update public.push_tokens set created_at = now() - interval '31 days' where token = $1", [TOKEN]);
  assert.equal((await t.pg.query<{ n: number }>("select public.push_purge() as n")).rows[0].n, 1);
  assert.deepEqual(await t.tokens(), [TOKEN_2]);

  // Without pg_cron (staging has none), a claim runs push_purge(100): the quiet notifier still claims.
  await t.pg.query("update public.push_tokens set created_at = now() - interval '31 days' where token = $1", [TOKEN_2]);
  let sends = 0;
  const notify = createNotifier({ push, sender: { send: async (m) => ((sends += m.length), quietSender.send(m)) } });
  await notify.promoted("pusht001", [ben.registrationId]);
  assert.deepEqual(await t.tokens(), [], "the claim's purge took the old token");
  assert.equal(sends, 0, "nothing left to send to");

  // An ended event's tokens are deleted on the server path, switch off or on.
  t.deps.tokensOn = true;
  await t.call("POST", { code: t.ann.code, token: TOKEN });
  t.deps.tokensOn = false;
  const quiet = createNotifier({ push, sender: quietSender });
  await quiet.saved("pusht001", { id: "pusht001", name: "Thursday", status: "done" });
  assert.deepEqual(await t.tokens(), []);
  await t.pg.close();
});
