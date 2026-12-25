// Migration 0231 on PGlite: Download my data (server_account_export) answers
// the caller's own memberships, league roster rows, rated matches, appeals,
// leaderboard choice and practice data, next to 0100's account, consents,
// sign-ups and audit entries, and nothing of anyone else's: no other
// player's phone, email or private note, no captain's contact details, no
// director's correction reason, no share-link token. The route adds the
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
    "account", "audit", "consents", "email", "exportedAt", "format", "leagues", "memberships", "players", "practice", "rankings", "roles", "userId",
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
