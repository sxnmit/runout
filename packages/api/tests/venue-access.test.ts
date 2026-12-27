// Venue access through the server (logic migration slice 5): the staff token
// check, the role-by-action table, and every venue route, called through
// handleVenue() against PGlite built from the real migrations, as
// runout_server. Tokens are signed here with a test key pair, the way
// Supabase signs them (ES256, iss <project>/auth/v1, aud and role
// "authenticated"); the old functions (create_invite, accept_invite) run as
// the authenticated role, to show both paths accept each other's invites.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWTPayload } from "jose";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import { StoreUnavailable, type Store } from "@runout/db/server";
import { INVITE_REFUSALS, LAST_OWNER, NOT_STAFF } from "@runout/domain/venue-access";
import { handleVenue, staffAuthFromEnv, type VenueDeps, type VenueErrorReport, type VenueRequestLog } from "../src/server/index.ts";
import { AuthUnavailable, bearerToken, issuerOf, verifyStaffToken, type StaffAuthConfig } from "../src/server/staff-token.ts";
import { STAFF_ACTIONS_PER_MINUTE, UNSIGNED_STAFF_PER_MINUTE } from "../src/server/limit-numbers.ts";
import type { ApiError } from "../src/contract.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const PROJECT = "https://abcdefghijklmnop.supabase.co";
const ISSUER = `${PROJECT}/auth/v1`;
const HS_SECRET = "test-only legacy jwt secret, 32 characters or more";

const ANN = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
const CAL = "00000000-0000-4000-8000-00000000000c";
const DEE = "00000000-0000-4000-8000-00000000000d";
const EVE = "00000000-0000-4000-8000-00000000000e";
const NOBODY = "00000000-0000-4000-8000-0000000000ff";

const START = Date.parse("2026-12-14T20:00:30Z");

const keys = await (async () => {
  const ours = await generateKeyPair("ES256", { extractable: true });
  const theirs = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(ours.publicKey)), kid: "ours", alg: "ES256", use: "sig" };
  return { ours: ours.privateKey, theirs: theirs.privateKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
})();

type Claims = JWTPayload & { role?: string };

/** A token as Supabase signs one for a signed-in user, valid for an hour from `at`, with any claim changed. */
async function token(
  user: string,
  { at = START, claims = {} as Claims, key = keys.ours as CryptoKey | Uint8Array, alg = "ES256", kid = "ours" } = {},
): Promise<string> {
  const iat = Math.floor(at / 1000);
  return new SignJWT({ role: "authenticated", aud: "authenticated", iss: ISSUER, sub: user, iat, exp: iat + 3600, ...claims })
    .setProtectedHeader({ alg, kid, typ: "JWT" })
    .sign(key);
}

type Sent = { status: number; headers: Headers; body: { data?: unknown; error?: ApiError } };

/**
 * `start` sets the routes' clock (START by default). A test that also calls the old SQL
 * functions passes the real time: those read the database's own now(), so a fixed date
 * would leave a seven-day invite expired for them a week after it.
 */
async function setup(opts: { store?: (pg: PGlite) => Store | null; auth?: StaffAuthConfig | null; limits?: VenueDeps["limits"]; start?: number } = {}) {
  const pg = await freshDatabase();
  await pg.query(`insert into auth.users (id) values ${[ANN, BOB, CAL, DEE, EVE].map((u) => `('${u}')`).join(", ")}`);
  let clock = opts.start ?? START;
  const logs: VenueRequestLog[] = [];
  const reports: VenueErrorReport[] = [];
  const deps: VenueDeps = {
    store: opts.store ? opts.store(pg) : pgliteStore(pg),
    limits: opts.limits === undefined ? { secret: LIMITS_SECRET } : opts.limits,
    auth: opts.auth === undefined ? { issuer: ISSUER, jwks: keys.jwks, secret: null } : opts.auth,
    now: () => clock,
    log: (l) => logs.push(l),
    report: (r) => reports.push(r),
  };
  const raw = async (method: string, path: string, init: { body?: unknown; authorization?: string | null; contentType?: string } = {}): Promise<Sent> => {
    const headers: Record<string, string> = {};
    if (init.authorization) headers.authorization = init.authorization;
    if (init.body !== undefined) headers["content-type"] = init.contentType ?? "application/json";
    const response = await handleVenue(
      new Request(`http://localhost${path}`, { method, headers, body: init.body === undefined ? undefined : typeof init.body === "string" ? init.body : JSON.stringify(init.body) }),
      deps,
    );
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  /** Sends as `user`, with a fresh valid token at the current clock. */
  const as = async (user: string, method: string, path: string, body?: unknown) =>
    raw(method, path, { body, authorization: `Bearer ${await token(user, { at: clock })}` });
  const db = {
    one: async <T>(sql: string, params: unknown[] = []) => (await pg.query<{ r: T }>(sql, params)).rows[0]?.r,
    rows: async <T>(sql: string, params: unknown[] = []) => (await pg.query<T>(sql, params)).rows,
  };
  return {
    pg,
    db,
    raw,
    as,
    logs,
    reports,
    deps,
    tick: (ms: number) => {
      clock += ms;
    },
    now: () => clock,
  };
}

type Env = Awaited<ReturnType<typeof setup>>;

/** Ann owns a hall, through the route, with Cal as staff and Dee as manager (both invited and accepted through the routes). */
async function hall(env: Env, owner = ANN, name = "Ann's Hall") {
  const made = await env.as(owner, "POST", "/api/v1/venues", { name, timezone: "America/Toronto" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const id = (made.body.data as { venue: { id: string } }).venue.id;
  if (owner !== ANN) return id;
  for (const [user, role] of [
    [CAL, "staff"],
    [DEE, "manager"],
  ] as const) {
    const invited = await env.as(ANN, "POST", `/api/v1/venues/${id}/invites`, { role });
    assert.equal(invited.status, 200);
    const accepted = await env.as(user, "POST", "/api/v1/invites/accept", { token: (invited.body.data as { token: string }).token });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  }
  return id;
}

const staffOf = (env: Env, venueId: string) =>
  env.db.rows<{ user_id: string; role: string }>("select user_id, role from venue.staff where venue_id = $1 order by user_id", [venueId]);

/** Everything in the venue schema, for "nothing changed". */
const snapshot = async (env: Env) =>
  JSON.stringify(
    await Promise.all(
      ["venues", "staff", "invites", "tables", "rates"].map((t) => env.db.rows(`select * from venue.${t} order by 1::text, 2::text`)),
    ),
  );

test("the token check: only this project's signed-in users with a valid signature pass", async () => {
  const config: StaffAuthConfig = { issuer: ISSUER, jwks: keys.jwks, secret: null };
  const pass = (t: string, at = START) => verifyStaffToken(config, t, at);
  assert.deepEqual(await pass(await token(ANN)), { userId: ANN });
  assert.deepEqual(await pass(await token(ANN.toUpperCase())), { userId: ANN }, "an id in capitals is the same user");
  // Expired, by the server's clock (5 seconds of difference allowed).
  assert.equal(await pass(await token(ANN), START + 3600_000 + 6_000), null);
  assert.deepEqual(await pass(await token(ANN), START + 3600_000 + 4_000), { userId: ANN });
  assert.equal(await pass(await token(ANN, { claims: { nbf: Math.floor(START / 1000) + 60 } })), null, "not valid yet");
  // Signed with another key (another project's, or forged).
  assert.equal(await pass(await token(ANN, { key: keys.theirs })), null);
  assert.equal(await pass(await token(ANN, { key: keys.theirs, kid: "nope" })), null);
  // Another project's issuer, or none.
  assert.equal(await pass(await token(ANN, { claims: { iss: "https://zzzzzzzzzzzzzzzz.supabase.co/auth/v1" } })), null);
  assert.equal(await pass(await token(ANN, { claims: { iss: undefined } })), null);
  // Not a signed-in user: the anon key's token, a service key, or no audience.
  assert.equal(await pass(await token(ANN, { claims: { role: "anon", aud: "authenticated" } })), null);
  assert.equal(await pass(await token(ANN, { claims: { role: "service_role" } })), null);
  assert.equal(await pass(await token(ANN, { claims: { aud: "anon" } })), null);
  assert.equal(await pass(await token(ANN, { claims: { aud: undefined } })), null);
  // No expiry, or no user.
  assert.equal(await pass(await token(ANN, { claims: { exp: undefined } })), null);
  assert.equal(await pass(await token("not-a-user")), null);
  // HS256 is refused without the legacy secret, even signed with it.
  const secret = new TextEncoder().encode(HS_SECRET);
  const hs = await token(ANN, { key: secret, alg: "HS256" });
  assert.equal(await pass(hs), null);
  assert.deepEqual(await verifyStaffToken({ ...config, secret }, hs, START), { userId: ANN });
  assert.equal(await verifyStaffToken({ ...config, secret: new TextEncoder().encode(`${HS_SECRET}!`) }, hs, START), null);
  // An unsigned token (alg none) never gets as far as a key.
  const [header, payload] = (await token(ANN)).split(".");
  const none = `${Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url")}.${payload}.`;
  assert.equal(bearerToken(`Bearer ${none}`), null);
  assert.equal(await pass(`${header}.${payload}.AAAA`), null);
  // A key set that cannot be reached is an outage (503), never a pass or a refusal.
  const down: StaffAuthConfig = { ...config, jwks: async () => Promise.reject(new TypeError("fetch failed")) };
  await assert.rejects(verifyStaffToken(down, await token(ANN), START), AuthUnavailable);
});

test("the Authorization header and the project URL are read strictly", () => {
  assert.equal(bearerToken(null), null);
  assert.equal(bearerToken("Basic abc"), null);
  assert.equal(bearerToken("Bearer "), null);
  assert.equal(bearerToken("Bearer a.b"), null);
  assert.equal(bearerToken("Bearer a.b.c"), "a.b.c");
  assert.equal(bearerToken("bearer a.b.c"), "a.b.c");
  assert.equal(bearerToken(`Bearer ${"a".repeat(9000)}.b.c`), null);
  assert.equal(issuerOf(PROJECT), ISSUER);
  assert.equal(issuerOf(`${PROJECT}/`), ISSUER);
  assert.equal(issuerOf("http://abcdefghijklmnop.supabase.co"), null);
  assert.equal(issuerOf("http://127.0.0.1:54321"), "http://127.0.0.1:54321/auth/v1");
  assert.equal(issuerOf(`${PROJECT}/rest/v1`), null);
  assert.equal(issuerOf("not a url"), null);
  assert.equal(staffAuthFromEnv({}), null);
  assert.equal(staffAuthFromEnv({ RUNOUT_SUPABASE_URL: "http://example.com" }), null);
  assert.equal(staffAuthFromEnv({ RUNOUT_SUPABASE_URL: PROJECT, RUNOUT_SUPABASE_JWT_SECRET: "short" }), null);
  const config = staffAuthFromEnv({ RUNOUT_SUPABASE_URL: PROJECT });
  assert.equal(config?.issuer, ISSUER);
  assert.equal(config?.secret, null);
  assert.ok(config?.jwks);
});

test("without the database, the limits' secret or the project URL, every venue route answers use-legacy", async () => {
  for (const missing of ["store", "limits", "auth"] as const) {
    const env = await setup({ store: missing === "store" ? () => null : undefined, limits: missing === "limits" ? null : undefined, auth: missing === "auth" ? null : undefined });
    const sent = await env.as(ANN, "POST", "/api/v1/venues", { name: "Ann's Hall", timezone: "America/Toronto" });
    assert.equal(sent.status, 503, missing);
    assert.equal(sent.body.error?.code, "use-legacy");
    assert.equal(sent.headers.get("cache-control"), "no-store");
    // Even with no token at all: the route is off, not "signed in".
    assert.equal((await env.raw("POST", "/api/v1/invites/accept", { body: { token: "x".repeat(43) } })).body.error?.code, "use-legacy");
    assert.equal(await env.db.one("select count(*)::int as r from venue.venues"), 0);
    await env.pg.close();
  }
});

test("a request without a valid sign-in is refused with one answer, before anything is read; it is counted only by address", async () => {
  const env = await setup();
  const id = await hall(env);
  const before = await snapshot(env);
  const limitRows = await env.db.one<number>("select count(*)::int as r from public.api_limits");
  const bad = [
    null,
    "Bearer",
    "Basic YW5uOnB3",
    `Bearer ${await token(ANN, { key: keys.theirs })}`,
    `Bearer ${await token(ANN, { at: START - 2 * 3600_000 })}`,
    `Bearer ${await token(ANN, { claims: { iss: "https://zzzzzzzzzzzzzzzz.supabase.co/auth/v1" } })}`,
    `Bearer ${await token(ANN, { claims: { role: "anon" } })}`,
    `Bearer ${await token(ANN, { key: new TextEncoder().encode(HS_SECRET), alg: "HS256" })}`,
  ];
  const routes: [string, string, unknown][] = [
    ["POST", "/api/v1/venues", { name: "Sneaky", timezone: "UTC" }],
    ["PATCH", `/api/v1/venues/${id}`, { taxRateBp: 1 }],
    ["POST", `/api/v1/venues/${id}/invites`, { role: "owner" }],
    ["DELETE", `/api/v1/venues/${id}/invites/${NOBODY}`, undefined],
    ["POST", "/api/v1/invites/accept", { token: "x".repeat(43) }],
    ["PATCH", `/api/v1/venues/${id}/staff/${CAL}`, { role: "owner" }],
    ["DELETE", `/api/v1/venues/${id}/staff/${CAL}`, undefined],
    // A malformed id or body does not change the answer: the token is checked first.
    ["PATCH", "/api/v1/venues/not-a-uuid", "{not json"],
  ];
  for (const authorization of bad) {
    env.tick(60_000); // a new minute for each kind, so the unsigned limit (its own test) stays out of the way
    for (const [method, path, body] of routes) {
      const sent = await env.raw(method, path, { authorization, body });
      assert.equal(sent.status, 401, `${method} ${path} ${authorization?.slice(0, 20)}`);
      assert.equal(sent.body.error?.code, "not-signed-in");
      assert.equal(sent.body.error?.message, "Sign in again to do this.");
      assert.equal(sent.headers.get("cache-control"), "no-store");
    }
  }
  assert.equal(await snapshot(env), before);
  const buckets = await env.db.rows<{ bucket: string }>("select bucket from public.api_limits order by bucket");
  assert.equal(buckets.length, limitRows + bad.length, "one address counter a minute, nothing per user");
  assert.equal(buckets.filter((b) => b.bucket.startsWith("staff-unsigned:")).length, bad.length);
  assert.ok(buckets.every((b) => !b.bucket.includes(ANN) && !b.bucket.includes("unknown")), "the address is hashed");
  // No token, user id or invite token reaches the log.
  const logged = JSON.stringify(env.logs) + JSON.stringify(env.reports);
  for (const secret of [ANN, CAL, "Bearer", "eyJ"]) assert.ok(!logged.includes(secret), secret);
  await env.pg.close();
});

test(`requests without a valid sign-in: ${UNSIGNED_STAFF_PER_MINUTE} a minute per address, then 429; a valid sign-in from that address still works`, async () => {
  const env = await setup();
  const forged = `Bearer ${await token(ANN, { key: keys.theirs })}`;
  const send = (authorization: string | null) => env.raw("POST", "/api/v1/invites/accept", { authorization, body: { token: "x".repeat(43) } });
  for (let i = 0; i < UNSIGNED_STAFF_PER_MINUTE; i++) assert.equal((await send(i % 2 ? forged : null)).status, 401, `request ${i + 1}`);
  const over = await send(forged);
  assert.equal(over.status, 429);
  assert.equal(over.body.error?.code, "rate-limited");
  assert.match(over.body.error?.message ?? "", /without a valid sign-in/);
  assert.equal(over.headers.get("retry-after"), "30");
  assert.equal(over.headers.get("cache-control"), "no-store");
  // Someone signed in on the same connection is not held up.
  assert.equal((await env.as(ANN, "POST", "/api/v1/venues", { name: "Hall", timezone: "UTC" })).status, 200);
  env.tick(30_000);
  assert.equal((await send(forged)).status, 401);
  await env.pg.close();
});

test("making a venue: the caller is its owner, with Runout's defaults; the name and time zone are checked", async () => {
  const env = await setup();
  const made = await env.as(ANN, "POST", "/api/v1/venues", { name: "  Ann's   Hall ", timezone: "America/Toronto" });
  assert.equal(made.status, 200);
  assert.equal(made.headers.get("cache-control"), "no-store");
  const { venue, role } = made.body.data as { venue: { id: string } & Record<string, unknown>; role: string };
  assert.equal(role, "owner");
  assert.deepEqual(
    { ...venue, id: undefined },
    { id: undefined, name: "Ann's Hall", timezone: "America/Toronto", currency: "CAD", taxRateBp: 0, dayCutoffHour: 3, peakDays: [], peakStartHour: null, peakEndHour: null },
  );
  assert.deepEqual(await staffOf(env, venue.id), [{ user_id: ANN, role: "owner" }]);
  assert.equal(env.logs.at(-1)?.route, "POST /api/v1/venues");

  for (const [body, field] of [
    [{ name: "   ", timezone: "UTC" }, "name"],
    [{ name: "x".repeat(81), timezone: "UTC" }, "name"],
    [{ name: "Hall", timezone: "Mars/Olympus" }, "timezone"],
  ] as const) {
    const sent = await env.as(ANN, "POST", "/api/v1/venues", body);
    assert.equal(sent.status, 400, JSON.stringify(body));
    assert.equal(sent.body.error?.code, "invalid");
    assert.equal(sent.body.error?.fields[0].path, field);
  }
  for (const body of [{ name: "Hall" }, { name: "Hall", timezone: "UTC", currency: "USD" }, "[]"]) {
    assert.equal((await env.as(ANN, "POST", "/api/v1/venues", body)).status, 400, JSON.stringify(body));
  }
  const text = await env.raw("POST", "/api/v1/venues", { body: "{}", contentType: "text/plain", authorization: `Bearer ${await token(ANN)}` });
  assert.equal(text.status, 415);
  const big = await env.as(ANN, "POST", "/api/v1/venues", { name: "Hall", timezone: "x".repeat(3000) });
  assert.equal(big.status, 413);
  assert.equal(await env.db.one("select count(*)::int as r from venue.venues"), 1);
  await env.pg.close();
});

test("a user the database no longer has is asked to sign in again", async () => {
  const env = await setup();
  const sent = await env.as(NOBODY, "POST", "/api/v1/venues", { name: "Ghost's", timezone: "UTC" });
  assert.equal(sent.status, 401);
  assert.equal(sent.body.error?.code, "not-signed-in");
  assert.equal(await env.db.one("select count(*)::int as r from venue.venues"), 0);
  await env.pg.close();
});

test("settings: owners and managers change them, staff cannot; values are checked and currency follows the triggers' rules", async () => {
  const env = await setup();
  const id = await hall(env);
  const path = `/api/v1/venues/${id}`;

  const staff = await env.as(CAL, "PATCH", path, { taxRateBp: 1300 });
  assert.equal(staff.status, 403);
  assert.equal(staff.body.error?.message, "Only an owner or a manager of this venue can change its settings.");

  const manager = await env.as(DEE, "PATCH", path, { taxRateBp: 1300, peakDays: [5, 4, 5], peakStartHour: 18, peakEndHour: 23 });
  assert.equal(manager.status, 200, JSON.stringify(manager.body));
  assert.deepEqual(
    (({ taxRateBp, peakDays, peakStartHour, peakEndHour, name }) => ({ taxRateBp, peakDays, peakStartHour, peakEndHour, name }))(manager.body.data as never),
    { taxRateBp: 1300, peakDays: [4, 5], peakStartHour: 18, peakEndHour: 23, name: "Ann's Hall" },
  );
  assert.deepEqual(
    await env.db.rows("select tax_rate_bp, peak_days, peak_start_hour from venue.venues where id = $1", [id]),
    [{ tax_rate_bp: 1300, peak_days: [4, 5], peak_start_hour: 18 }],
  );

  for (const [body, field] of [
    [{ taxRateBp: -1 }, "taxRateBp"],
    [{ dayCutoffHour: 24 }, "dayCutoffHour"],
    [{ peakDays: [0] }, "peakDays"],
    [{ peakStartHour: 18, peakEndHour: null }, "peakStartHour"],
    [{ peakStartHour: 23 }, "peakEndHour"],
    [{ timezone: "Not/AZone" }, "timezone"],
    [{ currency: "cad" }, "currency"],
    [{ name: "" }, "name"],
  ] as const) {
    const sent = await env.as(ANN, "PATCH", path, body);
    assert.equal(sent.status, 400, JSON.stringify(body));
    assert.equal(sent.body.error?.fields[0]?.path, field, JSON.stringify(sent.body));
  }
  assert.equal((await env.as(ANN, "PATCH", path, {})).status, 400, "an empty change");
  assert.equal((await env.as(ANN, "PATCH", path, { id: NOBODY })).status, 400, "an unknown field");

  // A new currency while the venue has no rates and nothing open: allowed.
  const usd = await env.as(ANN, "PATCH", path, { currency: "USD" });
  assert.equal(usd.status, 200);
  // With a rate in the old currency: refused in the trigger's words, nothing changed.
  await env.pg.query("insert into venue.rates (venue_id, label, hourly_cents, currency) values ($1, 'Standard', 1500, 'USD')", [id]);
  const eur = await env.as(ANN, "PATCH", path, { currency: "EUR", taxRateBp: 5 });
  assert.equal(eur.status, 422);
  assert.equal(eur.body.error?.fields[0].path, "currency");
  assert.match(eur.body.error?.message ?? "", /rates/);
  assert.deepEqual(await env.db.rows("select currency, tax_rate_bp from venue.venues where id = $1", [id]), [{ currency: "USD", tax_rate_bp: 1300 }]);
  await env.pg.close();
});

test("staff of one venue are refused at another, and nothing there changes; unknown and malformed venue ids get the same answer", async () => {
  const env = await setup();
  const a = await hall(env);
  const b = await hall(env, BOB, "Bob's Billiards");
  const bInvite = (await env.as(BOB, "POST", `/api/v1/venues/${b}/invites`, { role: "staff" })).body.data as { inviteId: string };
  const before = await snapshot(env);
  for (const user of [ANN, CAL, DEE]) {
    for (const venueId of [b, NOBODY, "not-a-uuid", NOBODY.toUpperCase().replace("F", "Z")]) {
      for (const [method, path, body] of [
        ["PATCH", `/api/v1/venues/${venueId}`, { taxRateBp: 1 }],
        ["POST", `/api/v1/venues/${venueId}/invites`, { role: "owner" }],
        ["DELETE", `/api/v1/venues/${venueId}/invites/${bInvite.inviteId}`, undefined],
        ["DELETE", `/api/v1/venues/${venueId}/invites/not-an-id`, undefined],
        ["PATCH", `/api/v1/venues/${venueId}/staff/${BOB}`, { role: "staff" }],
        ["PATCH", `/api/v1/venues/${venueId}/staff/${user}`, { role: "owner" }],
        ["DELETE", `/api/v1/venues/${venueId}/staff/${BOB}`, undefined],
        ["DELETE", `/api/v1/venues/${venueId}/staff/not-an-id`, undefined],
      ] as const) {
        const sent = await env.as(user, method, path, body);
        assert.equal(sent.status, 403, `${user} ${method} ${path}`);
        assert.equal(sent.body.error?.code, "forbidden");
        assert.equal(sent.body.error?.message, NOT_STAFF);
        assert.deepEqual(sent.body.error?.fields, []);
      }
    }
  }
  assert.equal(await snapshot(env), before);
  // Ann's own venue is untouched by Bob too.
  assert.equal((await env.as(BOB, "PATCH", `/api/v1/venues/${a}`, { name: "Mine now" })).status, 403);
  assert.equal(await env.db.one("select name as r from venue.venues where id = $1", [a]), "Ann's Hall");
  await env.pg.close();
});

test("invites: owners only, the token shown once and stored as its hash, working once for seven days", async () => {
  const env = await setup();
  const id = await hall(env);
  for (const user of [CAL, DEE]) {
    const sent = await env.as(user, "POST", `/api/v1/venues/${id}/invites`, { role: "staff" });
    assert.equal(sent.status, 403);
    assert.equal(sent.body.error?.message, "Only an owner of this venue can invite people.");
  }
  assert.equal((await env.as(ANN, "POST", `/api/v1/venues/${id}/invites`, { role: "boss" })).status, 400);

  const sent = await env.as(ANN, "POST", `/api/v1/venues/${id}/invites`, { role: "manager" });
  assert.equal(sent.status, 200);
  assert.equal(sent.headers.get("cache-control"), "no-store");
  const invite = sent.body.data as { inviteId: string; token: string; role: string; expiresAt: string };
  assert.match(invite.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(invite.role, "manager");
  assert.equal(invite.expiresAt, new Date(env.now() + 7 * 24 * 3600_000).toISOString());
  const stored = await env.db.rows<Record<string, unknown>>("select * from venue.invites where id = $1", [invite.inviteId]);
  assert.equal(stored[0].token_hash, createHash("sha256").update(invite.token).digest("hex"));
  assert.equal(stored[0].created_by, ANN);
  assert.ok(!JSON.stringify(await env.db.rows("select * from venue.invites")).includes(invite.token), "the plain token is stored nowhere");
  assert.ok(!JSON.stringify(env.logs).includes(invite.token) && !JSON.stringify(env.logs).includes(invite.inviteId));

  // Eve accepts it once; nobody can use it again.
  const accepted = await env.as(EVE, "POST", "/api/v1/invites/accept", { token: invite.token });
  assert.equal(accepted.status, 200);
  assert.deepEqual(accepted.body.data, { venueId: id, role: "manager" });
  const again = await env.as(BOB, "POST", "/api/v1/invites/accept", { token: invite.token });
  assert.equal(again.status, 422);
  assert.equal(again.body.error?.message, INVITE_REFUSALS.used);
  assert.deepEqual(await env.db.rows("select accepted_by from venue.invites where id = $1", [invite.inviteId]), [{ accepted_by: EVE }]);

  // An invite to someone already on the staff stays unused.
  const second = (await env.as(ANN, "POST", `/api/v1/venues/${id}/invites`, { role: "owner" })).body.data as { token: string; inviteId: string };
  const already = await env.as(CAL, "POST", "/api/v1/invites/accept", { token: second.token });
  assert.equal(already.body.error?.message, INVITE_REFUSALS["already-staff"]);
  assert.equal(await env.db.one("select accepted_at as r from venue.invites where id = $1", [second.inviteId]), null);

  // Seven days on, it has expired.
  env.tick(7 * 24 * 3600_000);
  const late = await env.as(BOB, "POST", "/api/v1/invites/accept", { token: second.token });
  assert.equal(late.status, 422);
  assert.equal(late.body.error?.message, INVITE_REFUSALS.expired);

  // A token that is not one, or no one's.
  for (const t of ["short", "x".repeat(43), "!".repeat(43)]) {
    const sent = await env.as(BOB, "POST", "/api/v1/invites/accept", { token: t });
    assert.equal(sent.status, 422, t);
    assert.equal(sent.body.error?.message, INVITE_REFUSALS["not-valid"]);
  }
  assert.deepEqual((await staffOf(env, id)).map((s) => s.user_id).sort(), [ANN, CAL, DEE, EVE].sort());
  await env.pg.close();
});

test("the old functions and the routes accept each other's invites", async () => {
  // The routes and the old functions on one clock: the real one, which is all SQL's now() knows.
  const env = await setup({ start: Date.now() });
  const id = await hall(env);
  const asUser = async <T>(user: string, run: () => Promise<T>) => {
    await env.pg.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
    await env.pg.exec("set role authenticated");
    try {
      return await run();
    } finally {
      await env.pg.exec("reset role");
    }
  };
  // Made the old way, accepted through the route.
  const old = await asUser(ANN, () => env.db.one<string>("select venue.create_invite($1, 'staff') as r", [id]));
  assert.match(old, /^[0-9a-f]{64}$/);
  assert.deepEqual((await env.as(EVE, "POST", "/api/v1/invites/accept", { token: old })).body.data, { venueId: id, role: "staff" });
  // Made through the route, accepted the old way.
  const fresh = (await env.as(ANN, "POST", `/api/v1/venues/${id}/invites`, { role: "manager" })).body.data as { token: string };
  assert.equal(await asUser(BOB, () => env.db.one<string>("select venue.accept_invite($1) as r", [fresh.token])), id);
  assert.deepEqual(await env.db.rows("select role from venue.staff where venue_id = $1 and user_id = $2", [id, BOB]), [{ role: "manager" }]);
  await env.pg.close();
});

test("cancelling an invite: owners only, then it no longer works; an unknown invite says so after the caller's rights", async () => {
  const env = await setup();
  const id = await hall(env);
  const invite = (await env.as(ANN, "POST", `/api/v1/venues/${id}/invites`, { role: "staff" })).body.data as { inviteId: string; token: string };
  const path = `/api/v1/venues/${id}/invites/${invite.inviteId}`;
  assert.equal((await env.as(DEE, "DELETE", path)).status, 403);
  assert.equal((await env.as(DEE, "DELETE", `/api/v1/venues/${id}/invites/not-an-id`)).status, 403, "the rights first, then the id");
  const cancelled = await env.as(ANN, "DELETE", path);
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.data, null);
  const used = await env.as(EVE, "POST", "/api/v1/invites/accept", { token: invite.token });
  assert.equal(used.body.error?.message, INVITE_REFUSALS["not-valid"]);
  for (const inviteId of [invite.inviteId, "not-an-id"]) {
    const sent = await env.as(ANN, "DELETE", `/api/v1/venues/${id}/invites/${inviteId}`);
    assert.equal(sent.status, 404);
    assert.equal(sent.body.error?.fields[0].path, "inviteId");
  }
  await env.pg.close();
});

test("roles: owners change and remove members; the last owner stays; others are refused", async () => {
  const env = await setup();
  const id = await hall(env);
  const member = (user: string) => `/api/v1/venues/${id}/staff/${user}`;

  for (const [user, target] of [
    [DEE, CAL],
    [CAL, DEE],
  ]) {
    const sent = await env.as(user, "PATCH", member(target), { role: "owner" });
    assert.equal(sent.status, 403);
    assert.equal(sent.body.error?.message, "Only an owner of this venue can change someone's role.");
    assert.equal((await env.as(user, "DELETE", member(target))).body.error?.message, "Only an owner of this venue can remove someone from the staff.");
    assert.equal((await env.as(user, "PATCH", member("not-an-id"), { role: "owner" })).status, 403, "the rights first, then the id");
  }
  // The only owner can't step down or leave.
  for (const [method, body] of [
    ["PATCH", { role: "manager" }],
    ["DELETE", undefined],
  ] as const) {
    const sent = await env.as(ANN, method, member(ANN), body);
    assert.equal(sent.status, 422);
    assert.equal(sent.body.error?.message, LAST_OWNER);
  }
  // Unknown members say so, with the field.
  for (const user of [EVE, "not-an-id"]) {
    const sent = await env.as(ANN, "PATCH", member(user), { role: "staff" });
    assert.equal(sent.status, 404);
    assert.equal(sent.body.error?.fields[0].path, "userId");
  }
  // Dee becomes an owner; now Ann may step down, and Dee may remove Cal.
  assert.deepEqual((await env.as(ANN, "PATCH", member(DEE), { role: "owner" })).body.data, { userId: DEE, role: "owner" });
  assert.deepEqual((await env.as(ANN, "PATCH", member(ANN), { role: "manager" })).body.data, { userId: ANN, role: "manager" });
  assert.equal((await env.as(DEE, "DELETE", member(CAL))).status, 200);
  // Dee is the only owner now.
  assert.equal((await env.as(DEE, "DELETE", member(DEE))).body.error?.message, LAST_OWNER);
  assert.deepEqual(await staffOf(env, id), [
    { user_id: ANN, role: "manager" },
    { user_id: DEE, role: "owner" },
  ]);
  // Cal's token is still valid, but Cal is no longer staff: the next request is refused.
  const removed = await env.as(CAL, "PATCH", `/api/v1/venues/${id}`, { taxRateBp: 1 });
  assert.equal(removed.status, 403);
  assert.equal(removed.body.error?.message, NOT_STAFF);
  // Ann, a manager now, can no longer change roles.
  assert.equal((await env.as(ANN, "PATCH", member(ANN), { role: "owner" })).status, 403);
  await env.pg.close();
});

test("a currency change a trigger refuses after the server's check (an old-path rate or tab added meanwhile) is a currency refusal, not a time zone one", async () => {
  for (const [what, add] of [
    ["rates", "insert into venue.rates (venue_id, label, hourly_cents) values ($1, 'Standard', 1500)"],
    ["sessions or tabs open", "insert into venue.sessions (venue_id, label) values ($1, 'Tab')"],
  ] as const) {
    // The store answers "nothing in use" as if the rate or tab came in just after it looked.
    const env = await setup({
      store: (pg) => {
        const store = pgliteStore(pg);
        return {
          ...store,
          withVenueLocked: (venueId, userId, beforeLock, fn) =>
            store.withVenueLocked(venueId, userId, beforeLock, (locked, write) => fn(locked, { ...write, currencyUse: async () => ({ rates: false, open: false }) })),
        };
      },
    });
    const id = await hall(env);
    await env.pg.query("select set_config('request.jwt.claim.sub', $1, false)", [ANN]); // the old path, signed in as Ann
    await env.pg.query(add, [id]);
    await env.pg.query("select set_config('request.jwt.claim.sub', '', false)");
    const sent = await env.as(ANN, "PATCH", `/api/v1/venues/${id}`, { currency: "USD" });
    assert.equal(sent.status, 422, what);
    assert.equal(sent.body.error?.code, "refused");
    assert.equal(sent.body.error?.fields[0].path, "currency");
    assert.match(sent.body.error?.message ?? "", new RegExp(`This venue has ${what} in CAD`));
    assert.equal(await env.db.one("select currency as r from venue.venues where id = $1", [id]), "CAD");
    await env.pg.close();
  }
  // check_venue's own time zone refusal during a currency change is still the time zone's.
  const env = await setup({
    store: (pg) => {
      const store = pgliteStore(pg);
      return {
        ...store,
        withVenueLocked: (venueId, userId, beforeLock, fn) =>
          store.withVenueLocked(venueId, userId, beforeLock, (locked, write) =>
            fn(locked, { ...write, putSettings: (v) => write.putSettings({ ...v, timezone: "Mars/Olympus" }) }),
          ),
      };
    },
  });
  const id = await hall(env);
  const zone = await env.as(ANN, "PATCH", `/api/v1/venues/${id}`, { currency: "USD" });
  assert.equal(zone.status, 400, JSON.stringify(zone.body));
  assert.equal(zone.body.error?.fields[0].path, "timezone");
  await env.pg.close();
});

test("accepting an invite while already on the staff the old way at the same moment is a refusal, not a 500; the invite stays unused", async () => {
  // The store reads "not on the staff yet", as if an old-path accept_invite added them just after.
  const env = await setup({
    store: (pg) => {
      const store = pgliteStore(pg);
      return { ...store, withInviteLocked: (hash, userId, fn) => store.withInviteLocked(hash, userId, (found, write) => fn(found && { ...found, alreadyStaff: false }, write)) };
    },
  });
  const id = await hall(env);
  const invited = await env.as(ANN, "POST", `/api/v1/venues/${id}/invites`, { role: "manager" });
  const sent = await env.as(CAL, "POST", "/api/v1/invites/accept", { token: (invited.body.data as { token: string }).token });
  assert.equal(sent.status, 422);
  assert.equal(sent.body.error?.message, INVITE_REFUSALS["already-staff"]);
  assert.deepEqual(env.reports, []);
  assert.equal(await env.db.one("select count(*)::int as r from venue.invites where accepted_at is null and role = 'manager'"), 1);
  assert.equal((await staffOf(env, id)).find((s) => s.user_id === CAL)?.role, "staff");
  await env.pg.close();
});

test("the database still keeps an owner when the server's own check is skipped", async () => {
  const env = await setup();
  const id = await hall(env);
  const store = pgliteStore(env.pg);
  await assert.rejects(
    store.withVenueLocked(id, ANN, () => undefined, async (_locked, write) => write.remove(ANN)),
    (e: { code?: string; message?: string }) => e.code === "P0001" && /owner/.test(e.message ?? ""),
  );
  assert.deepEqual((await staffOf(env, id)).find((s) => s.user_id === ANN), { user_id: ANN, role: "owner" });
  await env.pg.close();
});

test(`each user gets ${STAFF_ACTIONS_PER_MINUTE} venue requests a minute, then 429 until the next minute`, async () => {
  const env = await setup();
  const id = await hall(env); // 1 + 2 × 2 requests so far, in this minute: Ann 3, Cal 1, Dee 1.
  const bearer = `Bearer ${await token(ANN)}`;
  const sendAnn = () => env.raw("PATCH", `/api/v1/venues/${id}`, { authorization: bearer, body: { taxRateBp: 1 } });
  for (let i = 3; i < STAFF_ACTIONS_PER_MINUTE; i++) assert.equal((await sendAnn()).status, 200, `request ${i + 1}`);
  const over = await sendAnn();
  assert.equal(over.status, 429);
  assert.equal(over.body.error?.code, "rate-limited");
  assert.match(over.body.error?.message ?? "", /Nothing was changed/);
  assert.equal(over.headers.get("retry-after"), "30");
  // Refused requests count too, and other routes share the limit.
  assert.equal((await env.raw("PATCH", "/api/v1/venues/not-a-uuid", { authorization: bearer, body: { taxRateBp: 1 } })).status, 429);
  assert.equal((await env.raw("POST", "/api/v1/venues", { authorization: bearer, body: { name: "Another", timezone: "UTC" } })).status, 429);
  // Another user is not held up.
  assert.equal((await env.as(DEE, "PATCH", `/api/v1/venues/${id}`, { taxRateBp: 2 })).status, 200);
  // The bucket names a hash of the user, never the id.
  const buckets = await env.db.rows<{ bucket: string }>("select bucket from public.api_limits");
  assert.ok(buckets.every((b) => b.bucket.startsWith("staff:") && !b.bucket.includes(ANN) && !b.bucket.includes(DEE)));
  env.tick(30_000);
  assert.equal((await sendAnn()).status, 200);
  await env.pg.close();
});

test("an outage answers 503 unavailable and reports a fixed kind and code only", async () => {
  const down = await setup({
    store: (pg) => {
      const store = pgliteStore(pg);
      return { ...store, limit: async () => Promise.reject(new StoreUnavailable("ECONNREFUSED")) };
    },
  });
  const sent = await down.as(ANN, "POST", "/api/v1/venues", { name: "Hall", timezone: "UTC" });
  assert.equal(sent.status, 503);
  assert.equal(sent.body.error?.code, "unavailable");
  assert.deepEqual(down.reports.map((r) => r.kind), ["unavailable"]);
  await down.pg.close();

  const keysDown = await setup({ auth: { issuer: ISSUER, secret: null, jwks: async () => Promise.reject(new TypeError("fetch failed")) } });
  const sent2 = await keysDown.as(ANN, "POST", "/api/v1/venues", { name: "Hall", timezone: "UTC" });
  assert.equal(sent2.status, 503);
  assert.equal(sent2.body.error?.code, "unavailable");
  assert.equal(keysDown.reports[0].kind, "unavailable");
  assert.ok(!JSON.stringify(keysDown.reports).includes("eyJ"));
  await keysDown.pg.close();
});

test("addresses and methods the venue routes do not have answer not-found", async () => {
  const env = await setup();
  for (const [method, path] of [
    // GET /api/v1/venues and GET .../staff are 0102's lists (venue-staff-routes.test.ts).
    ["PUT", "/api/v1/venues"],
    // DELETE /api/v1/venues/:venueId is an owner's venue account delete (0246, last-owner-routes.test.ts).
    ["POST", "/api/v1/venues/" + NOBODY + "/staff"],
    ["GET", "/api/v1/invites/peek"],
    ["GET", "/api/v1/venues/" + NOBODY + "/invites"],
    ["PATCH", "/api/v1/venues/" + NOBODY + "/staff"],
    ["GET", "/api/v1/invites/accept"],
    ["POST", "/api/v1/events/abc"],
  ]) {
    const sent = await env.raw(method, path, {});
    assert.equal(sent.status, 404, `${method} ${path}`);
    assert.equal(sent.body.error?.code, "not-found");
  }
  await env.pg.close();
});
