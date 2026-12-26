// Start next season's rules (docs/decisions/0048-next-season.md): what comes back, what doesn't,
// and the picker both operator screens share.

import test from "node:test";
import assert from "node:assert/strict";
import {
  CARRY_FROM,
  CARRY_WORDS,
  carryFromRefusal,
  carryPlan,
  emptyPick,
  newCodeNeeded,
  nextSettings,
  pickNewCodes,
  pickProblems,
  pickSummary,
  playerIn,
  skipBody,
  suggestedName,
  suggestedStart,
  teamIn,
  togglePlayer,
  toggleTeam,
  type CarryTeam,
} from "../src/league-carry.ts";
import { DEFAULT_SETTINGS, SEASON_STATUSES, type SeasonSettings } from "../src/league.ts";

const TEAMS: CarryTeam[] = [
  {
    id: "t1", name: "Sharks", divisionId: "d1", withdrawn: false, makerLeft: false,
    players: [
      { id: "r1", name: "Ann", role: "captain", onRecord: true, madeTeam: true },
      { id: "r2", name: "Bo", role: "player", onRecord: true, madeTeam: false },
      { id: "r3", name: "Former player", role: "player", onRecord: false, madeTeam: false },
    ],
  },
  { id: "t2", name: "Rails", divisionId: "d1", withdrawn: false, makerLeft: false, players: [{ id: "r4", name: "Cy", role: "captain", onRecord: false, madeTeam: true }, { id: "r5", name: "Di", role: "player", onRecord: true, madeTeam: false }] },
  { id: "t3", name: "Cues", divisionId: "d2", withdrawn: true, makerLeft: false, players: [{ id: "r6", name: "Ed", role: "captain", onRecord: true, madeTeam: true }] },
];

test("a next season starts only from one that has started", () => {
  for (const s of SEASON_STATUSES) assert.equal(carryFromRefusal(s) === null, (CARRY_FROM as readonly string[]).includes(s), s);
  assert.deepEqual([...CARRY_FROM], ["running", "playoffs", "done"]);
  assert.equal(carryFromRefusal("draft"), CARRY_WORDS.notStarted);
});

test("everyone on record comes by default; withdrawn teams and people with no record never do", () => {
  const ok = carryPlan([TEAMS[0], TEAMS[2]], { teams: [], players: [] });
  assert.ok(ok.ok);
  assert.deepEqual(ok.plan.teams.map((t) => [t.team.name, t.players.map((p) => p.name)]), [["Sharks", ["Ann", "Bo"]]]);
});

test("a team must keep a captain who is on record; leaving the whole team out is fine", () => {
  const r = carryPlan(TEAMS, { teams: [], players: [] });
  assert.equal(r.ok, false);
  assert.deepEqual(!r.ok && r.problems, [{ path: "team:t2", message: CARRY_WORDS.needsCaptain("Rails") }], "Rails' only captain has no record");
  const noAnn = carryPlan(TEAMS, { teams: ["t2"], players: ["r1"] });
  assert.deepEqual(!noAnn.ok && noAnn.problems.map((p) => p.path), ["team:t1"]);
  const fine = carryPlan(TEAMS, { teams: ["t2"], players: ["r2"] });
  assert.ok(fine.ok);
  assert.deepEqual(fine.plan.teams.map((t) => [t.team.id, t.players.map((p) => p.id)]), [["t1", ["r1"]]]);
  const none = carryPlan(TEAMS, { teams: ["t1", "t2"], players: [] });
  assert.ok(none.ok);
  assert.deepEqual(none.plan.teams, []);
});

test("an id left out that isn't last season's is refused (a stale screen)", () => {
  const a = carryPlan(TEAMS, { teams: ["t2", "nope"], players: [] });
  assert.deepEqual(!a.ok && a.problems.map((p) => p.path), ["skipTeams"]);
  const b = carryPlan(TEAMS, { teams: ["t2"], players: ["nope"] });
  assert.deepEqual(!b.ok && b.problems.map((p) => p.path), ["skipPlayers"]);
});

test("the next season keeps every setting but its name, first night, league night and nights off", () => {
  const last: SeasonSettings = { ...DEFAULT_SETTINGS, gameType: "9-ball", gamesPerMatch: 7, pointsWin: 3, rosterMax: 5, playoffTeams: 2, rounds: 2, name: "Winter", startsOn: "2027-01-12", weekday: 2, skipDates: ["2027-02-16"] };
  assert.deepEqual(nextSettings(last, { name: "Spring", startsOn: "2027-04-06" }), { ...last, name: "Spring", startsOn: "2027-04-06", skipDates: [] });
  assert.equal(nextSettings(last, { name: "Spring", startsOn: "2027-04-06", weekday: 4 }).weekday, 4);
  assert.equal(nextSettings(last, { name: "Spring", startsOn: "2027-04-06", weekday: 0 }).weekday, 0, "Sunday is a weekday, not a missing one");
});

test("the picker: all in to start, a team or a player toggles out and back, and only real ids are sent", () => {
  let pick = emptyPick();
  assert.ok(teamIn(pick, TEAMS[0]) && playerIn(pick, TEAMS[0], TEAMS[0].players[1]));
  assert.equal(teamIn(pick, TEAMS[2]), false, "withdrawn: never in");
  assert.equal(playerIn(pick, TEAMS[0], TEAMS[0].players[2]), false, "no record: never in");
  assert.deepEqual(toggleTeam(pick, TEAMS[2]), pick, "a withdrawn team can't be ticked");
  assert.deepEqual(togglePlayer(pick, TEAMS[0], TEAMS[0].players[2]), pick, "a person with no record can't be ticked");

  pick = togglePlayer(pick, TEAMS[0], TEAMS[0].players[1]);
  assert.equal(playerIn(pick, TEAMS[0], TEAMS[0].players[1]), false);
  pick = toggleTeam(pick, TEAMS[1]);
  assert.equal(teamIn(pick, TEAMS[1]), false);
  assert.deepEqual(togglePlayer(pick, TEAMS[1], TEAMS[1].players[1]), pick, "players of a team left out don't toggle");
  assert.deepEqual(skipBody(pick, TEAMS), { teams: ["t2"], players: ["r2"] });
  assert.equal(pickSummary(pick, TEAMS), "1 team and 1 player come back.");
  assert.deepEqual(pickProblems(pick, TEAMS), []);

  pick = toggleTeam(pick, TEAMS[1]);
  assert.deepEqual(pickProblems(pick, TEAMS), [{ teamId: "t2", message: CARRY_WORDS.needsCaptain("Rails") }]);
  pick = togglePlayer(pick, TEAMS[0], TEAMS[0].players[1]);
  assert.deepEqual(skipBody(pick, TEAMS), { teams: [], players: [] });
  assert.equal(pickSummary({ teams: ["t1", "t2"], players: [] }, TEAMS), "No teams come back. The new season starts empty.");
  // A player left out of a team then left out whole isn't sent twice.
  assert.deepEqual(skipBody({ teams: ["t1"], players: ["r2"] }, TEAMS), { teams: ["t1"], players: [] });
});

test("a suggested name fits the 80-character limit", () => {
  assert.equal(suggestedName("Winter 2027"), "Winter 2027 (next)");
  const long = "x".repeat(80);
  assert.equal(suggestedName(long).length, 80);
  assert.ok(suggestedName(long).endsWith(" (next)"));
  assert.equal(suggestedName("  "), "Season (next)");
});

test("the done words count teams", () => {
  assert.match(CARRY_WORDS.done(0), /no teams/);
  assert.match(CARRY_WORDS.done(1), /1 team\./);
  assert.match(CARRY_WORDS.done(3), /3 teams\./);
});

// Reviewer, PR 402: a captain the operator leaves out (or who left) must not run the new team with the old code.
const CREW: CarryTeam = {
  id: "t9", name: "Sharks", divisionId: "d1", withdrawn: false, makerLeft: false,
  players: [
    { id: "m1", name: "Ann", role: "captain", onRecord: true, madeTeam: true },
    { id: "m2", name: "Bob", role: "captain", onRecord: true, madeTeam: false },
    { id: "m3", name: "Cy", role: "player", onRecord: true, madeTeam: false },
    { id: "m4", name: "Former player", role: "player", onRecord: false, madeTeam: false },
  ],
};

test("a brought-back team keeps its captain code only while its maker and every captain come back", () => {
  const plan = (players: string[], team = CREW) => {
    const r = carryPlan([team], { teams: [], players });
    assert.ok(r.ok, JSON.stringify(r));
    return r.plan.teams[0].newCode;
  };
  assert.equal(plan([]), false, "everyone back: same code");
  assert.equal(plan(["m3"]), false, "a player who never held the code left out: same code");
  assert.equal(plan(["m1"]), true, "the maker (who holds the code) left out: new code");
  assert.equal(plan(["m2"]), true, "a captain left out: new code");
  assert.equal(plan([], { ...CREW, makerLeft: true }), true, "the maker left during the season: new code");
  // The maker who stepped down to player still holds the code.
  const steppedDown: CarryTeam = { ...CREW, players: CREW.players.map((p) => (p.id === "m1" ? { ...p, role: "player" } : p)) };
  assert.equal(plan(["m1"], steppedDown), true, "a maker who stepped down to player, left out: new code");
  // A captain with no record can't come back, so the code can't stay with them either.
  const gone: CarryTeam = { ...CREW, players: [...CREW.players, { id: "m5", name: "Former captain", role: "captain", onRecord: false, madeTeam: false }] };
  assert.equal(plan([], gone), true, "a captain no longer on record: new code");
  assert.equal(newCodeNeeded(CREW, CREW.players.slice(0, 3)), false);
});

test("the picker says which teams get a new captain code before sending", () => {
  const teams = [CREW, TEAMS[2]];
  assert.deepEqual(pickNewCodes(emptyPick(), teams), []);
  const pick = togglePlayer(emptyPick(), CREW, CREW.players[0]);
  assert.deepEqual(pickNewCodes(pick, teams), [{ teamId: "t9", message: CARRY_WORDS.newCode("Sharks") }]);
  assert.match(CARRY_WORDS.newCode("Sharks"), /Sharks gets a new captain code/);
  assert.match(CARRY_WORDS.newCode("Sharks"), /once/);
  assert.deepEqual(pickNewCodes(toggleTeam(pick, CREW), teams), [], "a team left out whole gets nothing");
  assert.match(CARRY_WORDS.newCodes(1), /^1 team gets/);
  assert.match(CARRY_WORDS.newCodes(2), /^2 teams get/);
});

test("the suggested first night is a week after today, across a month and a year end", () => {
  assert.equal(suggestedStart("2027-04-06"), "2027-04-13");
  assert.equal(suggestedStart("2027-01-28"), "2027-02-04");
  assert.equal(suggestedStart("2026-12-29"), "2027-01-05");
  assert.equal(suggestedStart("nope"), "nope");
});
