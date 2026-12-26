// The league store on a real Postgres 16, through the same pooled connection
// the deployed server uses (postgresConnection). That connection sends every
// parameter as text with its type said (packages/db/src/server.ts, asText), so
// each statement has to cast every parameter itself, and a list has to go as
// JSON, not as a Postgres array. PGlite infers types and takes arrays, so the
// PGlite tests can't see either mistake; this file can. Every LeagueTx call
// that takes a parameter is run once here, and later tickets add theirs.
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder (CI's races job
// sets it): see packages/db/src/cluster.ts.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { postgresConnection } from "@runout/db/server";
import { leagueStoreOver, type LeagueStore } from "@runout/db/league";
import type { SeasonSettings } from "@runout/domain/league";
import * as teams from "@runout/db/league/teams";
import * as schedule from "@runout/db/league/schedule";
import * as results from "@runout/db/league/results";
import * as playoffs from "@runout/db/league/playoffs";
import * as privacy from "@runout/db/league/privacy";
import * as carry from "@runout/db/league/carry";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real Postgres checks";

const HASH = "a".repeat(64);
const SETTINGS: SeasonSettings = {
  name: "Winter 2027",
  gameType: "8-ball",
  format: "team-round-robin",
  startsOn: "2027-01-05",
  weekday: 2,
  rounds: 2,
  gamesPerMatch: 9,
  pointsWin: 2,
  pointsTie: 1,
  pointsLoss: 0,
  rosterMin: 3,
  rosterMax: 8,
  playoffTeams: 4,
  skipDates: ["2027-02-16", "2027-01-26"],
};

let cluster: Cluster | null = null;
let store: LeagueStore;

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("leagues");
  cluster.psqlFile("leagues", supabaseLike("alter role runout_server login;"));
  store = leagueStoreOver(postgresConnection({ host: cluster.dir, port: cluster.port, user: "runout_server", database: "leagues" }));
});

after(() => cluster?.stop());

/** L2: leagues, seasons and divisions. Returns the ids later tickets build on. */
async function setupCalls() {
  const leagueId = await store.transaction((tx) => tx.createLeague("Tuesday 8-ball", HASH));
  const locked = await store.transaction((tx) => tx.lockLeague(leagueId));
  assert.equal(locked?.keyHash, HASH);
  await store.transaction((tx) => tx.updateLeague(leagueId, { name: "Tuesday Night 8-ball", archived: true }));
  assert.equal((await store.transaction((tx) => tx.lockLeague(leagueId)))?.archived, true);
  await store.transaction((tx) => tx.updateLeague(leagueId, { archived: false }));

  const seasonId = await store.transaction((tx) => tx.insertSeason(leagueId, SETTINGS));
  const [season] = await store.transaction((tx) => tx.seasons(leagueId));
  assert.deepEqual(season.skipDates, ["2027-01-26", "2027-02-16"]);
  assert.equal(season.gamesPerMatch, 9);
  const rev = await store.transaction((tx) => tx.updateSeasonSettings(seasonId, { ...SETTINGS, rounds: 1, skipDates: [] }));
  assert.equal(rev, 2);
  const relocked = await store.transaction((tx) => tx.lockSeason(leagueId, seasonId));
  assert.deepEqual(relocked?.skipDates, []);
  assert.equal(await store.transaction((tx) => tx.setSeasonStatus(seasonId, "open")), 3);

  const divisionId = await store.transaction((tx) => tx.insertDivision(seasonId, "North", 1));
  assert.ok(divisionId);
  assert.equal(await store.transaction((tx) => tx.insertDivision(seasonId, "North", 2)), null);
  const southId = await store.transaction((tx) => tx.insertDivision(seasonId, "South", 2));
  assert.equal(await store.transaction((tx) => tx.updateDivision(southId as string, { name: "North" })), false);
  assert.equal(await store.transaction((tx) => tx.updateDivision(southId as string, { name: "East", sort: 0 })), true);
  assert.deepEqual((await store.transaction((tx) => tx.divisions(seasonId))).map((d) => d.name), ["East", "North"]);
  await store.transaction((tx) => tx.deleteDivision(southId as string));
  assert.deepEqual(await store.transaction((tx) => tx.teams(seasonId)), []);
  const view = await store.transaction((tx) => tx.publicLeague(leagueId));
  assert.equal(view?.seasons[0].divisions.length, 1);
  return { leagueId, seasonId, divisionId: divisionId as string };
}

/** L3: teams and rosters. Returns two teams with a captain each. */
async function teamCalls(ids: { seasonId: string; divisionId: string }) {
  const { seasonId, divisionId } = ids;
  const make = (name: string, n: string) =>
    store.transaction((tx) => teams.insertTeam(tx, { seasonId, divisionId, name, captainCodeHash: n.repeat(64), joinCodeHash: n.repeat(63) + "0" }));
  const home = (await make("Breakers", "b")) as string;
  const away = (await make("Sharks", "c")) as string;
  assert.ok(home && away);
  assert.equal(await make("Breakers", "d"), null);
  assert.equal((await store.transaction((tx) => teams.lockTeam(tx, seasonId, home)))?.name, "Breakers");
  assert.equal((await store.transaction((tx) => teams.findTeamByJoinCode(tx, "b".repeat(63) + "0")))?.id, home);
  assert.equal(await store.transaction((tx) => teams.updateTeam(tx, away, { name: "Breakers" })), false);
  assert.equal(await store.transaction((tx) => teams.updateTeam(tx, away, { name: "Sharks II", divisionId })), true);
  await store.transaction((tx) => teams.setJoinCode(tx, away, "e".repeat(64)));

  const roster: Record<string, string> = {};
  for (const [team, name, phoneKey, role] of [
    [home, "Ada", "+14165550101", "captain"],
    [away, "Ben", "+14165550102", "captain"],
    [home, "Cy", "+14165550103", "player"],
  ] as const) {
    const playerId = await store.transaction((tx) => teams.playerFor(tx, { name, phone: phoneKey, phoneKey, email: null }));
    assert.equal(await store.transaction((tx) => teams.playerFor(tx, { name, phone: phoneKey, phoneKey, email: null })), playerId);
    roster[name] = await store.transaction((tx) =>
      teams.addToRoster(tx, { teamId: team, seasonId, playerId, displayName: name, role, leaveCodeHash: String(name.charCodeAt(0) % 10).repeat(64) }),
    );
    assert.equal(await store.transaction((tx) => teams.activeTeamOf(tx, seasonId, playerId)), team);
  }
  await store.transaction((tx) => teams.setRole(tx, roster.Cy, "captain"));
  await store.transaction((tx) => teams.setRole(tx, roster.Cy, "player"));
  assert.deepEqual((await store.transaction((tx) => teams.activeRoster(tx, home))).map((r) => r.displayName), ["Ada", "Cy"]);
  await store.transaction((tx) => teams.removeFromRoster(tx, roster.Cy, "mark-left"));
  assert.equal((await store.transaction((tx) => teams.activeRoster(tx, home))).length, 1);

  // A spare team to withdraw and delete.
  const spare = (await make("Spare", "f")) as string;
  await store.transaction((tx) => teams.withdrawTeam(tx, spare));
  assert.equal((await store.transaction((tx) => teams.lockTeam(tx, seasonId, spare)))?.withdrawn, true);
  await store.transaction((tx) => teams.deleteTeam(tx, spare));
  return { home, away, roster };
}

/** L4: the schedule. Returns the fixture between the two teams. */
async function scheduleCalls(ids: { leagueId: string; seasonId: string; divisionId: string }, t: { home: string; away: string }) {
  const { seasonId, divisionId } = ids;
  const drafts = [
    { divisionId, week: 1, playDate: "2027-01-05", home: t.home, away: t.away },
    { divisionId, week: 2, playDate: "2027-01-12", home: t.away, away: null },
  ];
  assert.equal(await store.transaction((tx) => schedule.insertFixtures(tx, seasonId, drafts)), 2);
  await store.transaction((tx) => schedule.deleteRegularFixtures(tx, seasonId));
  assert.equal(await store.transaction((tx) => schedule.insertFixtures(tx, seasonId, drafts)), 2);
  assert.equal(await store.transaction((tx) => schedule.resultCount(tx, seasonId)), 0);
  await store.transaction((tx) => schedule.setSeasonDates(tx, seasonId, { startsOn: "2027-01-05", weekday: 2, skipDates: ["2027-03-02"] }));
  assert.deepEqual((await store.transaction((tx) => tx.lockSeason(ids.leagueId, seasonId)))?.skipDates, ["2027-03-02"]);
  const rows = await store.transaction((tx) => schedule.fixtures(tx, seasonId, true));
  assert.equal(rows.length, 2);
  const first = rows.find((f) => f.week === 1) as (typeof rows)[number];
  await store.transaction((tx) => schedule.updateFixture(tx, first.id, { playDate: "2027-01-06", status: "postponed" }));
  await store.transaction((tx) => schedule.updateFixture(tx, first.id, { playDate: "2027-01-05", status: "scheduled" }));
  assert.equal((await store.transaction((tx) => schedule.fixtures(tx, seasonId))).find((f) => f.id === first.id)?.playDate, "2027-01-05");
  return first.id;
}

/** L5: results and their history. */
async function resultCalls(ids: { seasonId: string }, t: { home: string; roster: Record<string, string> }, fixtureId: string) {
  const { seasonId } = ids;
  assert.equal((await store.transaction((tx) => results.lockFixture(tx, seasonId, fixtureId)))?.id, fixtureId);
  assert.equal(await store.transaction((tx) => results.readResult(tx, fixtureId)), null);
  const games = [{ winner: "home" as const, homePlayer: t.roster.Ada, awayPlayer: t.roster.Ben }];
  const at = Date.UTC(2027, 0, 5, 23);
  await store.transaction((tx) =>
    results.writeResult(tx, fixtureId, { homeGames: 5, awayGames: 4, games, state: "entered", by: "home", at, fixtureStatus: "played" }, null),
  );
  const entered = await store.transaction((tx) => results.readResult(tx, fixtureId));
  assert.deepEqual(entered && { ...entered, rev: 1 }, { homeGames: 5, awayGames: 4, games, state: "entered", enteredBy: "home", rev: 1 });
  await store.transaction((tx) => results.setResultState(tx, fixtureId, "confirmed", "away", at + 60_000, entered as NonNullable<typeof entered>));
  assert.equal((await store.transaction((tx) => results.readResult(tx, fixtureId)))?.state, "confirmed");
  const mine = await store.transaction((tx) => results.rosterOfTeam(tx, t.home, [t.roster.Ada, t.roster.Ben]));
  assert.deepEqual([...mine], [t.roster.Ada]);
  assert.equal((await store.transaction((tx) => results.resultHistory(tx, fixtureId))).length, 2);
}

test("every league store call runs on real Postgres: casts on every parameter, lists sent as JSON", { skip }, async () => {
  const ids = await setupCalls();
  const t = await teamCalls(ids);
  const fixtureId = await scheduleCalls(ids, t);
  await resultCalls(ids, t, fixtureId);
  // Issue 320: an account's league rows, read through accounts' account_players.
  const ADA = "0b000000-0000-4000-8000-0000000000a1";
  (cluster as Cluster).psqlFile(
    "leagues",
    `insert into auth.users (id) values ('${ADA}');
     insert into public.accounts (user_id, display_name) values ('${ADA}', 'Ada');
     insert into public.account_players (user_id, player_id) select '${ADA}', id from public.players where phone_key = '+14165550101';`,
  );
  const mine = await store.transaction((tx) => privacy.accountLeagueRows(tx, ADA));
  assert.deepEqual(mine.players.map((p) => p.name), ["Ada"]);
  assert.deepEqual(mine.rows.map((r) => [r.displayName, r.role, r.team.id, r.leftAt]), [["Ada", "captain", t.home, null]]);
  assert.deepEqual(await store.transaction((tx) => privacy.accountLeagueRows(tx, "0b000000-0000-4000-8000-0000000000ff")), { players: [], rows: [] });
  // L6: playoffs.
  await store.transaction((tx) =>
    playoffs.insertPlayoffFixtures(tx, ids.seasonId, [{ divisionId: ids.divisionId, week: 3, playDate: "2027-01-19", slot: 1, home: t.home, away: t.away }]),
  );
  const finals = (await store.transaction((tx) => schedule.fixtures(tx, ids.seasonId))).filter((f) => f.stage === "playoff");
  assert.deepEqual(finals.map((f) => f.playoffSlot), [1]);
  await store.transaction((tx) => teams.removeFromRoster(tx, t.roster.Ben, "delete"));

  // Last: deleting a season, then the league.
  const spare = await store.transaction((tx) => tx.insertSeason(ids.leagueId, { ...SETTINGS, name: "Spare" }));
  await store.transaction((tx) => tx.deleteSeason(spare));
  await store.transaction((tx) => tx.deleteLeague(ids.leagueId));
  assert.equal(await store.transaction((tx) => tx.publicLeague(ids.leagueId)), null);
});

// Start next season (decision 0048): the carry-over reads and copies, on the pooled connection.
test("start next season's statements run on real Postgres: roster ids go as JSON", { skip }, async () => {
  const ids = await setupCalls();
  const t = await teamCalls(ids);
  const list = await store.transaction((tx) => carry.carryTeams(tx, ids.seasonId));
  assert.deepEqual(list.map((x) => [x.name, x.players.map((p) => [p.name, p.role, p.onRecord])]), [["Breakers", [["Ada", "captain", true]]], ["Sharks II", [["Ben", "captain", true]]]]);
  // No row of these teams was added as the code's holder (0241), so each holder reads as gone (a new code).
  assert.deepEqual(list.map((x) => [x.makerLeft, x.players.map((p) => p.madeTeam)]), [[true, [false]], [true, [false]]]);
  // A team made with its captain as the holder (as the team route does): that row holds the code. A row
  // added in the same transaction without it doesn't, so the holder is never found by time.
  const rails = await store.transaction(async (tx) => {
    const id = (await teams.insertTeam(tx, { seasonId: ids.seasonId, divisionId: ids.divisionId, name: "Rails", captainCodeHash: "a".repeat(64), joinCodeHash: "a".repeat(63) + "1" })) as string;
    const playerId = await teams.playerFor(tx, { name: "Di", phone: "+14165550104", phoneKey: "+14165550104", email: null });
    await teams.addToRoster(tx, { teamId: id, seasonId: ids.seasonId, playerId, displayName: "Di", role: "captain", leaveCodeHash: "4".repeat(64), holdsCode: true });
    const other = await teams.playerFor(tx, { name: "Ed", phone: "+14165550105", phoneKey: "+14165550105", email: null });
    await teams.addToRoster(tx, { teamId: id, seasonId: ids.seasonId, playerId: other, displayName: "Ed", role: "player", leaveCodeHash: "e".repeat(64) });
    return id;
  });
  const withRails = (await store.transaction((tx) => carry.carryTeams(tx, ids.seasonId))).find((x) => x.id === rails);
  assert.deepEqual([withRails?.makerLeft, withRails?.players.map((p) => [p.name, p.madeTeam])], [false, [["Di", true], ["Ed", false]]]);
  assert.deepEqual((await store.transaction((tx) => teams.activeRoster(tx, rails))).map((r) => [r.displayName, r.holdsCode]), [["Di", true], ["Ed", false]]);
  const next = await store.transaction((tx) => tx.insertSeason(ids.leagueId, { ...SETTINGS, name: "Spring" }));
  const division = (await store.transaction((tx) => tx.insertDivision(next, "North", 1))) as string;
  const copy = await store.transaction((tx) =>
    carry.copyTeam(tx, { fromTeamId: t.home, toSeasonId: next, toDivisionId: division, joinCodeHash: "9".repeat(64), rosterIds: [t.roster.Ada, t.roster.Cy] }),
  );
  // Cy left last season, so only Ada comes.
  assert.equal(copy.players, 1);
  // A new captain code's hash replaces last season's; without one the copy keeps it. With a new one no row holds it.
  const fresh = await store.transaction((tx) => carry.copyTeam(tx, { fromTeamId: rails, toSeasonId: next, toDivisionId: division, joinCodeHash: "8".repeat(64), captainCodeHash: "7".repeat(64), rosterIds: [withRails?.players[0].id as string] }));
  assert.deepEqual((await store.transaction((tx) => teams.activeRoster(tx, fresh.id))).map((r) => [r.displayName, r.holdsCode]), [["Di", false]]);
  // A removal that gives a new code: the hash changes, the code is the operator's, and no row holds it.
  await store.transaction((tx) => teams.newCaptainCode(tx, rails, "6".repeat(64), true));
  assert.deepEqual((await store.transaction((tx) => teams.activeRoster(tx, rails))).map((r) => r.holdsCode), [false, false]);
  const railsAfter = (await store.transaction((tx) => carry.carryTeams(tx, ids.seasonId))).find((x) => x.id === rails);
  assert.equal(railsAfter?.makerLeft, false, "a code the operator was given stays while its captains come back");
  assert.equal((await store.transaction((tx) => teams.lockTeam(tx, ids.seasonId, rails)))?.captainCodeHash, "6".repeat(64));
  const hashes = await store.transaction((tx) => Promise.all([copy.id, fresh.id].map((id) => teams.lockTeam(tx, next, id))));
  assert.deepEqual(hashes.map((h) => h?.captainCodeHash), ["b".repeat(64), "7".repeat(64)]);
  assert.equal(await store.transaction((tx) => carry.seasonNamed(tx, ids.leagueId, " SPRING ")), true);
  assert.equal(await store.transaction((tx) => carry.seasonNamed(tx, ids.leagueId, "Summer")), false);
  assert.deepEqual((await store.transaction((tx) => teams.activeRoster(tx, copy.id))).map((r) => [r.displayName, r.role, r.leaveCodeHash]), [["Ada", "captain", null]]);
  const later = await store.transaction((tx) => carry.laterTeams(tx, ids.leagueId, t.home));
  assert.deepEqual(later.map((l) => [l.seasonId, l.teamId, l.teamName]), [[next, copy.id, "Breakers"]]);
  assert.deepEqual(await store.transaction((tx) => carry.laterTeams(tx, ids.leagueId, copy.id)), []);
  await store.transaction((tx) => tx.deleteLeague(ids.leagueId));
});
