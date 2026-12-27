// 0012_server_role.sql: the server's least-privilege role, and proof that it
// changes nothing for the public roles while save_tournament still lives.
// Catalogue tests here read Postgres's own records of who may do what, so a
// later migration that hands out more shows up by name.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { MIGRATION, freshDatabase, migrationOrder, pgliteStore, WAITING_FOR, BLOCK_STARTS } from "../src/local.ts";

const KEY = "k".repeat(24);

/** 0017's approved functions for venue access (box 8): the only functions runout_server may run. */
const VENUE_FUNCTIONS = [
  "public.server_invite_accept",
  "public.server_invite_lock",
  "public.server_venue_add_invite",
  "public.server_venue_cancel_invite",
  "public.server_venue_create",
  "public.server_venue_currency_use",
  "public.server_venue_lock",
  "public.server_venue_member_role",
  "public.server_venue_owners",
  "public.server_venue_put_settings",
  "public.server_venue_remove_member",
  "public.server_venue_role",
  "public.server_venue_set_role",
];

/** 0102's venue staff functions (Accounts area): email invites, the staff and invite lists, an invite's preview. */
const VENUE_STAFF_FUNCTIONS = [
  "public.server_invite_email_check",
  "public.server_invite_peek",
  "public.server_my_venues",
  "public.server_venue_add_email_invite",
  "public.server_venue_invite_list",
  "public.server_venue_staff_list",
];

/** 0102's helpers and triggers: run only from inside 0102's functions and triggers, by nobody directly. */
const VENUE_STAFF_HELPERS = [
  "public.account_joined_venues",
  "venue.invite_changed",
  "venue.staff_actor",
  "venue.staff_changed",
  "venue.sync_staff_role",
  "venue.user_email",
];

/** 0100's accounts functions (Accounts area): the server's only way into the accounts tables and the audit log; 0233 adds the sign-in email change. */
const ACCOUNT_FUNCTIONS = [
  // 0239's claim of a walk-in's past results: the player's claim, an admin's removal of a link.
  "public.server_account_claim",
  "public.server_account_consent",
  "public.server_account_create",
  "public.server_account_delete",
  "public.server_account_email_begin",
  "public.server_account_email_cancel",
  "public.server_account_email_get",
  "public.server_account_export",
  "public.server_account_get",
  "public.server_account_link_player",
  "public.server_account_set_role",
  "public.server_account_unlink_player",
  "public.server_account_update",
  // 0229's admin screens: find an account, and the audit log filtered and with names.
  "public.server_admin_audit_page",
  "public.server_admin_find_accounts",
  // 0245's merging of duplicate player records: likely duplicates, a search, the preview and the merge.
  "public.server_admin_player_duplicates",
  "public.server_admin_player_merge",
  "public.server_admin_player_merge_preview",
  "public.server_admin_player_search",
  "public.server_admin_unlink_player",
  "public.server_audit_purge",
  "public.server_audit_read",
];

/** 0190's venue finder functions (venue profiles, the finder, venue events) and 0191's link to a venue account (0192 replaces that function). */
const VENUE_FINDER_FUNCTIONS = [
  "public.server_venue_event_add",
  "public.server_venue_event_delete",
  "public.server_venue_find_city",
  "public.server_venue_find_near",
  "public.server_venue_profile_create",
  "public.server_venue_profile_delete",
  "public.server_venue_profile_get",
  "public.server_venue_profile_link",
  "public.server_venue_profile_set_hidden",
  "public.server_venue_profile_update",
  "public.server_venue_profiles_owned",
];

/** 0227's league finder: leagues with an open or running season by their hall's location or city (GET /api/v1/leagues/near); 0237's at one hall page (GET /api/v1/leagues/at/:hallId). */
const LEAGUE_FINDER_FUNCTIONS = ["public.server_league_find_city", "public.server_league_find_hall", "public.server_league_find_near"];

/** 0228's league hall: the places a user owns or staffs, a league's hall, and setting and clearing it (the only way venue_id changes). */
const LEAGUE_HALL_FUNCTIONS = ["public.server_league_hall", "public.server_league_hall_choices", "public.server_league_hall_clear", "public.server_league_hall_set"];
/** 0228's helpers, called only from inside its functions. */
const LEAGUE_HALL_HELPERS = ["public.league_hall_choice_rows", "public.league_hall_json"];

/** 0243's event at a hall: a director's request, the hall's answer, its list, the director's view, and putting an event at or off a hall (the only way event_venues changes). */
const EVENT_HALL_FUNCTIONS = [
  "public.server_event_hall_answer",
  "public.server_event_hall_ask",
  "public.server_event_hall_link",
  "public.server_event_hall_requests",
  "public.server_event_hall_state",
  "public.server_event_hall_unlink",
  "public.server_event_hall_withdraw",
];
/** 0243's helpers, called only from inside its functions. */
const EVENT_HALL_HELPERS = ["public.event_hall_put", "public.event_hall_runs"];

/** 0200's push functions (PH8, the phone app): save and forget a sign-up's push token, claim a notification once, forget an event's or dead tokens. */
/** 0232's device access functions (claim, recover, list, remove, and the key lookup every keyed route makes); 0234 adds one key for one thing. */
const ACCESS_FUNCTIONS = [
  "public.server_access_claim",
  "public.server_access_grant",
  "public.server_access_list",
  "public.server_access_recover",
  "public.server_access_remove_device",
  "public.server_access_resolve",
];

const PUSH_FUNCTIONS = [
  "public.server_push_claim",
  "public.server_push_forget_event",
  "public.server_push_forget_tokens",
  "public.server_push_token_delete",
  "public.server_push_token_put",
];

/** 0200's purge (pg_cron runs it as the owner) and its trigger (deletes a withdrawn sign-up's token). Run by nobody directly, runout_server included. */
const PUSH_HELPERS = ["public.push_purge", "public.push_token_drop"];

async function refuses(run: () => Promise<unknown>, message: RegExp) {
  await assert.rejects(run, (e: Error) => message.test(e.message));
}

/** Every grant `role` holds on a table or view outside Postgres's own schemas, as "schema.table: privileges". */
async function tableGrants(db: PGlite, role: string) {
  const { rows } = await db.query<{ grant: string }>(
    `select n.nspname || '.' || c.relname || ': ' || string_agg(p.privilege, ', ' order by p.privilege) as grant
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) as p(privilege)
      where n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_toast%'
        and c.relkind in ('r', 'v', 'm', 'p', 'f')
        and has_table_privilege($1, c.oid, p.privilege)
      group by n.nspname, c.relname order by 1`,
    [role],
  );
  return rows.map((r) => r.grant);
}

/** Columns `role` may update in our schemas, as "schema.table.column", where it has no update on the whole table. */
async function updatableColumns(db: PGlite, role: string) {
  const { rows } = await db.query<{ col: string }>(
    `select n.nspname || '.' || c.relname || '.' || a.attname as col
       from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'venue', 'league', 'practice') and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
        and has_column_privilege($1, c.oid, a.attnum, 'UPDATE')
      order by 1`,
    [role],
  );
  return rows.map((r) => r.col);
}

/** Functions in our schemas `role` may execute (auth belongs to Supabase). */
async function executable(db: PGlite, role: string) {
  const { rows } = await db.query<{ name: string }>(
    `select n.nspname || '.' || p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'venue') and has_function_privilege($1, p.oid, 'execute')
      order by 1`,
    [role],
  );
  return rows.map((r) => r.name);
}

test("runout_server can read and insert the event and sign-up tables, update only what a save, a sign-up or a director's sign-up change writes, count requests, run venue access only through 0017's functions, and nothing else", async () => {
  const db = await freshDatabase();
  for (let run = 0; run < 2; run++) {
    assert.deepEqual(await tableGrants(db, "runout_server"), [
      // Leagues (0120): every league table through one policy; history is insert-only.
      "league.divisions: DELETE, INSERT, SELECT",
      "league.fixtures: DELETE, INSERT, SELECT",
      // 0228: inserting a league is a column insert of its name alone (below), so a new league never starts with a hall.
      "league.leagues: DELETE, SELECT",
      "league.operator_keys: DELETE, INSERT, SELECT",
      "league.result_history: INSERT, SELECT",
      "league.results: DELETE, INSERT, SELECT",
      "league.roster: DELETE, INSERT, SELECT",
      "league.seasons: DELETE, INSERT, SELECT",
      "league.teams: DELETE, INSERT, SELECT",
      // Drills (0160): a player's own drills, sessions and scores, read, added and deleted only through the server.
      "practice.drills: DELETE, INSERT, SELECT",
      "practice.scores: DELETE, INSERT, SELECT",
      "practice.sessions: DELETE, INSERT, SELECT",
      "public.api_limits: DELETE, INSERT, SELECT",
      // Memberships 2 (0181): which venue an event is at, for member prices on its sign-up page. Relinking is a column-limited update, listed below.
      // 0243: where an event is changes only through its functions.
      "public.event_venues: SELECT",
      // Memberships (0180): plans, memberships, their history and the Stripe events seen. Plan edits and status changes are column-limited updates, listed below.
      "public.membership_history: INSERT, SELECT",
      "public.membership_plans: INSERT, SELECT",
      "public.memberships: DELETE, INSERT, SELECT",
      "public.players: INSERT, SELECT",
      // Rankings (0140): matches, corrections, appeals and leaderboard choices. Ratings are worked out by the server.
      "public.rated_matches: DELETE, INSERT, SELECT",
      "public.rating_appeals: INSERT, SELECT",
      "public.rating_corrections: INSERT, SELECT",
      "public.rating_privacy: INSERT, SELECT, UPDATE",
      "public.registrations: INSERT, SELECT",
      "public.signup_settings: SELECT",
      "public.stripe_events: INSERT, SELECT",
      "public.tournament_keys: INSERT, SELECT",
      "public.tournaments: INSERT, SELECT",
      // Slice 5 (0017): nothing in the venue schema (box 8). Venue access is the functions below.
    ]);
    assert.deepEqual(await updatableColumns(db, "runout_server"), [
      // Leagues (0120): only what can change; never an id, a parent, a season or a creation time.
      "league.divisions.name",
      "league.divisions.sort",
      "league.fixtures.play_date",
      "league.fixtures.status",
      "league.fixtures.week",
      "league.leagues.account_id",
      "league.leagues.archived_at",
      "league.leagues.name",
      // 0228: no league.leagues.venue_id; a league's hall changes only through 0228's functions.
      "league.operator_keys.key_hash",
      "league.results.away_games",
      "league.results.confirmed_at",
      "league.results.entered_at",
      "league.results.entered_by",
      "league.results.games",
      "league.results.home_games",
      "league.results.rev",
      "league.results.state",
      "league.roster.display_name",
      "league.roster.left_at",
      "league.roster.player_id",
      "league.roster.role",
      "league.seasons.format",
      "league.seasons.game_type",
      "league.seasons.games_per_match",
      "league.seasons.name",
      "league.seasons.playoff_teams",
      "league.seasons.points_loss",
      "league.seasons.points_tie",
      "league.seasons.points_win",
      "league.seasons.rev",
      "league.seasons.roster_max",
      "league.seasons.roster_min",
      "league.seasons.rounds",
      "league.seasons.skip_dates",
      "league.seasons.starts_on",
      "league.seasons.status",
      "league.seasons.updated_at",
      "league.seasons.weekday",
      "league.teams.captain_code_hash",
      "league.teams.division_id",
      "league.teams.join_code_hash",
      "league.teams.name",
      "league.teams.withdrawn_at",
      // Drills (0160): editing a drill or a session. Owner, ids and scores never change in place.
      "practice.drills.goal",
      "practice.drills.level",
      "practice.drills.name",
      "practice.drills.out_of",
      "practice.drills.score_kind",
      "practice.drills.setup",
      "practice.drills.share_token",
      "practice.drills.skill",
      "practice.drills.updated_at",
      "practice.sessions.notes",
      "practice.sessions.practised_on",
      "practice.sessions.updated_at",
      "public.api_limits.count",
      // Memberships 2 (0181): relinking an event to another venue.
      // Memberships (0180): what a plan edit or a status change writes; never a venue, a player or a price paid.
      "public.membership_plans.active",
      "public.membership_plans.event_discount_pct",
      "public.membership_plans.name",
      "public.membership_plans.price_cents",
      "public.membership_plans.updated_at",
      "public.memberships.cancel_at",
      "public.memberships.period_end",
      "public.memberships.started_at",
      "public.memberships.status",
      "public.memberships.stripe_checkout_id",
      "public.memberships.stripe_subscription_id",
      "public.memberships.updated_at",
      "public.rated_matches.corrected",
      "public.rated_matches.game_type",
      "public.rated_matches.played_at",
      "public.rated_matches.player_a",
      "public.rated_matches.player_b",
      "public.rated_matches.score_a",
      "public.rated_matches.score_b",
      "public.rated_matches.voided",
      "public.rated_matches.winner",
      "public.rating_appeals.decided_at",
      "public.rating_appeals.decided_by",
      "public.rating_appeals.note",
      "public.rating_appeals.status",
      "public.rating_privacy.player_id",
      "public.rating_privacy.public",
      "public.rating_privacy.updated_at",
      "public.registrations.created_at",
      "public.registrations.email",
      "public.registrations.fargo_id",
      "public.registrations.fargo_rating",
      "public.registrations.name",
      "public.registrations.phone",
      "public.registrations.skill",
      "public.registrations.status",
      // Slice 4 (0016): a director opens, closes and caps sign-ups through the server. The lock needs one of them too.
      "public.signup_settings.cap",
      "public.signup_settings.open",
      "public.tournament_keys.last_save_hash",
      "public.tournament_keys.last_save_id",
      "public.tournament_keys.private",
      "public.tournaments.rev",
      "public.tournaments.state",
      "public.tournaments.updated_at",
    ]);
    assert.deepEqual(
      await insertableColumns(db, "runout_server", "league.leagues"),
      ["name"],
      "0228: runout_server inserts a league's name alone; its hall (venue_id) is set only through 0228's functions",
    );
    assert.deepEqual(
      await executable(db, "runout_server"),
      [...VENUE_FUNCTIONS, ...VENUE_STAFF_FUNCTIONS, ...ACCOUNT_FUNCTIONS, ...VENUE_FINDER_FUNCTIONS, ...LEAGUE_FINDER_FUNCTIONS, ...LEAGUE_HALL_FUNCTIONS, ...EVENT_HALL_FUNCTIONS, ...PUSH_FUNCTIONS, ...ACCESS_FUNCTIONS, "public.server_memberships_names", "public.server_memberships_venue", "public.server_rankings_venue", "public.server_claim_code_issue", "public.server_claim_undo", "public.server_signup_code", "public.server_signup_edit", "public.server_team_request_edit"].sort(),
      "only 0017's venue access functions, 0018's private code for a sign-up it just wrote, 0100's accounts functions, 0102's venue staff functions, 0140's rankings venue name, 0180's memberships functions, 0190's venue finder functions, 0200's push functions, 0227's and 0237's league finder, 0228's league hall, 0230's sign-up and team request corrections and 0232's device access, 0239's claim code and 0243's event at a hall functions: the other rules are in the server",
    );
    await db.exec(MIGRATION);
  }
  await db.close();
});

test("runout_server can load an event and read its revision with 0012's grants alone; the public roles cannot read the private copy", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  await db.query("select public.save_tournament($1, $2, $3, $4, 0)", ["load0001", KEY, JSON.stringify({ id: "load0001" }), JSON.stringify({ id: "load0001", secret: 1 })]);
  await db.exec("reset role");
  const server = pgliteStore(db);
  assert.deepEqual(await server.loadEvent("load0001", () => true), { priv: { id: "load0001", secret: 1 }, pub: { id: "load0001" }, rev: 1 });
  assert.equal(await server.readRev("load0001"), 1);
  for (const role of ["anon", "authenticated"] as const) {
    await refuses(() => pgliteStore(db, role).loadEvent("load0001", () => true), /permission denied/);
  }
  await db.close();
});

test("runout_server has no login, no special powers, and owns nothing", async () => {
  const db = await freshDatabase();
  const { rows } = await db.query<Record<string, boolean>>(
    `select rolcanlogin, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls
       from pg_roles where rolname = 'runout_server'`,
  );
  assert.deepEqual(rows[0], {
    rolcanlogin: false,
    rolsuper: false,
    rolinherit: false,
    rolcreaterole: false,
    rolcreatedb: false,
    rolreplication: false,
    rolbypassrls: false,
  });
  const owned = await db.query("select c.relname from pg_class c join pg_roles r on r.oid = c.relowner where r.rolname = 'runout_server'");
  assert.equal(owned.rows.length, 0);
  const member = await db.query("select 1 from pg_auth_members m join pg_roles r on r.oid = m.member where r.rolname = 'runout_server'");
  assert.equal(member.rows.length, 0, "it is in no other role, so it inherits nothing");
  await db.close();
});

test("a login turned on by hand survives running the scripts again, and the new columns keep their values", async () => {
  const db = await freshDatabase();
  await db.exec("alter role runout_server login");
  await db.exec(`
    insert into public.tournaments (id, state) values ('rerun001', '{"id":"rerun001"}');
    insert into public.tournament_keys (id, key_hash, last_save_id, last_save_hash) values ('rerun001', 'h', 'save-1', 'body-hash');
  `);
  await db.exec(MIGRATION);
  assert.equal((await db.query<{ rolcanlogin: boolean }>("select rolcanlogin from pg_roles where rolname = 'runout_server'")).rows[0].rolcanlogin, true);
  assert.deepEqual((await db.query("select last_save_id, last_save_hash from public.tournament_keys where id = 'rerun001'")).rows[0], { last_save_id: "save-1", last_save_hash: "body-hash" });
  await db.close();
});

test("as runout_server: no deletes, no other tables, and the constraints still refuse a bad row", async () => {
  const db = await freshDatabase();
  await db.exec("set role runout_server");
  await db.exec(`insert into public.tournaments (id, state, rev) values ('server01', '{"id":"server01"}', 1)`);
  // A null key hash is the #156 hole in another shape: the table refuses it even if server code had a bug.
  await refuses(() => db.query("insert into public.tournament_keys (id, key_hash) values ('server01', null)"), /null value in column "key_hash"/);
  await refuses(() => db.query("insert into public.tournament_keys (id, key_hash) values ('nothere1', 'h')"), /foreign key/);
  await refuses(() => db.query("insert into public.tournaments (id, state, rev) values ('server01', '{}', 1)"), /duplicate key/);
  await refuses(() => db.query("insert into public.tournaments (id, state) values ('server02', null)"), /null value in column "state"/);
  await refuses(() => db.query("delete from public.tournaments where id = 'server01'"), /permission denied/);
  await db.exec(`insert into public.tournament_keys (id, key_hash) values ('server01', 'h')`);
  // A save never changes an id or a key: the role cannot either.
  await refuses(() => db.query("update public.tournament_keys set key_hash = 'mine' where id = 'server01'"), /permission denied/);
  await refuses(() => db.query("update public.tournament_keys set id = 'server09' where id = 'server01'"), /permission denied/);
  await refuses(() => db.query("update public.tournaments set id = 'server09' where id = 'server01'"), /permission denied/);
  const saved = await db.query(`update public.tournaments set state = '{"id":"server01","n":2}', rev = 2, updated_at = now() where id = 'server01'`);
  assert.equal(saved.affectedRows, 1, "the columns a save writes can be updated");
  await refuses(() => db.query("select * from public.matches"), /permission denied/);
  await refuses(() => db.query("select * from venue.tables"), /permission denied/);
  await refuses(() => db.query(`select public.save_tournament('server03', '${KEY}', '{"id":"server03"}')`), /permission denied/);
  await db.close();
});

test("0014, as runout_server: a sign-up's rows can be written, and the tables still refuse a duplicate, a delete and a change of who or where", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  await db.query(`select public.save_tournament('signup01', '${KEY}', '{"id":"signup01","status":"setup"}', '{"id":"signup01"}', 0)`);
  await db.query(`select public.save_tournament('signup02', '${KEY}', '{"id":"signup02","status":"setup"}', '{"id":"signup02"}', 0)`);
  await db.query(`select public.set_signup('signup01', '${KEY}', true, 16)`);
  await db.exec("set role runout_server");
  const locked = await db.query("select open, cap from public.signup_settings where event_id = 'signup01' for update");
  assert.deepEqual(locked.rows, [{ open: true, cap: 16 }], "the sign-up can lock the event's settings row");
  const { rows } = await db.query<{ id: string }>("insert into public.players (name, phone, phone_key) values ('Ann', '416-555-0101', '4165550101') returning id");
  const ann = rows[0].id;
  await db.query("insert into public.registrations (event_id, player_id, name, phone, status) values ('signup01', $1, 'Ann', '416-555-0101', 'confirmed')", [ann]);
  // The database still refuses a second sign-up of one player for one event, and a second player with one phone.
  await refuses(() => db.query("insert into public.registrations (event_id, player_id, name, phone, status) values ('signup01', $1, 'Ann', '416-555-0101', 'waitlisted')", [ann]), /duplicate key/);
  await refuses(() => db.query("insert into public.players (name, phone, phone_key) values ('Not Ann', '(416) 555-0101', '4165550101')"), /duplicate key/);
  await refuses(() => db.query("insert into public.registrations (event_id, player_id, name, phone, status) values ('signup01', $1, 'Ann', '416', 'paid')", [ann]), /check constraint/);
  // No deletes, no changing a player, and a registration never moves to another event, player or source.
  await refuses(() => db.query("delete from public.registrations"), /permission denied/);
  await refuses(() => db.query("delete from public.players"), /permission denied/);
  await refuses(() => db.query("update public.players set name = 'Taken'"), /permission denied/);
  await refuses(() => db.query("update public.registrations set event_id = 'signup02'"), /permission denied/);
  await refuses(() => db.query("update public.registrations set player_id = player_id"), /permission denied/);
  await refuses(() => db.query("update public.registrations set source = 'director'"), /permission denied/);
  await refuses(() => db.query("update public.registrations set entry_id = null"), /permission denied/);
  await refuses(() => db.query("delete from public.signup_settings"), /permission denied/);
  const back = await db.query("update public.registrations set status = 'withdrawn' where event_id = 'signup01'");
  assert.equal(back.affectedRows, 1, "a status can change, as rejoining after withdrawing needs");
  await db.close();
});

/** Columns `role` may insert into on `table`, where it has no insert on the whole table. */
async function insertableColumns(db: PGlite, role: string, table: string) {
  const { rows } = await db.query<{ col: string }>(
    `select a.attname as col from pg_attribute a
      where a.attrelid = $2::regclass and a.attnum > 0 and not a.attisdropped and has_column_privilege($1, a.attrelid, a.attnum, 'INSERT')
      order by 1`,
    [role, table],
  );
  return rows.map((r) => r.col);
}

test("0016, as runout_server: the sign-up settings row can be added, locked and written (open and cap), never deleted or moved, also after a re-run", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  await db.query(`select public.save_tournament('signup01', '${KEY}', '{"id":"signup01","status":"setup"}', '{"id":"signup01"}', 0)`);
  await db.query(`select public.save_tournament('signup02', '${KEY}', '{"id":"signup02","status":"setup"}', '{"id":"signup02"}', 0)`);
  await db.query(`select public.set_signup('signup01', '${KEY}', true, 16)`);
  await db.exec("reset role");
  for (let run = 0; run < 2; run++) {
    assert.deepEqual(await insertableColumns(db, "runout_server", "public.signup_settings"), ["cap", "event_id", "open"], `run ${run + 1}`);
    await db.exec("set role runout_server");
    await db.exec("begin");
    const locked = await db.query("select open, cap from public.signup_settings where event_id = 'signup01' for update");
    assert.deepEqual(locked.rows, [{ open: run === 0, cap: run === 0 ? 16 : 8 }], `run ${run + 1}: the row can still be locked`);
    const written = await db.query("update public.signup_settings set open = false, cap = 8 where event_id = 'signup01'");
    assert.equal(written.affectedRows, 1, "open and cap can be written");
    await db.exec("commit");
    await db.query("insert into public.signup_settings (event_id, open, cap) values ('signup02', true, null) on conflict (event_id) do nothing");
    // Never the event id, never a delete, and the table's own check still holds.
    await refuses(() => db.query("update public.signup_settings set event_id = 'signup02' where event_id = 'signup01'"), /permission denied/);
    await refuses(() => db.query("delete from public.signup_settings"), /permission denied/);
    await refuses(() => db.query("update public.signup_settings set cap = 201 where event_id = 'signup01'"), /check constraint/);
    await refuses(() => db.query("insert into public.signup_settings (event_id, open) values ('nothere1', true)"), /foreign key/);
    await db.exec("reset role");
    assert.deepEqual((await db.query("select event_id, open, cap from public.signup_settings order by event_id")).rows, [
      { event_id: "signup01", open: false, cap: 8 },
      { event_id: "signup02", open: true, cap: null },
    ]);
    await db.exec(MIGRATION);
  }
  const { rows } = await db.query<{ policyname: string; cmd: string; roles: string[]; qual: string | null; with_check: string | null }>(
    "select policyname, cmd, roles::text[] as roles, qual, with_check from pg_policies where schemaname = 'public' and tablename = 'signup_settings' order by policyname",
  );
  assert.deepEqual(rows, [
    { policyname: "server adds sign-up settings", cmd: "INSERT", roles: ["runout_server"], qual: null, with_check: "true" },
    { policyname: "server reads sign-up settings", cmd: "SELECT", roles: ["runout_server"], qual: "true", with_check: null },
    { policyname: "server writes sign-up settings", cmd: "UPDATE", roles: ["runout_server"], qual: "true", with_check: "true" },
  ]);
  await db.close();
});

test("0016 changes nothing for the public roles: they still reach sign-up settings only through set_signup", async () => {
  const db = await freshDatabase();
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    await refuses(() => db.query("select * from public.signup_settings"), /permission denied/);
    await refuses(() => db.query("update public.signup_settings set open = true"), /permission denied/);
  }
  await db.exec("reset role");
  await db.close();
});

test("0014 changes nothing for the public roles: they still read no contact details and write the sign-up tables only through register_player", async () => {
  const db = await freshDatabase();
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    await refuses(() => db.query("select * from public.players"), /permission denied/);
    await refuses(() => db.query("select * from public.registrations"), /permission denied/);
    await refuses(() => db.query("insert into public.players (name, phone, phone_key) values ('x', '1', '1')"), /permission denied/);
  }
  await db.exec("reset role");
  await db.close();
});

test("the public roles can write neither event table directly: 0008 refuses tournaments outright, keys stay closed as before 0012", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  await db.query(`select public.save_tournament('anonsave', '${KEY}', '{"id":"anonsave"}', '{"id":"anonsave"}', 0)`);
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    // Before 0008 row security stopped these (an error or no rows changed); now the privilege itself is gone.
    await refuses(() => db.query(`insert into public.tournaments (id, state) values ('${role}01', '{}')`), /permission denied/);
    await refuses(() => db.query(`update public.tournaments set state = '{"id":"anonsave","n":"taken"}' where id = 'anonsave'`), /permission denied/);
    await refuses(() => db.query(`delete from public.tournaments where id = 'anonsave'`), /permission denied/);
    await refuses(() => db.query("select * from public.tournament_keys"), /permission denied/);
    await refuses(() => db.query(`insert into public.tournament_keys (id, key_hash) values ('anonsave', 'h')`), /permission denied/);
    await refuses(() => db.query(`update public.tournament_keys set last_save_id = 'x'`), /permission denied/);
  }
  await db.exec("reset role");
  const { rows } = await db.query<{ state: object; rev: number }>("select state, rev from public.tournaments where id = 'anonsave'");
  assert.deepEqual(rows, [{ state: { id: "anonsave" }, rev: 1 }]);
  await db.close();
});

test("every table has row security on, and the public roles' write policies can only shrink", async () => {
  const db = await freshDatabase();
  const off = await db.query<{ name: string }>(
    `select n.nspname || '.' || c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'venue') and c.relkind in ('r', 'p') and not c.relrowsecurity`,
  );
  assert.deepEqual(off.rows, []);
  // Policies that let anon, authenticated or everyone write. The venue ones move to the server in slices 5 to 7.
  const { rows } = await db.query<{ policy: string }>(
    `select schemaname || '.' || tablename || ' ' || policyname || ' (' || cmd || ')' as policy from pg_policies
      where cmd <> 'SELECT' and roles && array['anon', 'authenticated', 'public']::name[]
      order by 1`,
  );
  assert.deepEqual(
    rows.map((r) => r.policy),
    [
      "venue.invites invites_delete (DELETE)",
      "venue.rates rates_add (INSERT)",
      "venue.rates rates_change (UPDATE)",
      "venue.rates rates_delete (DELETE)",
      "venue.sessions sessions_change (UPDATE)",
      "venue.sessions sessions_start (INSERT)",
      "venue.staff staff_change (UPDATE)",
      "venue.staff staff_delete (DELETE)",
      "venue.tables tables_add (INSERT)",
      "venue.tables tables_change (UPDATE)",
      "venue.tables tables_delete (DELETE)",
      "venue.venues venues_change (UPDATE)",
      "venue.venues venues_delete (DELETE)",
    ],
  );
  await db.close();
});

test("0012 may run before 0007 to 0010, which are waiting in open pull requests, 0016 skips the unused 0015, and 0018 skips #229's 0017; any other gap still stops the run", () => {
  assert.deepEqual(WAITING_FOR, ["0007", "0008", "0009", "0010", "0015", "0017", "0221", "0222", "0223", "0224", "0225", "0227", "0228", "0229", "0230", "0231", "0232", "0233", "0234", "0237", "0238", "0240", "0241", "0242", "0244"]);
  const dev = ["0001_a.sql", "0002_b.sql", "0003_c.sql", "0004_d.sql", "0005_e.sql", "0006_f.sql", "0011_signup_codes.sql"];
  assert.deepEqual(migrationOrder([...dev, "0012_server_role.sql"]), [...dev, "0012_server_role.sql"]);
  assert.deepEqual(migrationOrder([...dev, "0007_g.sql", "0012_server_role.sql"]), [...dev, "0007_g.sql", "0012_server_role.sql"].sort(), "some have landed");
  assert.throws(() => migrationOrder([...dev, "0013_next.sql"]), /0012 is missing: after 0011_signup_codes\.sql comes 0013_next\.sql/);
  assert.throws(() => migrationOrder(dev.filter((f) => !f.startsWith("0011")).concat("0012_server_role.sql")), /0011 is missing/, "0011 is on dev now, so it may not be skipped");
  assert.throws(() => migrationOrder([...dev, "0012_a.sql", "0012_b.sql"]), /0012 is used twice/);
  assert.throws(() => migrationOrder([...dev, "0012_server_role.sql"], []), /0007 is missing/, "with nothing waiting, the gap is refused");
  const slices = [...dev, "0012_server_role.sql", "0013_api_limits.sql", "0014_server_signups.sql"];
  assert.deepEqual(migrationOrder([...slices, "0016_server_signup_admin.sql"]), [...slices, "0016_server_signup_admin.sql"], "0015 is unused (#137 moved to 0011)");
  assert.throws(() => migrationOrder([...slices, "0017_next.sql"]), /0016 is missing/, "only the numbers given out may be skipped");
  const withAdmin = [...slices, "0016_server_signup_admin.sql"];
  assert.deepEqual(migrationOrder([...withAdmin, "0018_server_signup_codes.sql"]), [...withAdmin, "0018_server_signup_codes.sql"], "0017 is #229's, still open");
  assert.deepEqual(
    migrationOrder([...withAdmin, "0017_server_venue_access.sql", "0018_server_signup_codes.sql"]),
    [...withAdmin, "0017_server_venue_access.sql", "0018_server_signup_codes.sql"],
    "and once #229 lands",
  );
  assert.throws(() => migrationOrder([...withAdmin, "0018_server_signup_codes.sql", "0019_next.sql", "0019_other.sql"]), /0019 is used twice/);
  // Team blocks (BLOCK_STARTS): a block's first number may follow a gap; inside a block, no gaps.
  const landed = [...withAdmin, "0017_server_venue_access.sql", "0018_server_signup_codes.sql"];
  assert.deepEqual(BLOCK_STARTS, [100, 120, 140, 160, 180, 190, 200, 221]);
  assert.deepEqual(migrationOrder([...landed, "0140_rankings.sql"]), [...landed, "0140_rankings.sql"], "a block may start before the ones under it");
  assert.deepEqual(migrationOrder([...landed, "0100_a.sql", "0101_b.sql", "0140_c.sql"]), [...landed, "0100_a.sql", "0101_b.sql", "0140_c.sql"]);
  assert.throws(() => migrationOrder([...landed, "0140_a.sql", "0142_b.sql"]), /0141 is missing/, "no gap inside a block");
  assert.throws(() => migrationOrder([...landed, "0141_a.sql"]), /0140 is missing/, "only a block's first number may follow a gap");
  // Inside a block, a number given to an open pull request may be skipped too: 0226 (team sign-ups) skips 0221 to 0225 until they land.
  const phone = [...landed, "0200_push_tokens.sql"];
  assert.deepEqual(migrationOrder([...phone, "0226_team_signups.sql"]).at(-1), "0226_team_signups.sql");
  assert.deepEqual(migrationOrder([...phone, "0221_a.sql", "0222_b.sql", "0226_team_signups.sql"]).slice(-3), ["0221_a.sql", "0222_b.sql", "0226_team_signups.sql"]);
  assert.throws(() => migrationOrder([...phone, "0227_next.sql"]), /0226 is missing/, "0226 itself is not waiting");
  assert.throws(() => migrationOrder([...phone, "0226_team_signups.sql"], WAITING_FOR.filter((n) => n < "0221")), /0221 is missing/, "without 0221 to 0225 waiting, the gap is refused");
  // 0229 (admin screens) skips 0227 and 0228 (league finder, league hall) until they land, and runs after them once they do.
  const teams = [...phone, "0226_team_signups.sql"];
  assert.deepEqual(migrationOrder([...teams, "0229_admin_people.sql"]).at(-1), "0229_admin_people.sql");
  assert.deepEqual(migrationOrder([...teams, "0227_a.sql", "0228_b.sql", "0229_admin_people.sql"]).slice(-3), ["0227_a.sql", "0228_b.sql", "0229_admin_people.sql"]);
  // 0230 (sign-up corrections) skips 0227 to 0229, open pull requests, until they land.
  assert.deepEqual(migrationOrder([...teams, "0230_signup_corrections.sql"]).at(-1), "0230_signup_corrections.sql");
  assert.deepEqual(
    migrationOrder([...teams, "0227_a.sql", "0228_b.sql", "0229_c.sql", "0230_signup_corrections.sql"]).slice(-4),
    ["0227_a.sql", "0228_b.sql", "0229_c.sql", "0230_signup_corrections.sql"],
  );
  // 0231 (the complete account export) skips 0227 to 0230 (league finder, league hall, admin screens, sign-up corrections) until they land, and runs after them once they do.
  assert.deepEqual(migrationOrder([...teams, "0231_account_export_complete.sql"]).at(-1), "0231_account_export_complete.sql");
  assert.deepEqual(
    migrationOrder([...teams, "0227_a.sql", "0228_b.sql", "0229_c.sql", "0230_d.sql", "0231_account_export_complete.sql"]).slice(-5),
    ["0227_a.sql", "0228_b.sql", "0229_c.sql", "0230_d.sql", "0231_account_export_complete.sql"],
  );
  // 0232 (device access) skips 0227 to 0231 until they land, and runs after them once they do.
  assert.deepEqual(migrationOrder([...teams, "0232_device_access.sql"]).at(-1), "0232_device_access.sql");
  assert.deepEqual(
    migrationOrder([...teams, "0227_a.sql", "0228_b.sql", "0229_c.sql", "0230_d.sql", "0231_e.sql", "0232_device_access.sql"]).slice(-6),
    ["0227_a.sql", "0228_b.sql", "0229_c.sql", "0230_d.sql", "0231_e.sql", "0232_device_access.sql"],
  );
  // 0233 (sign-in email) skips 0227 to 0232 until those open pull requests land.
  assert.deepEqual(migrationOrder([...teams, "0233_account_email_change.sql"]).at(-1), "0233_account_email_change.sql");
  assert.deepEqual(migrationOrder([...teams, "0227_a.sql", "0230_b.sql", "0233_account_email_change.sql"]).slice(-3), ["0227_a.sql", "0230_b.sql", "0233_account_email_change.sql"]);
  // 0234 (one device key for one thing) skips 0227 to 0233 until they land.
  assert.deepEqual(migrationOrder([...teams, "0234_device_access_one.sql"]).at(-1), "0234_device_access_one.sql");
  assert.deepEqual(migrationOrder([...teams, "0232_a.sql", "0233_b.sql", "0234_device_access_one.sql"]).slice(-3), ["0232_a.sql", "0233_b.sql", "0234_device_access_one.sql"]);
  // 0235 (the retention jobs) and 0236 (devices in Download my data) skip 0233 and 0234 (PR 394) until they land, and run after them once they do; 0237 may not skip 0236.
  const exportPair = ["0235_retention_jobs.sql", "0236_account_export_access.sql"];
  assert.deepEqual(migrationOrder([...teams, "0232_a.sql", ...exportPair]).slice(-3), ["0232_a.sql", ...exportPair]);
  assert.deepEqual(migrationOrder([...teams, "0232_a.sql", "0233_b.sql", "0234_c.sql", ...exportPair]).slice(-4), ["0233_b.sql", "0234_c.sql", ...exportPair]);
  assert.throws(() => migrationOrder([...teams, "0232_a.sql", "0236_account_export_access.sql"]), /0235 is missing/, "0236 needs 0235");
  assert.throws(() => migrationOrder([...teams, "0232_a.sql", ...exportPair, "0237_next.sql"].filter((f) => f !== "0236_account_export_access.sql")), /0236 is missing/, "0236 itself is not waiting");
  // 0239 (claiming past results) skips 0237 and 0238, this wave's open pull requests, and runs after them once they land; 0239 itself is not waiting.
  assert.deepEqual(migrationOrder([...teams, "0232_a.sql", ...exportPair, "0239_player_claims.sql"]).slice(-2), ["0236_account_export_access.sql", "0239_player_claims.sql"]);
  assert.deepEqual(
    migrationOrder([...teams, "0232_a.sql", ...exportPair, "0237_a.sql", "0238_b.sql", "0239_player_claims.sql"]).slice(-3),
    ["0237_a.sql", "0238_b.sql", "0239_player_claims.sql"],
  );
  assert.throws(() => migrationOrder([...teams, "0232_a.sql", ...exportPair, "0240_next.sql"]), /0239 is missing/, "0239 itself is not waiting");
  // 0245 (merging duplicate players) skips 0244 (the members download, PR 409) until it lands; 0243 itself is not waiting.
  const hall = [...teams, "0232_a.sql", ...exportPair, "0239_player_claims.sql", "0243_event_hall_requests.sql"];
  assert.deepEqual(migrationOrder([...hall, "0245_player_merge.sql"]).slice(-2), ["0243_event_hall_requests.sql", "0245_player_merge.sql"]);
  assert.deepEqual(migrationOrder([...hall, "0244_a.sql", "0245_player_merge.sql"]).slice(-2), ["0244_a.sql", "0245_player_merge.sql"]);
  assert.throws(() => migrationOrder([...hall.filter((f) => !f.startsWith("0243")), "0245_player_merge.sql"]), /0243 is missing/, "0243 itself is not waiting");
});

test("0017, as runout_server: no venue table, only the approved functions, each checking the caller's venue role; also after a re-run", async () => {
  const db = await freshDatabase();
  const [ann, bob, cal] = ["00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b", "00000000-0000-4000-8000-00000000000c"];
  await db.query("insert into auth.users (id) values ($1), ($2), ($3)", [ann, bob, cal]);
  for (let run = 0; run < 2; run++) {
    const { rows } = await db.query<{ usage: boolean }>("select has_schema_privilege('runout_server', 'venue', 'usage') as usage");
    assert.equal(rows[0].usage, false, `run ${run + 1}: no usage on the venue schema`);
    const policies = await db.query("select 1 from pg_policies where schemaname = 'venue' and 'runout_server' = any(roles)");
    assert.equal(policies.rows.length, 0, "no policy for the server's login");
    const fns = await db.query<{ name: string; definer: boolean; config: string[] | null }>(
      `select p.proname as name, p.prosecdef as definer, p.proconfig as config from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname like 'server\\_%' order by 1`,
    );
    // 0018 (#137) adds the sign-up code, 0100 the accounts functions, 0102 the venue staff functions 0140 the rankings venue name, 0180 the memberships functions, 0190 the venue finder functions, 0200 the push functions, 0227 the league finder, 0228 the league hall, 0230 the sign-up and team request corrections and 0232 the device access functions: held to the same rules.
    assert.deepEqual(fns.rows.map((f) => `public.${f.name}`), [...VENUE_FUNCTIONS, ...VENUE_STAFF_FUNCTIONS, ...ACCOUNT_FUNCTIONS, ...VENUE_FINDER_FUNCTIONS, ...LEAGUE_FINDER_FUNCTIONS, ...LEAGUE_HALL_FUNCTIONS, ...EVENT_HALL_FUNCTIONS, ...PUSH_FUNCTIONS, ...ACCESS_FUNCTIONS, "public.server_memberships_names", "public.server_memberships_venue", "public.server_rankings_venue", "public.server_claim_code_issue", "public.server_claim_undo", "public.server_signup_code", "public.server_signup_edit", "public.server_team_request_edit"].sort());
    for (const f of fns.rows) {
      assert.equal(f.definer, true, `${f.name} is security definer`);
      assert.deepEqual(f.config, ['search_path=""'], `${f.name} fixes its search_path`);
    }
    await db.exec(MIGRATION);
  }
  // An earlier draft's table grants and policies are taken back by a re-run.
  await db.exec(`grant usage on schema venue to runout_server; grant select on venue.venues to runout_server;
    create policy "server runs venue access" on venue.venues for all to runout_server using (true) with check (true);`);
  await db.exec(MIGRATION);
  assert.deepEqual((await tableGrants(db, "runout_server")).filter((g) => g.startsWith("venue.")), []);
  assert.equal((await db.query("select 1 from pg_policies where schemaname = 'venue' and 'runout_server' = any(roles)")).rows.length, 0);

  await db.exec("set role runout_server");
  // No venue table, directly, at all.
  for (const sql of ["select * from venue.venues", "select * from venue.staff", "select * from venue.invites", "select * from venue.rates", "select * from venue.sessions", "select * from venue.tables"]) {
    await refuses(() => db.query(sql), /permission denied/);
  }
  const made = await db.query<{ id: string }>("select id from public.server_venue_create($1, 'Hall', 'UTC')", [ann]);
  const id = made.rows[0].id;
  assert.equal((await db.query<{ r: string }>("select public.server_venue_role($1, $2) as r", [id, ann])).rows[0].r, "owner");
  const invite = await db.query<{ r: string }>("select public.server_venue_add_invite($1, $2, 'staff', 'h1', now() + interval '1 day')::text as r", [id, ann]);
  await db.exec("begin");
  const locked = await db.query<{ id: string }>("select id from public.server_invite_lock('h1', $1)", [bob]);
  assert.equal(locked.rows[0].id, invite.rows[0].r);
  assert.equal((await db.query<{ r: boolean }>("select public.server_invite_accept($1, $2, now()) as r", [invite.rows[0].r, bob])).rows[0].r, true);
  await db.exec("commit");
  // Bob is staff now: each function checks the caller's role itself, whatever the server asks.
  const asBob: [string, unknown[]][] = [
    ["select public.server_venue_member_role($1, $2, $3)", [id, bob, ann]],
    ["select public.server_venue_owners($1, $2)", [id, bob]],
    ["select * from public.server_venue_currency_use($1, $2)", [id, bob]],
    ["select * from public.server_venue_put_settings($1, $2, 'X', 'UTC', 'CAD', 0, 3, '[]', null, null)", [id, bob]],
    ["select public.server_venue_set_role($1, $2, $2, 'owner')", [id, bob]],
    ["select public.server_venue_remove_member($1, $2, $3)", [id, bob, ann]],
    ["select public.server_venue_add_invite($1, $2, 'owner', 'h2', now() + interval '1 day')", [id, bob]],
    ["select public.server_venue_cancel_invite($1, $2, $3)", [id, bob, invite.rows[0].r]],
  ];
  for (const [sql, params] of asBob) await refuses(() => db.query(sql, params), /venue role/);
  // Someone not on the staff (Cal) gets neither a lock nor the venue's settings, only their own (null) role.
  const outsider = await db.query<{ id: string | null; name: string | null; role: string | null }>("select id, name, role from public.server_venue_lock($1, $2)", [id, cal]);
  assert.deepEqual(outsider.rows, [{ id: null, name: null, role: null }]);
  const staff = await db.query<{ id: string | null; role: string | null }>("select id, role from public.server_venue_lock($1, $2)", [id, bob]);
  assert.deepEqual(staff.rows, [{ id: null, role: "staff" }]);
  // keep_an_owner still guards the last owner, and check_venue a bad time zone.
  await refuses(() => db.query("select public.server_venue_remove_member($1, $2, $2)", [id, ann]), /owner/);
  await refuses(() => db.query("select * from public.server_venue_put_settings($1, $2, 'X', 'Mars/Olympus', 'CAD', 0, 3, '[]', null, null)", [id, ann]), /time zone/i);
  // A used invite can't be used again, even by a caller who skips the server's checks.
  await refuses(() => db.query("select public.server_invite_accept($1, $2, now())", [invite.rows[0].r, cal]), /can not be used/);
  // Already on the staff: false, nothing written.
  const again = await db.query<{ r: string }>("select public.server_venue_add_invite($1, $2, 'manager', 'h3', now() + interval '1 day')::text as r", [id, ann]);
  assert.equal((await db.query<{ r: boolean }>("select public.server_invite_accept($1, $2, now()) as r", [again.rows[0].r, bob])).rows[0].r, false);
  await db.exec("reset role");
  assert.deepEqual((await db.query("select accepted_at from venue.invites where token_hash = 'h3'")).rows, [{ accepted_at: null }]);
  await db.close();
});

test("0017's functions are for runout_server alone: anon and authenticated can't run them", async () => {
  const db = await freshDatabase();
  for (const role of ["anon", "authenticated"]) {
    const theirs = (await executable(db, role)).filter((f) => VENUE_FUNCTIONS.includes(f) || VENUE_STAFF_FUNCTIONS.includes(f) || VENUE_STAFF_HELPERS.includes(f) || f === "venue.server_require_role");
    assert.deepEqual(theirs, [], role);
    // 0200's push functions and its trigger are no more theirs than 0017's.
    assert.deepEqual((await executable(db, role)).filter((f) => PUSH_FUNCTIONS.includes(f) || PUSH_HELPERS.includes(f)), [], `${role}: 0200`);
    // 0227's league finder and its row helper are the server's alone too.
    assert.deepEqual((await executable(db, role)).filter((f) => LEAGUE_FINDER_FUNCTIONS.includes(f) || f === "public.league_found_json"), [], `${role}: 0227`);
    assert.deepEqual((await executable(db, role)).filter((f) => LEAGUE_HALL_FUNCTIONS.includes(f) || LEAGUE_HALL_HELPERS.includes(f)), [], `${role}: 0228`);
    assert.deepEqual((await executable(db, role)).filter((f) => EVENT_HALL_FUNCTIONS.includes(f) || EVENT_HALL_HELPERS.includes(f)), [], `${role}: 0243`);
  }
  assert.deepEqual((await executable(db, "runout_server")).filter((f) => EVENT_HALL_HELPERS.includes(f)), [], "0243's helpers are only called from inside its functions");
  assert.deepEqual((await executable(db, "runout_server")).filter((f) => PUSH_HELPERS.includes(f)), [], "0200's purge and trigger run only as the cron job and a trigger");
  assert.ok(!(await executable(db, "runout_server")).includes("public.league_found_json"), "0227's row helper is only called from inside its finder functions");
  assert.deepEqual((await executable(db, "runout_server")).filter((f) => LEAGUE_HALL_HELPERS.includes(f)), [], "0228's helpers are only called from inside its functions");
  assert.ok(!(await executable(db, "runout_server")).includes("venue.server_require_role"), "the role check is only called from inside the functions");
  await db.exec("set role authenticated");
  await refuses(() => db.query("select * from public.server_venue_create('00000000-0000-4000-8000-00000000000a', 'Hall', 'UTC')"), /permission denied/);
  await db.exec("reset role");
  await db.close();
});

test("0017 changes nothing for the public roles: their venue grants and policies are 0005's and 0006's", async () => {
  const db = await freshDatabase();
  const venueOnly = (grants: string[]) => grants.filter((g) => g.startsWith("venue."));
  assert.deepEqual(venueOnly(await tableGrants(db, "anon")), []);
  assert.deepEqual(venueOnly(await tableGrants(db, "authenticated")), [
    "venue.invites: DELETE, SELECT",
    "venue.rates: DELETE, INSERT, SELECT, UPDATE",
    "venue.sessions: SELECT",
    "venue.staff: DELETE, SELECT",
    "venue.tables: DELETE, INSERT, SELECT, UPDATE",
    "venue.venues: DELETE, SELECT",
  ]);
  const { rows } = await db.query<{ p: string }>(
    "select tablename || '.' || policyname || ' ' || roles::text as p from pg_policies where schemaname = 'venue' and not ('runout_server' = any(roles)) order by 1",
  );
  assert.deepEqual(
    rows.map((r) => r.p),
    [
      "invites.invites_delete",
      "invites.invites_read",
      "rates.rates_add",
      "rates.rates_change",
      "rates.rates_delete",
      "rates.rates_read",
      "sessions.sessions_change",
      "sessions.sessions_read",
      "sessions.sessions_start",
      "staff.staff_change",
      "staff.staff_delete",
      "staff.staff_read",
      "tables.tables_add",
      "tables.tables_change",
      "tables.tables_delete",
      "tables.tables_read",
      "venues.venues_change",
      "venues.venues_delete",
      "venues.venues_read",
    ].map((p) => `${p} {authenticated}`),
    "0005's and 0006's policies, none added or dropped",
  );
  const others = await db.query("select 1 from pg_policies where schemaname = 'venue' and 'runout_server' = any(roles) and array_length(roles, 1) > 1");
  assert.equal(others.rows.length, 0, "no policy shares the server's with another role");
  await db.close();
});
