// My leagues on the web (lib/leagues/mine.ts and app/leagues/leagues-home.tsx):
// a signed-in player sees the league teams on their account (league, season,
// division, team, role), each with its team page and next match, read from the
// same GET /api/v1/leagues/me the phone uses and the season's public schedule.
// Signed out, the section offers a sign-in instead of an empty list.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { leagueHref, myTeams, nextLine, nextMatch, seasonsToRead, teamHref, SEASONS_MAX } from "../lib/leagues/mine.ts";
import type { Fixture, MyLeagueRow, MyLeaguesReply } from "../lib/leagues/types.ts";
import type { SavedTeam } from "../lib/leagues/saved.ts";

const L = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const S2 = "22222222-2222-4222-8222-222222222223";

type RowOver = Partial<Omit<MyLeagueRow, "team" | "season">> & { team?: Partial<MyLeagueRow["team"]>; season?: Partial<MyLeagueRow["season"]> };

function row(over: RowOver = {}): MyLeagueRow {
  const { team, season, ...rest } = over;
  return {
    rosterId: "r1",
    playerId: "p1",
    displayName: "Sam",
    role: "player",
    joinedAt: "2026-12-01T00:00:00.000Z",
    leftAt: null,
    division: { id: "d1", name: "Division A" },
    league: { id: L, name: "Tuesday 8-Ball", archived: false },
    ...rest,
    team: { id: "t1", name: "Aces", withdrawn: false, ...team },
    season: { id: S, name: "Winter 2027", status: "running", gameType: "8-ball", startsOn: "2027-01-05", ...season },
  };
}
const reply = (...rows: MyLeagueRow[]): MyLeaguesReply => ({ players: [{ id: "p1", name: "Sam" }], rows });

const fx = (id: string, week: number, playDate: string, home: string, away: string | null, extra: Partial<Fixture> = {}): Fixture => ({
  id,
  divisionId: "d1",
  stage: "regular",
  week,
  playDate,
  home: { id: home, name: home.toUpperCase() },
  away: away ? { id: away, name: away.toUpperCase() } : null,
  status: "scheduled",
  playoffSlot: null,
  result: null,
  ...extra,
});

test("each account team shows league, season, division, team and role, and opens its team page", () => {
  const t = myTeams(reply(row(), row({ rosterId: "r2", role: "captain", team: { id: "t2", name: "Bankers" } })), []);
  assert.equal(t.current.length, 2);
  const [a, b] = t.current;
  assert.deepEqual(
    { team: a.teamName, league: a.leagueName, season: a.seasonName, division: a.divisionName, role: a.roleWord, status: a.statusWord },
    { team: "Aces", league: "Tuesday 8-Ball", season: "Winter 2027", division: "Division A", role: "Player", status: "In play" },
  );
  assert.equal(a.teamHref, `/leagues/team/${L}/${S}/t1`);
  assert.equal(a.leagueHref, `/leagues/${L}`);
  assert.equal(b.roleWord, "Captain");
  assert.equal(b.teamHref, `/leagues/team/${L}/${S}/t2`);
});

test("a team the player left, or a season that is over, goes under Past", () => {
  const t = myTeams(
    reply(
      row({ rosterId: "now" }),
      row({ rosterId: "left", leftAt: "2027-01-20T00:00:00.000Z", team: { id: "t2" } }),
      row({ rosterId: "done", season: { id: S2, status: "done" }, team: { id: "t3" } }),
      row({ rosterId: "cancelled", season: { id: S2, status: "cancelled" }, team: { id: "t4" } }),
      row({ rosterId: "playoffs", season: { status: "playoffs" }, team: { id: "t5" } }),
    ),
    [],
  );
  assert.deepEqual(t.current.map((x) => x.key), ["now", "playoffs"]);
  assert.deepEqual(t.past.map((x) => x.key), ["left", "done", "cancelled"]);
  assert.equal(t.past[0].roleWord, "Left the team");
  assert.equal(t.past[1].statusWord, "Finished");
});

test("teams this browser holds codes for: on the account they merge, otherwise they are listed apart", () => {
  const saved: SavedTeam[] = [
    { leagueId: L, seasonId: S, teamId: "t1", name: "Aces", captainCode: "cap-code-123" },
    { leagueId: L, seasonId: S, teamId: "t9", name: "Cutters", rosterId: "r9", leaveCode: "leave-code-123" },
  ];
  const t = myTeams(reply(row({ role: "captain" })), saved);
  assert.equal(t.current.length, 1);
  assert.equal(t.current[0].roleWord, "Captain on this device");
  assert.deepEqual(
    t.onDevice.map((x) => [x.teamName, x.roleWord, x.teamHref]),
    [["Cutters", "Player", `/leagues/team/${L}/${S}/t9`]],
  );
  // Signed out (no reply): every saved team is listed as on this device.
  assert.deepEqual(myTeams(null, saved).onDevice.map((x) => x.teamId), ["t1", "t9"]);
  assert.equal(myTeams(null, saved).onDevice[0].roleWord, "Captain on this device");
});

test("a roster row listed twice shows once, and a withdrawn team says so", () => {
  const t = myTeams(reply(row(), row(), row({ rosterId: "r3", team: { id: "t3", withdrawn: true } })), []);
  assert.deepEqual(t.current.map((x) => x.key), ["r1", "r3"]);
  assert.equal(t.current[1].withdrawn, true);
});

test("team and league links can't break out of their paths", () => {
  assert.equal(teamHref("a/b", "c?d", "e#f"), "/leagues/team/a%2Fb/c%3Fd/e%23f");
  assert.equal(leagueHref("../x"), "/leagues/..%2Fx");
});

test("schedules are read once per season of a current team, at most three", () => {
  const rows = [row({ rosterId: "a" }), row({ rosterId: "b", team: { id: "t2" } })];
  for (let i = 0; i < 5; i++) rows.push(row({ rosterId: `s${i}`, season: { id: `season-${i}` }, team: { id: `ts${i}` } }));
  rows.push(row({ rosterId: "old", season: { id: "old-season", status: "done" } }));
  const asked = seasonsToRead(myTeams(reply(...rows), []).current);
  assert.equal(SEASONS_MAX, 3);
  assert.deepEqual(asked.map((s) => s.seasonId), [S, "season-0", "season-1"]);
  assert.deepEqual(asked[0], { leagueId: L, seasonId: S });
});

test("the next match is the team's soonest scheduled match from today, home or away, or a bye", () => {
  const fixtures = [
    fx("past", 1, "2027-01-05", "t1", "t2"),
    fx("played", 2, "2027-01-12", "t1", "t3", { status: "played", result: { homeGames: 5, awayGames: 4, state: "confirmed", enteredAt: "x", enteredBy: "home" } }),
    fx("postponed", 2, "2027-01-13", "t1", "t3", { status: "postponed" }),
    fx("later", 4, "2027-01-26", "t1", "t4"),
    fx("other", 3, "2027-01-19", "t5", "t6"),
    fx("next", 3, "2027-01-19", "t2", "t1"),
  ];
  assert.deepEqual(nextMatch(fixtures, "t1", "2027-01-12"), { playDate: "2027-01-19", week: 3, opponent: "T2", home: false });
  assert.deepEqual(nextMatch(fixtures, "t1", "2027-01-20"), { playDate: "2027-01-26", week: 4, opponent: "T4", home: true });
  // Today's match still counts.
  assert.equal(nextMatch(fixtures, "t1", "2027-01-26")?.playDate, "2027-01-26");
  assert.equal(nextMatch(fixtures, "t1", "2027-01-27"), null);
  assert.deepEqual(nextMatch([fx("bye", 5, "2027-02-02", "t1", null)], "t1", "2027-01-01"), { playDate: "2027-02-02", week: 5, opponent: null, home: true });
  assert.equal(nextMatch(fixtures, "nobody", "2027-01-01"), null);
});

test("the next match reads as a day and the other team", () => {
  assert.equal(nextLine({ playDate: "2027-01-19", week: 3, opponent: "Bankers", home: true }), "Tue, Jan 19 · vs Bankers, home");
  assert.equal(nextLine({ playDate: "2027-01-19", week: 3, opponent: "Aces", home: false }), "Tue, Jan 19 · at Aces");
  assert.equal(nextLine({ playDate: "2027-01-19", week: 3, opponent: null, home: true }), "Tue, Jan 19 · bye week");
});

// Source checks on the screen.
const home = readFileSync(new URL("../app/leagues/leagues-home.tsx", import.meta.url), "utf8");

test("My leagues reads the phone's route and the public schedule, and adds no new route", () => {
  assert.match(home, /leagueCall<MyLeaguesReply>\("GET", "\/me", \{ key: token \}\)/);
  assert.match(home, /leagueCall<ScheduleView>\("GET", `\$\{seasonPath\(s\.leagueId, s\.seasonId\)\}\/schedule`\)/);
  assert.match(home, /seasonsToRead\(current\)/);
  assert.match(home, /nextMatch\(schedule\.data\.fixtures, t\.teamId, today\)/);
});

test("every listed team links to its team page", () => {
  assert.match(home, /<TeamList title="This season" items=\{teams\.current\}/);
  assert.match(home, /<TeamList title="Past" items=\{teams\.past\}/);
  assert.match(home, /items=\{teams\.onDevice\}/);
  assert.match(home, /href=\{t\.teamHref\}[^>]*>\s*Team page/);
  assert.match(home, /Next match: \{nextLine\(next\)\}/);
});

test("signed out, My leagues offers a sign-in button, not a blank list", () => {
  assert.match(home, /signed\.kind === "signed-out" && \([\s\S]{0,300}href="\/account\/sign-in" className="btn primary">\s*Sign in/);
  assert.match(home, /if \(!token\) return live && setSigned\(\{ kind: "signed-out" \}\)/);
});

test("My leagues never renders a phone, email or code from what it reads", () => {
  const mine = readFileSync(new URL("../lib/leagues/mine.ts", import.meta.url), "utf8");
  for (const text of [home, mine]) {
    assert.doesNotMatch(text, /\.(phone|email)\b/);
    assert.doesNotMatch(text, /\{[^}]*\.(captainCode|leaveCode|joinCode)\}/);
  }
});
