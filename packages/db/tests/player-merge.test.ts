// Migration 0245 on PGlite (decision 0052): an admin finds likely duplicate
// player records, previews a merge and confirms it. Everything a merge moves,
// what stops it, the pointer left behind, and who may run or read any of it.
// The routes over these are in packages/api/tests/player-merge-routes.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { readdirSync, readFileSync } from "node:fs";
import { freshDatabase } from "../src/local.ts";

const ADMIN = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";
const CAL = "00000000-0000-4000-8000-0000000000c3";
const VENUE = "99999999-9999-4999-8999-999999999999";
// Will signed up for ev1 with his phone (WILL) and was typed in by ev2's director (WILL_T2) and ev3's (WILL_T3).
const WILL = "11111111-1111-4111-8111-111111111111";
const WILL_T2 = "22222222-2222-4222-8222-222222222222";
const WILL_T3 = "33333333-3333-4333-8333-333333333333";
// Two phones, one email: Dee signed up twice.
const DEE = "44444444-4444-4444-8444-444444444444";
const DEE_2 = "55555555-5555-4555-8555-555555555555";
const OLU = "66666666-6666-4666-8666-666666666666";
const NOTHING = "77777777-7777-4777-8777-777777777777";
const RATED_1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01";
const RATED_2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02";
const CONSENTS = JSON.stringify([
  { kind: "terms", version: "v1", granted: true },
  { kind: "privacy", version: "v1", granted: true },
  { kind: "marketing", version: "v1", granted: false },
]);

async function database() {
  const db = await freshDatabase();
  await db.query(`insert into auth.users (id) values ('${ADMIN}'), ('${BOB}'), ('${CAL}')`);
  await db.exec(`
    insert into public.tournaments (id, state) values
      ('ev1', '{"name":"Friday 9-ball","date":"2026-12-04"}'), ('ev2', '{"name":"Friday 9-ball","date":"2026-12-11"}'),
      ('ev3', '{"name":"Sunday 8-ball","date":"2026-12-13"}'), ('ev4', '{"name":"Boxing Day open","date":"2026-12-26"}');
    insert into public.players (id, name, phone, phone_key, email, created_at) values
      ('${WILL}', 'Will Park', '416 555 0101', '4165550101', 'will@example.com', '2026-12-01T10:00:00Z'),
      ('${DEE}', 'Dee Ray', '416 555 0104', '4165550104', 'dee@example.com', '2026-12-01T11:00:00Z'),
      ('${DEE_2}', 'Deanna Ray', '647 555 0199', '6475550199', null, '2026-12-05T11:00:00Z'),
      ('${OLU}', 'Olu Ade', '416 555 0106', '4165550106', null, '2026-12-01T12:00:00Z'),
      ('${NOTHING}', 'Will Park', '416 555 0107', '4165550107', null, '2026-12-01T13:00:00Z');
    insert into public.players (id, name, only_in_event, created_at) values
      ('${WILL_T2}', 'will  park', 'ev2', '2026-12-11T19:00:00Z'), ('${WILL_T3}', 'Will Park', 'ev3', '2026-12-13T19:00:00Z');
    insert into public.registrations (event_id, player_id, name, phone, email, fargo_id, status, source, entry_id, created_at) values
      ('ev1', '${WILL}', 'Will Park', '416 555 0101', 'will@example.com', 'F-1234', 'confirmed', 'signup', 'p_will', '2026-12-02T10:00:00Z'),
      ('ev1', '${OLU}', 'Olu Ade', '416 555 0106', null, null, 'confirmed', 'signup', 'p_olu', '2026-12-02T10:01:00Z'),
      ('ev2', '${WILL_T2}', 'will  park', null, null, null, 'confirmed', 'director', 'p_w', '2026-12-11T19:00:00Z'),
      ('ev2', '${OLU}', 'Olu Ade', '416 555 0106', null, null, 'confirmed', 'signup', 'p_olu', '2026-12-10T10:00:00Z'),
      ('ev3', '${WILL_T3}', 'Will Park', null, null, null, 'confirmed', 'director', 'p_w', '2026-12-13T19:00:00Z'),
      ('ev1', '${DEE}', 'Dee Ray', '416 555 0104', 'dee@example.com', null, 'confirmed', 'signup', 'p_dee', '2026-12-02T11:00:00Z'),
      ('ev2', '${DEE_2}', 'Deanna Ray', '647 555 0199', 'DEE@example.com ', null, 'confirmed', 'signup', 'p_dee', '2026-12-05T11:00:00Z');
    -- ev2: typed-in Will beat Olu, two racks.
    insert into public.matches (id, event_id, json_id, round, player_a, player_b, winner) values
      ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'ev2', 'm1', 1, '${WILL_T2}', '${OLU}', '${WILL_T2}');
    insert into public.games (match_id, number, winner, breaker) values
      ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 1, '${WILL_T2}', '${OLU}'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 2, '${OLU}', '${WILL_T2}');
    insert into venue.venues (id, name, timezone) values ('${VENUE}', 'Shy Lounge', 'America/Toronto');
    insert into public.rated_matches (id, played_at, venue_id, game_type, player_a, player_b, winner, event_id, event_match_id, corrected) values
      ('${RATED_1}', '2026-12-11T20:00:00Z', '${VENUE}', '9-ball', '${WILL_T2}', '${OLU}', '${OLU}', 'ev2', 'm1', true),
      ('${RATED_2}', '2026-12-04T20:00:00Z', '${VENUE}', '9-ball', '${OLU}', '${WILL}', '${WILL}', 'ev1', 'm9', false);
    insert into public.rating_corrections (match_id, kind, old_winner, new_winner, reason) values ('${RATED_1}', 'change-winner', '${WILL_T2}', '${OLU}', 'Sheet says Olu');
    insert into public.rating_appeals (match_id, player_id, reason) values ('${RATED_1}', '${WILL_T2}', 'I won that one');
    insert into public.rating_privacy (player_id, public) values ('${WILL}', true), ('${WILL_T2}', true), ('${DEE}', true);
  `);
  for (const [user, name] of [
    [ADMIN, "Ada Admin"],
    [BOB, "Bob"],
    [CAL, "Cal"],
  ]) {
    await server(db, "select public.server_account_create($1, $2, $3::jsonb) as r", [user, name, CONSENTS]);
  }
  await db.query("insert into public.account_roles (user_id, role) values ($1, 'admin')", [ADMIN]);
  // Bob claimed typed-in Will from ev2; Cal has both of Dee's records.
  await db.exec(`insert into public.account_players (user_id, player_id) values ('${BOB}', '${WILL_T2}'), ('${CAL}', '${DEE}'), ('${CAL}', '${DEE_2}')`);
  await db.exec(`insert into public.player_claim_codes (code_hash, event_id, player_id, expires_at) values ('${"c".repeat(64)}', 'ev3', '${WILL_T3}', now() + interval '10 minutes')`);
  return db;
}

async function asServer<T>(db: PGlite, fn: () => Promise<T>): Promise<T> {
  await db.exec("reset role; set role runout_server");
  try {
    return await fn();
  } finally {
    await db.exec("reset role");
  }
}

const one = async <T>(db: PGlite, sql: string, params: unknown[] = []) => (await db.query<{ r: T }>(sql, params)).rows[0]?.r;
const server = <T>(db: PGlite, sql: string, params: unknown[] = []) => asServer(db, () => one<T>(db, sql, params));

type Card = Record<string, unknown> & { id: string; name: string };
type Plan = { status: string; keep: Card; drop: Card; moves: Record<string, unknown>; clashes: Record<string, unknown>[]; token: string };
const duplicates = (db: PGlite, actor = ADMIN) => server<{ groups: { reason: string; records: Card[] }[] }>(db, "select public.server_admin_player_duplicates($1) as r", [actor]);
const search = (db: PGlite, q: string, actor = ADMIN) => server<Card[]>(db, "select public.server_admin_player_search($1, $2) as r", [actor, q]);
const preview = (db: PGlite, a: string, b: string, actor = ADMIN) => server<Plan>(db, "select public.server_admin_player_merge_preview($1, $2, $3) as r", [actor, a, b]);
const merge = (db: PGlite, a: string, b: string, token: string | null, actor = ADMIN) =>
  server<Record<string, unknown>>(db, "select public.server_admin_player_merge($1, $2, $3, $4) as r", [actor, a, b, token]);
const mergeNow = async (db: PGlite, a: string, b: string) => merge(db, a, b, (await preview(db, a, b)).token);
const col = async (db: PGlite, sql: string) => (await db.query<Record<string, unknown>>(sql)).rows;
const player = async (db: PGlite, id: string) => (await db.query<Record<string, unknown>>("select * from public.players where id = $1", [id])).rows[0];

/** Everything a merge could change, to show a refused one changed nothing. */
const snapshot = async (db: PGlite) =>
  JSON.stringify(
    await Promise.all(
      [
        "select * from public.players order by id",
        "select id, player_id, event_id from public.registrations order by id",
        "select * from public.matches order by id",
        "select * from public.games order by id",
        "select id, player_a, player_b, winner from public.rated_matches order by id",
        "select old_winner, new_winner from public.rating_corrections order by id",
        "select * from public.rating_appeals order by id",
        "select * from public.rating_privacy order by player_id",
        "select * from public.account_players order by player_id",
        "select * from public.player_claim_codes order by code_hash",
        "select count(*) from public.audit_log where action = 'player.merged'",
      ].map((q) => col(db, q)),
    ),
  );

/** No phone, email, Fargo ID or rating anywhere in a reply (ids dropped first, so digits in them can't match). */
function holdsNoContact(reply: unknown) {
  const text = JSON.stringify(reply, (k, v) => (/^(id|userId|eventId|token|keepId|dropId|mergedInto)$/.test(k) ? undefined : v)).replace(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
    "<id>",
  );
  for (const bit of ["555", "0101", "example.com", "F-1234", "phone", "email", "fargo", "rating\""]) {
    assert.ok(!text.toLowerCase().includes(bit.toLowerCase()), `reply holds ${bit}: ${text}`);
  }
}

test("admins only: every function refuses anyone else (42501), and the helpers are nobody's", async () => {
  const db = await database();
  const refused = (e: { code?: string }) => e.code === "42501";
  await assert.rejects(duplicates(db, BOB), refused);
  await assert.rejects(search(db, "Will", BOB), refused);
  await assert.rejects(preview(db, WILL, WILL_T2, BOB), refused);
  await assert.rejects(merge(db, WILL, WILL_T2, "x", BOB), refused);
  await assert.rejects(merge(db, WILL, WILL_T2, "x", "00000000-0000-4000-8000-000000000999"), refused, "no account at all");
  for (const role of ["anon", "authenticated", "runout_server"]) {
    for (const fn of ["public.player_now(null)", `public.admin_player_card('${WILL}', true)`, `public.admin_player_merge_plan('${WILL}', '${WILL_T2}')`]) {
      await db.exec(`set role ${role}`);
      await assert.rejects(db.query(`select ${fn}`), /permission denied/, `${role}: ${fn}`);
      await db.exec("reset role");
    }
  }
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(db.query(`select public.server_admin_player_duplicates('${ADMIN}')`), /permission denied/, role);
    await assert.rejects(db.query(`select public.server_admin_player_merge('${ADMIN}', '${WILL}', '${WILL_T2}', 'x')`), /permission denied/, role);
    await db.exec("reset role");
  }
});

test("likely duplicates: one account's records, a shared email (never answered) and the same name; records with nothing are left out; no contact detail", async () => {
  const db = await database();
  const { groups } = await duplicates(db);
  assert.deepEqual(
    groups.map((g) => [g.reason, g.records.map((r) => r.id)]),
    [
      // Cal's two records: the account group wins over the email group for the same pair.
      ["same-account", [DEE, DEE_2]],
      // Upper case and spaces don't matter; NOTHING (a Will Park with no sign-up) is left out.
      ["same-name", [WILL, WILL_T2, WILL_T3]],
    ],
  );
  const will = groups[1].records[0];
  assert.deepEqual(Object.keys(will).sort(), ["createdAt", "id", "kind", "lastEvent", "linked", "name", "signups"]);
  assert.equal(will.kind, "signed-up");
  assert.equal(groups[1].records[1].kind, "typed-in");
  assert.equal(groups[1].records[1].linked, true);
  assert.deepEqual(will.lastEvent, { eventId: "ev1", name: "Friday 9-ball", date: "2026-12-04" });
  holdsNoContact(groups);
  // Dee's two records with no account link still come up, by email.
  await db.exec(`delete from public.account_players where user_id = '${CAL}'`);
  assert.deepEqual((await duplicates(db)).groups.map((g) => [g.reason, g.records.map((r) => r.id)])[0], ["same-email", [DEE, DEE_2]]);
});

test("search: part of a name (any case, % and _ taken literally) or an id; a pointer's id finds the kept record; never a pointer", async () => {
  const db = await database();
  assert.deepEqual((await search(db, "will PARK")).map((c) => c.id), [WILL, NOTHING, WILL_T3, WILL_T2], "exact names first");
  assert.deepEqual(await search(db, "%"), []);
  assert.deepEqual(await search(db, "W"), [], "too short");
  assert.deepEqual((await search(db, WILL_T2.toUpperCase())).map((c) => c.id), [WILL_T2]);
  assert.deepEqual(await search(db, "00000000-0000-4000-8000-000000000000"), []);
  await mergeNow(db, WILL, WILL_T2);
  assert.deepEqual((await search(db, WILL_T2)).map((c) => c.id), [WILL], "the pointer's id finds the kept record");
  assert.ok(!(await search(db, "park")).some((c) => c.id === WILL_T2), "a pointer is never listed");
  assert.ok(!(await duplicates(db)).groups.some((g) => g.records.some((r) => r.id === WILL_T2)));
  holdsNoContact(await search(db, "park"));
});

test("preview: a sign-up's record is kept over a typed-in one whichever is named first; between two of a kind, the older; counts of what moves; no contact detail", async () => {
  const db = await database();
  const a = await preview(db, WILL_T2, WILL);
  assert.equal(a.status, "ok");
  assert.equal(a.keep.id, WILL);
  assert.equal(a.drop.id, WILL_T2);
  assert.equal((await preview(db, WILL, WILL_T2)).token, a.token, "same picture, same token, either order");
  assert.equal((await preview(db, WILL_T3, WILL_T2)).keep.id, WILL_T2, "both typed in: the older");
  assert.equal((await preview(db, DEE_2, DEE)).keep.id, DEE, "both signed up: the older");
  // Kept over a typed-in record even when the sign-up's record is the newer one.
  await db.query("update public.players set created_at = '2026-12-20T10:00:00Z' where id = $1", [WILL]);
  assert.equal((await preview(db, WILL_T2, WILL)).keep.id, WILL);
  await db.query("update public.players set created_at = '2026-12-01T10:00:00Z' where id = $1", [WILL]);
  assert.deepEqual(a.moves, {
    signups: 1,
    matches: 1,
    ratedMatches: 1,
    leagueTeams: 0,
    appeals: 1,
    accountLink: "moves",
    claimCodesCancelled: 0,
    publicAfter: true,
    keptLeavesEvent: false,
  });
  assert.deepEqual(a.drop.account, { userId: BOB, displayName: "Bob" });
  assert.deepEqual(a.drop.events, [{ eventId: "ev2", name: "Friday 9-ball", date: "2026-12-11", how: "director", status: "confirmed" }]);
  assert.deepEqual(a.clashes, []);
  holdsNoContact(a);
  assert.deepEqual(await preview(db, WILL, WILL), { status: "same" });
  assert.deepEqual(await preview(db, WILL, "00000000-0000-4000-8000-000000000000"), { status: "not-found" });
  // A preview changes nothing.
  const before = await snapshot(db);
  await preview(db, WILL, WILL_T2);
  assert.equal(await snapshot(db), before);
});

test("the merge moves sign-ups, matches, racks, rated matches, corrections, appeals and the account link; leaves a pointer; audits ids only", async () => {
  const db = await database();
  const plan = await preview(db, WILL, WILL_T2);
  const r = await merge(db, WILL_T2, WILL, plan.token);
  assert.deepEqual(r, {
    status: "merged",
    keepId: WILL,
    dropId: WILL_T2,
    moved: { signups: 1, matches: 1, ratedMatches: 1, leagueTeams: 0, appeals: 1, accountLink: "moves", claimCodesCancelled: 0 },
  });
  assert.deepEqual((await col(db, `select event_id from public.registrations where player_id = '${WILL}' order by event_id`)).map((x) => x.event_id), ["ev1", "ev2"]);
  assert.deepEqual(await col(db, `select player_a, player_b, winner from public.matches`), [{ player_a: WILL, player_b: OLU, winner: WILL }]);
  assert.deepEqual(await col(db, `select winner, breaker from public.games order by number`), [
    { winner: WILL, breaker: OLU },
    { winner: OLU, breaker: WILL },
  ]);
  assert.deepEqual(await col(db, `select player_a, player_b, winner from public.rated_matches where id = '${RATED_1}'`), [{ player_a: WILL, player_b: OLU, winner: OLU }]);
  assert.deepEqual(await col(db, "select old_winner, new_winner from public.rating_corrections"), [{ old_winner: WILL, new_winner: OLU }]);
  assert.deepEqual((await col(db, "select player_id from public.rating_appeals")).map((x) => x.player_id), [WILL]);
  assert.deepEqual(await col(db, `select user_id, player_id from public.account_players where user_id = '${BOB}'`), [{ user_id: BOB, player_id: WILL }]);
  assert.deepEqual(await col(db, "select player_id, public from public.rating_privacy order by player_id"), [
    { player_id: WILL, public: true },
    { player_id: DEE, public: true },
  ]);
  const pointer = await player(db, WILL_T2);
  assert.equal(pointer.merged_into, WILL);
  assert.ok(pointer.merged_at);
  assert.equal(pointer.name, "will  park", "the pointer keeps its own name (an undo needs nothing written down)");
  assert.equal(pointer.only_in_event, "ev2");
  const kept = await player(db, WILL);
  assert.ok(kept.kept_at);
  assert.equal(kept.phone_key, "4165550101");
  for (const t of ["registrations", "matches", "rated_matches", "rating_appeals", "rating_privacy", "account_players"]) {
    const left = await col(db, `select * from public.${t}`);
    assert.ok(!JSON.stringify(left).includes(WILL_T2), `${t} no longer names the pointer`);
  }
  const audit = await col(db, "select actor, subject, detail from public.audit_log where action = 'player.merged'");
  assert.equal(audit.length, 1);
  assert.equal(audit[0].actor, ADMIN);
  assert.equal(audit[0].subject, BOB, "the account whose link moved");
  const regId = (await col(db, `select id from public.registrations where event_id = 'ev2' and player_id = '${WILL}'`))[0].id;
  const appealId = (await col(db, "select id from public.rating_appeals"))[0].id;
  const gameIds = (await col(db, "select id from public.games order by id")).map((g) => g.id);
  const correctionId = (await col(db, "select id from public.rating_corrections"))[0].id;
  assert.deepEqual(audit[0].detail, {
    keepId: WILL,
    dropId: WILL_T2,
    registrations: [regId],
    ratedMatches: [RATED_1],
    appeals: [appealId],
    roster: [],
    matches: ["bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01"],
    games: gameIds,
    corrections: [correctionId],
    repointed: [],
    claimCodesCancelled: 0,
    accountLink: "moves",
    droppedLinkAt: null,
    publicBefore: { keep: true, drop: true },
    keptBefore: { onlyInEvent: null, keptAt: null },
  });
  holdsNoContact(audit[0].detail);
});

test("a retry after a lost answer says already and changes nothing; a pointer can't be merged again; an old token says changed", async () => {
  const db = await database();
  const token = (await preview(db, WILL, WILL_T2)).token;
  await merge(db, WILL, WILL_T2, token);
  const after = await snapshot(db);
  assert.deepEqual(await merge(db, WILL, WILL_T2, token), { status: "already", keepId: WILL, dropId: WILL_T2 });
  assert.deepEqual(await merge(db, WILL_T2, WILL, "anything"), { status: "already", keepId: WILL, dropId: WILL_T2 });
  assert.deepEqual(await merge(db, WILL_T2, WILL_T3, "anything"), { status: "merged-away", mergedInto: WILL });
  assert.equal(await snapshot(db), after);
  // Something changed between the preview and the yes: a new sign-up for the record to merge away.
  const old = (await preview(db, WILL, WILL_T3)).token;
  await db.exec(`insert into public.registrations (event_id, player_id, name, status, source, entry_id) values ('ev4', '${WILL_T3}', 'Will Park', 'confirmed', 'director', 'p_x')`);
  const changed = await snapshot(db);
  assert.deepEqual(await merge(db, WILL, WILL_T3, old), { status: "changed" });
  assert.deepEqual(await merge(db, WILL, WILL_T3, null), { status: "changed" });
  assert.equal(await snapshot(db), changed);
  assert.equal((await mergeNow(db, WILL, WILL_T3)).status, "merged");
});

test("clashes stop the merge and change nothing: one event, a rated match against each other, two accounts, one league season", async () => {
  const db = await database();
  // Olu and Will both played in ev1 and met in a rated match.
  let plan = await preview(db, WILL, OLU);
  assert.deepEqual(plan.clashes, [
    { kind: "same-event", eventId: "ev1", name: "Friday 9-ball", date: "2026-12-04" },
    { kind: "played-each-other", count: 1 },
  ]);
  const before = await snapshot(db);
  assert.deepEqual(await merge(db, WILL, OLU, plan.token), { status: "clash", clashes: plan.clashes });
  assert.equal(await snapshot(db), before);
  // Two accounts: Bob's typed-in Will and Cal's Dee.
  plan = await preview(db, DEE, WILL_T2);
  assert.deepEqual(plan.clashes, [{ kind: "two-accounts" }]);
  assert.equal(plan.moves.accountLink, "clash");
  assert.equal((await merge(db, DEE, WILL_T2, plan.token)).status, "clash");
  // One league season: both on teams in Winter.
  const league = await one<string>(db, "insert into league.leagues (name) values ('Tuesday 8-ball') returning id as r");
  const season = await one<string>(db, "insert into league.seasons (league_id, name, game_type, starts_on, weekday, games_per_match) values ($1, 'Winter', '8-ball', '2027-01-12', 2, 9) returning id as r", [league]);
  const division = await one<string>(db, "insert into league.divisions (season_id, name) values ($1, 'A') returning id as r", [season]);
  const team = (name: string, n: number) =>
    one<string>(db, "insert into league.teams (season_id, division_id, name, captain_code_hash, join_code_hash) values ($1, $2, $3, $4, $5) returning id as r", [season, division, name, "a".repeat(64), String(n).repeat(64)]);
  const t1 = await team("Break Room", 1);
  const t2 = await team("Rack Pack", 2);
  await db.query("insert into league.roster (team_id, season_id, player_id, display_name) values ($1, $2, $3, 'Will'), ($4, $2, $5, 'Will P')", [t1, season, WILL, t2, WILL_T3]);
  plan = await preview(db, WILL, WILL_T3);
  assert.deepEqual(plan.clashes, [{ kind: "same-season", league: "Tuesday 8-ball", season: "Winter" }]);
  // Once one of them has left the team, the roster row moves.
  await db.query("update league.roster set left_at = now() where player_id = $1", [WILL_T3]);
  plan = await preview(db, WILL, WILL_T3);
  assert.deepEqual(plan.clashes, []);
  assert.equal(plan.moves.leagueTeams, 1);
  assert.equal((await merge(db, WILL, WILL_T3, plan.token)).status, "merged");
  assert.equal((await col(db, `select count(*)::int as n from league.roster where player_id = '${WILL}'`))[0].n, 2);
});

test("account links: the same account keeps one link; leaderboards stay public only if both said yes; claim codes for both go", async () => {
  const db = await database();
  const plan = await preview(db, DEE, DEE_2);
  assert.equal(plan.moves.accountLink, "same-account");
  assert.equal(plan.moves.publicAfter, false, "Deanna never chose, so the kept record is hidden");
  await merge(db, DEE, DEE_2, plan.token);
  assert.deepEqual(await col(db, `select player_id from public.account_players where user_id = '${CAL}'`), [{ player_id: DEE }]);
  assert.deepEqual(await col(db, `select public from public.rating_privacy where player_id = '${DEE}'`), [{ public: false }]);
  // A live claim code for either record is cancelled.
  const codes = await preview(db, WILL_T2, WILL_T3);
  assert.equal(codes.moves.claimCodesCancelled, 1);
  assert.equal((await merge(db, WILL_T2, WILL_T3, codes.token)).status, "merged");
  assert.deepEqual(await col(db, "select * from public.player_claim_codes"), []);
});

test("two typed-in records: the kept one no longer belongs to one event, keeps its name, and outlives its first event; the pointer goes with its own", async () => {
  const db = await database();
  const plan = await preview(db, WILL_T2, WILL_T3);
  assert.equal(plan.moves.keptLeavesEvent, true);
  await merge(db, WILL_T2, WILL_T3, plan.token);
  const kept = await player(db, WILL_T2);
  assert.equal(kept.only_in_event, null);
  assert.ok(kept.kept_at);
  // ev3's director renames the entry on a save: the registration takes the name, the kept record keeps its own.
  await db.query("select public.write_event_rows('ev3', $1::jsonb)", [JSON.stringify({ id: "ev3", players: [{ id: "p_w", name: "Willy P" }] })]);
  assert.equal((await player(db, WILL_T2)).name, "will  park");
  assert.deepEqual(await col(db, "select name, player_id from public.registrations where event_id = 'ev3'"), [{ name: "Willy P", player_id: WILL_T2 }]);
  // A plain typed-in record still follows its director's list.
  await db.exec("insert into public.tournaments (id, state) values ('ev5', '{\"name\":\"x\"}')");
  await db.query("select public.write_event_rows('ev5', $1::jsonb)", [JSON.stringify({ id: "ev5", players: [{ id: "p_z", name: "Zed" }] })]);
  await db.query("select public.write_event_rows('ev5', $1::jsonb)", [JSON.stringify({ id: "ev5", players: [{ id: "p_z", name: "Zed Two" }] })]);
  assert.deepEqual(await col(db, "select p.name from public.players p join public.registrations r on r.player_id = p.id where r.event_id = 'ev5'"), [{ name: "Zed Two" }]);
  // Deleting ev2 (the kept record's first event) leaves it and its ev3 sign-up; deleting ev3 takes the pointer with it.
  await db.exec("delete from public.matches where event_id = 'ev2'; delete from public.tournaments where id = 'ev2'");
  assert.ok(await player(db, WILL_T2));
  await db.exec("delete from public.tournaments where id = 'ev3'");
  assert.equal(await player(db, WILL_T3), undefined);
  assert.ok(await player(db, WILL_T2));
});

test("the pointer: a new sign-up with the old phone, a stale write and a chain all land on the kept record", async () => {
  const db = await database();
  await mergeNow(db, DEE, DEE_2);
  // Deanna's phone signs up for ev4 through the public sign-up.
  await db.exec(`insert into public.tournaments (id, state) values ('signup4', '{"name":"Open sign-up","status":"setup"}'); insert into public.signup_settings (event_id, open) values ('signup4', true)`);
  await db.exec("set role anon");
  const r = (await db.query<{ r: Record<string, unknown> }>("select public.register_player('signup4', 'Deanna Ray', '647 555 0199') as r")).rows[0].r;
  await db.exec("reset role");
  assert.equal(r.status, "confirmed", JSON.stringify(r));
  assert.deepEqual(await col(db, "select player_id from public.registrations where event_id = 'signup4'"), [{ player_id: DEE }]);
  // Anything else still aimed at the pointer.
  await db.query("insert into public.rating_privacy (player_id, public) values ($1, true) on conflict (player_id) do update set public = excluded.public", [DEE_2]);
  assert.deepEqual(await col(db, "select player_id, public from public.rating_privacy where player_id in ($$" + DEE + "$$, $$" + DEE_2 + "$$)"), [{ player_id: DEE, public: true }]);
  await db.query("insert into public.rated_matches (played_at, venue_id, game_type, player_a, player_b, winner) values (now(), $1, '8-ball', $2, $3, $2)", [VENUE, DEE_2, OLU]);
  assert.deepEqual(await col(db, `select player_a, winner from public.rated_matches where player_b = '${OLU}' and player_a <> '${WILL_T2}'`), [{ player_a: DEE, winner: DEE }]);
  // Dee is then merged into Will (older): Deanna's pointer now points at Will in one step.
  await db.exec(`delete from public.registrations where event_id = 'ev1' and player_id = '${DEE}'`);
  assert.equal((await mergeNow(db, DEE, WILL)).status, "merged");
  assert.equal((await player(db, DEE_2)).merged_into, WILL);
  assert.equal((await player(db, DEE)).merged_into, WILL);
  assert.equal((await player(db, DEE)).email, "dee@example.com", "a pointer keeps its own email, as it keeps its phone");
  assert.equal((await player(db, DEE)).phone_key, "4165550104", "but keeps its phone, so a sign-up with it still finds the person");
  assert.deepEqual(await col(db, `select player_id from public.account_players where user_id = '${CAL}'`), [{ player_id: WILL }]);
});

// ---------------------------------------------------------------------------
// Undoing a merge by hand, from its audit entry alone (decision 0052)
// ---------------------------------------------------------------------------

/** The decision record's undo block, exactly as an engineer would run it. */
const UNDO = (() => {
  const doc = readFileSync(new URL("../../../docs/decisions/0052-merge-duplicate-players.md", import.meta.url), "utf8");
  const block = /```sql\n(do \$undo\$[\s\S]*?\$undo\$;)\n```/.exec(doc);
  assert.ok(block, "0052 holds the undo block");
  return block[1];
})();

/** Everything a merge changes, as an undo must put it back (when a leaderboard choice was made is not kept). */
const undoSnapshot = async (db: PGlite) =>
  JSON.stringify(
    await Promise.all(
      [
        "select * from public.players order by id",
        "select id, player_id, event_id, name, phone, email from public.registrations order by id",
        "select * from public.matches order by id",
        "select * from public.games order by id",
        "select id, player_a, player_b, winner from public.rated_matches order by id",
        "select id, old_winner, new_winner from public.rating_corrections order by id",
        "select * from public.rating_appeals order by id",
        "select player_id, public from public.rating_privacy order by player_id",
        "select * from public.account_players order by player_id",
        "select id, player_id, team_id from league.roster order by id",
      ].map((q) => col(db, q)),
    ),
  );

async function undoLast(db: PGlite) {
  const id = (await col(db, "select max(id)::text as id from public.audit_log where action = 'player.merged'"))[0].id as string;
  await db.exec(UNDO.replaceAll("AUDIT_ID", id));
}

test("hand undo: the decision record's block puts back every row, the account link, both leaderboard choices and the kept record's event, from the audit entry alone", async () => {
  // A typed-in record into a signed-up one: sign-up, match, racks, rated match, correction, appeal, a moved account link.
  let db = await database();
  let before = await undoSnapshot(db);
  await mergeNow(db, WILL, WILL_T2);
  assert.notEqual(await undoSnapshot(db), before);
  await undoLast(db);
  assert.equal(await undoSnapshot(db), before);
  assert.equal((await preview(db, WILL, WILL_T2)).status, "ok", "the two can be looked at again");

  // Two signed-up records of one account: the dropped link comes back with its own time; Dee said yes, Deanna never chose.
  db = await database();
  before = await undoSnapshot(db);
  await mergeNow(db, DEE, DEE_2);
  const detail = (await col(db, "select detail from public.audit_log where action = 'player.merged'"))[0].detail as Record<string, unknown>;
  assert.equal(detail.accountLink, "same-account");
  assert.ok(detail.droppedLinkAt);
  assert.deepEqual(detail.publicBefore, { keep: true, drop: null });
  holdsNoContact({ ...detail, droppedLinkAt: null });
  await undoLast(db);
  assert.equal(await undoSnapshot(db), before, "Deanna again has no leaderboard choice and her own link");

  // Two typed-in records: the kept one belongs to its event again, and goes with it.
  db = await database();
  before = await undoSnapshot(db);
  await mergeNow(db, WILL_T2, WILL_T3);
  assert.deepEqual(((await col(db, "select detail from public.audit_log where action = 'player.merged'"))[0].detail as Record<string, unknown>).keptBefore, {
    onlyInEvent: "ev2",
    keptAt: null,
  });
  await undoLast(db);
  assert.equal(await undoSnapshot(db), before);

  // A chain: Deanna into Dee, then Dee into Will. Undoing the second points Deanna back at Dee.
  db = await database();
  await mergeNow(db, DEE, DEE_2);
  await db.exec(`delete from public.registrations where event_id = 'ev1' and player_id = '${DEE}'`);
  before = await undoSnapshot(db);
  await mergeNow(db, DEE, WILL);
  assert.deepEqual(((await col(db, "select detail from public.audit_log where action = 'player.merged' order by id desc limit 1"))[0].detail as Record<string, unknown>).repointed, [DEE_2]);
  await undoLast(db);
  assert.equal(await undoSnapshot(db), before);
  assert.equal((await player(db, DEE_2)).merged_into, DEE);
});

test("after a merge, a director's phone correction can't give another sign-up the person's other phone, and a re-added sign-up's record follows the pointer", async () => {
  const db = await database();
  await mergeNow(db, DEE, DEE_2);
  // ev1 has Dee's own sign-up (her first phone) and Olu's. Deanna's phone is Dee now.
  const olu = (await col(db, `select id from public.registrations where event_id = 'ev1' and player_id = '${OLU}'`))[0].id as string;
  await assert.rejects(
    server(db, "select public.server_signup_edit('ev1', $1, 'Olu Ade', '647 555 0199', null) as r", [olu]),
    /another sign-up for this event already has that phone/,
  );
  assert.equal((await server<{ found: boolean }>(db, "select public.server_signup_edit('ev1', $1, 'Olu Ade', '416 555 0108', null) as r", [olu])).found, true, "another phone is fine");
  // 0010's relink: a sign-up whose record went missing is found again by its phone; Deanna's phone finds Dee.
  await db.exec(`insert into public.registrations (event_id, player_id, name, phone, status, source) values ('ev4', '00000000-0000-4000-8000-00000000dead', 'Deanna Ray', '647 555 0199', 'confirmed', 'signup')`);
  assert.deepEqual(await col(db, "select player_id from public.registrations where event_id = 'ev4'"), [{ player_id: DEE }]);
});

test("0245's copies of register_player, sign_up, relink_signup_player and server_signup_edit are the latest ones but for the marked lines", () => {
  const read = (file: string) => readFileSync(new URL(`../supabase/migrations/${file}`, import.meta.url), "utf8");
  const fn = (text: string, name: string) => {
    const start = text.indexOf(`create or replace function public.${name}(`);
    assert.ok(start >= 0, name);
    return text.slice(start, text.indexOf("\n$$;", start) + 4);
  };
  const ours = read("0245_player_merge.sql");
  // The three legacy functions are pinned to an empty search_path (every name in them is already in full).
  const PIN: [string, string] = ["set search_path = public\n", "set search_path = ''\n"];
  const cases: [string, string, [string, string][]][] = [
    ["0010_event_lifecycle.sql", "register_player", [PIN, [
      "    select id into v_player from public.players where phone_key = public.phone_key(v_phone);",
      "    -- 0245: a merged-away record's phone stands for the record it was merged into; waits for a merge in progress.\n    select coalesce(merged_into, id) into v_player from public.players where phone_key = public.phone_key(v_phone) for key share;",
    ]]],
    ["0010_event_lifecycle.sql", "relink_signup_player", [PIN, [
      "    select id into v_player from public.players where phone_key = public.phone_key(new.phone);",
      "    -- 0245: a merged-away record's phone stands for the record it was merged into.\n    select coalesce(merged_into, id) into v_player from public.players where phone_key = public.phone_key(new.phone);",
    ]]],
    ["0011_signup_codes.sql", "sign_up", [PIN, [
      "  select r.id into v_registration\n    from public.registrations r\n    join public.players p on p.id = r.player_id\n   where r.event_id = p_event_id and r.source = 'signup' and p.phone_key = public.phone_key(p_phone);",
      "  -- 0245: through the record the phone stands for now (the kept one, for a merged-away record's phone).\n  select r.id into v_registration\n    from public.registrations r\n   where r.event_id = p_event_id and r.source = 'signup'\n     and r.player_id = (select coalesce(p.merged_into, p.id) from public.players p where p.phone_key = public.phone_key(p_phone));",
    ]]],
    ["0230_signup_corrections.sql", "server_signup_edit", [[
      "            and (public.phone_key(r.phone) = v_new_key or p.phone_key = v_new_key)",
      "            -- 0245: or the record the new phone stands for now (the kept one, for a merged-away record's phone).\n            and (public.phone_key(r.phone) = v_new_key\n                 or p.id = (select coalesce(q.merged_into, q.id) from public.players q where q.phone_key = v_new_key))",
    ]]],
  ];
  for (const [file, name, changes] of cases) {
    let expected = fn(read(file), name);
    for (const [from, to] of changes) {
      assert.equal(expected.split(from).length, 2, `${name}: the line 0245 changes is in ${file}`);
      expected = expected.replace(from, to);
    }
    assert.equal(fn(ours, name), expected, `${name} in 0245 is ${file}'s but for the marked lines`);
  }
  // No later file redefines them after 0245's copy was taken.
  const later = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((f) => f.slice(0, 4) > "0245");
  for (const f of later) for (const [, name] of cases) assert.ok(!read(f).includes(`function public.${name}(`), `${f} redefines ${name}: copy it into 0245's pattern`);
});
