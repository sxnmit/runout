// 0120_leagues.sql (docs/specs/leagues.md, L1): the league schema is closed to
// the public roles, open to runout_server through its policies, and keeps its
// own shape: one active team per player per season, teams and fixtures inside
// their own season, results that add up to nothing outside their checks.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { MIGRATION, freshDatabase, migrationOrder } from "../src/local.ts";

const LEAGUES = readFileSync(new URL("../supabase/migrations/0120_leagues.sql", import.meta.url), "utf8");
const HASH = "a".repeat(64);
const hash = (c: string) => c.repeat(64);

async function asRole(db: PGlite, role: string) {
  await db.exec("reset role");
  await db.exec(`set role ${role}`);
}

async function refuses(p: Promise<unknown>, pattern: RegExp) {
  await assert.rejects(p, (e: Error) => pattern.test(e.message));
}

/** A league with one season, two divisions, two teams in division A, one in B, and three players. */
async function seed(db: PGlite) {
  await asRole(db, "runout_server");
  const one = async (sql: string, params: unknown[] = []) => (await db.query<{ id: string }>(sql, params)).rows[0].id;
  const league = await one("insert into league.leagues (name) values ('Tuesday 8-ball') returning id");
  await db.query("insert into league.operator_keys (league_id, key_hash) values ($1, $2)", [league, HASH]);
  const season = await one(
    "insert into league.seasons (league_id, name, game_type, starts_on, weekday, games_per_match) values ($1, 'Winter', '8-ball', '2027-01-12', 2, 9) returning id",
    [league],
  );
  const divA = await one("insert into league.divisions (season_id, name) values ($1, 'A') returning id", [season]);
  const divB = await one("insert into league.divisions (season_id, name) values ($1, 'B') returning id", [season]);
  const team = (name: string, div: string, c: string) =>
    one("insert into league.teams (season_id, division_id, name, captain_code_hash, join_code_hash) values ($1, $2, $3, $4, $5) returning id", [season, div, name, HASH, hash(c)]);
  const t1 = await team("Sharks", divA, "1");
  const t2 = await team("Rails", divA, "2");
  const t3 = await team("Kicks", divB, "3");
  await db.exec("reset role");
  const player = (n: string, phone: string) => one("insert into public.players (name, phone, phone_key) values ($1, $2, $2) returning id", [n, phone]);
  const p1 = await player("Ann", "+14165550001");
  const p2 = await player("Bob", "+14165550002");
  await asRole(db, "runout_server");
  return { league, season, divA, divB, t1, t2, t3, p1, p2, one };
}

test("0120 runs twice with no error", async () => {
  const db = await freshDatabase();
  await db.exec(LEAGUES);
  await db.exec(MIGRATION);
  const { rows } = await db.query<{ n: number }>("select count(*)::int as n from pg_tables where schemaname = 'league'");
  assert.equal(rows[0].n, 9);
  await db.close();
});

test("anon and authenticated can't read or write any league table, use the schema or run anything in it", async () => {
  const db = await freshDatabase();
  await seed(db);
  for (const role of ["anon", "authenticated"]) {
    await asRole(db, role);
    for (const t of ["leagues", "operator_keys", "seasons", "divisions", "teams", "roster", "fixtures", "results", "result_history"]) {
      await refuses(db.query(`select * from league.${t}`), /permission denied/);
    }
    await refuses(db.query("insert into league.leagues (name) values ('x')"), /permission denied/);
  }
  await db.exec("reset role");
  const { rows } = await db.query<{ grantee: string }>(
    "select distinct grantee from information_schema.role_table_grants where table_schema = 'league' and grantee in ('anon', 'authenticated', 'PUBLIC')",
  );
  assert.deepEqual(rows, []);
  await db.close();
});

test("Supabase-style default grants to anon and authenticated are taken back", async () => {
  const db = await freshDatabase(`
    create schema league;
    alter default privileges in schema league grant all on tables to anon, authenticated;
    alter default privileges in schema league grant all on sequences to anon, authenticated;
    alter default privileges grant all on tables to anon, authenticated;
  `);
  const { rows } = await db.query<{ n: number }>(
    "select count(*)::int as n from information_schema.role_table_grants where table_schema = 'league' and grantee in ('anon', 'authenticated', 'PUBLIC')",
  );
  assert.equal(rows[0].n, 0);
  await asRole(db, "anon");
  await refuses(db.query("select * from league.teams"), /permission denied/);
  await db.close();
});

test("runout_server can't change an id, a parent or a creation time, and can't rewrite result history", async () => {
  const db = await freshDatabase();
  const s = await seed(db);
  await refuses(db.query("update league.teams set season_id = gen_random_uuid() where id = $1", [s.t1]), /permission denied/);
  await refuses(db.query("update league.leagues set created_at = now() where id = $1", [s.league]), /permission denied/);
  const fixture = await s.one(
    "insert into league.fixtures (season_id, division_id, week, play_date, home_team_id, away_team_id) values ($1, $2, 1, '2027-01-12', $3, $4) returning id",
    [s.season, s.divA, s.t1, s.t2],
  );
  await db.query("insert into league.result_history (fixture_id, after, by) values ($1, '{}', 'home')", [fixture]);
  await refuses(db.query("update league.result_history set by = 'operator'"), /permission denied/);
  await refuses(db.query("delete from league.result_history"), /permission denied/);
  await db.close();
});

test("one active team per player per season; a player who left can join another team", async () => {
  const db = await freshDatabase();
  const s = await seed(db);
  const add = (team: string, player: string) =>
    db.query("insert into league.roster (team_id, season_id, player_id, display_name) values ($1, $2, $3, 'Ann') returning id", [team, s.season, player]);
  const first = (await add(s.t1, s.p1)).rows[0] as { id: string };
  await refuses(add(s.t3, s.p1), /roster_one_team_per_season/);
  await db.query("update league.roster set left_at = now() where id = $1", [first.id]);
  await add(s.t3, s.p1);
  await add(s.t3, s.p2);
  await db.close();
});

test("teams, roster rows and fixtures stay inside their own season", async () => {
  const db = await freshDatabase();
  const s = await seed(db);
  const other = await s.one(
    "insert into league.seasons (league_id, name, game_type, starts_on, weekday, games_per_match) values ($1, 'Spring', '9-ball', '2027-04-06', 2, 7) returning id",
    [s.league],
  );
  await refuses(
    db.query("insert into league.teams (season_id, division_id, name, captain_code_hash, join_code_hash) values ($1, $2, 'Stray', $3, $4)", [other, s.divA, HASH, hash("9")]),
    /foreign key/,
  );
  await refuses(db.query("insert into league.roster (team_id, season_id, player_id, display_name) values ($1, $2, $3, 'Ann')", [s.t1, other, s.p1]), /foreign key/);
  await refuses(
    db.query("insert into league.fixtures (season_id, division_id, week, play_date, home_team_id, away_team_id) values ($1, $2, 1, '2027-04-06', $3, $4)", [other, s.divA, s.t1, s.t2]),
    /foreign key/,
  );
  await refuses(
    db.query("insert into league.fixtures (season_id, division_id, week, play_date, home_team_id, away_team_id) values ($1, $2, 1, '2027-01-12', $3, $3)", [s.season, s.divA, s.t1]),
    /check/,
  );
  await refuses(
    db.query("insert into league.fixtures (season_id, division_id, stage, week, play_date, home_team_id) values ($1, $2, 'playoff', 1, '2027-01-12', $3)", [s.season, s.divA, s.t1]),
    /check/,
  );
  await db.close();
});

test("season and result checks back up the domain rules", async () => {
  const db = await freshDatabase();
  const s = await seed(db);
  const season = (cols: string, vals: string) =>
    db.query(`insert into league.seasons (league_id, name, game_type, starts_on, weekday, games_per_match${cols}) values ($1, 'X', '8-ball', '2027-01-12', 2, 9${vals})`, [s.league]);
  await refuses(season(", roster_min, roster_max", ", 5, 4"), /check/);
  await refuses(season(", playoff_teams", ", 3"), /check/);
  await refuses(season(", points_win, points_tie", ", 1, 1"), /check/);
  await refuses(db.query("insert into league.seasons (league_id, name, game_type, starts_on, weekday, games_per_match) values ($1, 'X', 'snooker', '2027-01-12', 2, 9)", [s.league]), /check/);
  const fixture = await s.one(
    "insert into league.fixtures (season_id, division_id, week, play_date, home_team_id, away_team_id) values ($1, $2, 1, '2027-01-12', $3, $4) returning id",
    [s.season, s.divA, s.t1, s.t2],
  );
  await refuses(db.query("insert into league.results (fixture_id, home_games, away_games, entered_by, state) values ($1, 5, 4, 'home', 'confirmed')", [fixture]), /check/);
  await db.query("insert into league.results (fixture_id, home_games, away_games, entered_by) values ($1, 5, 4, 'home')", [fixture]);
  await db.close();
});

test("deleting a league takes its seasons, teams, rosters, fixtures and results with it", async () => {
  const db = await freshDatabase();
  const s = await seed(db);
  await db.query("insert into league.roster (team_id, season_id, player_id, display_name) values ($1, $2, $3, 'Ann')", [s.t1, s.season, s.p1]);
  const fixture = await s.one(
    "insert into league.fixtures (season_id, division_id, week, play_date, home_team_id, away_team_id) values ($1, $2, 1, '2027-01-12', $3, $4) returning id",
    [s.season, s.divA, s.t1, s.t2],
  );
  await db.query("insert into league.results (fixture_id, home_games, away_games, entered_by) values ($1, 5, 4, 'home')", [fixture]);
  await db.query("delete from league.leagues where id = $1", [s.league]);
  for (const t of ["seasons", "divisions", "teams", "roster", "fixtures", "results"]) {
    const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from league.${t}`);
    assert.equal(rows[0].n, 0, t);
  }
  await db.exec("reset role");
  const { rows } = await db.query<{ n: number }>("select count(*)::int as n from public.players");
  assert.equal(rows[0].n, 2, "players stay");
  await db.close();
});

test("a team's reserved block may follow any lower number; inside it numbers run on", () => {
  assert.deepEqual(migrationOrder(["0001_a.sql", "0120_leagues.sql", "0121_b.sql"], []), ["0001_a.sql", "0120_leagues.sql", "0121_b.sql"]);
  assert.deepEqual(migrationOrder(["0001_a.sql", "0100_acc.sql", "0120_leagues.sql", "0140_rank.sql"], []).length, 4);
  assert.throws(() => migrationOrder(["0001_a.sql", "0122_b.sql"], []), /0120 is missing/);
  assert.throws(() => migrationOrder(["0001_a.sql", "0120_a.sql", "0122_b.sql"], []), /0121 is missing/);
  assert.throws(() => migrationOrder(["0001_a.sql", "0050_x.sql"], []), /0002 is missing/);
});

// 0241 (decision 0048 D-N03, Reviewer PR 402): who holds a team's captain code is on record.
const HOLDER = readFileSync(new URL("../supabase/migrations/0241_league_code_holder.sql", import.meta.url), "utf8");

test("0241: one code holder per team, marked once on existing teams by the old rule, never again on a re-run; the server sets only the two flags", async () => {
  const db = await freshDatabase();
  // A database from before 0241: the column isn't there yet.
  await db.exec("drop index league.roster_one_code_holder; alter table league.roster drop column holds_code; alter table league.teams drop column code_from_operator;");
  const s = await seed(db);
  const at = (team: string) => `(select created_at from league.teams where id = '${team}')`;
  const row = (team: string, player: string | null, name: string, role: string, joined: string) =>
    s.one(`insert into league.roster (team_id, season_id, player_id, display_name, role, joined_at) values ($1, $2, $3, $4, $5, ${joined}) returning id`, [team, s.season, player, name, role]);
  // Sharks: its maker's row was written with the team (same time); Bob joined later. Rails: no row matches.
  const ann = await row(s.t1, s.p1, "Ann", "captain", at(s.t1));
  const bob = await row(s.t1, s.p2, "Bob", "player", "now() + interval '1 minute'");
  const rails = await row(s.t2, null, "Cy", "captain", "now() + interval '1 minute'");
  const holders = async () => (await db.query<{ id: string }>("select id from league.roster where holds_code order by id")).rows.map((r) => r.id);

  await db.exec("reset role");
  await db.exec(HOLDER);
  assert.deepEqual(await holders(), [ann], "only the row written with its team");
  assert.equal((await db.query<{ n: number }>("select count(*)::int as n from league.teams where code_from_operator")).rows[0].n, 0);

  await asRole(db, "runout_server");
  await refuses(db.query("update league.roster set holds_code = true where id = $1", [bob]), /roster_one_code_holder/);
  // The code changes hands (as a removal does): Sharks has no holder now.
  await db.query("update league.roster set holds_code = false where id = $1", [ann]);
  await db.query("update league.teams set code_from_operator = true where id = $1", [s.t1]);
  await refuses(db.query("update league.teams set created_at = now() where id = $1", [s.t1]), /permission denied/);
  await refuses(db.query("update league.roster set joined_at = now() where id = $1", [bob]), /permission denied/);
  // Running 0241 again (and the whole set) marks nothing: Ann's row still matches the old rule, but the backfill ran once.
  await db.exec("reset role");
  await db.exec(HOLDER);
  await db.exec(MIGRATION);
  assert.deepEqual(await holders(), []);
  await asRole(db, "runout_server");
  await db.query("update league.roster set holds_code = true where id = $1", [rails]);
  assert.deepEqual(await holders(), [rails]);
  await db.close();
});
