// Migration 0232 (device access) on PGlite, as runout_server and as the public roles: linking
// a thing to an account, a device key standing for the thing's own key only where it was given,
// recovery's device limit and fresh keys, removal, the cascades, the key-change trigger, and the
// two functions the apps call directly (require_director, delete_event) taking device keys.
// The routes over these functions are in packages/api/tests/access-routes.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, pgliteMembershipsStore, pgliteRankingsStore, pgliteStore } from "../src/local.ts";

const THIS_FILE = readFileSync(new URL("../supabase/migrations/0232_device_access.sql", import.meta.url), "utf8");

const ANN = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";
const NOBODY = "00000000-0000-4000-8000-0000000000c3"; // signed in, no Runout account
const LEAGUE = "10000000-0000-4000-8000-000000000001";
const OTHER_LEAGUE = "10000000-0000-4000-8000-000000000002";
const SEASON = "20000000-0000-4000-8000-000000000001";
const DIVISION = "30000000-0000-4000-8000-000000000001";
const TEAM = "40000000-0000-4000-8000-000000000001";
const EVENT_KEY = "event-key-0123456789abcdef-ann";
const OPERATOR_KEY = "operator-key-0123456789abcdef";
const CAPTAIN_CODE = "captain-code-0123456789abcdef";

const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const freshKey = () => `rk1_${randomBytes(32).toString("base64url")}`;

async function database(): Promise<PGlite> {
  const db = await freshDatabase();
  await db.exec(`
    insert into auth.users (id) values ('${ANN}'), ('${BOB}'), ('${NOBODY}');
    insert into public.accounts (user_id, display_name) values ('${ANN}', 'Ann'), ('${BOB}', 'Bob');
    insert into public.tournaments (id, state) values ('ev1abc', '{"id":"ev1abc","name":"Friday 9-ball","date":"2026-12-26"}'),
      ('ev2abc', '{"id":"ev2abc","name":"Team night","kind":"team"}'), ('ev3abc', '{"id":"ev3abc","name":"Other"}');
    insert into public.tournament_keys (id, key_hash) values ('ev1abc', '${sha(EVENT_KEY)}'), ('ev2abc', '${sha(EVENT_KEY + "2")}'), ('ev3abc', '${sha(EVENT_KEY + "3")}');
    insert into league.leagues (id, name) values ('${LEAGUE}', 'Tuesday league'), ('${OTHER_LEAGUE}', 'Other league');
    insert into league.operator_keys (league_id, key_hash) values ('${LEAGUE}', '${sha(OPERATOR_KEY)}'), ('${OTHER_LEAGUE}', '${sha(OPERATOR_KEY + "x")}');
    insert into league.seasons (id, league_id, name, game_type, starts_on, weekday, games_per_match) values ('${SEASON}', '${LEAGUE}', 'Winter', '8-ball', '2027-01-05', 2, 9);
    insert into league.divisions (id, season_id, name) values ('${DIVISION}', '${SEASON}', 'A');
    insert into league.teams (id, season_id, division_id, name, captain_code_hash, join_code_hash) values
      ('${TEAM}', '${SEASON}', '${DIVISION}', 'Cue Balls', '${sha(CAPTAIN_CODE)}', '${sha("join-code")}');
  `);
  return db;
}

/** A call as the server's login, like the deployed server makes it. */
async function asServer<T>(db: PGlite, sql: string, params: unknown[]): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query("set local role runout_server");
    const { rows } = await tx.query<{ r: T }>(sql, params);
    return rows[0].r;
  });
}

const claim = (db: PGlite, user: string, kind: string, id: string, hash: string) =>
  asServer<string>(db, "select public.server_access_claim($1, $2, $3, $4) as r", [user, kind, id, hash]);
const resolve = (db: PGlite, hash: string, event: string | null, league: string | null) =>
  asServer<string | null>(db, "select public.server_access_resolve($1, $2, $3::uuid) as r", [hash, event, league]);

async function recover(db: PGlite, user: string, device: string | null, n = 5) {
  const keys = Array.from({ length: n }, freshKey);
  const r = await asServer<{ status: string; deviceId?: string; things?: { slot: number; kind: string; id: string; name: string; eventKind?: string; leagueId?: string; seasonId?: string }[] }>(
    db,
    "select public.server_access_recover($1, $2::uuid, 'phone', $3::text[]) as r",
    [user, device, keys.map(sha)],
  );
  const keyOf = (kind: string, id: string) => {
    const t = r.things?.find((x) => x.kind === kind && x.id === id);
    return t ? keys[t.slot - 1] : null;
  };
  return { ...r, keys, keyOf };
}

test("0232 claim: the first account with the right key owns it; a wrong key and a missing thing answer the same", async () => {
  const db = await database();
  assert.equal(await claim(db, ANN, "event", "ev1abc", sha("not the key at all")), "wrong-key");
  assert.equal(await claim(db, ANN, "event", "nosuch1", sha(EVENT_KEY)), "wrong-key", "no such event reads like a wrong key");
  assert.equal(await claim(db, ANN, "league", "not-a-uuid", sha(OPERATOR_KEY)), "wrong-key");
  assert.equal(await claim(db, ANN, "planet", "ev1abc", sha(EVENT_KEY)), "wrong-key");
  assert.equal(await claim(db, NOBODY, "event", "ev1abc", sha(EVENT_KEY)), "no-account");
  assert.equal(await claim(db, ANN, "event", "ev1abc", sha(EVENT_KEY)), "claimed");
  assert.equal(await claim(db, ANN, "event", "ev1abc", sha(EVENT_KEY)), "already");
  assert.equal(await claim(db, BOB, "event", "ev1abc", sha(EVENT_KEY)), "taken", "a co-director with the link can't take it over");
  assert.equal(await claim(db, ANN, "league", LEAGUE, sha(OPERATOR_KEY)), "claimed");
  assert.equal(await claim(db, ANN, "team", TEAM, sha(CAPTAIN_CODE)), "claimed");
  assert.equal(await claim(db, BOB, "team", TEAM, sha(OPERATOR_KEY)), "wrong-key", "the operator key is not a captain code");
  const audit = await db.query<{ action: string; detail: Record<string, unknown> }>("select action, detail from public.audit_log where action like 'access.%' order by id");
  assert.deepEqual(audit.rows.map((r) => r.action), ["access.claimed", "access.claimed", "access.claimed"]);
  for (const r of audit.rows) assert.deepEqual(Object.keys(r.detail).sort(), ["id", "kind"], "ids only: no key, hash or name");
  await db.close();
});

test("0232 recover: each owned thing gets a fresh device key that works only where it was given", async () => {
  const db = await database();
  assert.equal((await recover(db, ANN, null)).status, "nothing", "owns nothing yet: no device is made");
  assert.equal((await db.query("select 1 from access.devices")).rows.length, 0);
  await claim(db, ANN, "event", "ev1abc", sha(EVENT_KEY));
  await claim(db, ANN, "event", "ev2abc", sha(EVENT_KEY + "2"));
  await claim(db, ANN, "league", LEAGUE, sha(OPERATOR_KEY));
  await claim(db, ANN, "team", TEAM, sha(CAPTAIN_CODE));
  const got = await recover(db, ANN, null);
  assert.equal(got.status, "ok");
  assert.equal(got.things?.length, 4);
  const team = got.things!.find((t) => t.kind === "team")!;
  assert.deepEqual([team.leagueId, team.seasonId, team.name], [LEAGUE, SEASON, "Cue Balls"]);
  assert.equal(got.things!.find((t) => t.id === "ev2abc")?.eventKind, "team");
  assert.equal(got.things!.find((t) => t.id === "ev1abc")?.eventKind, "lives");

  const eventKey = got.keyOf("event", "ev1abc")!;
  assert.equal(await resolve(db, sha(eventKey), "ev1abc", null), sha(EVENT_KEY), "stands for the event's own key");
  assert.equal(await resolve(db, sha(eventKey), "ev3abc", null), null, "not for another event");
  assert.equal(await resolve(db, sha(eventKey), null, LEAGUE), null, "not for a league");
  const leagueKey = got.keyOf("league", LEAGUE)!;
  assert.equal(await resolve(db, sha(leagueKey), null, LEAGUE), sha(OPERATOR_KEY));
  assert.equal(await resolve(db, sha(leagueKey), null, OTHER_LEAGUE), null);
  const teamKey = got.keyOf("team", TEAM)!;
  assert.equal(await resolve(db, sha(teamKey), null, LEAGUE), sha(CAPTAIN_CODE), "the captain code, in the team's own league");
  assert.equal(await resolve(db, sha(teamKey), null, OTHER_LEAGUE), null);
  assert.equal(await resolve(db, sha(EVENT_KEY), "ev1abc", null), null, "the event's own key is not a device key");
  assert.equal(await resolve(db, "not hex", "ev1abc", null), null);

  // Only hashes are stored; the audit entry has ids and counts.
  const stored = await db.query<{ key_hash: string }>("select key_hash from access.grants");
  assert.ok(stored.rows.every((r) => /^[0-9a-f]{64}$/.test(r.key_hash) && !got.keys.includes(r.key_hash)));
  const entry = await db.query<{ detail: Record<string, unknown> }>("select detail from public.audit_log where action = 'access.recovered'");
  assert.deepEqual(entry.rows[0].detail, { deviceId: got.deviceId, events: 2, leagues: 1, teams: 1 });

  // The same device again: new keys replace its old ones, no new device.
  const again = await recover(db, ANN, got.deviceId!);
  assert.equal(again.deviceId, got.deviceId);
  assert.equal(await resolve(db, sha(eventKey), "ev1abc", null), null, "the replaced key is gone");
  assert.equal(await resolve(db, sha(again.keyOf("event", "ev1abc")!), "ev1abc", null), sha(EVENT_KEY));
  // Bob naming Ann's device gets a device of his own and none of Ann's things.
  await claim(db, BOB, "event", "ev3abc", sha(EVENT_KEY + "3"));
  const bob = await recover(db, BOB, got.deviceId!);
  assert.notEqual(bob.deviceId, got.deviceId);
  assert.deepEqual(bob.things?.map((t) => t.id), ["ev3abc"]);
  assert.equal(await resolve(db, sha(again.keyOf("event", "ev1abc")!), "ev1abc", null), sha(EVENT_KEY), "Ann's device kept its keys");
  await db.close();
});

test("0232 recover: at most 10 devices per account, newest things first, bad input refused", async () => {
  const db = await database();
  await claim(db, ANN, "event", "ev1abc", sha(EVENT_KEY));
  await claim(db, ANN, "event", "ev2abc", sha(EVENT_KEY + "2"));
  const one = await recover(db, ANN, null, 1);
  assert.deepEqual(one.things?.map((t) => t.id), ["ev2abc"], "one key: the newest link");
  for (let i = 1; i < 10; i++) assert.equal((await recover(db, ANN, null)).status, "ok");
  const eleventh = await recover(db, ANN, null);
  assert.deepEqual([eleventh.status, (eleventh as unknown as { max: number }).max], ["too-many-devices", 10]);
  assert.equal((await recover(db, ANN, one.deviceId!)).status, "ok", "a device it already has may recover again");
  assert.equal((await recover(db, NOBODY, null)).status, "no-account");
  const bad = (hashes: unknown) => asServer<{ status: string }>(db, "select public.server_access_recover($1, null, 'phone', $2::text[]) as r", [ANN, hashes]);
  assert.equal((await bad(["nope"])).status, "invalid");
  assert.equal((await bad([])).status, "invalid");
  assert.equal((await asServer<{ status: string }>(db, "select public.server_access_recover($1, null, 'toaster', $2::text[]) as r", [ANN, [sha("x")]])).status, "invalid");
  await db.close();
});

test("0232 list and remove: only the caller's own devices; removing ends their keys at once", async () => {
  const db = await database();
  await claim(db, ANN, "event", "ev1abc", sha(EVENT_KEY));
  const got = await recover(db, ANN, null);
  const key = got.keyOf("event", "ev1abc")!;
  const list = await asServer<{ devices: { id: string; things: number }[]; owned: { kind: string; id: string; name: string }[] }>(db, "select public.server_access_list($1) as r", [ANN]);
  assert.deepEqual(list.devices.map((d) => [d.id, d.things]), [[got.deviceId, 1]]);
  assert.deepEqual(list.owned, [{ kind: "event", id: "ev1abc", name: "Friday 9-ball" }]);
  assert.deepEqual(await asServer(db, "select public.server_access_list($1) as r", [BOB]), { devices: [], owned: [] }, "Bob sees nothing of Ann's");
  assert.equal(await asServer(db, "select public.server_access_remove_device($1, $2) as r", [BOB, got.deviceId]), false, "not Bob's to remove");
  assert.equal(await resolve(db, sha(key), "ev1abc", null), sha(EVENT_KEY));
  assert.equal(await asServer(db, "select public.server_access_remove_device($1, $2) as r", [ANN, got.deviceId]), true);
  assert.equal(await resolve(db, sha(key), "ev1abc", null), null);
  assert.equal(await asServer(db, "select public.server_access_remove_device($1, $2) as r", [ANN, got.deviceId]), false, "already gone");
  const audit = await db.query<{ detail: unknown }>("select detail from public.audit_log where action = 'access.device_removed'");
  assert.deepEqual(audit.rows.map((r) => r.detail), [{ deviceId: got.deviceId }]);
  await db.close();
});

test("0232 the apps' direct functions: a device key runs sign-ups and deletes, but only for its own event", async () => {
  const db = await database();
  await claim(db, ANN, "event", "ev1abc", sha(EVENT_KEY));
  await claim(db, ANN, "event", "ev3abc", sha(EVENT_KEY + "3"));
  const got = await recover(db, ANN, null);
  const key1 = got.keyOf("event", "ev1abc")!;
  await db.exec("set role anon");
  await db.query("select public.set_signup($1, $2, true, 20)", ["ev1abc", key1]);
  await db.query("select public.set_signup($1, $2, true, 20)", ["ev1abc", EVENT_KEY]);
  await assert.rejects(db.query("select public.set_signup($1, $2, true, 20)", ["ev3abc", key1]), /wrong key/, "ev1abc's device key doesn't open ev3abc");
  await assert.rejects(db.query("select public.set_signup($1, $2, true, 20)", ["ev1abc", "a wrong key of some length"]), /wrong key/);
  await assert.rejects(db.query("select public.load_registrations($1, null)", ["ev1abc"]), /wrong key/, "a missing key is refused (#156)");
  await assert.rejects(db.query("select public.delete_event($1, $2)", ["ev3abc", key1]), /wrong key/);
  await assert.rejects(db.query("select public.event_key_ok($1, $2)", ["ev1abc", key1]), /permission denied/, "the public roles can't probe keys");
  const { rows } = await db.query<{ r: { status: string } }>("select public.delete_event($1, $2) as r", ["ev1abc", key1]);
  assert.equal(rows[0].r.status, "deleted");
  await db.exec("reset role");
  const left = await db.query<{ n: number }>("select count(*)::int as n from access.owners where event_id = 'ev1abc'");
  assert.equal(left.rows[0].n, 0, "the delete took the ownership and its device keys with it");
  assert.equal((await db.query("select 1 from access.grants")).rows.length, 1, "ev3abc's key stays");
  await db.close();
});

test("0232 cascades and key changes: a deleted league, team or account, or a changed key, leaves no device key", async () => {
  const db = await database();
  await claim(db, ANN, "league", LEAGUE, sha(OPERATOR_KEY));
  await claim(db, ANN, "team", TEAM, sha(CAPTAIN_CODE));
  await claim(db, ANN, "event", "ev1abc", sha(EVENT_KEY));
  const got = await recover(db, ANN, null);
  await db.query("update league.teams set captain_code_hash = $1 where id = $2", [sha("a new captain code"), TEAM]);
  assert.equal(await resolve(db, sha(got.keyOf("team", TEAM)!), null, LEAGUE), null, "a new captain code ends the old device key");
  assert.equal((await db.query("select 1 from access.owners where team_id = $1", [TEAM])).rows.length, 0);
  await db.query("update league.operator_keys set key_hash = key_hash where league_id = $1", [LEAGUE]);
  assert.equal(await resolve(db, sha(got.keyOf("league", LEAGUE)!), null, LEAGUE), sha(OPERATOR_KEY), "the same hash written again changes nothing");
  await db.query("delete from league.leagues where id = $1", [LEAGUE]);
  assert.equal((await db.query("select 1 from access.owners where league_id = $1", [LEAGUE])).rows.length, 0);
  await db.query("delete from public.accounts where user_id = $1", [ANN]);
  for (const t of ["owners", "devices", "grants"]) assert.equal((await db.query(`select 1 from access.${t}`)).rows.length, 0, `account deleted: no ${t} left`);
  await db.close();
});

test("0232 nobody but its functions reads the access tables, and it runs twice", async () => {
  const db = await database();
  for (const role of ["anon", "authenticated", "runout_server"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(db.query("select * from access.grants"), /permission denied/, role);
    await db.exec("reset role");
  }
  await db.exec("set role anon");
  await assert.rejects(db.query("select public.server_access_resolve($1, 'ev1abc', null)", [sha("x")]), /permission denied/);
  await db.exec("reset role");
  await claim(db, ANN, "event", "ev1abc", sha(EVENT_KEY));
  // 0232 again (earlier files re-run would narrow the audit list under rows 0232 allows, as for any later action).
  await db.exec(THIS_FILE);
  assert.equal(await claim(db, ANN, "event", "ev1abc", sha(EVENT_KEY)), "already", "a re-run keeps the rows");
  // The store's calls cast every parameter (the deployed connection sends text).
  const store = pgliteStore(db).access!;
  assert.equal(await store.claim(ANN, "event", "ev1abc", sha(EVENT_KEY)), "already");
  const r = await store.recover(ANN, null, "browser", [sha(freshKey())]);
  assert.equal(r.status, "ok");
  assert.equal((await store.list(ANN)).devices[0].kind, "browser");
  await db.close();
});

test("0232 widens the audit check as it stands: an action another file added first (0233's) is kept, rows and all", async () => {
  const db = await database();
  const actions = async () => {
    const { rows } = await db.query<{ d: string }>("select pg_catalog.pg_get_constraintdef(oid) as d from pg_catalog.pg_constraint where conname = 'audit_log_action_check'");
    return [...rows[0].d.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
  };
  const before = await actions();
  for (const a of ["access.claimed", "access.recovered", "access.device_removed"]) assert.ok(before.includes(a), a);
  // As if another file had landed first: its action is in the check and an entry uses it.
  await db.exec(`alter table public.audit_log drop constraint audit_log_action_check;
    alter table public.audit_log add constraint audit_log_action_check check (action in (${[...before, "other.added_first"].map((a) => `'${a}'`).join(", ")}));`);
  await db.query("select public.account_audit($1, $1, 'other.added_first', '{}'::jsonb)", [ANN]);
  await db.exec(THIS_FILE);
  assert.deepEqual(await actions(), [...before, "other.added_first"].sort(), "nothing dropped, nothing doubled");
  await db.close();
});

test("0232 the rankings and memberships transactions map a device key to the event's own key, and only there", async () => {
  const db = await database();
  await claim(db, ANN, "event", "ev1abc", sha(EVENT_KEY));
  const key = (await recover(db, ANN, null)).keyOf("event", "ev1abc")!;
  for (const [name, store] of [["rankings", pgliteRankingsStore(db)], ["memberships", pgliteMembershipsStore(db)]] as const) {
    const run = store.run as (fn: (tx: { deviceKeyHash?: (h: string, e: string) => Promise<string | null> }) => Promise<unknown>) => Promise<unknown>;
    assert.equal(await run((tx) => tx.deviceKeyHash!(sha(key), "ev1abc")), sha(EVENT_KEY), name);
    assert.equal(await run((tx) => tx.deviceKeyHash!(sha(key), "ev3abc")), null, `${name}: not another event`);
  }
  await db.close();
});

// ---- 0234: one device key for one thing -------------------------------------------------------

const ONE_FILE = readFileSync(new URL("../supabase/migrations/0234_device_access_one.sql", import.meta.url), "utf8");
const grant = (db: PGlite, user: string, device: string | null, thing: string, id: string, hash: string, kind = "phone") =>
  asServer<{ status: string; deviceId?: string; max?: number }>(db, "select public.server_access_grant($1, $2::uuid, $3, $4, $5, $6) as r", [user, device, kind, thing, id, hash]);

test("0234 grant: a key for the one new league on this device; every other key this device and others hold keeps working", async () => {
  const db = await database();
  await claim(db, ANN, "event", "ev1abc", sha(EVENT_KEY));
  await claim(db, ANN, "team", TEAM, sha(CAPTAIN_CODE));
  const phone = await recover(db, ANN, null);
  const other = await recover(db, ANN, null);
  const eventKey = phone.keyOf("event", "ev1abc")!;
  const teamKey = phone.keyOf("team", TEAM)!;
  const otherEventKey = other.keyOf("event", "ev1abc")!;
  // Ann makes a league on this phone: linked, then one key for it here.
  assert.equal(await claim(db, ANN, "league", LEAGUE, sha(OPERATOR_KEY)), "claimed");
  const leagueKey = freshKey();
  const r = await grant(db, ANN, phone.deviceId!, "league", LEAGUE, sha(leagueKey));
  assert.deepEqual(r, { status: "ok", deviceId: phone.deviceId });
  assert.equal(await resolve(db, sha(leagueKey), null, LEAGUE), sha(OPERATOR_KEY), "the new league runs with it");
  assert.equal(await resolve(db, sha(leagueKey), null, OTHER_LEAGUE), null, "and only that league");
  assert.equal(await resolve(db, sha(eventKey), "ev1abc", null), sha(EVENT_KEY), "this phone's event key still works (a director link it shared too)");
  assert.equal(await resolve(db, sha(teamKey), null, LEAGUE), sha(CAPTAIN_CODE), "this phone's captain key still works");
  assert.equal(await resolve(db, sha(otherEventKey), "ev1abc", null), sha(EVENT_KEY), "another device's keys still work");
  assert.equal((await db.query("select 1 from access.grants")).rows.length, 5, "two per device from the recoveries, plus the one");
  // Again for the same league: only that league's key on this phone is replaced.
  const again = freshKey();
  assert.equal((await grant(db, ANN, phone.deviceId!, "league", LEAGUE, sha(again))).status, "ok");
  assert.equal(await resolve(db, sha(leagueKey), null, LEAGUE), null, "the replaced league key is gone");
  assert.equal(await resolve(db, sha(again), null, LEAGUE), sha(OPERATOR_KEY));
  assert.equal(await resolve(db, sha(eventKey), "ev1abc", null), sha(EVENT_KEY), "still untouched");
  assert.equal((await db.query("select 1 from access.grants")).rows.length, 5);
  // Ids and counts only in the audit entry.
  const entry = await db.query<{ detail: Record<string, unknown> }>("select detail from public.audit_log where action = 'access.recovered' order by id desc limit 1");
  assert.deepEqual(entry.rows[0].detail, { deviceId: phone.deviceId, events: 0, leagues: 1, teams: 0 });
  await db.close();
});

test("0234 grant: only for the caller's own thing and own device; a new device counts toward 10; bad input refused", async () => {
  const db = await database();
  await claim(db, ANN, "league", LEAGUE, sha(OPERATOR_KEY));
  await claim(db, BOB, "event", "ev3abc", sha(EVENT_KEY + "3"));
  assert.equal((await grant(db, BOB, null, "league", LEAGUE, sha(freshKey()))).status, "not-owner", "Bob can't get a key for Ann's league");
  assert.equal((await grant(db, ANN, null, "league", OTHER_LEAGUE, sha(freshKey()))).status, "not-owner", "a league nobody linked");
  assert.equal((await grant(db, ANN, null, "event", "nosuch1", sha(freshKey()))).status, "not-owner");
  assert.equal((await grant(db, ANN, null, "league", "not-a-uuid", sha(freshKey()))).status, "not-owner");
  assert.equal((await grant(db, ANN, null, "event", "ev3abc", sha(freshKey()))).status, "not-owner", "Bob's event");
  assert.equal((await grant(db, NOBODY, null, "league", LEAGUE, sha(freshKey()))).status, "no-account");
  assert.equal((await grant(db, ANN, null, "league", LEAGUE, "not hex")).status, "invalid");
  assert.equal((await grant(db, ANN, null, "planet", LEAGUE, sha(freshKey()))).status, "invalid");
  assert.equal((await grant(db, ANN, null, "league", LEAGUE, sha(freshKey()), "toaster")).status, "invalid");
  assert.equal((await db.query("select 1 from access.devices")).rows.length, 0, "no device was made for any of those");
  // Bob naming Ann's device gets his own, never a key on hers.
  const ann = await grant(db, ANN, null, "league", LEAGUE, sha(freshKey()));
  const bob = await grant(db, BOB, ann.deviceId!, "event", "ev3abc", sha(freshKey()));
  assert.equal(bob.status, "ok");
  assert.notEqual(bob.deviceId, ann.deviceId);
  // Ann's 2nd to 10th devices, then the 11th is refused; her own device always works.
  for (let i = 2; i <= 10; i++) assert.equal((await grant(db, ANN, null, "league", LEAGUE, sha(freshKey()))).status, "ok");
  assert.deepEqual(await grant(db, ANN, null, "league", LEAGUE, sha(freshKey())), { status: "too-many-devices", max: 10 });
  assert.equal((await grant(db, ANN, ann.deviceId!, "league", LEAGUE, sha(freshKey()))).status, "ok");
  await db.close();
});

test("0234 only runout_server may run it, the store casts its parameters, and it runs twice", async () => {
  const db = await database();
  await claim(db, ANN, "league", LEAGUE, sha(OPERATOR_KEY));
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(db.query("select public.server_access_grant($1, null, 'phone', 'league', $2, $3)", [ANN, LEAGUE, sha("x")]), /permission denied/, role);
    await db.exec("reset role");
  }
  await db.exec(ONE_FILE);
  const store = pgliteStore(db).access!;
  const r = await store.grant(ANN, null, "browser", "league", LEAGUE, sha(freshKey()));
  assert.equal(r.status, "ok");
  assert.equal((await store.list(ANN)).devices[0].kind, "browser");
  assert.equal((await store.grant(ANN, null, "phone", "league", OTHER_LEAGUE, sha(freshKey()))).status, "not-owner");
  await db.close();
});
