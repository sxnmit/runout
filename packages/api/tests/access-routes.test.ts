// Getting a director's, league operator's or captain's powers back on a new device
// (docs/decisions/0041-get-my-events-back.md), through the routes: /api/v1/access with the
// events (handle) and league (handleLeague) routes, on one PGlite database built from the real
// migrations, as runout_server, with tokens signed the way Supabase signs them. The journeys:
// make and link, lose the phone, sign in on a new one, get everything back, remove the old one.
// Then the privacy checks: another account gets nothing and learns nothing about what exists.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { createTournament } from "@runout/domain/engine";
import { isDeviceKey } from "@runout/domain/access";
import { freshDatabase, pgliteConnection, pgliteStore } from "@runout/db/local";
import { leagueStoreOver } from "@runout/db/league";
import { StoreUnavailable, type Store } from "@runout/db/server";
import { handle, handleAccess, handleLeague, isAccessPath, type AccessDeps, type AccessRequestLog, type Deps, type LeagueDeps } from "../src/server/index.ts";
import type { ApiError } from "../src/contract.ts";
import type { AccessReply, RecoverReply } from "../src/access-contract.ts";

const LIMITS = { secret: "test-only limits secret, 32 chars or more" };
const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const ANN = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";
const CAL = "00000000-0000-4000-8000-0000000000c3"; // signed in, no Runout account yet
const KEY = "ann-director-key-0123456789";
const BOB_KEY = "bob-director-key-0123456789";
const START = Date.UTC(2027, 0, 5, 18);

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

type Sent<T = unknown> = { status: number; headers: Headers; text: string; body: { data: T; error?: ApiError } };

async function setup(opts: { store?: (pg: PGlite) => Store } = {}) {
  const pg = await freshDatabase();
  await pg.exec(`
    insert into auth.users (id) values ('${ANN}'), ('${BOB}'), ('${CAL}');
    insert into public.accounts (user_id, display_name) values ('${ANN}', 'Ann'), ('${BOB}', 'Bob');
  `);
  const clock = START;
  const store = opts.store ? opts.store(pg) : pgliteStore(pg);
  const accessLogs: AccessRequestLog[] = [];
  const logs: unknown[] = [];
  const access: AccessDeps = { store, limits: LIMITS, auth: { issuer: ISSUER, jwks: keys.jwks, secret: null }, now: () => clock, log: (l) => accessLogs.push(l) };
  const events: Deps = { store, limits: LIMITS, now: () => clock, log: (l) => logs.push(l) };
  const leagues: LeagueDeps = { store, league: leagueStoreOver(pgliteConnection(pg)), limits: LIMITS, now: () => clock, log: (l) => logs.push(l) };
  let ip = 0;
  const send = async <T>(fn: (r: Request) => Promise<Response>, method: string, path: string, init: { body?: unknown; authorization?: string; ip?: string } = {}): Promise<Sent<T>> => {
    const headers: Record<string, string> = { "x-real-ip": init.ip ?? `198.51.100.${(++ip % 250) + 1}` };
    if (init.authorization) headers.authorization = init.authorization;
    if (init.body !== undefined) headers["content-type"] = "application/json";
    const res = await fn(new Request(`https://runout.test${path}`, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) }));
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, body: JSON.parse(text) };
  };
  const as = async <T>(user: string, method: string, path: string, body?: unknown, ip?: string) =>
    send<T>((r) => handleAccess(r, access), method, path, { body, authorization: `Bearer ${await token(user, clock)}`, ip });
  const ev = <T>(method: string, path: string, key: string, body?: unknown) => send<T>((r) => handle(r, events), method, path, { body, authorization: `Bearer ${key}` });
  const lg = <T>(method: string, path: string, key?: string, body?: unknown) => send<T>((r) => handleLeague(r, leagues), method, path, { body, authorization: key ? `Bearer ${key}` : undefined });
  /** An event made and first saved with `key`. */
  const makeEvent = async (key: string, name = "Friday 9-ball") => {
    const t = createTournament({ name, date: "2027-01-08" });
    const saved = await ev("PUT", `/api/v1/events/${t.id}`, key, { event: t, baseRev: 0 });
    assert.equal(saved.status, 200, saved.text);
    return t;
  };
  return { pg, store, as, ev, lg, makeEvent, accessLogs, logs, access };
}

/** A league with an open season and one team; the operator key and the captain code, as the creating device holds them. */
async function makeLeague(lg: Awaited<ReturnType<typeof setup>>["lg"]) {
  const made = await lg<{ league: { id: string }; operatorKey: string }>("POST", "/api/v1/leagues", undefined, { name: "Tuesday" });
  assert.equal(made.status, 201, made.text);
  const operatorKey = made.body.data.operatorKey;
  const L = `/api/v1/leagues/${made.body.data.league.id}`;
  const season = await lg<{ season: { id: string } }>("POST", `${L}/seasons`, operatorKey, { name: "Winter", startsOn: "2027-01-12", weekday: 2, rosterMin: 2, rosterMax: 3 });
  const S = `${L}/seasons/${season.body.data.season.id}`;
  const division = (await lg<{ division: { id: string } }>("POST", `${S}/divisions`, operatorKey, { name: "A" })).body.data.division.id;
  assert.equal((await lg("POST", `${S}/status`, operatorKey, { status: "open" })).status, 200);
  const team = await lg<{ team: { id: string }; captainCode: string }>("POST", `${S}/teams`, undefined, { name: "Sharks", divisionId: division, captain: { name: "Ann", phone: "4165550101" } });
  assert.equal(team.status, 201, team.text);
  return { leagueId: made.body.data.league.id, seasonId: season.body.data.season.id, teamId: team.body.data.team.id, operatorKey, captainCode: team.body.data.captainCode, L, S, T: `${S}/teams/${team.body.data.team.id}` };
}

test("routes: only /api/v1/access paths; no sign-in answers 401; no database, limits or sign-in keys answers use-legacy", async () => {
  assert.equal(isAccessPath("/api/v1/access"), true);
  assert.equal(isAccessPath("/api/v1/access/devices/x"), true);
  assert.equal(isAccessPath("/api/v1/account"), false);
  const { as, access } = await setup();
  const anon = await handleAccess(new Request("https://runout.test/api/v1/access", { headers: { authorization: "Bearer not-a-token" } }), access);
  assert.equal(anon.status, 401);
  assert.equal((await as(ANN, "GET", "/api/v1/nope")).status, 404);
  assert.equal((await as(ANN, "PUT", "/api/v1/access/claim")).status, 404);
  for (const deps of [{ ...access, store: null }, { ...access, limits: null }, { ...access, auth: null }]) {
    const r = await handleAccess(new Request("https://runout.test/api/v1/access"), deps);
    assert.equal(r.status, 503);
    assert.equal(((await r.json()) as { error: ApiError }).error.code, "use-legacy");
  }
});

test("a director's journey: make an event signed in, lose the phone, get it back on a new one, remove the old one", async () => {
  const { as, ev, makeEvent, accessLogs, logs } = await setup();
  const t = await makeEvent(KEY);
  // The phone links it right after making it.
  const linked = await as<{ status: string }>(ANN, "POST", "/api/v1/access/claim", { kind: "event", id: t.id, key: KEY });
  assert.deepEqual([linked.status, linked.body.data], [200, { status: "claimed" }]);
  assert.equal(linked.headers.get("cache-control"), "no-store");
  assert.deepEqual((await as(ANN, "POST", "/api/v1/access/claim", { kind: "event", id: t.id, key: KEY })).body.data, { status: "already" });

  // New phone: Get my events back.
  const back = await as<RecoverReply>(ANN, "POST", "/api/v1/access/recover", { device: "phone" });
  assert.equal(back.status, 200, back.text);
  assert.equal(back.headers.get("cache-control"), "no-store");
  assert.equal(back.body.data.things.length, 1);
  const thing = back.body.data.things[0];
  assert.deepEqual([thing.kind, thing.id, thing.name, thing.eventKind], ["event", t.id, "Friday 9-ball", "lives"]);
  assert.ok(isDeviceKey(thing.key), "a fresh device key, not the old one");
  assert.notEqual(thing.key, KEY);

  // The device key runs the event: load, save, sign-ups.
  const loaded = await ev<{ event: { name: string }; rev: number }>("GET", `/api/v1/events/${t.id}`, thing.key);
  assert.deepEqual([loaded.status, loaded.body.data.event.name], [200, "Friday 9-ball"]);
  const saved = await ev<{ rev: number }>("PUT", `/api/v1/events/${t.id}`, thing.key, { event: { ...t, name: "Friday 9-ball (moved)" }, baseRev: 1 });
  assert.deepEqual([saved.status, saved.body.data], [200, { rev: 2 }]);
  assert.equal((await ev("GET", `/api/v1/events/${t.id}/signups`, thing.key)).status, 200);
  assert.equal((await ev("PUT", `/api/v1/events/${t.id}/signup-settings`, thing.key, { open: true, cap: 16 })).status, 200);
  // The first phone's own key still works too.
  assert.equal((await ev("GET", `/api/v1/events/${t.id}`, KEY)).status, 200);

  // The list shows the device; removing it ends its key at once.
  const list = await as<AccessReply>(ANN, "GET", "/api/v1/access");
  assert.deepEqual(list.body.data.owned, [{ kind: "event", id: t.id, name: "Friday 9-ball (moved)" }]);
  assert.deepEqual(list.body.data.devices.map((d) => [d.id, d.kind, d.things]), [[back.body.data.deviceId, "phone", 1]]);
  assert.deepEqual((await as(ANN, "DELETE", `/api/v1/access/devices/${back.body.data.deviceId}`)).body.data, { removed: true });
  assert.equal((await ev("GET", `/api/v1/events/${t.id}`, thing.key)).status, 403);
  assert.equal((await ev("PUT", `/api/v1/events/${t.id}`, thing.key, { event: t, baseRev: 2 })).status, 403);

  // No key, device key or token in any log line.
  const logged = JSON.stringify([accessLogs, logs]);
  for (const secret of [KEY, thing.key]) assert.ok(!logged.includes(secret), "never logged");
  assert.ok(accessLogs.every((l) => Object.keys(l).sort().join() === "method,ms,requestId,route,status"));
});

test("a device key works only for the thing it was given for, never another event", async () => {
  const { as, ev, makeEvent } = await setup();
  const mine = await makeEvent(KEY, "Mine");
  const other = await makeEvent(BOB_KEY, "Bob's");
  await as(ANN, "POST", "/api/v1/access/claim", { kind: "event", id: mine.id, key: KEY });
  const back = await as<RecoverReply>(ANN, "POST", "/api/v1/access/recover", { device: "browser" });
  const key = back.body.data.things[0].key;
  for (const [method, rest, body] of [
    ["GET", "", undefined],
    ["PUT", "", { event: other, baseRev: 1 }],
    ["GET", "/signups", undefined],
    ["PUT", "/signup-settings", { open: true, cap: 8 }],
  ] as const) {
    const r = await ev(method, `/api/v1/events/${other.id}${rest}`, key, body);
    assert.equal(r.status, 403, `${method} ${rest}: ${r.text}`);
  }
  // A made-up key with the device key's shape is just a wrong key.
  assert.equal((await ev("GET", `/api/v1/events/${mine.id}`, `rk1_${"A".repeat(43)}`)).status, 403);
});

test("a league operator and a team captain get their powers back, each only in its own league", async () => {
  const { as, lg } = await setup();
  const one = await makeLeague(lg);
  const two = await makeLeague(lg);
  assert.equal((await as(ANN, "POST", "/api/v1/access/claim", { kind: "league", id: one.leagueId, key: one.operatorKey })).status, 200);
  assert.equal((await as(ANN, "POST", "/api/v1/access/claim", { kind: "team", id: one.teamId, key: one.captainCode })).status, 200);
  const back = await as<RecoverReply>(ANN, "POST", "/api/v1/access/recover", { device: "phone" });
  const league = back.body.data.things.find((t) => t.kind === "league")!;
  const team = back.body.data.things.find((t) => t.kind === "team")!;
  assert.deepEqual([team.leagueId, team.seasonId, team.name, team.leagueName], [one.leagueId, one.seasonId, "Sharks", "Tuesday"]);
  assert.equal(league.name, "Tuesday");

  const renamed = await lg<{ league: { name: string } }>("PATCH", one.L, league.key, { name: "Tuesday nights" });
  assert.deepEqual([renamed.status, renamed.body.data.league.name], [200, "Tuesday nights"]);
  assert.equal((await lg("PATCH", two.L, league.key, { name: "Taken over" })).status, 403, "not the other league");
  const asCaptain = await lg<{ as: string }>("GET", one.T, team.key);
  assert.deepEqual([asCaptain.status, asCaptain.body.data.as], [200, "captain"]);
  assert.equal((await lg("GET", two.T, team.key)).status, 403, "not another league's team");
  assert.equal((await lg("PATCH", one.L, team.key, { name: "x" })).status, 403, "a captain's device key is no operator key");
  // The operator's device key reads the team as the operator.
  assert.equal((await lg<{ as: string }>("GET", one.T, league.key)).body.data.as, "operator");
});

test("making a league on a phone (0234): the claim with a device answers this device's key for the new league alone; the phone's other keys keep working", async () => {
  const { as, ev, makeEvent, lg, pg } = await setup();
  const t = await makeEvent(KEY);
  const first = await makeLeague(lg);
  assert.equal((await as(ANN, "POST", "/api/v1/access/claim", { kind: "event", id: t.id, key: KEY })).status, 200);
  assert.equal((await as(ANN, "POST", "/api/v1/access/claim", { kind: "league", id: first.leagueId, key: first.operatorKey })).status, 200);
  const back = await as<RecoverReply>(ANN, "POST", "/api/v1/access/recover", { device: "phone" });
  const phone = back.body.data.deviceId!;
  const eventKey = back.body.data.things.find((x) => x.kind === "event")!.key;
  const firstKey = back.body.data.things.find((x) => x.kind === "league")!.key;

  // A new league made on this phone, linked with the device named.
  const made = await makeLeague(lg);
  const linked = await as<{ status: string; deviceId?: string; key?: string }>(ANN, "POST", "/api/v1/access/claim", { kind: "league", id: made.leagueId, key: made.operatorKey, device: "phone", deviceId: phone });
  assert.equal(linked.status, 200, linked.text);
  assert.equal(linked.body.data.status, "claimed");
  assert.equal(linked.body.data.deviceId, phone, "the same phone");
  const key = linked.body.data.key!;
  assert.ok(isDeviceKey(key));
  assert.equal(linked.headers.get("cache-control"), "no-store");
  assert.equal((await lg("PATCH", made.L, key, { name: "Wednesday" })).status, 200, "the new league runs with it");
  assert.equal((await lg("PATCH", first.L, key, { name: "Taken over" })).status, 403, "and only that league");
  // Nothing else on the phone changed: its event key (and so a director link it shared) and its first league's key.
  assert.equal((await ev("GET", `/api/v1/events/${t.id}`, eventKey)).status, 200);
  assert.equal((await lg("PATCH", first.L, firstKey, { name: "Tuesday still" })).status, 200);
  // Again (Try again): "already", a fresh key for that league here, the old one for it stops.
  const again = await as<{ status: string; key?: string }>(ANN, "POST", "/api/v1/access/claim", { kind: "league", id: made.leagueId, key: made.operatorKey, device: "phone", deviceId: phone });
  assert.equal(again.body.data.status, "already");
  assert.equal((await lg("PATCH", made.L, key, { name: "x" })).status, 403);
  assert.equal((await lg("PATCH", made.L, again.body.data.key!, { name: "Wednesday again" })).status, 200);
  assert.equal((await ev("GET", `/api/v1/events/${t.id}`, eventKey)).status, 200, "still");
  // Without device the claim answers no key, as before.
  const plain = await as<{ status: string; key?: string }>(ANN, "POST", "/api/v1/access/claim", { kind: "league", id: made.leagueId, key: made.operatorKey });
  assert.deepEqual(plain.body.data, { status: "already" });
  // A new phone (no device id yet) gets a device of its own.
  const fresh = await as<{ deviceId?: string; key?: string }>(ANN, "POST", "/api/v1/access/claim", { kind: "league", id: made.leagueId, key: made.operatorKey, device: "phone", deviceId: null });
  assert.notEqual(fresh.body.data.deviceId, phone);
  // Another account never gets a key: the league is taken, and Ann's device id doesn't help.
  const bob = await as<{ key?: string }>(BOB, "POST", "/api/v1/access/claim", { kind: "league", id: made.leagueId, key: made.operatorKey, device: "phone", deviceId: phone });
  assert.equal(bob.status, 409);
  assert.ok(!bob.text.includes("rk1_"));
  // A key in the answer only: the database holds hashes.
  const stored = await pg.query<{ key_hash: string }>("select key_hash from access.grants");
  assert.ok(!stored.rows.some((r) => r.key_hash.includes("rk1_")));
  // Bad device fields are refused before anything happens.
  assert.equal((await as(ANN, "POST", "/api/v1/access/claim", { kind: "league", id: made.leagueId, key: made.operatorKey, device: "toaster" })).status, 400);
  assert.equal((await as(ANN, "POST", "/api/v1/access/claim", { kind: "league", id: made.leagueId, key: made.operatorKey, device: "phone", deviceId: "nope" })).status, 400);
});

test("0234's keys share recovery's hourly count; ten devices are the most, as for a recovery", async () => {
  const { as, lg } = await setup();
  const made = await makeLeague(lg);
  const body = { kind: "league", id: made.leagueId, key: made.operatorKey, device: "phone" };
  for (let i = 1; i <= 10; i++) assert.equal((await as(ANN, "POST", "/api/v1/access/claim", body)).status, 200, `device ${i}`);
  const eleventh = await as<{ key?: string }>(ANN, "POST", "/api/v1/access/claim", body);
  assert.equal(eleventh.status, 409);
  assert.equal(eleventh.body.error?.fields[0]?.path, "deviceId");
  // 11 so far this hour; 9 more recoveries or one-thing keys, then the 21st is refused.
  for (let i = 0; i < 9; i++) await as(ANN, "POST", "/api/v1/access/recover", { device: "phone" });
  const over = await as(ANN, "POST", "/api/v1/access/claim", body);
  assert.equal(over.status, 429);
});

test("privacy: another account gets nothing and learns nothing about what exists", async () => {
  const { as, ev, makeEvent, lg } = await setup();
  const t = await makeEvent(KEY);
  await as(ANN, "POST", "/api/v1/access/claim", { kind: "event", id: t.id, key: KEY });
  const annBack = await as<RecoverReply>(ANN, "POST", "/api/v1/access/recover", { device: "phone" });
  const annDevice = annBack.body.data.deviceId!;

  // Bob owns nothing: recovering makes no device and hands out nothing.
  assert.deepEqual((await as<RecoverReply>(BOB, "POST", "/api/v1/access/recover", { device: "phone" })).body.data, { deviceId: null, things: [] });
  assert.deepEqual((await as<AccessReply>(BOB, "GET", "/api/v1/access")).body.data, { devices: [], owned: [] });
  // Naming Ann's device gets Bob nothing of hers.
  await makeEvent(BOB_KEY, "Bob's own");
  const bobEvent = (await makeEvent(BOB_KEY + "-2", "Bob's second")).id;
  await as(BOB, "POST", "/api/v1/access/claim", { kind: "event", id: bobEvent, key: BOB_KEY + "-2" });
  const bobBack = await as<RecoverReply>(BOB, "POST", "/api/v1/access/recover", { device: "phone", deviceId: annDevice });
  assert.notEqual(bobBack.body.data.deviceId, annDevice);
  assert.deepEqual(bobBack.body.data.things.map((x) => x.id), [bobEvent]);
  assert.equal((await ev("GET", `/api/v1/events/${t.id}`, annBack.body.data.things[0].key)).status, 200, "Ann's device keeps its key");

  // Removing Ann's device answers as for a device that doesn't exist.
  const theirs = await as(BOB, "DELETE", `/api/v1/access/devices/${annDevice}`);
  const nobody = await as(BOB, "DELETE", "/api/v1/access/devices/00000000-0000-4000-8000-000000000999");
  const junk = await as(BOB, "DELETE", "/api/v1/access/devices/not-a-uuid");
  for (const r of [theirs, nobody, junk]) assert.equal(r.status, 404);
  const strip = (r: Sent) => ({ ...r.body.error, requestId: "" });
  assert.deepEqual(strip(theirs), strip(nobody));
  assert.deepEqual(strip(theirs), strip(junk));

  // Linking with a wrong key, or an event or league that doesn't exist, answers the same 403.
  const wrong = await as(BOB, "POST", "/api/v1/access/claim", { kind: "event", id: t.id, key: "not-the-key-0123456789" });
  const missing = await as(BOB, "POST", "/api/v1/access/claim", { kind: "event", id: "zzzzzz99", key: "not-the-key-0123456789" });
  const noLeague = await as(BOB, "POST", "/api/v1/access/claim", { kind: "league", id: "00000000-0000-4000-8000-000000000998", key: "not-the-key-0123456789" });
  const badId = await as(BOB, "POST", "/api/v1/access/claim", { kind: "team", id: "nope", key: "not-the-key-0123456789" });
  for (const r of [wrong, missing, noLeague, badId]) assert.equal(r.status, 403, r.text);
  assert.deepEqual(strip(wrong), strip(missing));
  assert.deepEqual(strip(wrong), strip(noLeague));
  // Ann's device key in Bob's hands doesn't link it to Bob, and says only "another account".
  const viaDevice = await as(BOB, "POST", "/api/v1/access/claim", { kind: "event", id: t.id, key: annBack.body.data.things[0].key });
  assert.equal(viaDevice.status, 409);
  // A co-director with the director link keeps it, and can't take the event over.
  const coDirector = await as(BOB, "POST", "/api/v1/access/claim", { kind: "event", id: t.id, key: KEY });
  assert.deepEqual([coDirector.status, coDirector.body.error?.code], [409, "conflict"]);
  assert.equal((await ev("GET", `/api/v1/events/${t.id}`, KEY)).status, 200);
  // Nothing about Ann's event reached Bob's answers.
  for (const r of [wrong, missing, theirs, coDirector, viaDevice]) assert.ok(!r.text.includes("Friday 9-ball"), "no names");
  void lg;
});

test("limits: ten wrong keys in a minute block linking that thing for this caller; 11 devices are refused; no account yet is refused", async () => {
  const { as, makeEvent } = await setup();
  const t = await makeEvent(KEY);
  const ip = "203.0.113.9";
  const statuses: number[] = [];
  for (let i = 0; i < 11; i++) statuses.push((await as(BOB, "POST", "/api/v1/access/claim", { kind: "event", id: t.id, key: `guess-${i}-0123456789abcdef` }, ip)).status);
  assert.deepEqual(statuses, [403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 429]);
  const blocked = await as(ANN, "POST", "/api/v1/access/claim", { kind: "event", id: t.id, key: KEY }, ip);
  assert.equal(blocked.status, 429, "the block is per caller and thing, as on the event routes");
  assert.equal((await as(ANN, "POST", "/api/v1/access/claim", { kind: "event", id: t.id, key: KEY }, "203.0.113.10")).status, 200);

  for (let i = 0; i < 10; i++) assert.equal((await as(ANN, "POST", "/api/v1/access/recover", { device: "phone" })).status, 200);
  const eleventh = await as(ANN, "POST", "/api/v1/access/recover", { device: "phone" });
  assert.equal(eleventh.status, 409);
  assert.match(eleventh.body.error?.message ?? "", /10 devices/);
  assert.match((await as(CAL, "POST", "/api/v1/access/claim", { kind: "event", id: t.id, key: KEY })).body.error?.message ?? "", /Finish making your Runout account/);
  assert.equal((await as(ANN, "POST", "/api/v1/access/recover", { device: "toaster" })).status, 400);
  assert.equal((await as(ANN, "POST", "/api/v1/access/claim", { kind: "event", id: t.id, key: KEY, extra: 1 })).status, 400);
});

test("a deleted event takes its device keys with it; a database outage answers 503 with no key in the report", async () => {
  const { pg, as, ev, makeEvent } = await setup();
  const t = await makeEvent(KEY);
  await as(ANN, "POST", "/api/v1/access/claim", { kind: "event", id: t.id, key: KEY });
  const key = (await as<RecoverReply>(ANN, "POST", "/api/v1/access/recover", { device: "phone" })).body.data.things[0].key;
  // The phone deletes with its device key through delete_event, as the apps do.
  await pg.exec("set role anon");
  const { rows } = await pg.query<{ r: { status: string } }>("select public.delete_event($1, $2) as r", [t.id, key]);
  await pg.exec("reset role");
  assert.equal(rows[0].r.status, "deleted");
  assert.deepEqual((await as<AccessReply>(ANN, "GET", "/api/v1/access")).body.data.owned, []);
  assert.equal((await ev("GET", `/api/v1/events/${t.id}`, key)).status, 403);

  const { as: down, access } = await setup({
    store: (db) => {
      const real = pgliteStore(db);
      return { ...real, access: { ...real.access!, recover: async () => Promise.reject(new StoreUnavailable("57P01")) } };
    },
  });
  const reports: unknown[] = [];
  access.report = (e) => reports.push(e);
  const r = await down(ANN, "POST", "/api/v1/access/recover", { device: "phone" });
  assert.equal(r.status, 503);
  assert.deepEqual(reports.map((e) => Object.keys(e as object).sort().join()), ["code,kind,requestId,route"]);
  assert.ok(!r.text.includes(KEY));
});
