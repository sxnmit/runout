// docs/specs/leagues.md L7 and L8: the league screens' own logic
// (lib/leagues/view.ts and saved.ts), plus source checks on the screens: one
// dark theme (colours only as tokens), every path the screens call is a
// league route on the server, and no screen shows a phone or email field it
// reads from the public league view.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  codeFromHash,
  dayLabel,
  emptySeasonForm,
  enteredByTeam,
  joinLink,
  leagueIdFrom,
  nights,
  openDates,
  scoreBody,
  scoreLabel,
  seasonActions,
  seasonBody,
  sideOf,
  teamFixtures,
} from "../lib/leagues/view.ts";
import { SAVED_KEY, forgetLeague, forgetTeam, leagueKeyOf, readSaved, saveLeague, saveTeam, teamOf, type KeyValueStore } from "../lib/leagues/saved.ts";
import { fixturePath, seasonPath, teamPath } from "../lib/leagues/api.ts";
import type { Fixture } from "../lib/leagues/types.ts";
import { HALLS_PATH, hallPath } from "../lib/leagues/hall.ts";
import { hallLeaguesPath } from "../lib/leagues/hall-leagues.ts";

const L = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const A = { id: "a", name: "Aces" };
const B = { id: "b", name: "Bankers" };
const C = { id: "c", name: "Cutters" };

const fx = (id: string, week: number, playDate: string, home: { id: string; name: string }, away: { id: string; name: string } | null, extra: Partial<Fixture> = {}): Fixture => ({
  id,
  divisionId: "d1",
  stage: "regular",
  week,
  playDate,
  home,
  away,
  status: "scheduled",
  playoffSlot: null,
  result: null,
  ...extra,
});

function memory(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

test("a new season form starts from the league defaults on today's weekday and sends a full settings body", () => {
  const f = emptySeasonForm("2027-01-12"); // a Tuesday
  assert.equal(f.weekday, "2");
  assert.equal(f.gamesPerMatch, "9");
  const b = seasonBody({ ...f, name: " Winter 2027 ", skipDates: "2027-02-16, 2027-04-06" });
  assert.ok(b.ok);
  assert.equal(b.body.name, "Winter 2027");
  assert.equal(b.body.format, "team-round-robin");
  assert.deepEqual(b.body.skipDates, ["2027-02-16", "2027-04-06"]);
  assert.equal(b.body.weekday, 2);
});

test("a season form with a typo is refused field by field, never turned into a number", () => {
  const f = emptySeasonForm("2027-01-12");
  const b = seasonBody({ ...f, name: "", gamesPerMatch: "9O", skipDates: "Feb 16", startsOn: "" });
  assert.equal(b.ok, false);
  if (b.ok) return;
  assert.deepEqual(Object.keys(b.fields).sort(), ["gamesPerMatch", "name", "skipDates", "startsOn"]);
});

test("season actions follow the status rules", () => {
  assert.deepEqual(seasonActions({ status: "draft", playoffTeams: 4 }), ["edit", "open", "cancel", "delete"]);
  assert.deepEqual(seasonActions({ status: "open", playoffTeams: 4 }), ["draft", "start", "cancel"]);
  assert.deepEqual(seasonActions({ status: "running", playoffTeams: 4 }), ["playoffs", "finish", "cancel"]);
  assert.deepEqual(seasonActions({ status: "running", playoffTeams: 0 }), ["finish", "cancel"]);
  assert.deepEqual(seasonActions({ status: "playoffs", playoffTeams: 4 }), ["next-round", "finish", "cancel"]);
  assert.deepEqual(seasonActions({ status: "done", playoffTeams: 4 }), []);
  assert.deepEqual(seasonActions({ status: "cancelled", playoffTeams: 4 }), []);
});

test("the schedule groups into league nights in order, regular before playoffs, byes last", () => {
  const list = nights([
    fx("p1", 4, "2027-02-02", A, B, { stage: "playoff", playoffSlot: 0 }),
    fx("2", 2, "2027-01-19", A, C),
    fx("bye", 1, "2027-01-12", C, null),
    fx("1", 1, "2027-01-12", A, B),
  ]);
  assert.deepEqual(
    list.map((n) => [n.stage, n.week, n.playDate, n.fixtures.map((f) => f.id)]),
    [
      ["regular", 1, "2027-01-12", ["1", "bye"]],
      ["regular", 2, "2027-01-19", ["2"]],
      ["playoff", 4, "2027-02-02", ["p1"]],
    ],
  );
});

test("open dates are nights with a match still to play; a team's matches come in date order", () => {
  const all = [
    fx("1", 1, "2027-01-12", A, B, { status: "played", result: { homeGames: 5, awayGames: 4, state: "confirmed", enteredAt: "2027-01-13T03:00:00.000Z", enteredBy: "home" } }),
    fx("2", 2, "2027-01-19", C, A),
    fx("3", 2, "2027-01-19", B, null),
    fx("4", 3, "2027-01-26", B, C, { status: "postponed" }),
  ];
  assert.deepEqual(openDates(all), ["2027-01-19", "2027-01-26"]);
  assert.deepEqual(teamFixtures(all, "a").map((f) => f.id), ["1", "2"]);
  assert.equal(sideOf(all[1], "a"), "away");
  assert.equal(sideOf(all[1], "b"), null);
  assert.equal(scoreLabel(all[0]), "5 to 4");
  assert.equal(scoreLabel(all[1]), "");
});

test("a score must be whole numbers adding up to the season's games per match", () => {
  assert.deepEqual(scoreBody("5", "4", 9), { ok: true, homeGames: 5, awayGames: 4 });
  assert.equal(scoreBody("5", "5", 9).ok, false);
  assert.equal(scoreBody("5.5", "3.5", 9).ok, false);
  assert.equal(scoreBody("", "9", 9).ok, false);
});

test("the join code rides in the link's fragment and comes back out of it", () => {
  const link = joinLink("https://runout.example", "Ab_9-xYz12Qr");
  assert.equal(link, "https://runout.example/leagues/team/join#Ab_9-xYz12Qr");
  assert.equal(new URL(link).search, "");
  assert.equal(codeFromHash(new URL(link).hash), "Ab_9-xYz12Qr");
  assert.equal(codeFromHash("#code=Ab_9-xYz12Qr"), "Ab_9-xYz12Qr");
  assert.equal(codeFromHash("#short"), null);
  assert.equal(codeFromHash("#<script>alert(1)</script>"), null);
  assert.equal(leagueIdFrom(`https://runout.example/leagues/${L.toUpperCase()}`), L);
  assert.equal(leagueIdFrom("no id here"), null);
});

test("days read as calendar days, whatever the device's time zone", () => {
  assert.equal(dayLabel("2027-01-12"), "Tue, Jan 12");
  assert.equal(dayLabel("not a day"), "not a day");
});

test("this device keeps an operator key and a team's codes, and forgets them on request", () => {
  const store = memory();
  assert.deepEqual(readSaved(store), { leagues: [], teams: [] });
  assert.ok(saveLeague(store, { id: L, name: "Tuesday 8-ball", key: "k1" }));
  assert.ok(saveLeague(store, { id: L, name: "Tuesday 8-ball", key: "k2" }));
  assert.equal(leagueKeyOf(readSaved(store), L), "k2");
  assert.equal(readSaved(store).leagues.length, 1);

  saveTeam(store, { leagueId: L, seasonId: S, teamId: "t1", name: "Aces", captainCode: "c" });
  saveTeam(store, { leagueId: L, seasonId: S, teamId: "t1", name: "Aces", joinCode: "j" });
  const t = teamOf(readSaved(store), "t1");
  assert.equal(t?.captainCode, "c");
  assert.equal(t?.joinCode, "j");

  forgetTeam(store, "t1");
  forgetLeague(store, L);
  assert.deepEqual(readSaved(store), { leagues: [], teams: [] });
});

test("unreadable saved codes count as nothing, and a blocked store never throws", () => {
  const store = memory();
  store.data.set(SAVED_KEY, "{not json");
  assert.deepEqual(readSaved(store), { leagues: [], teams: [] });
  store.data.set(SAVED_KEY, JSON.stringify({ leagues: [{ id: 1 }], teams: "x" }));
  assert.deepEqual(readSaved(store), { leagues: [], teams: [] });
  const blocked: KeyValueStore = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  assert.deepEqual(readSaved(blocked), { leagues: [], teams: [] });
  assert.equal(saveLeague(blocked, { id: L, name: "x", key: "k" }), false);
  assert.equal(saveLeague(null, { id: L, name: "x", key: "k" }), false);
});

// Source checks on the screens.
const root = new URL("..", import.meta.url).pathname;
const filesUnder = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? filesUnder(p) : [p];
  });
const screens = filesUnder(join(root, "app/leagues")).filter((p) => /\.(tsx?|css)$/.test(p));

test("league screens use only theme tokens for colour (one dark theme)", () => {
  for (const file of screens) {
    const text = readFileSync(file, "utf8");
    assert.doesNotMatch(text, /#[0-9a-f]{3,8}\b(?![-\w])|rgba?\(|hsla?\(/i, `${file} has a raw colour`);
    assert.doesNotMatch(text, /prefers-color-scheme|data-theme|ThemeToggle/, `${file} has a light variant or theme toggle`);
  }
});

test("every league path the screens build is a route on the server", () => {
  const serverDir = join(root, "../../packages/api/src/server/league");
  const consts: Record<string, string> = {};
  const patterns: string[] = [];
  for (const f of readdirSync(serverDir)) {
    const text = readFileSync(join(serverDir, f), "utf8");
    for (const m of text.matchAll(/^const (L|S|T|F) = (?:"([^"]+)"|`([^`]+)`);/gm)) consts[`${f}:${m[1]}`] = m[2] ?? m[3];
    const expand = (raw: string): string => raw.replace(/\$\{(\w)\}/g, (_, n: string): string => expand(consts[`${f}:${n}`] ?? `?${n}`));
    for (const m of text.matchAll(/pattern: (?:"([^"]+)"|`([^`]+)`|(\w)),/g)) patterns.push(expand(m[1] ?? m[2] ?? `\${${m[3]}}`));
  }
  const res = patterns.map((p) => new RegExp(`^${p.replace(/:[A-Za-z]+/g, "[^/]+")}$`));
  const known = (path: string) => res.some((re) => re.test(`/api/v1/leagues${path}`));
  const F = "33333333-3333-4333-8333-333333333333";
  const T = "44444444-4444-4444-8444-444444444444";
  const paths = [
    "",
    `/${L}`,
    "/join",
    "/me",
    "/near",
    `/${L}/seasons`,
    seasonPath(L, S),
    `${seasonPath(L, S)}/status`,
    `${seasonPath(L, S)}/divisions`,
    `${seasonPath(L, S)}/divisions/${F}`,
    `${seasonPath(L, S)}/teams`,
    teamPath(L, S, T),
    `${teamPath(L, S, T)}/join-code`,
    `${teamPath(L, S, T)}/players/${F}`,
    `${seasonPath(L, S)}/start`,
    `${seasonPath(L, S)}/schedule`,
    `${seasonPath(L, S)}/nights`,
    fixturePath(L, S, F),
    `${fixturePath(L, S, F)}/result`,
    `${fixturePath(L, S, F)}/result/confirm`,
    `${fixturePath(L, S, F)}/result/dispute`,
    `${fixturePath(L, S, F)}/forfeit`,
    `${seasonPath(L, S)}/standings`,
    `${seasonPath(L, S)}/playoffs`,
    `${seasonPath(L, S)}/playoffs/next`,
    `${seasonPath(L, S)}/finish`,
    HALLS_PATH,
    hallPath(L),
    hallLeaguesPath(F),
  ];
  assert.ok(patterns.length >= 25, `read ${patterns.length} server patterns`);
  for (const p of paths) assert.ok(known(p), `no server route for ${p}`);
});

test("public league screens never render a phone or email from what they read", () => {
  for (const file of screens.filter((f) => /league-page|shared|leagues-home/.test(f))) {
    const text = readFileSync(file, "utf8");
    assert.doesNotMatch(text, /\.(phone|email)\b/, `${file} reads a contact field`);
  }
});

test("a captain gets Confirm and Dispute back when the other side enters a disputed result again", () => {
  const A = { id: "tA", name: "Aces" };
  const B = { id: "tB", name: "Bankers" };
  const at = "2027-01-13T03:00:00.000Z";
  const step = (state: "entered" | "disputed" | "confirmed", enteredBy: "home" | "away" | "operator") =>
    fx("f1", 1, "2027-01-12", A, B, { status: "played", result: { homeGames: 5, awayGames: 4, state, enteredAt: at, enteredBy } });

  // Home enters: Home waits, Away may confirm or dispute.
  assert.equal(enteredByTeam(step("entered", "home"), A.id), true);
  assert.equal(enteredByTeam(step("entered", "home"), B.id), false);
  // Away disputes, then enters it again: now Home confirms or disputes, Away waits.
  assert.equal(enteredByTeam(step("entered", "away"), A.id), false);
  assert.equal(enteredByTeam(step("entered", "away"), B.id), true);
  // An operator's entry belongs to neither side, and no result or a team not in the match is never "entered here".
  assert.equal(enteredByTeam(step("confirmed", "operator"), A.id), false);
  assert.equal(enteredByTeam(fx("f2", 1, "2027-01-12", A, B), A.id), false);
  assert.equal(enteredByTeam(step("entered", "home"), "tZ"), false);
});
