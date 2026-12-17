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

test("every league store call runs on real Postgres: casts on every parameter, lists sent as JSON", { skip }, async () => {
  const ids = await setupCalls();

  // Last: deleting a season, then the league.
  const spare = await store.transaction((tx) => tx.insertSeason(ids.leagueId, { ...SETTINGS, name: "Spare" }));
  await store.transaction((tx) => tx.deleteSeason(spare));
  await store.transaction((tx) => tx.deleteLeague(ids.leagueId));
  assert.equal(await store.transaction((tx) => tx.publicLeague(ids.leagueId)), null);
});
