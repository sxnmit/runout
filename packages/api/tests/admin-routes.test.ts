// The admin screens' routes (/admin/people, /admin/audit): finding an account
// (POST /api/v1/admin/accounts/search, the words in the body) and the audit log's filters and names (GET
// /api/v1/admin/audit?action=&account=), through handleAccount() against
// PGlite built from the real migrations, as runout_server, with tokens signed
// the way Supabase signs them. Admins only; the search's words (often an
// email) never reach a URL or the request log, and no email comes back.

import test from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import { CURRENT_VERSIONS } from "@runout/domain/accounts";
import { handleAccount, type AccountDeps, type AccountRequestLog } from "../src/server/index.ts";
import { accountClient } from "../src/account-client.ts";
import type { ApiError } from "../src/contract.ts";
import type { AuditReply, FindAccountsReply } from "../src/account-contract.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const ANN = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";
const CAL = "00000000-0000-4000-8000-0000000000c3";
const START = Date.parse("2026-12-25T20:00:30Z");
const SEARCH = "/api/v1/admin/accounts/search";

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

type Sent = { status: number; body: { data?: unknown; error?: ApiError } };

async function setup() {
  const pg = await freshDatabase();
  await pg.exec("alter table auth.users add column if not exists email text");
  await pg.query("insert into auth.users (id, email) values ($1, 'ann@example.com'), ($2, 'bob@example.com'), ($3, 'cal@example.com')", [ANN, BOB, CAL]);
  const logs: AccountRequestLog[] = [];
  const deps: AccountDeps = {
    store: pgliteStore(pg),
    limits: { secret: LIMITS_SECRET },
    auth: { issuer: ISSUER, jwks: keys.jwks, secret: null },
    now: () => START,
    log: (l) => logs.push(l),
  };
  const send = async (method: string, path: string, authorization?: string, json?: unknown): Promise<Sent> => {
    const headers: Record<string, string> = authorization ? { authorization } : {};
    if (json !== undefined) headers["content-type"] = "application/json";
    const response = await handleAccount(new Request(`http://localhost${path}`, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) }), deps);
    return { status: response.status, body: await response.json() };
  };
  const as = async (user: string, method: string, path: string, json?: unknown) => send(method, path, `Bearer ${await token(user, START)}`, json);
  const search = (user: string, query: unknown) => as(user, "POST", SEARCH, { query });
  for (const [user, name] of [
    [ANN, "Ann Lee"],
    [BOB, "Bob Ray"],
    [CAL, "Cal Diaz"],
  ]) {
    const made = await handleAccount(
      new Request("http://localhost/api/v1/account", {
        method: "POST",
        headers: { authorization: `Bearer ${await token(user, START)}`, "content-type": "application/json" },
        body: JSON.stringify({ displayName: name, consents: { terms: true, privacy: true }, versions: { terms: CURRENT_VERSIONS.terms, privacy: CURRENT_VERSIONS.privacy } }),
      }),
      deps,
    );
    assert.equal(made.status, 200);
  }
  await pg.query("insert into public.account_roles (user_id, role) values ($1, 'admin')", [ANN]);
  return { pg, deps, send, as, search, logs };
}

test("find: admins only, by exact email or part of a name, words in the body only, no email back, the words never logged", async () => {
  const t = await setup();
  assert.equal((await t.send("POST", SEARCH, undefined, { query: "Bob" })).status, 401, "not signed in");
  const notAdmin = await t.search(BOB, "Ann");
  assert.equal(notAdmin.status, 403);
  assert.equal(notAdmin.body.error?.message, "Only an admin can do this.");
  // The old address with the words in the URL is gone: a GET (with or without ?q=) is a 404 and finds nothing.
  for (const path of [SEARCH, `${SEARCH}?query=bob%40example.com`, "/api/v1/admin/accounts?q=bob%40example.com", "/api/v1/admin/accounts"]) {
    const r = await t.as(ANN, "GET", path);
    assert.equal(r.status, 404, path);
    assert.equal(r.body.data, undefined, path);
  }
  assert.equal((await t.as(ANN, "POST", "/api/v1/admin/accounts", { query: "Bob" })).status, 404, "only /search");

  const byEmail = await t.search(ANN, "BOB@example.com");
  assert.equal(byEmail.status, 200);
  const found = (byEmail.body.data as FindAccountsReply).accounts;
  assert.deepEqual(found.map((a) => [a.userId, a.displayName, a.roles, a.matchedBy]), [[BOB, "Bob Ray", ["player"], "email"]]);
  assert.equal(JSON.stringify(byEmail.body).includes("@"), false, "no email in the reply");

  const byName = (await t.search(ANN, "a")).body;
  assert.equal(byName.error?.code, "invalid", "one letter is too short");
  assert.deepEqual(byName.error?.fields.map((f) => f.path), ["query"]);
  assert.match(byName.error?.message ?? "", /at least 2 letters/);
  assert.equal((await t.search(ANN, "x".repeat(201))).status, 400, "too long");
  assert.equal((await t.search(ANN, `${"x".repeat(200)}`)).status, 200, "200 is the longest");
  // A body of any other shape is refused before the store is asked.
  assert.equal((await t.as(ANN, "POST", SEARCH)).status, 415, "no JSON body");
  for (const bad of [{}, { query: 5 }, { query: "bob", q: "bob" }, { q: "bob" }, { query: "x".repeat(1001) }]) {
    const r = await t.as(ANN, "POST", SEARCH, bad);
    assert.equal(r.status, 400, JSON.stringify(bad).slice(0, 40));
    assert.equal(r.body.error?.code, "invalid");
  }
  // The 1000-character cap is on the words as sent, before they're trimmed: a short name padded
  // past 1000 with spaces would trim to a good search, so only the body rule refuses it, with the
  // shape's own words and nothing asked of the store. Just under the cap it trims and searches.
  const padded = await t.search(ANN, `${" ".repeat(999)}Bob`);
  assert.equal(padded.status, 400, "1002 characters sent, even if most are spaces");
  assert.equal(padded.body.error?.code, "invalid");
  assert.match(padded.body.error?.message ?? "", /sends its words as/);
  assert.deepEqual(padded.body.error?.fields.map((f) => f.path), ["query"]);
  const under = await t.search(ANN, `${" ".repeat(997)}Bob`);
  assert.equal(under.status, 200, "1000 characters is still read");
  assert.deepEqual((under.body.data as FindAccountsReply).accounts.map((a) => a.displayName), ["Bob Ray"]);
  const ann = (await t.search(ANN, " ann ")).body.data as FindAccountsReply;
  assert.deepEqual(ann.accounts.map((a) => [a.displayName, a.roles]), [["Ann Lee", ["player", "admin"]]]);

  const logged = JSON.stringify(t.logs);
  assert.equal(logged.includes("example.com") || logged.includes("BOB") || logged.includes("ann"), false, "the search's words are not in the request log");
  assert.ok(t.logs.some((l) => l.route === "POST /api/v1/admin/accounts/search"));
  await t.pg.close();
});

test("find: the same per-account rate limit as the other account routes", async () => {
  const t = await setup();
  let limited: Sent | null = null;
  for (let i = 0; i < 200 && !limited; i++) {
    const r = await t.search(ANN, "Bob");
    if (r.status === 429) limited = r;
    else assert.equal(r.status, 200);
  }
  assert.ok(limited, "a burst of searches is cut off");
  assert.equal(limited.body.error?.code, "rate-limited");
  await t.pg.close();
});

test("audit: filter by action and by account, names with each entry, paged within a filter; bad filters are 400", async () => {
  const t = await setup();
  assert.equal((await t.as(ANN, "PUT", `/api/v1/admin/accounts/${BOB}/roles/director`)).status, 200);
  assert.equal((await t.as(ANN, "PUT", `/api/v1/admin/accounts/${CAL}/roles/venue_staff`)).status, 200);
  assert.equal((await t.as(ANN, "PUT", `/api/v1/admin/accounts/${CAL}/roles/director`)).status, 200);
  assert.equal((await t.as(BOB, "GET", "/api/v1/admin/audit?action=role.granted")).status, 403);

  const granted = (await t.as(ANN, "GET", "/api/v1/admin/audit?action=role.granted&limit=2")).body.data as AuditReply;
  assert.deepEqual(granted.entries.map((e) => [e.action, e.actorName, e.subjectName]), [
    ["role.granted", "Ann Lee", "Cal Diaz"],
    ["role.granted", "Ann Lee", "Cal Diaz"],
  ]);
  assert.equal(granted.nextBefore, granted.entries[1].id);
  assert.deepEqual(granted.actions, ["account.created", "role.granted"]);
  const rest = (await t.as(ANN, "GET", `/api/v1/admin/audit?action=role.granted&limit=2&before=${granted.nextBefore}`)).body.data as AuditReply;
  assert.deepEqual(rest.entries.map((e) => e.subjectName), ["Bob Ray"], "the next page keeps the filter");
  assert.equal(rest.nextBefore, null);

  const bob = (await t.as(ANN, "GET", `/api/v1/admin/audit?account=${BOB.toUpperCase()}`)).body.data as AuditReply;
  assert.deepEqual(bob.entries.map((e) => e.action), ["role.granted", "account.created"]);
  const both = (await t.as(ANN, "GET", `/api/v1/admin/audit?account=${CAL}&action=role.granted`)).body.data as AuditReply;
  assert.equal(both.entries.length, 2);

  for (const bad of ["action=DROP%20TABLE", "action=role", "action=role.granted;", "account=not-an-id", "account=123"]) {
    const r = await t.as(ANN, "GET", `/api/v1/admin/audit?${bad}`);
    assert.equal(r.status, 400, bad);
  }
  assert.equal((await t.as(ANN, "GET", "/api/v1/admin/audit?action=&account=")).status, 200, "empty filters are no filters");
  await t.pg.close();
});

test("the browser client: findAccounts and audit with filters, over the real handler", async () => {
  const t = await setup();
  const urls: string[] = [];
  const fetchVia = (async (url: string | URL | Request, init?: RequestInit) => {
    urls.push(String(url));
    return handleAccount(new Request(`http://localhost${String(url)}`, init), t.deps);
  }) as typeof fetch;
  const admin = accountClient(await token(ANN, START), { fetch: fetchVia });
  const found = await admin.findAccounts("cal diaz");
  assert.ok(found.ok && found.data.accounts[0].userId === CAL);
  assert.ok((await admin.findAccounts("CAL@example.com")).ok);
  assert.deepEqual(urls, ["/api/v1/admin/accounts/search", "/api/v1/admin/accounts/search"], "the words never go in the address");
  assert.ok((await admin.setRole(CAL, "director", true)).ok);
  const log = await admin.audit(10, undefined, { action: "role.granted", account: CAL });
  assert.ok(log.ok && log.data.entries.length === 1 && log.data.entries[0].subjectName === "Cal Diaz");
  const short = await admin.findAccounts(" ");
  assert.ok(!short.ok && short.field === "query" && short.status === 400);
  const other = accountClient(await token(BOB, START), { fetch: fetchVia });
  const refused = await other.findAccounts("Ann");
  assert.ok(!refused.ok && refused.code === "forbidden");
  await t.pg.close();
});
