import test from "node:test";
import assert from "node:assert/strict";
import {
  AUTO_CONFIRM_MS,
  DEFAULT_SETTINGS,
  buildSchedule,
  captainLeaveRefusal,
  deleteLeagueRefusal,
  deleteSeasonRefusal,
  joinRefusal,
  leagueNights,
  leaveOutcome,
  nextPlayoffRound,
  playoffSeeds,
  playoffWinner,
  regenerateRefusal,
  resultCounts,
  resultRefusal,
  roundRobin,
  standings,
  startRefusals,
  statusChangeRefusal,
  unsettledRefusal,
  validateSeasonSettings,
  withdrawOutcome,
  type SeasonSettings,
  type StandingsFixture,
} from "../src/league.ts";

const settings = (over: Partial<SeasonSettings> = {}): SeasonSettings => ({
  ...DEFAULT_SETTINGS,
  name: "Winter 2027",
  startsOn: "2027-01-12",
  weekday: 2,
  ...over,
});
const ids = (n: number) => Array.from({ length: n }, (_, i) => `t${i + 1}`);
const NOW = Date.UTC(2027, 2, 1);
const confirmed = (h: number, a: number) => ({ homeGames: h, awayGames: a, state: "confirmed" as const, enteredAt: 0 });

test("good settings pass; out-of-range settings get plain messages", () => {
  assert.deepEqual(validateSeasonSettings(settings()), []);
  const bad = validateSeasonSettings(
    settings({ name: " ", gamesPerMatch: 0, rosterMin: 5, rosterMax: 4, gameType: "snooker" as never, startsOn: "2027-02-30", playoffTeams: 3, pointsWin: 1, pointsTie: 1 }),
  );
  for (const m of [/name/, /1 to 25 games/, /below the fewest/, /game type/, /real date/, /Playoffs take/, /win must be worth more/]) {
    assert.ok(bad.some((x) => m.test(x)), `expected a message matching ${m}: ${bad.join(" | ")}`);
  }
});

for (const n of [2, 3, 4, 5, 6, 7, 8, 9, 10, 12]) {
  test(`round robin with ${n} teams: every pair once per round, one game a week each, home and away balanced`, () => {
    for (const rounds of [1, 2]) {
      const weeks = roundRobin(ids(n), rounds);
      assert.equal(weeks.length, (n % 2 ? n : n - 1) * rounds);
      const pairs = new Map<string, number>();
      const home = new Map<string, number>();
      const away = new Map<string, number>();
      for (const week of weeks) {
        const seen = new Set<string>();
        assert.ok(week.filter((p) => p.away === null).length <= 1, "at most one bye a week");
        for (const p of week) {
          for (const t of [p.home, p.away]) if (t) { assert.ok(!seen.has(t), "a team plays once a week"); seen.add(t); }
          if (p.away === null) continue;
          const key = [p.home, p.away].sort().join("-");
          pairs.set(key, (pairs.get(key) ?? 0) + 1);
          home.set(p.home, (home.get(p.home) ?? 0) + 1);
          away.set(p.away, (away.get(p.away) ?? 0) + 1);
        }
        assert.equal(seen.size, n, "every team is in every week");
      }
      assert.equal(pairs.size, (n * (n - 1)) / 2);
      assert.ok([...pairs.values()].every((c) => c === rounds));
      for (const t of ids(n)) {
        const diff = Math.abs((home.get(t) ?? 0) - (away.get(t) ?? 0));
        assert.ok(diff <= 1, `${t} home ${home.get(t)} away ${away.get(t)} (rounds ${rounds})`);
      }
    }
  });
}

test("round robin refuses duplicate ids and has nothing for fewer than 2 teams", () => {
  assert.throws(() => roundRobin(["a", "a"]));
  assert.deepEqual(roundRobin(["a"]), []);
});

test("league nights fall on the weekday from the start date and skip holidays", () => {
  assert.deepEqual(leagueNights("2027-01-10", 2, 3), ["2027-01-12", "2027-01-19", "2027-01-26"]);
  assert.deepEqual(leagueNights("2027-01-12", 2, 3, ["2027-01-19"]), ["2027-01-12", "2027-01-26", "2027-02-02"]);
});

test("a schedule shares week dates across divisions", () => {
  const f = buildSchedule([{ id: "A", teamIds: ids(4) }, { id: "B", teamIds: ["x", "y", "z"] }], settings());
  assert.equal(f.filter((x) => x.divisionId === "A").length, 6);
  assert.equal(f.filter((x) => x.divisionId === "B").length, 6, "3 teams: 3 weeks of one match and one bye");
  const dates = new Map(f.map((x) => [x.week, x.playDate]));
  assert.ok(f.every((x) => dates.get(x.week) === x.playDate));
});

test("status changes follow the season's life", () => {
  assert.equal(statusChangeRefusal("draft", "open"), null);
  assert.equal(statusChangeRefusal("open", "running"), null);
  assert.match(statusChangeRefusal("done", "running") ?? "", /can't become/);
  assert.match(statusChangeRefusal("draft", "running") ?? "", /can't become/);
  assert.equal(deleteSeasonRefusal("draft"), null);
  assert.match(deleteSeasonRefusal("running") ?? "", /Cancel it/);
  assert.match(deleteLeagueRefusal(["draft", "done"]) ?? "", /Archive/);
  assert.equal(deleteLeagueRefusal(["draft", "cancelled"]), null);
});

test("joining, leaving and captains", () => {
  const ok = { status: "open" as const, activeRoster: 3, rosterMax: 8, onTeamThisSeason: false, teamWithdrawn: false };
  assert.equal(joinRefusal(ok), null);
  assert.match(joinRefusal({ ...ok, onTeamThisSeason: true }) ?? "", /already on a team/);
  assert.match(joinRefusal({ ...ok, activeRoster: 8 }) ?? "", /full/);
  assert.match(joinRefusal({ ...ok, status: "done" }) ?? "", /isn't taking/);
  assert.equal(leaveOutcome("open"), "delete");
  assert.equal(leaveOutcome("running"), "mark-left");
  assert.match(captainLeaveRefusal(true, 1) ?? "", /Hand the captain/);
  assert.equal(captainLeaveRefusal(true, 2), null);
  assert.equal(withdrawOutcome("open"), "delete");
  assert.equal(withdrawOutcome("running"), "withdraw");
});

test("results must add up; playoff ties are refused", () => {
  assert.equal(resultRefusal(5, 4, 9, "regular"), null);
  assert.match(resultRefusal(5, 5, 9, "regular") ?? "", /add up to 9/);
  assert.equal(resultRefusal(5, 5, 10, "regular"), null);
  assert.match(resultRefusal(5, 5, 10, "playoff") ?? "", /tie/);
  assert.match(resultRefusal(-1, 10, 9, "regular") ?? "", /whole numbers/);
});

test("an entered result counts after 48 hours with no dispute; a disputed one never does", () => {
  const r = { homeGames: 5, awayGames: 4, state: "entered" as const, enteredAt: NOW };
  assert.equal(resultCounts(r, NOW + AUTO_CONFIRM_MS - 1), false);
  assert.equal(resultCounts(r, NOW + AUTO_CONFIRM_MS), true);
  assert.equal(resultCounts({ ...r, state: "disputed" }, NOW + 10 * AUTO_CONFIRM_MS), false);
  assert.equal(resultCounts({ ...r, state: "confirmed" }, NOW), true);
});

test("standings: points, then games difference, then head to head, then games won, then name; withdrawn last", () => {
  const teams = ["A", "B", "C", "D"].map((id) => ({ id, name: `Team ${id}`, withdrawn: id === "D" }));
  const fx: StandingsFixture[] = [
    { home: "A", away: "B", stage: "regular", result: confirmed(4, 5) }, // B beats A
    { home: "C", away: "A", stage: "regular", result: confirmed(4, 5) }, // A beats C
    { home: "B", away: "C", stage: "regular", result: confirmed(4, 5) }, // C beats B
    { home: "D", away: "A", stage: "regular", result: confirmed(9, 0) }, // withdrawn D wins big
    { home: "A", away: "C", stage: "regular", result: { homeGames: 9, awayGames: 0, state: "disputed", enteredAt: 0 } },
    { home: "B", away: "C", stage: "playoff", result: confirmed(9, 0) },
    { home: "A", away: null, stage: "regular", result: null },
  ];
  const pts = { pointsWin: 2, pointsTie: 1, pointsLoss: 0 };
  const rows = standings(teams, fx, pts, NOW);
  // A, B, C each 1 win; D 1 win but withdrawn. Games diff: A 9-18, B 0, C 0; B v C head to head: C won.
  assert.deepEqual(rows.map((r) => r.teamId), ["C", "B", "A", "D"]);
  assert.deepEqual(rows.map((r) => r.rank), [1, 2, 3, 4]);
  const a = rows.find((r) => r.teamId === "A");
  assert.deepEqual([a?.played, a?.won, a?.lost, a?.gamesWon, a?.gamesLost, a?.points], [3, 1, 2, 9, 18, 2]);
});

test("standings ties fall to games won, then name", () => {
  const teams = [{ id: "x", name: "Zed", withdrawn: false }, { id: "y", name: "Amy", withdrawn: false }];
  const rows = standings(teams, [{ home: "x", away: "y", stage: "regular", result: confirmed(5, 5) }], { pointsWin: 2, pointsTie: 1, pointsLoss: 0 }, NOW);
  assert.deepEqual(rows.map((r) => r.name), ["Amy", "Zed"]);
});

test("playoffs seed 1 v N and keep the top two apart until the final", () => {
  const rows = standings(ids(8).map((id) => ({ id, name: id, withdrawn: false })), [], { pointsWin: 2, pointsTie: 1, pointsLoss: 0 }, NOW);
  const order = rows.map((r) => r.teamId);
  const first = playoffSeeds(rows, 8);
  assert.deepEqual(first.map((m) => [order.indexOf(m.home) + 1, order.indexOf(m.away) + 1]), [[1, 8], [4, 5], [2, 7], [3, 6]]);
  assert.throws(() => playoffSeeds(rows.slice(0, 3), 4), /fewer than the 4/);
  assert.throws(() => playoffSeeds(rows, 0), /no playoffs/);
  assert.deepEqual(nextPlayoffRound(["a", "b", "c", "d"]), [{ slot: 0, home: "a", away: "b" }, { slot: 1, home: "c", away: "d" }]);
  assert.equal(nextPlayoffRound(["a", null]), null);
  assert.deepEqual(nextPlayoffRound(["champ"]), []);
});

test("a season starts only when open, with 2 teams in every division and full enough rosters", () => {
  const ok = { status: "open" as const, rosterMin: 2, divisions: [{ name: "A", teams: [{ name: "X", players: 2, withdrawn: false }, { name: "Y", players: 3, withdrawn: false }] }] };
  assert.deepEqual(startRefusals(ok), []);
  assert.match(startRefusals({ ...ok, status: "draft" })[0], /Open it/);
  assert.match(startRefusals({ ...ok, divisions: [] })[0], /Add a division/);
  const thin = startRefusals({ ...ok, divisions: [{ name: "A", teams: [{ name: "X", players: 1, withdrawn: false }, { name: "Z", players: 9, withdrawn: true }] }] });
  assert.deepEqual(thin, ["Division A needs at least 2 teams.", "X has fewer than 2 players."]);
  assert.equal(regenerateRefusal("running", 0), null);
  assert.match(regenerateRefusal("running", 1) ?? "", /Results are in/);
  assert.match(regenerateRefusal("open", 0) ?? "", /running/);
});

test("the regular season is settled when every match is played and counting, forfeit, cancelled or a bye", () => {
  const played = { status: "played" as const, bye: false, result: confirmed(2, 1) };
  assert.equal(unsettledRefusal([played, { status: "cancelled", bye: false, result: null }, { status: "scheduled", bye: true, result: null }], NOW), null);
  assert.match(unsettledRefusal([played, { status: "scheduled", bye: false, result: null }], NOW) ?? "", /1 regular-season match isn't/);
  assert.match(unsettledRefusal([{ status: "played", bye: false, result: { ...confirmed(2, 1), state: "disputed" } }], NOW) ?? "", /settled/);
  assert.equal(playoffWinner("h", "a", confirmed(1, 2), NOW), "a");
  assert.equal(playoffWinner("h", "a", null, NOW), null);
});
