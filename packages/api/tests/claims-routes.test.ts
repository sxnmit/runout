// Claiming past results (decision 0046), end to end on PGlite built from the real
// migrations, as runout_server: the director's routes through handle() (a one-time
// code for a typed-in walk-in, and removing a wrong link), the player's claim and an
// admin's removal through handleAccount() with tokens signed as Supabase signs them.
// Privacy: nothing is matched by name, phone or email; a wrong, used, run-out or
// malformed code all get the same answer; the director's removal answers the same
// whether or not anyone was linked; the code and names never reach the audit log,
// the request log or an error report; and nobody else's account gains anything.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import { CLAIM_NOT_SAVED, CLAIM_SIGNED_UP, CLAIM_TAKEN, CLAIM_WRONG, formatClaimCode } from "@runout/domain/claims";
import { CURRENT_VERSIONS } from "@runout/domain/accounts";
import { handle, handleAccount, type AccountDeps, type AccountRequestLog, type Deps, type ErrorReport, type RequestLog } from "../src/server/index.ts";
import type { ApiError, ClaimCodeReply } from "../src/contract.ts";
import type { AccountReply, GetAccountReply } from "../src/account-contract.ts";
import { claimCodeOnServer, claimUndoOnServer } from "../src/client.ts";
import { accountClient } from "../src/account-client.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const KEY = "k".repeat(24);
const OTHER_KEY = "o".repeat(24);
const WRONG = "w".repeat(24);
const ANN = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";
const CAL = "00000000-0000-4000-8000-0000000000c3";
const START = Date.parse("2026-12-25T23:00:00Z");

type Sent = { status: number; headers: Headers; body: { data?: unknown; error?: ApiError } };

const keys = await (async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "ours", alg: "ES256", use: "sig" };
  return { key: pair.privateKey as CryptoKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
})();

async function token(user: string, at: number): Promise<string> {
  const iat = Math.floor(at / 1000);
  return new SignJWT({ role: "authenticated", aud: "authenticated", iss: ISSUER, sub: user, iat, exp: iat + 3600 })
    .setProtectedHeader({ alg: "ES256", kid: "ours", typ: "JWT" })
    .sign(keys.key);
}

async function asAnon<T>(pg: PGlite, run: () => Promise<T>): Promise<T> {
  await pg.exec("set role anon");
  try {
    return await run();
  } finally {
    await pg.exec("reset role");
  }
}

/**
 * An event saved by its director the old way, whose private copy lists two typed-in
 * walk-ins (p1, p2) and one player added from a sign-up (p3). The save writes their
 * player rows (0003): walk-ins get records of their own, the sign-up keeps its phone record.
 */
async function event(pg: PGlite, id: string, key = KEY) {
  const base = { id, name: "Thursday 9-Ball", date: "2026-12-25", entryFee: 20, status: "setup", updatedAt: 1, players: [] };
  await asAnon(pg, async () => {
    await pg.query("select public.save_tournament($1, $2, $3, $4, 0)", [id, key, JSON.stringify(base), JSON.stringify(base)]);
    await pg.query("select public.set_signup($1, $2, true, null)", [id, key]);
    await pg.query("select public.register_player($1, 'Ann Signup', '416-555-0101', 'ann@example.com', 640, 5, '12410')", [id]);
  });
  const { rows } = await pg.query<{ id: string }>("select id from public.registrations where event_id = $1 and source = 'signup'", [id]);
  const player = (pid: string, name: string, extra: object = {}) => ({ id: pid, name, rating: null, lives: 3, startLives: 3, paid: false, ...extra });
  const priv = {
    ...base,
    updatedAt: 2,
    players: [player("p1", "Walk In Will"), player("p2", "Second Sam"), player("p3", "Ann Signup", { registrationId: rows[0].id })],
  };
  await asAnon(pg, () => pg.query("select public.save_tournament($1, $2, $3, $4, 1)", [id, key, JSON.stringify(base), JSON.stringify(priv)]));
}

async function setup() {
  const pg = await freshDatabase();
  await pg.query(`insert into auth.users (id) values ('${ANN}'), ('${BOB}'), ('${CAL}')`);
  await event(pg, "claim001");
  await event(pg, "claim002", OTHER_KEY);
  let clock = START;
  const logs: (RequestLog | AccountRequestLog)[] = [];
  const reports: unknown[] = [];
  const store = pgliteStore(pg);
  const deps: Deps = { store, limits: { secret: LIMITS_SECRET }, now: () => clock, log: (l) => logs.push(l), report: (r: ErrorReport) => reports.push(r) };
  const accountDeps: AccountDeps = {
    store,
    limits: { secret: LIMITS_SECRET },
    auth: { issuer: ISSUER, jwks: keys.jwks, secret: null },
    now: () => clock,
    log: (l) => logs.push(l),
    report: (r) => reports.push(r),
  };
  const send = async (method: string, path: string, key: string | null = KEY, ip = "203.0.113.7"): Promise<Sent> => {
    const headers: Record<string, string> = { "x-real-ip": ip };
    if (key !== null) headers.authorization = `Bearer ${key}`;
    const response = await handle(new Request(`http://localhost${path}`, { method, headers }), deps);
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  const as = async (user: string, method: string, path: string, body?: unknown, rawBody?: string): Promise<Sent> => {
    const headers: Record<string, string> = { authorization: `Bearer ${await token(user, clock)}` };
    if (body !== undefined || rawBody !== undefined) headers["content-type"] = "application/json";
    const response = await handleAccount(
      new Request(`http://localhost${path}`, { method, headers, body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)) }),
      accountDeps,
    );
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  const make = (user: string, name: string) => as(user, "POST", "/api/v1/account", { displayName: name, consents: { terms: true, privacy: true }, versions: { terms: CURRENT_VERSIONS.terms, privacy: CURRENT_VERSIONS.privacy } });
  const issue = (entry: string, event = "claim001", key: string | null = KEY) => send("POST", `/api/v1/events/${event}/players/${entry}/claim-code`, key);
  const undo = (entry: string, event = "claim001", key: string | null = KEY) => send("DELETE", `/api/v1/events/${event}/players/${entry}/account`, key);
  const claim = (user: string, code: unknown) => as(user, "POST", "/api/v1/account/claims", { code });
  const players = async (user: string) => (((await as(user, "GET", "/api/v1/account")).body.data as GetAccountReply).account as AccountReply).players;
  const audit = async () =>
    (await pg.query<{ action: string; actor: string | null; subject: string | null; detail: Record<string, unknown> }>(
      "select action, actor, subject, detail from public.audit_log where action like 'player.%' order by id",
    )).rows;
  const walkIn = async (entry: string, event = "claim001") =>
    (await pg.query<{ player_id: string }>("select player_id from public.registrations where event_id = $1 and entry_id = $2", [event, entry])).rows[0].player_id;
  await make(ANN, "Ann");
  await make(BOB, "Bob");
  return { pg, send, as, make, issue, undo, claim, players, audit, walkIn, logs, reports, tick: (ms: number) => (clock += ms) };
}

const codeOf = (s: Sent) => (s.body.data as ClaimCodeReply).code;
/** An error answer without its random request id, to compare two answers. */
const shape = (s: Sent) => ({ status: s.status, code: s.body.error?.code, message: s.body.error?.message, fields: s.body.error?.fields });

test("the journey: the director makes a code for a walk-in, the player types it, the record and its results are on their account", async () => {
  const t = await setup();
  const issued = await t.issue("p1");
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  assert.equal(issued.headers.get("cache-control"), "no-store");
  const reply = issued.body.data as ClaimCodeReply;
  assert.equal(reply.name, "Walk In Will");
  assert.match(reply.code, /^[2-9A-HJ-NP-Z]{8}$/);
  // Set by the database's clock (the real one here), 15 minutes on.
  const left = Date.parse(reply.expiresAt) - Date.now();
  assert.ok(left > 14 * 60 * 1000 && left <= 15 * 60 * 1000, String(left));

  // Typed as the player reads it off the director's screen: lower case, with the dash.
  const claimed = await t.claim(ANN, formatClaimCode(reply.code).toLowerCase());
  assert.equal(claimed.status, 200, JSON.stringify(claimed.body));
  const will = await t.walkIn("p1");
  assert.deepEqual(claimed.body.data, { playerId: will, name: "Walk In Will", already: false });
  assert.deepEqual((await t.players(ANN)).map((p) => [p.playerId, p.name]), [[will, "Walk In Will"]]);
  assert.deepEqual(await t.players(BOB), [], "nobody else gains anything");

  // Audited with ids only; the code and the names are nowhere in the audit, the request log or an error report.
  const entries = await t.audit();
  assert.deepEqual(entries, [
    { action: "player.claim_code_issued", actor: null, subject: null, detail: { eventId: "claim001", playerId: will } },
    { action: "player.claimed", actor: ANN, subject: ANN, detail: { eventId: "claim001", playerId: will } },
  ]);
  const elsewhere = JSON.stringify([entries, t.logs, t.reports]);
  for (const v of [reply.code, formatClaimCode(reply.code), "Walk In Will", "Ann Signup", "p1"]) assert.ok(!elsewhere.includes(v), v);
  assert.ok(t.logs.some((l) => l.route === "POST /api/v1/events/:id/players/:entryId/claim-code"));
  assert.ok(t.logs.some((l) => l.route === "POST /api/v1/account/claims"));
  const stored = JSON.stringify((await t.pg.query("select * from public.player_claim_codes")).rows);
  assert.ok(!stored.includes(reply.code), "the database never holds the code");
  await t.pg.close();
});

test("the client calls: the director's code and removal, the player's claim, through the typed clients", async () => {
  const t = await setup();
  const fetchVia = (fn: (req: Request) => Promise<Response>) => (async (input: string | URL | Request, init?: RequestInit) => fn(new Request(new URL(String(input), "http://localhost"), init))) as typeof fetch;
  const director = fetchVia(async (req) => {
    const r = await t.send(req.method, new URL(req.url).pathname);
    return new Response(JSON.stringify(r.body), { status: r.status });
  });
  const made = await claimCodeOnServer({ id: "claim001", key: KEY, entryId: "p2" }, { fetch: director });
  assert.equal(made.status, "changed");
  const code = made.status === "changed" ? made.value.code : "";
  const tok = await token(ANN, START);
  const player = fetchVia(async (req) => {
    const r = await t.as(ANN, req.method, new URL(req.url).pathname, req.method === "POST" ? JSON.parse(await req.text()) : undefined);
    return new Response(JSON.stringify(r.body), { status: r.status });
  });
  const claimed = await accountClient(tok, { fetch: player }).claimPlayer(code);
  assert.equal(claimed.ok, true);
  const wrong = await accountClient(tok, { fetch: player }).claimPlayer(code);
  assert.deepEqual(wrong.ok ? null : [wrong.code, wrong.message, wrong.field], ["not-found", CLAIM_WRONG, "code"]);
  const signedUp = await claimCodeOnServer({ id: "claim001", key: KEY, entryId: "p3" }, { fetch: director });
  assert.deepEqual(signedUp, { status: "refused", code: "refused", message: CLAIM_SIGNED_UP });
  const missing = await claimCodeOnServer({ id: "claim001", key: KEY, entryId: "p9" }, { fetch: director });
  assert.deepEqual(missing, { status: "refused", code: "not-found", message: CLAIM_NOT_SAVED }, "named entryId: the route's own answer, not 'no such route'");
  assert.deepEqual(await claimUndoOnServer({ id: "claim001", key: KEY, entryId: "p2" }, { fetch: director }), { status: "changed", value: { removed: true } });
  assert.deepEqual(await t.players(ANN), []);
  await t.pg.close();
});

test("the key comes first: none is 401, a wrong one 403 whatever entry it names, another event's key can't reach this event's walk-ins", async () => {
  const t = await setup();
  assert.equal((await t.issue("p1", "claim001", null)).status, 401);
  for (const entry of ["p1", "p9", "bad id!"]) {
    const r = await t.issue(encodeURIComponent(entry), "claim001", WRONG);
    assert.equal(r.status, 403, entry);
    assert.equal(r.body.error?.code, "wrong-key");
  }
  assert.equal((await t.undo("p1", "claim001", WRONG)).status, 403);
  assert.equal((await t.issue("p1", "claim001", OTHER_KEY)).status, 403, "claim002's key on claim001");
  // claim002's director, with their own key, naming claim001's walk-in on claim002: not there.
  assert.deepEqual(shape(await t.issue("p9", "claim002", OTHER_KEY)).fields, [{ path: "entryId", message: CLAIM_NOT_SAVED }]);
  assert.equal((await t.pg.query("select 1 from public.player_claim_codes")).rows.length, 0, "nothing made");
  await t.pg.close();
});

test("a player added from a sign-up gets no code (they link from their own phone); one not saved, or a malformed id, is 404 naming entryId", async () => {
  const t = await setup();
  const signedUp = await t.issue("p3");
  assert.deepEqual(shape(signedUp), { status: 422, code: "refused", message: CLAIM_SIGNED_UP, fields: [] });
  assert.deepEqual(shape(await t.undo("p3")), { status: 422, code: "refused", message: CLAIM_SIGNED_UP, fields: [] });
  for (const entry of ["p9", "x".repeat(65), "a%20b"]) {
    assert.deepEqual(shape(await t.issue(entry)), { status: 404, code: "not-found", message: CLAIM_NOT_SAVED, fields: [{ path: "entryId", message: CLAIM_NOT_SAVED }] }, entry);
  }
  await t.pg.close();
});

test("privacy: a wrong, used, run-out or malformed code all get one answer, with nothing linked", async () => {
  const t = await setup();
  const used = codeOf(await t.issue("p1"));
  await t.claim(ANN, used);
  const stale = codeOf(await t.issue("p2"));
  t.tick(15 * 60 * 1000 + 1000);
  // PGlite's now() is the real clock, so run the code out in the database too.
  await t.pg.query("update public.player_claim_codes set created_at = now() - interval '20 minutes', expires_at = now() - interval '1 second'");
  const answers = [await t.claim(BOB, used), await t.claim(BOB, stale), await t.claim(BOB, "ZZZZZZZZ"), await t.claim(BOB, "not a code"), await t.claim(BOB, "")];
  for (const a of answers) assert.deepEqual(shape(a), { status: 404, code: "not-found", message: CLAIM_WRONG, fields: [{ path: "code", message: CLAIM_WRONG }] });
  assert.deepEqual(await t.players(BOB), []);
  // No name, phone or email lookup can stand in for a code.
  for (const guess of ["Walk In Will", "Second Sam", "416-555-0101", "ann@example.com"]) assert.equal((await t.claim(BOB, guess)).status, 404, guess);
  assert.deepEqual(await t.players(BOB), []);
  await t.pg.close();
});

test("one account per record: a second claim is refused as taken; the director's removal answers the same whether or not anyone was linked", async () => {
  const t = await setup();
  const first = codeOf(await t.issue("p1"));
  assert.equal((await t.claim(BOB, first)).status, 200, "a wrong claim (Bob got the code)");
  const second = codeOf(await t.issue("p1"));
  assert.deepEqual(shape(await t.claim(ANN, second)), { status: 422, code: "refused", message: CLAIM_TAKEN, fields: [{ path: "code", message: CLAIM_TAKEN }] });

  const removed = await t.undo("p1");
  const nothingThere = await t.undo("p2");
  assert.equal(removed.status, 200);
  assert.deepEqual(removed.body.data, { removed: true });
  assert.deepEqual([nothingThere.status, nothingThere.body.data], [removed.status, removed.body.data], "the same answer either way");
  assert.deepEqual(await t.players(BOB), []);
  const will = await t.walkIn("p1");
  assert.deepEqual((await t.audit()).filter((e) => e.action === "player.link_removed"), [
    { action: "player.link_removed", actor: null, subject: BOB, detail: { eventId: "claim001", playerId: will, by: "director" } },
  ]);
  // A fresh code, and the right player has it.
  assert.equal((await t.claim(ANN, codeOf(await t.issue("p1")))).status, 200);
  assert.deepEqual((await t.players(ANN)).map((p) => p.playerId), [will]);
  await t.pg.close();
});

test("the player's tries are counted before the code is read: 10 an hour, refused ones and bad bodies included", async () => {
  const t = await setup();
  for (let i = 0; i < 9; i++) assert.equal((await t.claim(BOB, "ZZZZZZZZ")).status, 404);
  assert.equal((await t.as(BOB, "POST", "/api/v1/account/claims", undefined, "{not json")).status, 400, "the 10th: counted, then refused as bad JSON");
  const good = codeOf(await t.issue("p1"));
  const over = await t.claim(BOB, good);
  assert.equal(over.status, 429);
  assert.ok(Number(over.headers.get("retry-after")) > 0);
  assert.deepEqual(await t.players(BOB), [], "even the right code waits");
  assert.equal((await t.claim(ANN, good)).status, 200, "another account is counted on its own");
  t.tick(60 * 60 * 1000);
  assert.equal((await t.claim(BOB, "ZZZZZZZZ")).status, 404, "the next hour");
  await t.pg.close();
});

test("the director's codes and removals are limited per event: 20 a minute", async () => {
  const t = await setup();
  for (let i = 0; i < 20; i++) assert.equal((await t.issue(i % 2 ? "p1" : "p2")).status, 200, `code ${i + 1}`);
  const over = await t.undo("p1");
  assert.equal(over.status, 429);
  assert.equal((await t.pg.query("select 1 from public.player_claim_codes")).rows.length, 2, "only each player's newest code is live");
  t.tick(60 * 1000);
  assert.equal((await t.issue("p1")).status, 200);
  await t.pg.close();
});

test("a signed-in caller without an account can't claim; signed out is 401", async () => {
  const t = await setup();
  const code = codeOf(await t.issue("p1"));
  const noAccount = await t.claim(CAL, code);
  assert.equal(noAccount.status, 404);
  assert.equal(noAccount.body.error?.fields[0]?.path, "account");
  const handleOut = await handleAccount(
    new Request("http://localhost/api/v1/account/claims", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) }),
    { store: pgliteStore(t.pg), limits: { secret: LIMITS_SECRET }, auth: { issuer: ISSUER, jwks: keys.jwks, secret: null } },
  );
  assert.equal(handleOut.status, 401);
  assert.equal((await t.claim(ANN, code)).status, 200, "the code still works for a real account");
  await t.pg.close();
});

test("an admin removes any one link; nobody else can; a link already gone says so", async () => {
  const t = await setup();
  await t.make(CAL, "Cal");
  await t.pg.query("insert into public.account_roles (user_id, role) values ($1, 'admin')", [CAL]);
  await t.claim(BOB, codeOf(await t.issue("p1")));
  const will = await t.walkIn("p1");
  const path = `/api/v1/admin/accounts/${BOB}/players/${will}`;
  assert.equal((await t.as(ANN, "DELETE", path)).status, 403, "not an admin");
  assert.equal((await t.as(BOB, "DELETE", path)).status, 403, "not even the account's owner, through the admin route");
  const done = await t.as(CAL, "DELETE", path);
  assert.deepEqual([done.status, done.body.data], [200, { removed: true }]);
  assert.equal((await t.as(CAL, "DELETE", path)).status, 404);
  assert.equal((await t.as(CAL, "DELETE", `/api/v1/admin/accounts/not-an-id/players/${will}`)).status, 404);
  assert.equal((await t.as(CAL, "GET", path)).status, 404, "DELETE only");
  assert.deepEqual(await t.players(BOB), []);
  assert.deepEqual((await t.audit()).at(-1), { action: "player.link_removed", actor: CAL, subject: BOB, detail: { playerId: will, by: "admin" } });
  await t.pg.close();
});

test("Download my data: the claimed walk-in is in the claimer's file only, with no other player's sign-up in it", async () => {
  const t = await setup();
  await t.claim(ANN, codeOf(await t.issue("p1")));
  const annFile = JSON.stringify((await t.as(ANN, "GET", "/api/v1/account/export")).body.data);
  const bobFile = JSON.stringify((await t.as(BOB, "GET", "/api/v1/account/export")).body.data);
  assert.ok(annFile.includes("Walk In Will"));
  for (const other of ["Ann Signup", "416-555-0101", "ann@example.com", "12410", "Second Sam"]) assert.ok(!annFile.includes(other), `Ann's file holds ${other}`);
  for (const other of ["Walk In Will", "Ann Signup", "416-555-0101", "Second Sam"]) assert.ok(!bobFile.includes(other), `Bob's file holds ${other}`);
  await t.pg.close();
});
