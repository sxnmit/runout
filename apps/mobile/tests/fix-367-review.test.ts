// PR 367 follow-ups: the season page's "Register a team" button (UI QA M1) and the Reviewer's
// minors: the your-team dot's kit corner, the bracket notes and offline title that had no test,
// fresh scores on Try again, "Final next" once a round is decided, the swipe hint only when the
// rounds run past the screen, and the tab a season page opens on.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { DEFAULT_SETTINGS } from "@runout/domain/league";
import { createApi } from "../lib/api.ts";
import type { KeyStore } from "../lib/session-store.ts";
import { bracketHeadline, bracketLayout, needsSwipe, openingTab, playoffsFailTitle } from "../components/leagues/bracket-layout.ts";
import { readPlayoffs, type LeagueDeps } from "../components/leagues/calls.ts";
import { createTeamCodes } from "../components/leagues/codes.ts";
import { registerTeamPath, seasonTakesTeams } from "../components/leagues/season-register.ts";
import type { Fixture, PlayoffMatch, PlayoffsView, Season, SeasonStatus } from "../components/leagues/types.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (f: string) => readFileSync(join(root, f), "utf8");
const BASE = "https://runout-dev.vercel.app";
const L = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const D1 = "66666666-6666-4666-8666-666666666661";
const TODAY = "2027-03-10";

const team = (n: number) => ({ id: `team-${n}`, name: `Team ${n}` });
const season = (s: Partial<Season> = {}): Season => ({
  ...DEFAULT_SETTINGS,
  name: "Winter 2027",
  startsOn: "2027-01-12",
  weekday: 2,
  id: S,
  leagueId: L,
  status: "playoffs",
  rev: 1,
  ...s,
});
const match = (id: string, slot: number, home: number, away: number, winner: number | null = null, playDate = "2027-03-09"): PlayoffMatch => ({
  id,
  slot,
  home: team(home),
  away: team(away),
  winner: winner === null ? null : team(winner),
  playDate,
});
const view = (rounds: PlayoffMatch[][], s: Partial<Season> = {}): PlayoffsView => ({
  season: season(s),
  divisions: [{ id: D1, name: "North", rounds: rounds.map((matches, i) => ({ week: 11 + i, matches })), champion: null }],
});
const fixture = (id: string, f: Partial<Fixture> = {}): Fixture => ({
  id,
  divisionId: D1,
  stage: "playoff",
  week: 11,
  playDate: "2027-03-09",
  home: team(1),
  away: team(4),
  status: "scheduled",
  playoffSlot: 0,
  result: null,
  ...f,
});
const none = new Set<string>();

// ---- M1: Register a team from the season page ----------------------------------------------

test("a season takes teams from its page only while open, with a division, in a league that isn't archived", () => {
  const live = { archived: false };
  const divisions = [{ id: D1 }];
  assert.equal(seasonTakesTeams(live, { status: "open" }, divisions), true);
  for (const status of ["draft", "running", "playoffs", "done", "cancelled"] as SeasonStatus[]) {
    assert.equal(seasonTakesTeams(live, { status }, divisions), false, `${status} takes no teams from the page`);
  }
  assert.equal(seasonTakesTeams({ archived: true }, { status: "open" }, divisions), false, "archived league");
  assert.equal(seasonTakesTeams(null, { status: "open" }, divisions), false, "league not read");
  assert.equal(seasonTakesTeams(live, { status: "open" }, []), false, "no division to put the team in");
});

test("the button opens the register screen with the league and season the way new.tsx reads them", () => {
  const path = registerTeamPath(L, S);
  assert.equal(path, `/leagues/team/new?leagueId=${L}&seasonId=${S}`);
  const url = new URL(path, "https://x.invalid");
  assert.equal(url.pathname, "/leagues/team/new");
  assert.deepEqual([url.searchParams.get("leagueId"), url.searchParams.get("seasonId")], [L, S]);
  assert.equal(new URL(registerTeamPath("a&b", "c d"), "https://x.invalid").searchParams.get("leagueId"), "a&b", "ids are escaped");
});

test("the season screen shows Register a team only when the season takes teams, and opens that path", () => {
  const s = src("app/leagues/[leagueId]/[seasonId].tsx");
  assert.match(
    s,
    /\{seasonTakesTeams\(league, season, schedule\.divisions\) \? \(\s*<Button onPress=\{\(\) => router\.push\(registerTeamPath\(leagueId, seasonId\) as Href\)\}>\s*<Text>Register a team<\/Text>/,
  );
  assert.equal(s.match(/Register a team/g)?.length, 2, "one button (and the header comment)");
});

// ---- Reviewer minors -------------------------------------------------------------------------

test("league screens use only the kit's corners (none, control, box, full), so the your-team dot is round", () => {
  const files = [
    ...readdirSync(join(root, "components/leagues")).filter((f) => f.endsWith(".tsx")).map((f) => `components/leagues/${f}`),
    "app/leagues/[leagueId]/[seasonId].tsx",
  ];
  for (const f of files) {
    for (const m of src(f).matchAll(/\brounded(?:-(?:t|b|l|r|s|e|tl|tr|bl|br|ss|se|es|ee))?-([a-z0-9]+)\b/g)) {
      assert.ok(["none", "control", "box", "full"].includes(m[1]), `${f}: ${m[0]} is not a kit corner`);
    }
  }
  assert.match(src("components/leagues/bracket.tsx"), /size-2 rounded-full bg-primary/);
});

test("a waiting match says Postponed, Cancelled, or that an entered result hasn't counted yet", () => {
  const semis = [match("a", 0, 1, 4), match("b", 1, 2, 3), match("c", 2, 5, 8), match("d", 3, 6, 7)];
  const fixtures = [
    fixture("a", { status: "postponed" }),
    fixture("b", { status: "cancelled" }),
    fixture("c", { status: "played", result: { homeGames: 5, awayGames: 2, state: "entered", enteredAt: "2027-03-09T23:00:00.000Z", enteredBy: "home" } }),
  ];
  const [qf] = bracketLayout(view([semis]), fixtures, none, TODAY).divisions[0].rounds;
  assert.deepEqual(
    qf.matches.map((m) => m.note),
    ["Postponed", "Cancelled", "Waiting for the result to count", "Waiting for the result"],
  );
  assert.deepEqual([qf.matches[2].home.games, qf.matches[2].home.won], ["5", false], "games show, no winner until the server names one");
});

test("a failed bracket read is titled You're offline for offline and timeout, else Couldn't load", () => {
  assert.equal(playoffsFailTitle("offline"), "You're offline");
  assert.equal(playoffsFailTitle("timeout"), "You're offline");
  for (const code of ["not-found", "internal", "bad-reply"]) assert.equal(playoffsFailTitle(code), "Couldn't load the playoffs");
  assert.match(src("components/leagues/playoffs-tab.tsx"), /<Notice title=\{playoffsFailTitle\(load\.code\)\} text=\{load\.message\} onRetry=\{again\} \/>/);
});

test("the headline says what's next once every match of the round is won, before the league makes it", () => {
  const semisDone = bracketLayout(view([[match("s0", 0, 1, 4, 1), match("s1", 1, 2, 3, 3)]]), [], none, TODAY).divisions[0];
  assert.equal(bracketHeadline(semisDone, false), "Final next");
  const qfDone = bracketLayout(view([[match("q0", 0, 1, 8, 1), match("q1", 1, 4, 5, 4), match("q2", 2, 2, 7, 2), match("q3", 3, 3, 6, 6)]]), [], none, TODAY).divisions[0];
  assert.equal(bracketHeadline(qfDone, false), "Semifinals next");
  const finalMade = bracketLayout(view([[match("s0", 0, 1, 4, 1), match("s1", 1, 2, 3, 3)], [match("f", 0, 1, 3)]]), [], none, TODAY).divisions[0];
  assert.equal(bracketHeadline(finalMade, false), "Final in play");
  const half = bracketLayout(view([[match("s0", 0, 1, 4, 1), match("s1", 1, 2, 3)]]), [], none, TODAY).divisions[0];
  assert.equal(bracketHeadline(half, false), "Semifinals in play");
});

test("the swipe hint and scroll bar show only when the rounds run past the screen", () => {
  assert.equal(needsSwipe(650, 360), true);
  assert.equal(needsSwipe(360, 360), false);
  assert.equal(needsSwipe(200, 768), false, "every column fits (tablet)");
  assert.equal(needsSwipe(650, 0), false, "not measured yet");
  const b = src("components/leagues/bracket.tsx");
  assert.match(b, /const swipe = needsSwipe\(content, view\);/);
  assert.match(b, /showsHorizontalScrollIndicator=\{swipe\}/);
  assert.match(b, /onLayout=\{\(e\) => setView\(e\.nativeEvent\.layout\.width\)\}/);
  assert.match(b, /onContentSizeChange=\{\(w\) => setContent\(w\)\}/);
  assert.match(b, /\{swipe \? <Text variant="caption">Swipe sideways to see every round\.<\/Text> : null\}/);
  assert.doesNotMatch(b, /rounds\.length > 1/);
});

test("a season page opens on the bracket during playoffs or for a finished season that had one, else the schedule", () => {
  const po = [{ stage: "playoff" as const }];
  const reg = [{ stage: "regular" as const }];
  assert.equal(openingTab({ status: "playoffs" }, []), "playoffs");
  assert.equal(openingTab({ status: "done" }, [...reg, ...po]), "playoffs");
  assert.equal(openingTab({ status: "done" }, reg), "schedule");
  for (const status of ["open", "running", "draft", "cancelled"] as SeasonStatus[]) assert.equal(openingTab({ status }, po), "schedule");
});

// ---- Try again picks up fresh scores ---------------------------------------------------------

async function deps(handler: (url: string) => Response | Promise<Response>): Promise<LeagueDeps & { urls: string[]; auths: (string | null)[] }> {
  const urls: string[] = [];
  const auths: (string | null)[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    urls.push(String(input));
    auths.push(new Headers(init?.headers).get("authorization"));
    return handler(String(input));
  }) as typeof globalThis.fetch;
  const map = new Map<string, string>();
  const store: KeyStore = {
    getItemAsync: async (k) => map.get(k) ?? null,
    setItemAsync: async (k, v) => void map.set(k, v),
    deleteItemAsync: async (k) => void map.delete(k),
  };
  return { api: createApi({ baseUrl: BASE, getToken: async () => "token", fetch }), codes: createTeamCodes(store), urls, auths };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const won = view([[match("s0", 0, 1, 4, 1), match("s1", 1, 2, 3)]]);
const counted = fixture("s0", { status: "played", result: { homeGames: 5, awayGames: 3, state: "confirmed", enteredAt: "2027-03-09T23:00:00.000Z", enteredBy: "home" } });

test("the tab's read takes scores from a fresh schedule, so a result counted since the page loaded shows its games", async () => {
  const d = await deps((url) =>
    url.endsWith("/schedule")
      ? json(200, { data: { season: season(), divisions: [], fixtures: [counted] } })
      : url.endsWith("/leagues/me")
        ? json(200, { data: { players: [], rows: [] } })
        : json(200, { data: won }),
  );
  // The page loaded before the result counted: its schedule has no score for s0.
  const out = await readPlayoffs(d, { leagueId: L, seasonId: S }, [fixture("s0")], TODAY);
  assert.ok(out.ok);
  const first = out.data.divisions[0].rounds[0].matches[0];
  assert.deepEqual([first.home.games, first.away.games, first.home.won], ["5", "3", true]);
  assert.ok(d.urls.includes(`${BASE}/api/v1/leagues/${L}/seasons/${S}/schedule`));
  d.urls.forEach((u, i) => {
    if (!u.endsWith("/leagues/me")) assert.equal(d.auths[i], null, `${u} is a public read`);
  });
});

test("if the fresh schedule can't be read, the page's schedule gives the scores and the bracket still shows", async () => {
  const d = await deps((url) =>
    url.endsWith("/schedule") ? json(500, { error: { code: "internal", message: "x", fields: [] } }) : url.endsWith("/leagues/me") ? json(200, { data: { players: [], rows: [] } }) : json(200, { data: won }),
  );
  const out = await readPlayoffs(d, { leagueId: L, seasonId: S }, [counted], TODAY);
  assert.ok(out.ok);
  assert.equal(out.data.divisions[0].rounds[0].matches[0].home.games, "5");
  const offline = await deps((url) => (url.endsWith("/schedule") ? Promise.reject(new TypeError("Network request failed")) : json(200, { data: won })));
  const still = await readPlayoffs(offline, { leagueId: L, seasonId: S }, [counted], TODAY);
  assert.ok(still.ok && still.data.divisions[0].rounds[0].matches[0].home.games === "5");
});
