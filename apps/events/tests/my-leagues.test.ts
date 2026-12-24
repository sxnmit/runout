// My leagues on the web (lib/leagues/mine.ts and app/leagues/leagues-home.tsx):
// a signed-in player sees the league teams on their account (league, season,
// division, team, role), each with its team page and next match, read from the
// same GET /api/v1/leagues/me the phone uses and the season's public schedule.
// Signed out, the section offers a sign-in instead of an empty list.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { leagueHref, myLeaguesNotes, myTeams, nextLine, nextMatch, nextMatches, readNextMatches, seasonsToRead, teamHref, SEASONS_MAX } from "../lib/leagues/mine.ts";
import type { LeagueResult } from "../lib/leagues/api.ts";
import type { Fixture, MyLeagueRow, MyLeaguesReply, ScheduleView } from "../lib/leagues/types.ts";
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
  // A captain code held for a team whose season is over doesn't make it "Captain on this device".
  const over = myTeams(reply(row({ season: { status: "done" } })), saved);
  assert.equal(over.past[0].roleWord, "Player");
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
  // A match whose result is already in is not a next match, even before the fixture is marked played.
  const entered = fx("entered", 3, "2027-01-19", "t1", "t2", { result: { homeGames: 5, awayGames: 2, state: "entered", enteredAt: "x", enteredBy: "home" } });
  assert.deepEqual(nextMatch([entered, fx("after", 4, "2027-01-26", "t1", "t4")], "t1", "2027-01-19"), { playDate: "2027-01-26", week: 4, opponent: "T4", home: true });
});

// Next match per team, from the schedules read (what the screen shows on each row).
const season = (id: string) => ({ id }) as ScheduleView["season"];
const ok = (seasonId: string, fixtures: Fixture[]): LeagueResult<ScheduleView> => ({ ok: true, data: { season: season(seasonId), divisions: [], fixtures } });
const failed: LeagueResult<ScheduleView> = { ok: false, error: { code: "offline", message: "No connection.", fields: [] } };

// A player on two teams in two leagues: Aces (t1) in season S, Cutters (t2) in season S2.
const twoLeagues = () =>
  myTeams(
    reply(
      row(),
      row({ rosterId: "r2", league: { id: "L2", name: "Thursday 9-Ball", archived: false }, season: { id: S2, name: "Spring 2027" }, team: { id: "t2", name: "Cutters" } }),
    ),
    [],
  ).current;

test("each team's next match comes from its own season's schedule, never another league's", () => {
  const current = twoLeagues();
  const schedules = new Map([
    [S, ok(S, [fx("s-a", 2, "2027-01-12", "t1", "t3"), fx("s-b", 2, "2027-01-12", "t9", "t2")])],
    // The other season's schedule even names t1 (a fixture that isn't Aces' in this league), sooner.
    [S2, ok(S2, [fx("s2-a", 1, "2027-01-07", "t2", "t1"), fx("s2-b", 3, "2027-01-14", "t5", "t2")])],
  ]);
  const got = nextMatches(current, schedules, "2027-01-01");
  assert.deepEqual([...got.keys()], ["r1", "r2"]);
  assert.deepEqual(got.get("r1"), { playDate: "2027-01-12", week: 2, opponent: "T3", home: true });
  assert.deepEqual(got.get("r2"), { playDate: "2027-01-07", week: 1, opponent: "T1", home: true });
  // The same holds whichever schedule came back first.
  const flipped = nextMatches(current, new Map([...schedules].reverse()), "2027-01-01");
  assert.deepEqual(flipped.get("r1"), got.get("r1"));
  assert.deepEqual(flipped.get("r2"), got.get("r2"));
  // A reply that answers for another season isn't used for this one.
  assert.equal(nextMatches(current, new Map([[S, ok(S2, [fx("x", 1, "2027-01-07", "t1", "t3")])]]), "2027-01-01").has("r1"), false);
});

test("a failed schedule read leaves only its own teams without a next match, and a finished schedule says none left", () => {
  const current = twoLeagues();
  const got = nextMatches(current, new Map([[S, failed], [S2, ok(S2, [fx("done", 1, "2027-01-07", "t2", "t5")])]]), "2027-02-01");
  // Failed read: no entry, so the row shows nothing (not a wrong "no match").
  assert.equal(got.has("r1"), false);
  // Read fine, nothing left: null.
  assert.equal(got.has("r2"), true);
  assert.equal(got.get("r2"), null);
  // No schedule read at all for a season: no entry either.
  assert.equal(nextMatches(current, new Map(), "2027-01-01").size, 0);
});

test("the screen reads each season's schedule once and keeps every team's match", async () => {
  const current = [...twoLeagues(), ...myTeams(reply(row({ rosterId: "r3", team: { id: "t4", name: "Bankers" } })), []).current];
  const asked: string[] = [];
  const got = await readNextMatches(
    current,
    async (leagueId, seasonId) => {
      asked.push(`${leagueId}/${seasonId}`);
      if (seasonId === S2) throw new Error("dropped");
      return ok(seasonId, [fx("a", 2, "2027-01-12", "t1", "t4"), fx("b", 3, "2027-01-19", "t4", "t1")]);
    },
    "2027-01-01",
  );
  assert.deepEqual(asked.sort(), [`${L}/${S}`, `L2/${S2}`].sort());
  // Both teams in season S keep their match; the season whose read threw shows none.
  assert.deepEqual(got.get("r1"), { playDate: "2027-01-12", week: 2, opponent: "T4", home: true });
  assert.deepEqual(got.get("r3"), { playDate: "2027-01-12", week: 2, opponent: "T1", home: false });
  assert.equal(got.has("r2"), false);
});

test("My leagues says loading, sign in, a failed read or empty, never two that contradict", () => {
  const none = myTeams(null, []);
  const failedRead = { kind: "read" as const, result: { ok: false as const, error: { code: "offline" as const, message: "No connection.", fields: [] as [] } } };
  assert.deepEqual(myLeaguesNotes({ kind: "loading" }, 0, none), { loading: true, signIn: false, failed: null, empty: null, onDeviceTitle: "Your teams on this device" });
  const out = myLeaguesNotes({ kind: "signed-out" }, 0, none);
  assert.equal(out.signIn, true);
  assert.equal(out.empty, "No leagues yet. Start one, or open your captain's join link.");
  // A failed read with nothing on the device: the banner alone, no "no teams yet" line.
  const bad = myLeaguesNotes(failedRead, 0, none);
  assert.equal(bad.failed, "Couldn't load your account's teams. No connection.");
  assert.equal(bad.empty, null);
  assert.equal(bad.loading, false);
  const fine = myLeaguesNotes({ kind: "read", result: { ok: true, data: reply() } }, 0, none);
  assert.equal(fine.failed, null);
  assert.equal(fine.empty, "No league teams on your account yet. Ask your captain for the team's join link.");
  assert.equal(fine.onDeviceTitle, "On this device, not on your account yet");
  // Anything listed (a league run here, a team) means no empty line.
  assert.equal(myLeaguesNotes({ kind: "off" }, 1, none).empty, null);
  assert.equal(myLeaguesNotes({ kind: "read", result: { ok: true, data: reply(row()) } }, 0, myTeams(reply(row()), [])).empty, null);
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
  assert.match(home, /leagueCall<ScheduleView>\("GET", `\$\{seasonPath\(leagueId, seasonId\)\}\/schedule`\)/);
  // The effect only fetches: the next match per team is readNextMatches (tested above), drawn as it comes back.
  assert.match(home, /const found = await readNextMatches\(\s*myTeams\(result\.data, device\.teams\)\.current,/);
  assert.match(home, /if \(live\) setNexts\(found\);/);
  assert.match(home, /const next = nexts\.get\(t\.key\);/);
});

test("the loading line, sign-in card, failed-read banner and empty line come from myLeaguesNotes", () => {
  assert.match(home, /const notes = myLeaguesNotes\(signed, saved\.leagues\.length, teams\);/);
  assert.match(home, /\{notes\.loading && \(\s*<p className="small muted" role="status">\s*Loading your teams…/);
  assert.match(home, /\{notes\.signIn && \(/);
  assert.match(home, /\{notes\.failed && \(\s*<p className="banner warn" role="alert">\s*\{notes\.failed\}/);
  assert.match(home, /\{notes\.empty && <p className="empty">\{notes\.empty\}<\/p>\}/);
  assert.match(home, /title=\{notes\.onDeviceTitle\} items=\{teams\.onDevice\}/);
});

test("every listed team links to its team page", () => {
  assert.match(home, /<TeamList title="This season" items=\{teams\.current\}/);
  assert.match(home, /<TeamList title="Past" items=\{teams\.past\}/);
  assert.match(home, /items=\{teams\.onDevice\}/);
  assert.match(home, /href=\{t\.teamHref\}[^>]*>\s*Team page/);
  assert.match(home, /Next match: \{nextLine\(next\)\}/);
});

test("signed out, My leagues offers a sign-in button, not a blank list", () => {
  assert.match(home, /notes\.signIn && \([\s\S]{0,300}href="\/account\/sign-in" className="btn primary">\s*Sign in/);
  assert.match(home, /if \(!token\) return live && setSigned\(\{ kind: "signed-out" \}\)/);
});

test("My leagues never renders a phone, email or code from what it reads", () => {
  const mine = readFileSync(new URL("../lib/leagues/mine.ts", import.meta.url), "utf8");
  for (const text of [home, mine]) {
    assert.doesNotMatch(text, /\.(phone|email)\b/);
    assert.doesNotMatch(text, /\{[^}]*\.(captainCode|leaveCode|joinCode)\}/);
  }
});
