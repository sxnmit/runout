// Shared by the POS1 floor tests: venue-floor-routes.test.ts (PGlite),
// venue-floor-parity.test.ts (PGlite, old path against new),
// venue-floor-postgres.test.ts and venue-floor-races.test.ts (real Postgres
// 16). Not a test file by itself (no .test. in the name). Written test-first
// by the Team C Tester; the contract is ../src/venue-floor-contract.ts.
//
// The venue, its staff, tables and rates are written by SQL as the database's
// owner with fixed ids (the way staging has them), so the old path and the
// new one can start from the very same rows. Tokens are signed the way
// Supabase signs them, as in venue-staff-routes.test.ts.

import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import type { PGlite } from "@electric-sql/pglite";
import postgres from "postgres";
import type { Cluster } from "@runout/db/cluster";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import { postgresStore } from "@runout/db/server";
import { TABLE_IN_USE, NO_SUCH_VENUE, MANAGERS_ONLY } from "@runout/domain/venue-floor";
import { handleVenue, handleVenueFloor, type VenueFloorDeps, type VenueRequestLog } from "../src/server/index.ts";
import type { ApiError } from "../src/contract.ts";
import type { FloorReply, FloorTabReply, FloorTableReply, FloorRateReply, MoveTableTimeReply, StartTableTimeReply, EndTableTimeReply } from "../src/venue-floor-contract.ts";

export const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
export const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
/** Friday Dec 11 2026, 18:00 in Toronto. */
export const START = Date.parse("2026-12-11T23:00:00Z");

export const OWNER = "00000000-0000-4000-8000-0000000000f1";
export const MANAGER = "00000000-0000-4000-8000-0000000000f2";
export const STAFF = "00000000-0000-4000-8000-0000000000f3";
export const OUTSIDER = "00000000-0000-4000-8000-0000000000f4"; // signed in, on no staff here
export const OTHER_OWNER = "00000000-0000-4000-8000-0000000000f5"; // owns Elsewhere
export const USERS = [OWNER, MANAGER, STAFF, OUTSIDER, OTHER_OWNER];

export const HALL = "30000000-0000-4000-8000-000000000001";
export const ELSEWHERE = "30000000-0000-4000-8000-000000000002";
export const NO_VENUE = "30000000-0000-4000-8000-0000000000ff";
export const T1 = "31000000-0000-4000-8000-000000000001";
export const T2 = "31000000-0000-4000-8000-000000000002";
export const T3 = "31000000-0000-4000-8000-000000000003"; // inactive
export const T4 = "31000000-0000-4000-8000-000000000004"; // maintenance
export const T5 = "31000000-0000-4000-8000-000000000005";
export const T6 = "31000000-0000-4000-8000-000000000006";
export const T_ELSE = "31000000-0000-4000-8000-000000000009";
export const R_STD = "32000000-0000-4000-8000-000000000001"; // $12, $18 peak
export const R_OFF = "32000000-0000-4000-8000-000000000002"; // turned off
export const R_CHEAP = "32000000-0000-4000-8000-000000000003"; // $8, no peak price
export const R_ELSE = "32000000-0000-4000-8000-000000000009";
export const MISSING = "00000000-0000-4000-8000-000000000999";

/** Shy Lounge: CAD, 13% tax, Friday 20:00 to Saturday 02:00 peak. Elsewhere: no tables of note, no rates. */
export const SEED_SQL = `
  insert into auth.users (id) values ${USERS.map((u) => `('${u}')`).join(", ")} on conflict do nothing;
  insert into venue.venues (id, name, timezone, currency, tax_rate_bp, peak_days, peak_start_hour, peak_end_hour) values
    ('${HALL}', 'Shy Lounge', 'America/Toronto', 'CAD', 1300, '{5}', 20, 2),
    ('${ELSEWHERE}', 'Elsewhere', 'America/Toronto', 'CAD', 0, '{}', null, null);
  insert into venue.staff (venue_id, user_id, role) values
    ('${HALL}', '${OWNER}', 'owner'), ('${HALL}', '${MANAGER}', 'manager'), ('${HALL}', '${STAFF}', 'staff'),
    ('${ELSEWHERE}', '${OTHER_OWNER}', 'owner');
  insert into venue.tables (id, venue_id, number, status) values
    ('${T1}', '${HALL}', 1, 'available'), ('${T2}', '${HALL}', 2, 'available'), ('${T3}', '${HALL}', 3, 'inactive'),
    ('${T4}', '${HALL}', 4, 'maintenance'), ('${T5}', '${HALL}', 5, 'available'), ('${T6}', '${HALL}', 6, 'available'),
    ('${T_ELSE}', '${ELSEWHERE}', 1, 'available');
  insert into venue.rates (id, venue_id, label, hourly_cents, peak_hourly_cents, active, sort_order) values
    ('${R_STD}', '${HALL}', 'Standard', 1200, 1800, true, 0),
    ('${R_OFF}', '${HALL}', 'Old', 900, null, false, 1),
    ('${R_CHEAP}', '${HALL}', 'Daytime', 800, null, true, 2);
`;
/** Elsewhere's one rate, kept apart so the currency test can run on a venue with none. */
export const ELSEWHERE_RATE_SQL = `insert into venue.rates (id, venue_id, label, hourly_cents) values ('${R_ELSE}', '${ELSEWHERE}', 'Theirs', 1000);`;

const keys = await (async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "floor", alg: "ES256", use: "sig" };
  return { key: pair.privateKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
})();
export const JWKS = keys.jwks;

export const token = (sub: string, atMs: number) => {
  const iat = Math.floor(atMs / 1000);
  return new SignJWT({ role: "authenticated", aud: "authenticated", iss: ISSUER, sub, iat, exp: iat + 3600 })
    .setProtectedHeader({ alg: "ES256", kid: "floor", typ: "JWT" })
    .sign(keys.key);
};

export type Sent<T> = { status: number; data: T; error?: ApiError; headers: Headers };
export type Rows = Record<string, unknown>[];

/** What every case gets, whichever database is under it. */
export type FloorEnv = {
  /** A floor route, as `user` (null: no token). */
  call<T>(user: string | null, method: string, path: string, body?: unknown, raw?: { text: string; contentType: string | null }): Promise<Sent<T>>;
  /** A venue route (handleVenue), as `user`. */
  callVenue<T>(user: string, method: string, path: string, body?: unknown): Promise<Sent<T>>;
  /** SQL as the database's owner. */
  admin(sql: string, params?: unknown[]): Promise<Rows>;
  /** The old path: SQL as a signed-in user through the app's role (authenticated), in its own transaction. */
  legacy(user: string, sql: string, params?: unknown[]): Promise<Rows>;
  now(): number;
  setNow(ms: number): void;
  logs: VenueRequestLog[];
  reports: unknown[];
  deps: VenueFloorDeps;
  close(): Promise<void>;
};

/** Sends one request to `handler`, signed as `user` at the env's clock. */
export async function send<T>(
  handler: (r: Request, d: VenueFloorDeps) => Promise<Response>,
  deps: VenueFloorDeps,
  at: number,
  user: string | null,
  method: string,
  path: string,
  body?: unknown,
  raw?: { text: string; contentType: string | null },
): Promise<Sent<T>> {
  const headers: Record<string, string> = {};
  if (user) headers.authorization = `Bearer ${await token(user, at)}`;
  let payload: string | undefined;
  if (raw) {
    payload = raw.text;
    if (raw.contentType) headers["content-type"] = raw.contentType;
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers["content-type"] = "application/json";
  }
  const response = await handler(new Request(`http://localhost${path}`, { method, headers, body: payload }), deps);
  const json = (await response.json()) as { data?: T; error?: ApiError };
  return { status: response.status, data: json.data as T, error: json.error, headers: response.headers };
}

/** A fresh PGlite database from the real migrations with SEED_SQL, the routes on pgliteStore as runout_server. */
export async function pgliteEnv(extraSql = ""): Promise<FloorEnv & { pg: PGlite }> {
  const pg = await freshDatabase();
  await pg.exec(SEED_SQL + extraSql);
  let clock = START;
  const logs: VenueRequestLog[] = [];
  const reports: unknown[] = [];
  const deps: VenueFloorDeps = {
    store: pgliteStore(pg),
    limits: { secret: LIMITS_SECRET },
    auth: { issuer: ISSUER, jwks: JWKS, secret: null },
    now: () => clock,
    log: (l) => logs.push(l),
    report: (r) => reports.push(r),
  };
  const run = (user: string | null, sql: string, params: unknown[]) =>
    pg.transaction(async (tx) => {
      if (user) {
        await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [user]);
        await tx.query("set local role authenticated");
      }
      return (await tx.query<Record<string, unknown>>(sql, params)).rows;
    });
  return {
    pg,
    call: (user, method, path, body, raw) => send(handleVenueFloor, deps, clock, user, method, path, body, raw),
    callVenue: (user, method, path, body) => send(handleVenue, deps, clock, user, method, path, body),
    admin: (sql, params = []) => run(null, sql, params),
    legacy: (user, sql, params = []) => run(user, sql, params),
    now: () => clock,
    setNow: (ms) => (clock = ms),
    logs,
    reports,
    deps,
    close: () => pg.close(),
  };
}

/**
 * A copy of `template` (a database made with supabaseLike(SEED_SQL) and
 * runout_server able to log in) named `database`, the routes on postgresStore
 * as runout_server, the deployed server's driver (every parameter as text).
 */
export function postgresEnv(c: Cluster, template: string, database: string): FloorEnv {
  c.createDatabase(database, template);
  const admin = postgres({ host: c.dir, port: c.port, user: "postgres", database, max: 4, onnotice: () => {} });
  let clock = START;
  const logs: VenueRequestLog[] = [];
  const reports: unknown[] = [];
  const deps: VenueFloorDeps = {
    store: postgresStore({ host: c.dir, port: c.port, user: "runout_server", database }),
    limits: { secret: LIMITS_SECRET },
    auth: { issuer: ISSUER, jwks: JWKS, secret: null },
    now: () => clock,
    log: (l) => logs.push(l),
    report: (r) => reports.push(r),
  };
  return {
    call: (user, method, path, body, raw) => send(handleVenueFloor, deps, clock, user, method, path, body, raw),
    callVenue: (user, method, path, body) => send(handleVenue, deps, clock, user, method, path, body),
    admin: async (sql, params = []) => [...(await admin.unsafe(sql, params as never[]))] as Rows,
    legacy: (user, sql, params = []) =>
      admin.begin(async (tx) => {
        await tx`select set_config('request.jwt.claim.sub', ${user}, true)`;
        await tx`set local role authenticated`;
        return [...(await tx.unsafe(sql, params as never[]))] as Rows;
      }) as Promise<Rows>,
    now: () => clock,
    setNow: (ms) => (clock = ms),
    logs,
    reports,
    deps,
    close: () => admin.end(),
  };
}

// ---------------------------------------------------------------------------
// Helpers the cases share
// ---------------------------------------------------------------------------

export const floorPath = (venue = HALL) => `/api/v1/venues/${venue}`;

export async function ok<T>(sent: Promise<Sent<T>>, what: string): Promise<T> {
  const s = await sent;
  assert.equal(s.status, 200, `${what}: ${s.status} ${JSON.stringify(s.error)}`);
  return s.data;
}

/** A refusal with this status and code; message and field checked when given. */
export async function refused<T>(sent: Promise<Sent<T>>, status: number, code: string, what: string, message?: string | RegExp, field?: string) {
  const s = await sent;
  assert.equal(s.status, status, `${what}: ${s.status} ${JSON.stringify(s.error ?? s.data)}`);
  assert.equal(s.error?.code, code, what);
  if (typeof message === "string") assert.equal(s.error?.message, message, what);
  else if (message) assert.match(s.error?.message ?? "", message, what);
  if (field !== undefined) assert.equal(s.error?.fields?.[0]?.path, field, `${what}: field`);
  return s;
}

export const start = (env: FloorEnv, user: string, body: Record<string, unknown>, venue = HALL) =>
  env.call<StartTableTimeReply>(user, "POST", `${floorPath(venue)}/table-time`, body);
export const end = (env: FloorEnv, user: string, id: string, venue = HALL) =>
  env.call<EndTableTimeReply>(user, "POST", `${floorPath(venue)}/table-time/${id}/end`);
export const move = (env: FloorEnv, user: string, id: string, body: Record<string, unknown>, venue = HALL) =>
  env.call<MoveTableTimeReply>(user, "POST", `${floorPath(venue)}/table-time/${id}/move`, body);
export const openTab = (env: FloorEnv, user: string, label: unknown, venue = HALL) =>
  env.call<FloorTabReply>(user, "POST", `${floorPath(venue)}/tabs`, { label });
export const renameTab = (env: FloorEnv, user: string, id: string, label: unknown, venue = HALL) =>
  env.call<FloorTabReply>(user, "PATCH", `${floorPath(venue)}/tabs/${id}`, { label });
export const readTab = (env: FloorEnv, user: string, id: string, venue = HALL) => env.call<FloorTabReply>(user, "GET", `${floorPath(venue)}/tabs/${id}`);
export const floor = (env: FloorEnv, user: string, venue = HALL) => env.call<FloorReply>(user, "GET", `${floorPath(venue)}/floor`);
export const addTable = (env: FloorEnv, user: string, body: Record<string, unknown>, venue = HALL) =>
  env.call<FloorTableReply>(user, "POST", `${floorPath(venue)}/tables`, body);
export const changeTable = (env: FloorEnv, user: string, id: string, body: Record<string, unknown>, venue = HALL) =>
  env.call<FloorTableReply>(user, "PATCH", `${floorPath(venue)}/tables/${id}`, body);
export const addRate = (env: FloorEnv, user: string, body: Record<string, unknown>, venue = HALL) =>
  env.call<FloorRateReply>(user, "POST", `${floorPath(venue)}/rates`, body);
export const changeRate = (env: FloorEnv, user: string, id: string, body: Record<string, unknown>, venue = HALL) =>
  env.call<FloorRateReply>(user, "PATCH", `${floorPath(venue)}/rates/${id}`, body);

/** Closes a tab the old way (the venue app's direct update, as authenticated): there is no close route until POS4's checkout. */
export const closeTabOldPath = (env: FloorEnv, user: string, tabId: string) =>
  env.legacy(user, "update venue.sessions set ended_at = now() where id = $1::uuid", [tabId]);

/** Open table time per table, as the database has it. */
export async function openOn(env: FloorEnv, table: string): Promise<number> {
  const rows = await env.admin("select count(*)::int as n from venue.sessions where table_id = $1::uuid and ended_at is null", [table]);
  return Number(rows[0].n);
}

export async function sessionCount(env: FloorEnv): Promise<number> {
  return Number((await env.admin("select count(*)::int as n from venue.sessions"))[0].n);
}

// ---------------------------------------------------------------------------
// POS1 acceptance 1: every rule 0006 has, through the new routes. Each case
// gets a fresh database (SEED_SQL) and runs on PGlite and on Postgres 16.
// ---------------------------------------------------------------------------

export type FloorCase = [name: string, run: (env: FloorEnv) => Promise<void>];

export const RULE_CASES: FloorCase[] = [
  [
    "busy table: the second start on a table answers 409 'That table is already in use' and writes nothing; once ended it starts again",
    async (env) => {
      const first = await ok(start(env, STAFF, { tableId: T1, rateId: R_STD, label: "Sam" }), "first start");
      assert.equal(first.tableTime.tableId, T1);
      const before = await sessionCount(env);
      await refused(start(env, MANAGER, { tableId: T1, rateId: R_STD, label: "Pat" }), 409, "conflict", "second start", TABLE_IN_USE);
      await refused(start(env, MANAGER, { tableId: T1, rateId: R_CHEAP, tabId: first.tab.tabId }), 409, "conflict", "second start on the same tab", TABLE_IN_USE);
      assert.equal(await sessionCount(env), before, "nothing written, not even a tab");
      assert.equal(await openOn(env, T1), 1);
      const f = await ok(floor(env, STAFF), "floor");
      assert.equal(f.tables.find((t) => t.tableId === T1)?.tableTimeId, first.tableTime.tableTimeId);
      await ok(end(env, STAFF, first.tableTime.tableTimeId), "end");
      const again = await ok(start(env, MANAGER, { tableId: T1, rateId: R_STD }), "start again");
      assert.notEqual(again.tableTime.tableTimeId, first.tableTime.tableTimeId);
      assert.equal(again.tableTime.label, null, "a player's name is optional");
      assert.equal(again.tab.label, "Table 1", "a start with no tab and no name opens a tab named after the table, as 0006 does");
    },
  ],
  [
    "inactive and maintenance tables, a turned-off rate: 409 in 0006's words; a missing or another venue's table, rate or tab: 404 naming the field",
    async (env) => {
      await env.admin(ELSEWHERE_RATE_SQL);
      const elsewhereTab = await ok(openTab(env, OTHER_OWNER, "Theirs", ELSEWHERE), "their tab");
      const before = await sessionCount(env);
      await refused(start(env, STAFF, { tableId: T3, rateId: R_STD }), 409, "conflict", "inactive", "Table 3 is inactive. Make it available before starting a session.");
      await refused(start(env, STAFF, { tableId: T4, rateId: R_STD }), 409, "conflict", "maintenance", "Table 4 is under maintenance. Make it available before starting a session.");
      await refused(start(env, STAFF, { tableId: T1, rateId: R_OFF }), 409, "conflict", "rate off", 'The rate "Old" is turned off. Pick another rate.');
      await refused(start(env, STAFF, { tableId: MISSING, rateId: R_STD }), 404, "not-found", "no such table", "That table was not found.", "tableId");
      await refused(start(env, STAFF, { tableId: T_ELSE, rateId: R_STD }), 404, "not-found", "another venue's table", "That table was not found.", "tableId");
      await refused(start(env, STAFF, { tableId: T1, rateId: MISSING }), 404, "not-found", "no such rate", "That rate was not found. Pick one of this venue's rates.", "rateId");
      await refused(start(env, STAFF, { tableId: T1, rateId: R_ELSE }), 404, "not-found", "another venue's rate", "That rate was not found. Pick one of this venue's rates.", "rateId");
      await refused(
        start(env, STAFF, { tableId: T1, rateId: R_STD, tabId: elsewhereTab.tab.tabId }),
        404,
        "not-found",
        "another venue's tab",
        "That tab was not found. Pick an open tab at this venue.",
        "tabId",
      );
      assert.equal(await sessionCount(env), before, "nothing written");
    },
  ],
  [
    "currency lock: an open tab from the new path stops a currency change (0006), and closing it lets the change through",
    async (env) => {
      // Elsewhere has no rates, so only the open tab can stop the change.
      const tab = await ok(openTab(env, OTHER_OWNER, "Walk-up", ELSEWHERE), "open tab");
      const blocked = await env.callVenue(OTHER_OWNER, "PATCH", `/api/v1/venues/${ELSEWHERE}`, { currency: "USD" });
      assert.notEqual(blocked.status, 200, "refused while the tab is open");
      assert.match(blocked.error?.message ?? "", /open/i);
      assert.equal((await env.admin("select currency from venue.venues where id = $1::uuid", [ELSEWHERE]))[0].currency, "CAD");
      await closeTabOldPath(env, OTHER_OWNER, tab.tab.tabId);
      const changed = await env.callVenue(OTHER_OWNER, "PATCH", `/api/v1/venues/${ELSEWHERE}`, { currency: "USD" });
      assert.equal(changed.status, 200, JSON.stringify(changed.error));
      const next = await ok(openTab(env, OTHER_OWNER, "Next", ELSEWHERE), "next tab");
      assert.equal(next.tab.currency, "USD", "a tab takes the venue's currency as it is now");
    },
  ],
  [
    "move keeps the tab: same tab, same name, the old clock stopped, the price of the rate as it is now; all or nothing",
    async (env) => {
      const s = await ok(start(env, STAFF, { tableId: T1, rateId: R_STD, label: "Sam" }), "start");
      const tabId = s.tab.tabId;
      assert.equal(s.tab.label, "Sam");
      // Busy target: nothing moves.
      const busy = await ok(start(env, MANAGER, { tableId: T2, rateId: R_STD }), "T2 busy");
      await refused(move(env, STAFF, s.tableTime.tableTimeId, { tableId: T2 }), 409, "conflict", "onto a busy table", TABLE_IN_USE);
      assert.equal(await openOn(env, T1), 1, "the old table time keeps running");
      await ok(end(env, MANAGER, busy.tableTime.tableTimeId), "free T2");
      await refused(move(env, STAFF, s.tableTime.tableTimeId, { tableId: T1 }), 409, "conflict", "same table", "Pick a different table to move to.");
      await refused(move(env, STAFF, s.tableTime.tableTimeId, { tableId: T_ELSE }), 404, "not-found", "another venue's table", "That table was not found.", "tableId");
      await refused(move(env, STAFF, s.tableTime.tableTimeId, { tableId: T3 }), 409, "conflict", "inactive target", "Table 3 is inactive. Make it available before starting a session.");

      const moved = await ok(move(env, STAFF, s.tableTime.tableTimeId, { tableId: T2 }), "move");
      assert.equal(moved.ended.tableTimeId, s.tableTime.tableTimeId);
      assert.notEqual(moved.ended.endedAt, null);
      assert.equal(moved.started.tableId, T2);
      assert.equal(moved.started.tabId, tabId, "same tab");
      assert.equal(moved.started.label, "Sam", "same name");
      assert.equal(moved.started.rateId, R_STD, "the rate it was on when none is named");
      assert.equal(moved.started.endedAt, null);
      assert.equal(await openOn(env, T1), 0);
      assert.equal(await openOn(env, T2), 1);
      // With a rate named, the new table time takes that rate's price as it is now.
      await ok(changeRate(env, MANAGER, R_CHEAP, { hourlyCents: 850 }), "reprice");
      const again = await ok(move(env, STAFF, moved.started.tableTimeId, { tableId: T5, rateId: R_CHEAP }), "move with a rate");
      assert.deepEqual([again.started.rateId, again.started.hourlyCents, again.started.tabId], [R_CHEAP, 850, tabId]);
      // An ended table time doesn't move; a tab is not table time.
      await refused(
        move(env, STAFF, s.tableTime.tableTimeId, { tableId: T6 }),
        409,
        "conflict",
        "ended",
        "This session has already ended. Start a table on its tab instead.",
      );
      await refused(move(env, STAFF, tabId, { tableId: T6 }), 404, "not-found", "a tab id", undefined, "tableTimeId");
      const tab = await ok(readTab(env, STAFF, tabId), "tab");
      assert.equal(tab.tab.tableTimes.length, 3, "three stretches on one bill");
      assert.equal(tab.tab.tableTimes.filter((t) => t.endedAt === null).length, 1);
    },
  ],
  [
    "a tab named after its table follows the players when they move, as move_session renames it",
    async (env) => {
      const s = await ok(start(env, STAFF, { tableId: T1, rateId: R_STD }), "start with no name");
      assert.equal(s.tab.label, "Table 1");
      await ok(move(env, STAFF, s.tableTime.tableTimeId, { tableId: T2 }), "move");
      assert.equal((await ok(readTab(env, STAFF, s.tab.tabId), "tab")).tab.label, "Table 2");
      // A tab with its own name keeps it.
      const named = await ok(start(env, STAFF, { tableId: T5, rateId: R_STD, label: "Lee" }), "named");
      await ok(move(env, STAFF, named.tableTime.tableTimeId, { tableId: T6 }), "move named");
      assert.equal((await ok(readTab(env, STAFF, named.tab.tabId), "tab")).tab.label, "Lee");
    },
  ],
  [
    "closing a tab ends its table time: the floor drops the tab, the table is free, and the closed tab takes no new table time and no new name",
    async (env) => {
      const tab = await ok(openTab(env, STAFF, "Walk-up"), "tab");
      const a = await ok(start(env, STAFF, { tableId: T1, rateId: R_STD, tabId: tab.tab.tabId }), "on the tab");
      assert.equal(a.tab.tabId, tab.tab.tabId);
      const b = await ok(start(env, STAFF, { tableId: T2, rateId: R_CHEAP, tabId: tab.tab.tabId }), "a second table on the tab");
      await ok(end(env, STAFF, b.tableTime.tableTimeId), "end one");
      const open = await ok(readTab(env, STAFF, tab.tab.tabId), "tab open");
      assert.equal(open.tab.endedAt, null, "ending table time leaves the tab open");

      await closeTabOldPath(env, STAFF, tab.tab.tabId);
      const closed = await ok(readTab(env, STAFF, tab.tab.tabId), "closed tab");
      assert.notEqual(closed.tab.endedAt, null);
      assert.ok(closed.tab.tableTimes.every((t) => t.endedAt !== null), "every clock on it stopped");
      const running = closed.tab.tableTimes.find((t) => t.tableTimeId === a.tableTime.tableTimeId);
      assert.equal(running?.endedAt, closed.tab.endedAt, "the running one stopped when the tab closed");
      const f = await ok(floor(env, STAFF), "floor");
      assert.ok(!f.tabs.some((t) => t.tabId === tab.tab.tabId), "the floor lists open tabs only");
      assert.equal(f.tables.find((t) => t.tableId === T1)?.tableTimeId, null);
      await refused(
        start(env, STAFF, { tableId: T1, rateId: R_STD, tabId: tab.tab.tabId }),
        409,
        "conflict",
        "start on a closed tab",
        'The tab "Walk-up" is closed. Pick an open tab, or start the table on a new one.',
      );
      await refused(renameTab(env, STAFF, tab.tab.tabId, "Later"), 409, "conflict", "rename a closed tab", "This tab is already closed.");
    },
  ],
  [
    "ending: once only, table time only, the tab stays open, and closed_by is the caller",
    async (env) => {
      const s = await ok(start(env, STAFF, { tableId: T1, rateId: R_STD }), "start");
      const ended = await ok(end(env, MANAGER, s.tableTime.tableTimeId), "end");
      assert.notEqual(ended.tableTime.endedAt, null);
      assert.ok(Date.parse(ended.tableTime.endedAt!) >= Date.parse(ended.tableTime.startedAt));
      const row = (await env.admin("select closed_by::text as by from venue.sessions where id = $1::uuid", [s.tableTime.tableTimeId]))[0];
      assert.equal(row.by, MANAGER);
      await refused(end(env, STAFF, s.tableTime.tableTimeId), 409, "conflict", "end twice", "This session has already ended.");
      await refused(end(env, STAFF, s.tab.tabId), 404, "not-found", "end a tab through table time", undefined, "tableTimeId");
      await refused(end(env, STAFF, MISSING), 404, "not-found", "no such table time", undefined, "tableTimeId");
      assert.equal((await ok(readTab(env, STAFF, s.tab.tabId), "tab")).tab.endedAt, null, "the tab stays open");
    },
  ],
  [
    "tabs: names are trimmed, a tab needs one, at most 60 characters; renaming works; another venue's tab is not found",
    async (env) => {
      const t = await ok(openTab(env, STAFF, "  Walk-up \n"), "open");
      assert.equal(t.tab.label, "Walk-up");
      assert.equal(t.tab.currency, "CAD");
      assert.deepEqual(t.tab.tableTimes, []);
      assert.equal(t.tab.tableCents, 0);
      await refused(openTab(env, STAFF, "   "), 400, "invalid", "blank", "Give the tab a name.", "label");
      await refused(openTab(env, STAFF, null), 400, "invalid", "null", undefined, "label");
      await refused(openTab(env, STAFF, "x".repeat(61)), 400, "invalid", "61", "A name can be at most 60 characters.", "label");
      await refused(openTab(env, STAFF, 42), 400, "invalid", "not text", undefined, "label");
      const renamed = await ok(renameTab(env, STAFF, t.tab.tabId, " Sam's table "), "rename");
      assert.equal(renamed.tab.label, "Sam's table");
      await refused(renameTab(env, STAFF, t.tab.tabId, ""), 400, "invalid", "rename to blank", undefined, "label");
      const theirs = await ok(openTab(env, OTHER_OWNER, "Theirs", ELSEWHERE), "their tab");
      await refused(readTab(env, STAFF, theirs.tab.tabId), 404, "not-found", "read another venue's tab", undefined, "tabId");
      await refused(renameTab(env, STAFF, theirs.tab.tabId, "Mine"), 404, "not-found", "rename another venue's tab", undefined, "tabId");
      await refused(readTab(env, STAFF, MISSING), 404, "not-found", "no such tab", undefined, "tabId");
      // Table time is not a tab.
      const s = await ok(start(env, STAFF, { tableId: T1, rateId: R_STD }), "start");
      await refused(readTab(env, STAFF, s.tableTime.tableTimeId), 404, "not-found", "table time as a tab", undefined, "tabId");
      assert.equal((await env.admin("select label from venue.sessions where id = $1::uuid", [theirs.tab.tabId]))[0].label, "Theirs");
    },
  ],
  [
    "the price is copied when table time starts: a rate changed later re-prices nothing that started",
    async (env) => {
      const s = await ok(start(env, STAFF, { tableId: T1, rateId: R_STD }), "start");
      assert.deepEqual([s.tableTime.hourlyCents, s.tableTime.peakHourlyCents, s.tableTime.currency], [1200, 1800, "CAD"]);
      assert.deepEqual([s.tableTime.timezone, s.tableTime.peakDays, s.tableTime.peakStartHour, s.tableTime.peakEndHour], ["America/Toronto", [5], 20, 2]);
      await ok(changeRate(env, MANAGER, R_STD, { hourlyCents: 9999, peakHourlyCents: 12000 }), "reprice");
      await ok(env.callVenue(OWNER, "PATCH", `/api/v1/venues/${HALL}`, { peakDays: [6], peakStartHour: 18, peakEndHour: 23 }), "new peak hours");
      const f = await ok(floor(env, STAFF), "floor");
      const running = f.tabs.flatMap((t) => t.tableTimes).find((t) => t.tableTimeId === s.tableTime.tableTimeId);
      assert.deepEqual(
        [running?.hourlyCents, running?.peakHourlyCents, running?.peakDays, running?.peakStartHour, running?.peakEndHour],
        [1200, 1800, [5], 20, 2],
        "the running one keeps its price and peak hours",
      );
      const next = await ok(start(env, STAFF, { tableId: T2, rateId: R_STD }), "a new start");
      assert.deepEqual([next.tableTime.hourlyCents, next.tableTime.peakHourlyCents, next.tableTime.peakDays], [9999, 12000, [6]]);
      // Deleting a rate isn't a POS1 route; the old path's delete keeps the price on record.
      await env.legacy(MANAGER, "delete from venue.rates where id = $1::uuid", [R_STD]);
      const kept = (await ok(readTab(env, STAFF, s.tab.tabId), "tab")).tab.tableTimes[0];
      assert.deepEqual([kept.rateId, kept.hourlyCents], [null, 1200]);
    },
  ],
  [
    "nobody sends their own price, clock, venue, opener or source: those keys are refused (400) and nothing is written",
    async (env) => {
      const before = await sessionCount(env);
      for (const extra of [
        { hourlyCents: 1 },
        { peakHourlyCents: 1 },
        { startedAt: "2026-01-01T00:00:00Z" },
        { endedAt: "2026-01-01T00:00:00Z" },
        { venueId: ELSEWHERE },
        { currency: "USD" },
        { openedBy: OWNER },
        { source: "match" },
        { eventId: "e1" },
      ]) {
        await refused(start(env, STAFF, { tableId: T1, rateId: R_STD, ...extra }), 400, "invalid", `start with ${Object.keys(extra)[0]}`);
      }
      const t = await ok(openTab(env, STAFF, "Walk-up"), "tab");
      await refused(env.call(STAFF, "POST", `${floorPath()}/tabs`, { label: "X", startedAt: "2026-01-01T00:00:00Z" }), 400, "invalid", "tab with a clock");
      await refused(env.call(STAFF, "PATCH", `${floorPath()}/tabs/${t.tab.tabId}`, { label: "X", endedAt: "2026-01-01T00:00:00Z" }), 400, "invalid", "rename with an end");
      const s = await ok(start(env, STAFF, { tableId: T1, rateId: R_STD }), "start");
      await refused(env.call(STAFF, "POST", `${floorPath()}/table-time/${s.tableTime.tableTimeId}/move`, { tableId: T2, hourlyCents: 1 }), 400, "invalid", "move with a price");
      await refused(start(env, STAFF, { rateId: R_STD }), 400, "invalid", "no table", undefined, "tableId");
      await refused(start(env, STAFF, { tableId: T2 }), 400, "invalid", "no rate", undefined, "rateId");
      await refused(start(env, STAFF, { tableId: "table-2", rateId: R_STD }), 400, "invalid", "not an id", undefined, "tableId");
      assert.equal(await sessionCount(env), before + 3, "only the tab and the one start (with its own tab) were written");
    },
  ],
  [
    "tables and rates: owners and managers add and change them; the rules 0005 and 0006 keep still hold",
    async (env) => {
      const added = await ok(addTable(env, MANAGER, { number: 7 }), "add a table");
      assert.deepEqual([added.table.number, added.table.name, added.table.size, added.table.status, added.table.tableTimeId], [7, null, "9ft", "available", null]);
      const named = await ok(addTable(env, OWNER, { number: 8, name: "  Back corner ", size: "bar_box", status: "maintenance" }), "owner adds");
      assert.deepEqual([named.table.name, named.table.size, named.table.status], ["Back corner", "bar_box", "maintenance"]);
      await refused(addTable(env, MANAGER, { number: 7 }), 409, "conflict", "same number twice", undefined, "number");
      for (const bad of [{ number: 0 }, { number: 1000 }, { number: 2.5 }, { number: 9, size: "10ft" }, { number: 9, status: "broken" }, { number: 9, name: "x".repeat(41) }, {}]) {
        await refused(addTable(env, MANAGER, bad), 400, "invalid", `table ${JSON.stringify(bad)}`);
      }
      const s = await ok(start(env, STAFF, { tableId: T1, rateId: R_STD }), "T1 running");
      await refused(
        changeTable(env, MANAGER, T1, { status: "inactive" }),
        409,
        "conflict",
        "inactive while running",
        "Table 1 has a session running. End it or move it to another table before setting the table to inactive.",
      );
      await ok(end(env, STAFF, s.tableTime.tableTimeId), "end");
      const off = await ok(changeTable(env, MANAGER, T1, { status: "inactive", name: "Front" }), "now it can");
      assert.deepEqual([off.table.status, off.table.name, off.table.number], ["inactive", "Front", 1], "fields left out keep their values");
      await refused(changeTable(env, MANAGER, T_ELSE, { name: "Mine" }), 404, "not-found", "another venue's table", undefined, "tableId");
      await refused(changeTable(env, MANAGER, T2, { number: 5 }), 409, "conflict", "a number already used", undefined, "number");

      const rate = await ok(addRate(env, MANAGER, { label: " Late night ", hourlyCents: 1500, peakHourlyCents: 2000 }), "add a rate");
      assert.deepEqual(
        [rate.rate.label, rate.rate.hourlyCents, rate.rate.peakHourlyCents, rate.rate.currency, rate.rate.active],
        ["Late night", 1500, 2000, "CAD", true],
        "the venue's currency, on by default",
      );
      for (const bad of [{ label: "", hourlyCents: 1 }, { label: "X", hourlyCents: -1 }, { label: "X", hourlyCents: 1.5 }, { label: "X" }, { label: "X", hourlyCents: 1, currency: "CAD" }, { label: "x".repeat(41), hourlyCents: 1 }]) {
        await refused(addRate(env, MANAGER, bad), 400, "invalid", `rate ${JSON.stringify(bad)}`);
      }
      const offRate = await ok(changeRate(env, OWNER, rate.rate.rateId, { active: false }), "turn off");
      assert.deepEqual([offRate.rate.active, offRate.rate.hourlyCents], [false, 1500]);
      await refused(changeRate(env, MANAGER, R_ELSE, { active: false }), 404, "not-found", "another venue's rate (none there yet)", undefined, "rateId");
      const f = await ok(floor(env, STAFF), "floor");
      assert.deepEqual(
        f.rates.map((r) => r.label),
        ["Late night", "Standard", "Old", "Daytime"],
        "by sort order (Late night and Standard are both 0), then label; turned-off rates listed",
      );
      assert.deepEqual(f.tables.map((t) => t.number), [1, 2, 3, 4, 5, 6, 7, 8], "by number");
    },
  ],
  [
    "roles: staff run the floor but get 403 on tables and rates; anyone not on the staff gets the same 404 as for no venue at all",
    async (env) => {
      await refused(addTable(env, STAFF, { number: 9 }), 403, "forbidden", "staff add a table", MANAGERS_ONLY);
      await refused(changeTable(env, STAFF, T1, { name: "X" }), 403, "forbidden", "staff change a table", MANAGERS_ONLY);
      await refused(addRate(env, STAFF, { label: "X", hourlyCents: 1 }), 403, "forbidden", "staff add a rate", MANAGERS_ONLY);
      await refused(changeRate(env, STAFF, R_STD, { hourlyCents: 1 }), 403, "forbidden", "staff change a rate", MANAGERS_ONLY);
      // 403 comes before the row check: a staff member learns nothing about table ids either.
      await refused(changeTable(env, STAFF, MISSING, { name: "X" }), 403, "forbidden", "staff, missing table");
      const s = await ok(start(env, STAFF, { tableId: T1, rateId: R_STD }), "staff start");
      await ok(move(env, STAFF, s.tableTime.tableTimeId, { tableId: T2 }), "staff move");
      const t = await ok(openTab(env, STAFF, "Walk-up"), "staff tab");
      await ok(renameTab(env, STAFF, t.tab.tabId, "Renamed"), "staff rename");
      await ok(floor(env, STAFF), "staff floor");

      const shapes: Sent<unknown>[] = [];
      for (const [user, venue] of [
        [OUTSIDER, HALL],
        [OTHER_OWNER, HALL],
        [STAFF, ELSEWHERE],
        [STAFF, NO_VENUE],
        [STAFF, "not-a-uuid"],
      ] as const) {
        const asks: (() => Promise<Sent<unknown>>)[] = [
          () => floor(env, user, venue),
          () => start(env, user, { tableId: T5, rateId: R_STD }, venue),
          () => openTab(env, user, "X", venue),
          () => readTab(env, user, t.tab.tabId, venue),
          () => end(env, user, s.tableTime.tableTimeId, venue),
          () => addTable(env, user, { number: 9 }, venue),
          () => changeRate(env, user, R_STD, { hourlyCents: 1 }, venue),
        ];
        for (const ask of asks) shapes.push(await refused(ask(), 404, "not-found", `${user} at ${venue}`, NO_SUCH_VENUE));
      }
      for (const s2 of shapes) assert.deepEqual(s2.error?.fields, [], "no field: nothing says which part was missing");
      assert.equal(await openOn(env, T5), 0, "nobody outside started anything");
    },
  ],
];
