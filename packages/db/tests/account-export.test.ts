// Migrations 0231 and 0236 on PGlite: Download my data (server_account_export) answers
// the caller's own memberships, league roster rows, rated matches, appeals,
// leaderboard choice and practice data, next to 0100's account, consents,
// sign-ups and audit entries, and nothing of anyone else's: no other
// player's phone, email or private note, no captain's contact details, no
// director's correction reason, no share-link token. 0236 adds the account's
// devices and what it owns (decision 0041), never a key or a key's hash. The route adds the
// rating history (packages/api/tests/account-export.test.ts).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { HIDDEN_NAME } from "@runout/domain/rating";
import { freshDatabase } from "../src/local.ts";

const ANN = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";
const EMPTY = "00000000-0000-4000-8000-0000000000e5";

const P_ANN = "11111111-1111-4111-8111-111111111111";
const P_BOB = "22222222-2222-4222-8222-222222222222";
const P_CAL = "33333333-3333-4333-8333-333333333333";
const P_DEE = "44444444-4444-4444-8444-444444444444";
const P_ANN2 = "55555555-5555-4555-8555-555555555555";

const VENUE = "99999999-9999-4999-8999-999999999999";
const PLAN = "88888888-8888-4888-8888-888888888888";
const M_ANN = "77777777-7777-4777-8777-77777777777a";
const M_BOB = "77777777-7777-4777-8777-77777777777b";
const MATCH_BOB = "66666666-6666-4666-8666-666666666601";
const MATCH_DEE = "66666666-6666-4666-8666-666666666602";
const MATCH_OTHERS = "66666666-6666-4666-8666-666666666603";
const MATCH_SELF = "66666666-6666-4666-8666-666666666604";
const DIRECTOR = "00000000-0000-4000-8000-0000000000d4";
const HASH = "a".repeat(64);
const TOKEN = "SHARETOKEN_annsdrill_0123456789A";

const CONSENTS = JSON.stringify([
  { kind: "terms", version: "v1", granted: true },
  { kind: "privacy", version: "v1", granted: true },
  { kind: "marketing", version: "v1", granted: false },
]);

/** Things that belong to other people and must never be in Ann's file. */
const NOT_ANNS = [
  "416 555 0102", "bob@example.com", // Bob's contact details (Bob is a named opponent and teammate)
  "416 555 0103", "cal@example.com", "Cal Captain", // the captain's contact details and name
  "416 555 0104", "dee@example.com", "Dee Private", P_DEE, // a hidden opponent
  "Director's private reason", "Bob's appeal reason", "Bob's practice", "Bob's drill", "Bob Captain Row",
  M_BOB, MATCH_OTHERS, TOKEN, DIRECTOR,
];

async function database() {
  const db = await freshDatabase();
  await db.query(`insert into auth.users (id) values ('${ANN}'), ('${BOB}'), ('${EMPTY}'), ('${DIRECTOR}')`);
  await db.exec(`
    insert into public.tournaments (id, state) values ('ev1', '{"name":"Friday 9-ball"}');
    insert into public.players (id, name, phone, phone_key, email) values
      ('${P_ANN}', 'Ann Lee', '416 555 0101', '4165550101', 'ann@example.com'),
      ('${P_BOB}', 'Bob Ray', '416 555 0102', '4165550102', 'bob@example.com'),
      ('${P_CAL}', 'Cal Captain', '416 555 0103', '4165550103', 'cal@example.com'),
      ('${P_DEE}', 'Dee Private', '416 555 0104', '4165550104', 'dee@example.com'),
      ('${P_ANN2}', 'Annie Lee', '416 555 0105', '4165550105', null);
    insert into public.registrations (event_id, player_id, name, phone, status) values
      ('ev1', '${P_ANN}', 'Ann Lee', '416 555 0101', 'confirmed'),
      ('ev1', '${P_BOB}', 'Bob Ray', '416 555 0102', 'confirmed');
    insert into venue.venues (id, name, timezone) values ('${VENUE}', 'Shy Lounge', 'America/Toronto');
  `);
  for (const [user, name] of [[ANN, "Ann"], [BOB, "Bob"]]) {
    await asServer(db, () => db.query("select public.server_account_create($1, $2, $3::jsonb)", [user, name, CONSENTS]));
  }
  await db.exec(`
    insert into public.account_players (user_id, player_id, linked_at) values
      ('${ANN}', '${P_ANN}', '2026-12-01T10:00:00Z'), ('${ANN}', '${P_ANN2}', '2026-12-02T10:00:00Z'), ('${BOB}', '${P_BOB}', '2026-12-01T10:00:00Z');

    -- Memberships: Ann's (with its history) and Bob's.
    insert into public.membership_plans (id, venue_id, name, price_cents, currency, "interval", event_discount_pct)
      values ('${PLAN}', '${VENUE}', 'Monthly regular', 2500, 'CAD', 'month', 10);
    insert into public.memberships (id, plan_id, venue_id, user_id, status, price_cents, started_at, period_end, stripe_checkout_id, stripe_subscription_id) values
      ('${M_ANN}', '${PLAN}', '${VENUE}', '${ANN}', 'active', 2500, '2026-12-03T10:00:00Z', '2027-01-03T10:00:00Z', 'cs_test_ann', 'sub_test_ann'),
      ('${M_BOB}', '${PLAN}', '${VENUE}', '${BOB}', 'active', 2500, '2026-12-03T10:00:00Z', '2027-01-03T10:00:00Z', 'cs_test_bob', 'sub_test_bob');
    insert into public.membership_history (membership_id, at, action, by_user, status) values
      ('${M_ANN}', '2026-12-03T10:00:00Z', 'joined', '${ANN}', 'pending'),
      ('${M_ANN}', '2026-12-03T10:01:00Z', 'activated', null, 'active'),
      ('${M_BOB}', '2026-12-03T10:00:00Z', 'joined', '${BOB}', 'pending');

    -- Rankings: Bob is on public leaderboards, Dee never chose (hidden), Ann chose hidden.
    insert into public.rating_privacy (player_id, public, updated_at) values ('${P_BOB}', true, '2026-12-04T10:00:00Z'), ('${P_ANN}', false, '2026-12-05T10:00:00Z');
    insert into public.rated_matches (id, played_at, venue_id, game_type, player_a, player_b, winner, score_a, score_b, event_id, event_match_id, corrected) values
      ('${MATCH_BOB}', '2026-12-10T20:00:00Z', '${VENUE}', '9-ball', '${P_ANN}', '${P_BOB}', '${P_ANN}', 7, 4, 'ev1', 'm1', false),
      ('${MATCH_DEE}', '2026-12-11T20:00:00Z', '${VENUE}', '8-ball', '${P_DEE}', '${P_ANN}', '${P_DEE}', 5, 3, null, null, true),
      ('${MATCH_OTHERS}', '2026-12-12T20:00:00Z', '${VENUE}', '8-ball', '${P_BOB}', '${P_DEE}', '${P_BOB}', 5, 1, null, null, false),
      ('${MATCH_SELF}', '2026-12-13T20:00:00Z', '${VENUE}', '10-ball', '${P_ANN2}', '${P_ANN}', '${P_ANN2}', null, null, null, null, false);
    insert into public.rating_corrections (match_id, kind, old_winner, new_winner, reason, made_by, made_at) values
      ('${MATCH_DEE}', 'change-winner', '${P_ANN}', '${P_DEE}', 'Director''s private reason', '${DIRECTOR}', '2026-12-11T21:00:00Z');
    insert into public.rating_appeals (match_id, player_id, reason, opened_at, status, decided_at, decided_by, note) values
      ('${MATCH_DEE}', '${P_ANN}', 'I won that rack', '2026-12-11T22:00:00Z', 'rejected', '2026-12-12T09:00:00Z', '${DIRECTOR}', 'The table sheet shows Dee won'),
      ('${MATCH_OTHERS}', '${P_BOB}', 'Bob''s appeal reason', '2026-12-12T22:00:00Z', 'open', null, null, null);

    -- Practice: Ann's shared drill and a session with a built-in and an own score; Bob's.
    insert into practice.drills (id, owner_id, name, setup, goal, skill, level, score_kind, out_of, share_token) values
      ('dddddddd-dddd-4ddd-8ddd-dddddddddd01', '${ANN}', 'Ann''s ladder', 'Balls on the rail', 'Run 5', 'potting', 'club', 'count', 10, '${TOKEN}'),
      ('dddddddd-dddd-4ddd-8ddd-dddddddddd02', '${BOB}', 'Bob''s drill', 'Bob setup', '', 'safety', 'starter', 'time', null, null);
    insert into practice.sessions (id, owner_id, practised_on, notes) values
      ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01', '${ANN}', '2026-12-20', 'Felt good on the break'),
      ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee02', '${BOB}', '2026-12-20', 'Bob''s practice notes');
    insert into practice.scores (session_id, owner_id, position, drill_id, builtin_slug, drill_name, score_kind, out_of, value) values
      ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01', '${ANN}', 0, null, 'line-up', 'Line up', 'count', 15, 9),
      ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01', '${ANN}', 1, 'dddddddd-dddd-4ddd-8ddd-dddddddddd01', null, 'Ann''s ladder', 'count', 10, 6.5),
      ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee02', '${BOB}', 0, 'dddddddd-dddd-4ddd-8ddd-dddddddddd02', null, 'Bob''s drill', 'time', null, 42);
  `);
  // Leagues: Cal captains a team that Ann and Bob play on; Ann left another team earlier.
  const league = await one<string>(db, "insert into league.leagues (name, venue_id) values ('Tuesday 8-ball', $1) returning id as r", [VENUE]);
  const season = await one<string>(
    db,
    "insert into league.seasons (league_id, name, game_type, starts_on, weekday, games_per_match, status) values ($1, 'Winter', '8-ball', '2027-01-12', 2, 9, 'open') returning id as r",
    [league],
  );
  const division = await one<string>(db, "insert into league.divisions (season_id, name) values ($1, 'A') returning id as r", [season]);
  const team = (name: string, n: number) =>
    one<string>(db, "insert into league.teams (season_id, division_id, name, captain_code_hash, join_code_hash) values ($1, $2, $3, $4, $5) returning id as r", [
      season, division, name, HASH, String(n).repeat(64),
    ]);
  const breakRoom = await team("Break Room", 1);
  const oldTeam = await team("Old Team", 2);
  const roster = (teamId: string, player: string, name: string, role: string, left: string | null) =>
    db.query("insert into league.roster (team_id, season_id, player_id, display_name, role, joined_at, left_at) values ($1, $2, $3, $4, $5, $6, $7)", [
      teamId, season, player, name, role, left ? "2026-12-01T10:00:00Z" : "2026-12-06T10:00:00Z", left,
    ]);
  await roster(oldTeam, P_ANN, "Ann L", "player", "2026-12-05T10:00:00Z");
  await roster(breakRoom, P_CAL, "Cal Captain", "captain", null);
  await roster(breakRoom, P_ANN, "Ann Lee", "player", null);
  await roster(breakRoom, P_BOB, "Bob Captain Row", "player", null);
  return { db, league, season, division, breakRoom, oldTeam };
}

async function asServer<T>(db: PGlite, fn: () => Promise<T>): Promise<T> {
  await db.exec("reset role; set role runout_server");
  try {
    return await fn();
  } finally {
    await db.exec("reset role");
  }
}

const one = async <T>(db: PGlite, sql: string, params: unknown[] = []) => (await db.query<{ r: T }>(sql, params)).rows[0]?.r as T;

type Doc = {
  format: string;
  memberships: {
    membershipId: string;
    venue: { id: string; name: string };
    plan: Record<string, unknown>;
    status: string;
    priceCents: number;
    history: { action: string; status: string; byYou: boolean }[];
  }[];
  leagues: { rosterId: string; playerId: string; displayName: string; role: string; leftAt: string | null; team: { name: string }; division: { name: string }; season: { name: string; gameType: string }; league: { name: string } }[];
  rankings: {
    visibility: { playerId: string; public: boolean; chosen: boolean; updatedAt: string | null }[];
    matches: { matchId: string; playerId: string; won: boolean; yourScore: number | null; opponentScore: number | null; opponent: { playerId: string | null; name: string }; event: string | null; gameType: string; venue: { name: string }; corrected: boolean; changes: Record<string, unknown>[] }[];
    appeals: { appealId: string; matchId: string; playerId: string; reason: string; status: string; answer: string | null }[];
  };
  practice: {
    drills: { name: string; shared: boolean }[];
    sessions: { notes: string; scores: { drillId: string | null; builtIn: boolean; drillName: string; value: number }[] }[];
  };
  [key: string]: unknown;
};

const exportOf = (db: PGlite, user: string) => asServer(db, () => one<Doc | null>(db, "select public.server_account_export($1) as r", [user]));

test("0231 export: version 2, every /1 section still there, and the new sections", async () => {
  const { db } = await database();
  const doc = (await exportOf(db, ANN))!;
  assert.equal(doc.format, "runout-account-export/2");
  assert.deepEqual(Object.keys(doc).sort(), [
    "access", "account", "audit", "consents", "email", "exportedAt", "format", "leagues", "memberships", "players", "practice", "rankings", "roles", "userId",
  ]);
  assert.deepEqual(Object.keys(doc.rankings).sort(), ["appeals", "matches", "visibility"]);
  assert.deepEqual(Object.keys(doc.practice).sort(), ["drills", "sessions"]);
  // 0100's own sections are unchanged.
  assert.deepEqual((doc.players as { playerId: string; phone: string }[]).map((p) => [p.playerId, p.phone]), [[P_ANN, "416 555 0101"], [P_ANN2, "416 555 0105"]]);
  assert.equal((doc.consents as unknown[]).length, 3);
  await db.close();
});

test("0231 export: memberships with plan, venue and history, no Stripe ids", async () => {
  const { db } = await database();
  const doc = (await exportOf(db, ANN))!;
  assert.equal(doc.memberships.length, 1);
  const [m] = doc.memberships;
  assert.equal(m.membershipId, M_ANN);
  assert.deepEqual(m.venue, { id: VENUE, name: "Shy Lounge" });
  assert.deepEqual(m.plan, { id: PLAN, name: "Monthly regular", priceCents: 2500, currency: "CAD", interval: "month", eventDiscountPct: 10 });
  assert.equal(m.status, "active");
  assert.deepEqual(m.history.map((h) => [h.action, h.status, h.byYou]), [["joined", "pending", true], ["activated", "active", false]]);
  const text = JSON.stringify(doc);
  for (const id of ["cs_test_ann", "sub_test_ann", "cs_test_bob", "sub_test_bob"]) assert.equal(text.includes(id), false, `no Stripe id ${id}`);
  await db.close();
});

test("0231 export: Ann's own league roster rows (current and left), never the captain's or teammates' rows or contacts", async () => {
  const { db } = await database();
  const doc = (await exportOf(db, ANN))!;
  assert.deepEqual(
    doc.leagues.map((r) => [r.playerId, r.displayName, r.role, r.team.name, r.leftAt === null, r.division.name, r.season.name, r.season.gameType, r.league.name]),
    [
      [P_ANN, "Ann L", "player", "Old Team", false, "A", "Winter", "8-ball", "Tuesday 8-ball"],
      [P_ANN, "Ann Lee", "player", "Break Room", true, "A", "Winter", "8-ball", "Tuesday 8-ball"],
    ],
  );
  const leagues = JSON.stringify(doc.leagues);
  for (const s of ["Cal Captain", "416 555 0103", "cal@example.com", P_CAL, "Bob Captain Row", P_BOB, HASH]) assert.equal(leagues.includes(s), false, `leagues hold no ${s}`);
  await db.close();
});

test("0231 export: rated matches from Ann's side, opponents named only when public or her own, corrections without the reason", async () => {
  const { db } = await database();
  const doc = (await exportOf(db, ANN))!;
  const rows = doc.rankings.matches.map((m) => [m.matchId, m.playerId, m.won, m.yourScore, m.opponentScore, m.opponent.playerId, m.opponent.name]);
  assert.deepEqual(rows, [
    [MATCH_BOB, P_ANN, true, 7, 4, P_BOB, "Bob Ray"], // Bob is on public leaderboards
    [MATCH_DEE, P_ANN, false, 3, 5, null, HIDDEN_NAME], // Dee never chose: hidden, no id
    // Both of Ann's own records: the match shows from each side, each naming the other.
    [MATCH_SELF, P_ANN, false, null, null, P_ANN2, "Annie Lee"],
    [MATCH_SELF, P_ANN2, true, null, null, P_ANN, "Ann Lee"],
  ]);
  const [bob, dee] = doc.rankings.matches;
  assert.equal(bob.event, "Friday 9-ball");
  assert.equal(bob.gameType, "9-ball");
  assert.equal(bob.venue.name, "Shy Lounge");
  assert.equal(dee.corrected, true);
  assert.deepEqual(dee.changes.map((c) => Object.keys(c).sort()), [["at", "byAppeal", "kind"]]);
  assert.deepEqual(dee.changes.map((c) => [c.kind, c.byAppeal]), [["change-winner", false]]);
  assert.equal(doc.rankings.matches.some((m) => m.matchId === MATCH_OTHERS), false, "a match Ann didn't play is not hers");
  await db.close();
});

test("0231 export: Ann's appeals with the answer to her, and her leaderboard choice per record", async () => {
  const { db } = await database();
  const doc = (await exportOf(db, ANN))!;
  assert.deepEqual(
    doc.rankings.appeals.map((a) => [a.matchId, a.playerId, a.reason, a.status, a.answer]),
    [[MATCH_DEE, P_ANN, "I won that rack", "rejected", "The table sheet shows Dee won"]],
  );
  assert.deepEqual(Object.keys(doc.rankings.appeals[0]).sort(), ["answer", "appealId", "decidedAt", "matchId", "openedAt", "playerId", "reason", "status"]);
  assert.deepEqual(
    doc.rankings.visibility.map((v) => [v.playerId, v.public, v.chosen, v.updatedAt !== null]),
    [[P_ANN, false, true, true], [P_ANN2, false, false, false]],
  );
  // Bob's choice is his: public, chosen.
  const bob = (await exportOf(db, BOB))!;
  assert.deepEqual(bob.rankings.visibility.map((v) => [v.playerId, v.public, v.chosen]), [[P_BOB, true, true]]);
  await db.close();
});

test("0231 export: practice drills, sessions and scores, shared shown without the link's token", async () => {
  const { db } = await database();
  const doc = (await exportOf(db, ANN))!;
  assert.deepEqual(doc.practice.drills.map((d) => [d.name, d.shared]), [["Ann's ladder", true]]);
  assert.deepEqual(doc.practice.sessions.map((s) => s.notes), ["Felt good on the break"]);
  assert.deepEqual(
    doc.practice.sessions[0].scores.map((s) => [s.drillId, s.builtIn, s.drillName, s.value]),
    [["line-up", true, "Line up", 9], ["dddddddd-dddd-4ddd-8ddd-dddddddddd01", false, "Ann's ladder", 6.5]],
  );
  await db.close();
});

test("0231 export: nothing of anyone else's anywhere in Ann's file, and Bob's file holds none of Ann's", async () => {
  const { db } = await database();
  const text = JSON.stringify(await exportOf(db, ANN));
  for (const s of NOT_ANNS) assert.equal(text.includes(s), false, `Ann's file holds no ${s}`);
  const bob = JSON.stringify(await exportOf(db, BOB));
  for (const s of ["416 555 0101", "ann@example.com", "I won that rack", "The table sheet shows Dee won", "Felt good on the break", "Ann's ladder", M_ANN, "Old Team", "Dee Private", P_DEE, "Ann Lee", P_ANN, P_ANN2]) {
    assert.equal(bob.includes(s), false, `Bob's file holds no ${s}`);
  }
  // Bob's own: his membership, his match against hidden Dee, his appeal, his practice, his roster row.
  const doc = JSON.parse(bob) as Doc;
  assert.deepEqual(doc.memberships.map((m) => m.membershipId), [M_BOB]);
  // Ann chose to stay off public leaderboards, so Bob's file doesn't name her either.
  assert.deepEqual(doc.rankings.matches.map((m) => [m.matchId, m.opponent.playerId, m.opponent.name]), [[MATCH_BOB, null, HIDDEN_NAME], [MATCH_OTHERS, null, HIDDEN_NAME]]);
  assert.deepEqual(doc.rankings.appeals.map((a) => a.reason), ["Bob's appeal reason"]);
  assert.deepEqual(doc.leagues.map((r) => r.displayName), ["Bob Captain Row"]);
  await db.close();
});

test("0231 export: an account with nothing else gets empty sections; an unknown user gets null", async () => {
  const { db } = await database();
  const bare = (await exportOf(db, EMPTY))!;
  assert.equal(bare.format, "runout-account-export/2");
  assert.equal(bare.account, null);
  assert.deepEqual(bare.memberships, []);
  assert.deepEqual(bare.leagues, []);
  assert.deepEqual(bare.rankings, { visibility: [], matches: [], appeals: [] });
  assert.deepEqual(bare.practice, { drills: [], sessions: [] });
  assert.deepEqual(bare.access, { devices: [], owned: [] });
  assert.equal(await exportOf(db, "00000000-0000-4000-8000-000000000999"), null);
  // The export is still written to the audit log, once per download.
  const { rows } = await db.query<{ n: number }>("select count(*)::int as n from public.audit_log where action = 'account.exported' and actor = $1", [EMPTY]);
  assert.equal(rows[0].n, 1);
  await db.close();
});

test("0231 runs again safely and keeps the function the server's alone", async () => {
  const { db } = await database();
  await db.exec(readFileSync(new URL("../supabase/migrations/0231_account_export_complete.sql", import.meta.url), "utf8"));
  assert.equal((await exportOf(db, ANN))!.format, "runout-account-export/2");
  const { rows } = await db.query<{ role: string; ok: boolean }>(
    `select r.rolname as role, has_function_privilege(r.rolname, 'public.server_account_export(uuid)', 'execute') as ok
       from pg_roles r where r.rolname in ('anon', 'authenticated', 'runout_server') order by r.rolname`,
  );
  assert.deepEqual(rows.map((r) => [r.role, r.ok]), [["anon", false], ["authenticated", false], ["runout_server", true]]);
  await db.close();
});

// ---------------------------------------------------------------------------
// 0236: devices and owned things (decision 0041), never a key or a key's hash
// ---------------------------------------------------------------------------

const DEV_ANN_PHONE = "cccccccc-cccc-4ccc-8ccc-cccccccccc01";
const DEV_ANN_WEB = "cccccccc-cccc-4ccc-8ccc-cccccccccc02";
const DEV_BOB = "cccccccc-cccc-4ccc-8ccc-cccccccccc03";
const G = (n: number) => String(n).padStart(2, "0").repeat(32); // a 64-hex device key hash

type Access = {
  devices: { deviceId: string; kind: string; addedAt: string; lastUsedAt: string; keysFor: { kind: string; id: string; givenAt: string }[] }[];
  owned: { kind: string; id: string; name: string; linkedAt: string }[];
};

/** Ann owns ev1 and the league; Bob owns the Break Room team and his own event. Each has devices holding keys. */
async function withAccess() {
  const base = await database();
  const { db, league, breakRoom } = base;
  await db.exec(`
    insert into public.tournaments (id, state) values ('ev2', '{"name":"Bob''s Sunday 8-ball"}');
    insert into access.owners (id, account_id, event_id, created_at) values
      ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', '${ANN}', 'ev1', '2026-12-20T10:00:00Z'),
      ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb03', '${BOB}', 'ev2', '2026-12-20T12:00:00Z');
    insert into access.owners (id, account_id, league_id, created_at) values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', '${ANN}', '${league}', '2026-12-21T10:00:00Z');
    insert into access.owners (id, account_id, team_id, created_at) values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb04', '${BOB}', '${breakRoom}', '2026-12-21T12:00:00Z');
    insert into access.devices (id, account_id, kind, created_at, last_used_at) values
      ('${DEV_ANN_PHONE}', '${ANN}', 'phone', '2026-12-22T10:00:00Z', '2026-12-24T10:00:00Z'),
      ('${DEV_ANN_WEB}', '${ANN}', 'browser', '2026-12-23T10:00:00Z', '2026-12-23T10:00:00Z'),
      ('${DEV_BOB}', '${BOB}', 'phone', '2026-12-22T12:00:00Z', '2026-12-22T12:00:00Z');
    insert into access.grants (device_id, owner_id, key_hash, created_at) values
      ('${DEV_ANN_PHONE}', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', '${G(11)}', '2026-12-22T10:00:01Z'),
      ('${DEV_ANN_PHONE}', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', '${G(12)}', '2026-12-22T10:00:02Z'),
      ('${DEV_BOB}', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb03', '${G(13)}', '2026-12-22T12:00:01Z'),
      ('${DEV_BOB}', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb04', '${G(14)}', '2026-12-22T12:00:02Z');
  `);
  return base;
}

/** Every value of every column whose name holds "hash", in the tables a key or code hash lives in. */
async function everyHash(db: PGlite): Promise<string[]> {
  const { rows } = await db.query<{ t: string; c: string }>(
    `select table_schema || '.' || table_name as t, column_name as c from information_schema.columns
      where column_name like '%hash%' and table_schema in ('public', 'access', 'league') and data_type = 'text'`,
  );
  const out: string[] = [];
  for (const { t, c } of rows) {
    const found = await db.query<{ v: string }>(`select "${c}" as v from ${t} where "${c}" is not null`);
    out.push(...found.rows.map((r) => r.v));
  }
  return out;
}

test("0236 export: Ann's devices with the things each holds a key for, and what she owns, by name", async () => {
  const { db, league } = await withAccess();
  const access = (await exportOf(db, ANN))!.access as Access;
  assert.deepEqual(
    access.devices.map((d) => [d.deviceId, d.kind, d.addedAt.slice(0, 10), d.lastUsedAt.slice(0, 10), d.keysFor.map((k) => [k.kind, k.id])]),
    [
      [DEV_ANN_PHONE, "phone", "2026-12-22", "2026-12-24", [["event", "ev1"], ["league", league]]],
      [DEV_ANN_WEB, "browser", "2026-12-23", "2026-12-23", []],
    ],
  );
  assert.deepEqual(Object.keys(access.devices[0]).sort(), ["addedAt", "deviceId", "keysFor", "kind", "lastUsedAt"]);
  assert.deepEqual(Object.keys(access.devices[0].keysFor[0]).sort(), ["givenAt", "id", "kind"]);
  assert.deepEqual(
    access.owned.map((o) => [o.kind, o.id, o.name, o.linkedAt.slice(0, 10)]),
    [["event", "ev1", "Friday 9-ball", "2026-12-20"], ["league", league, "Tuesday 8-ball", "2026-12-21"]],
  );
  assert.deepEqual(Object.keys(access.owned[0]).sort(), ["id", "kind", "linkedAt", "name"]);
  await db.close();
});

test("0236 export: no key or hash of any kind in either file, and neither holds the other's devices or things", async () => {
  const { db, breakRoom } = await withAccess();
  const hashes = await everyHash(db);
  for (const h of [G(11), G(12), G(13), G(14), HASH]) assert.ok(hashes.includes(h), `the fixture's ${h.slice(0, 8)} is a stored hash`);
  const ann = JSON.stringify(await exportOf(db, ANN));
  const bob = JSON.stringify(await exportOf(db, BOB));
  for (const h of hashes) {
    assert.equal(ann.includes(h), false, `Ann's file holds no stored hash (${h.slice(0, 8)}...)`);
    assert.equal(bob.includes(h), false, `Bob's file holds no stored hash (${h.slice(0, 8)}...)`);
  }
  for (const s of [DEV_BOB, "ev2", "Bob's Sunday 8-ball", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb03", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb04"]) {
    assert.equal(ann.includes(s), false, `Ann's file holds no ${s}`);
  }
  for (const s of [DEV_ANN_PHONE, DEV_ANN_WEB, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02"]) {
    assert.equal(bob.includes(s), false, `Bob's file holds no ${s}`);
  }
  // No grant or owner row id in either: only the thing's own id.
  assert.equal(ann.includes("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb0"), false);
  const bobAccess = (JSON.parse(bob) as { access: Access }).access;
  assert.deepEqual(bobAccess.owned.map((o) => [o.kind, o.id, o.name]), [["event", "ev2", "Bob's Sunday 8-ball"], ["team", breakRoom, "Break Room"]]);
  assert.deepEqual(bobAccess.devices.map((d) => [d.deviceId, d.keysFor.map((k) => k.kind)]), [[DEV_BOB, ["event", "team"]]]);
  await db.close();
});

test("0236 export: a removed device leaves the file, and a device key never lists another account's thing", async () => {
  const { db } = await withAccess();
  // A grant on Ann's phone that points at Bob's owner row (never made by the functions) is not listed as hers.
  await db.exec(`insert into access.grants (device_id, owner_id, key_hash) values ('${DEV_ANN_PHONE}', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb03', '${G(15)}')`);
  const before = (await exportOf(db, ANN))!.access as Access;
  assert.deepEqual(before.devices[0].keysFor.map((k) => k.id).includes("ev2"), false);
  assert.equal(await asServer(db, () => one<boolean>(db, "select public.server_access_remove_device($1, $2) as r", [ANN, DEV_ANN_PHONE])), true);
  const after = (await exportOf(db, ANN))!.access as Access;
  assert.deepEqual(after.devices.map((d) => d.deviceId), [DEV_ANN_WEB]);
  assert.equal(after.owned.length, 2, "owning stays when a device goes");
  await db.close();
});

test("0236 runs again safely, keeps 0231's sections and the function the server's alone", async () => {
  const { db } = await withAccess();
  const first = (await exportOf(db, ANN))!;
  await db.exec(readFileSync(new URL("../supabase/migrations/0236_account_export_access.sql", import.meta.url), "utf8"));
  const again = (await exportOf(db, ANN))!;
  const strip = (d: Doc) => ({ ...d, exportedAt: null, audit: null });
  assert.deepEqual(strip(again), strip(first));
  assert.equal(again.format, "runout-account-export/2");
  const { rows } = await db.query<{ role: string; ok: boolean }>(
    `select r.rolname as role, has_function_privilege(r.rolname, 'public.server_account_export(uuid)', 'execute') as ok
       from pg_roles r where r.rolname in ('anon', 'authenticated', 'runout_server') order by r.rolname`,
  );
  assert.deepEqual(rows.map((r) => [r.role, r.ok]), [["anon", false], ["authenticated", false], ["runout_server", true]]);
  await db.close();
});
