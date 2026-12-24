// The season screen's Playoffs tab: the bracket layout (rounds, rounds still to come, scores,
// byes, champion, your team, empty states), the read behind the tab, and a source check on the
// tab and the season screen. The server is a stand-in fetch behind the app's real lib/api.ts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { DEFAULT_SETTINGS } from "@runout/domain/league";
import { createApi } from "../lib/api.ts";
import type { KeyStore } from "../lib/session-store.ts";
import { bracketHeadline, bracketLayout, emptyPlayoffs, myTeamIds, roundCount, roundTitle, TO_COME } from "../components/leagues/bracket-layout.ts";
import { readPlayoffs, type LeagueDeps } from "../components/leagues/calls.ts";
import { createTeamCodes, type TeamCode } from "../components/leagues/codes.ts";
import type { Fixture, MyLeaguesReply, PlayoffDivision, PlayoffMatch, PlayoffsView, Season } from "../components/leagues/types.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = "https://runout-dev.vercel.app";
const L = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const D1 = "66666666-6666-4666-8666-666666666661";
const D2 = "66666666-6666-4666-8666-666666666662";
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
const match = (id: string, slot: number, home: number | null, away: number | null, winner: number | null = null, playDate = "2027-03-09"): PlayoffMatch => ({
  id,
  slot,
  home: home === null ? null : team(home),
  away: away === null ? null : team(away),
  winner: winner === null ? null : team(winner),
  playDate,
});
const division = (rounds: PlayoffMatch[][], d: Partial<PlayoffDivision> = {}): PlayoffDivision => ({
  id: D1,
  name: "North",
  rounds: rounds.map((matches, i) => ({ week: 11 + i, matches })),
  champion: null,
  ...d,
});
const view = (divisions: PlayoffDivision[], s: Partial<Season> = {}): PlayoffsView => ({ season: season(s), divisions });
const played = (id: string, homeGames: number, awayGames: number, f: Partial<Fixture> = {}): Fixture => ({
  id,
  divisionId: D1,
  stage: "playoff",
  week: 11,
  playDate: "2027-03-09",
  home: team(1),
  away: team(4),
  status: "played",
  playoffSlot: 0,
  result: { homeGames, awayGames, state: "confirmed", enteredAt: "2027-03-09T23:00:00.000Z", enteredBy: "home" },
  ...f,
});
const none = new Set<string>();

// ---- layout ---------------------------------------------------------------------------------

test("round titles count from the final back, and a bracket's round count comes from its first round", () => {
  assert.deepEqual([0, 1, 2].map((i) => roundTitle(i, 3)), ["Quarterfinals", "Semifinals", "Final"]);
  assert.deepEqual([0, 1, 2, 3].map((i) => roundTitle(i, 4)), ["Round 1", "Quarterfinals", "Semifinals", "Final"]);
  assert.equal(roundTitle(0, 1), "Final");
  assert.deepEqual([0, 1, 2, 4, 8, 3].map(roundCount), [0, 1, 2, 3, 4, 3]);
});

test("an 8-team bracket in its first round shows quarterfinals, then semifinals and a final still to come", () => {
  const qf = [match("q0", 0, 1, 8), match("q1", 1, 4, 5), match("q2", 2, 2, 7), match("q3", 3, 3, 6)];
  const out = bracketLayout(view([division([qf])]), [], none, TODAY);
  assert.equal(out.empty, null);
  const [d] = out.divisions;
  assert.deepEqual(d.rounds.map((r) => [r.title, r.matches.length, r.later]), [
    ["Quarterfinals", 4, false],
    ["Semifinals", 2, true],
    ["Final", 1, true],
  ]);
  assert.equal(d.rounds[0].day, "Tue, Mar 9");
  assert.equal(d.rounds[1].matches[0].home.name, TO_COME);
  assert.equal(d.rounds[1].matches[0].state, "later");
  assert.equal(bracketHeadline(d, false), "Quarterfinals in play");
});

test("winners fill in the next round before the league makes it, and scores come from the schedule", () => {
  const semis = [match("s0", 0, 1, 4, 1), match("s1", 1, 2, 3)];
  const out = bracketLayout(view([division([semis])]), [played("s0", 5, 3)], none, TODAY);
  const [semi, final] = out.divisions[0].rounds;
  const first = semi.matches[0];
  assert.equal(first.state, "won");
  assert.deepEqual([first.home.name, first.home.games, first.home.won, first.away.games, first.away.lost], ["Team 1", "5", true, "3", true]);
  assert.match(first.label, /^Semifinals, match 1\. Team 1 5 against Team 4 3\. Team 1 won/);
  // The other semifinal was played yesterday with nothing entered.
  assert.equal(semi.matches[1].state, "waiting");
  assert.equal(semi.matches[1].note, "Waiting for the result");
  assert.equal(final.title, "Final");
  assert.equal(final.later, true);
  assert.deepEqual([final.matches[0].home.name, final.matches[0].away.name], ["Team 1", TO_COME]);
});

test("a match before its day shows the day; an entered or disputed result says it hasn't counted yet", () => {
  const semis = [match("s0", 0, 1, 4, null, "2027-03-16"), match("s1", 1, 2, 3)];
  const disputed = played("s1", 4, 5, { result: { homeGames: 4, awayGames: 5, state: "disputed", enteredAt: "2027-03-09T23:00:00.000Z", enteredBy: "away" } });
  const [semi] = bracketLayout(view([division([semis])]), [disputed], none, TODAY).divisions[0].rounds;
  assert.equal(semi.matches[0].note, "Tue, Mar 16");
  assert.equal(semi.matches[1].note, "Result disputed");
  assert.equal(semi.matches[1].away.games, "5");
  assert.equal(semi.matches[1].away.won, false, "no winner marked until the server names one");
});

test("a bye moves its team on and says Bye", () => {
  const r1 = [match("a", 0, 1, null), match("b", 1, 2, 3, 3)];
  const [first, final] = bracketLayout(view([division([r1])]), [], none, TODAY).divisions[0].rounds;
  assert.equal(first.matches[0].state, "bye");
  assert.deepEqual([first.matches[0].home.name, first.matches[0].away.name, first.matches[0].note], ["Team 1", "Bye", "Bye"]);
  assert.match(first.matches[0].label, /Team 1 has a bye/);
  assert.deepEqual([final.matches[0].home.name, final.matches[0].away.name], ["Team 1", "Team 3"]);
});

test("your team is marked in every match it plays, its division comes first, and a won final names it", () => {
  const mine = new Set(["team-2"]);
  const north = division([[match("n0", 0, 1, 4, 1), match("n1", 1, 2, 3, 2)], [match("nf", 0, 1, 2, 2)]], { champion: team(2) });
  const south = division([[match("s0", 0, 5, 6)]], { id: D2, name: "South" });
  const out = bracketLayout(view([south, north], { status: "done" }), [], mine, TODAY);
  assert.deepEqual(out.divisions.map((d) => [d.name, d.mine]), [["North", true], ["South", false]]);
  assert.equal(out.finished, true);
  const [n] = out.divisions;
  assert.deepEqual(n.rounds.map((r) => r.matches.filter((m) => m.mine).map((m) => m.key)), [["n1"], ["nf"]]);
  assert.equal(n.rounds[1].matches[0].away.mine, true);
  assert.match(n.rounds[1].matches[0].label, /Team 2 \(your team\)/);
  assert.deepEqual(n.champion, { name: "Team 2", mine: true });
  assert.equal(bracketHeadline(n, true), "Champion: Team 2 (your team)");
  assert.equal(bracketHeadline(out.divisions[1], true), "The season finished before this bracket did.");
});

test("no bracket: words for playoffs not started, a season without playoffs, finished and cancelled", () => {
  assert.equal(bracketLayout(view([division([])], { status: "running" }), [], none, TODAY).empty?.title, "No playoffs yet");
  assert.match(emptyPlayoffs({ status: "running", playoffTeams: 4 }).text, /top 4 teams/);
  assert.equal(emptyPlayoffs({ status: "running", playoffTeams: 0 }).title, "No playoffs this season");
  assert.equal(emptyPlayoffs({ status: "done", playoffTeams: 4 }).title, "Season finished");
  assert.equal(emptyPlayoffs({ status: "cancelled", playoffTeams: 4 }).title, "Season cancelled");
  assert.deepEqual(bracketLayout(view([], { status: "open" }), [], none, TODAY).divisions, []);
});

test("this phone's teams: codes for this season and the signed-in person's current rows only", () => {
  const code = (teamId: string, seasonId: string): TeamCode => ({ leagueId: L, seasonId, teamId, teamName: "x", role: "player", at: "2027-01-10T20:00:00.000Z" });
  const row = (teamId: string, leftAt: string | null) =>
    ({ team: { id: teamId, name: "x", withdrawn: false }, season: { id: S }, leftAt }) as unknown as MyLeaguesReply["rows"][number];
  const ids = myTeamIds(S, [code("a", S), code("b", "other")], { players: [], rows: [row("c", null), row("d", "2027-02-01T00:00:00.000Z")] });
  assert.deepEqual([...ids].sort(), ["a", "c"]);
  assert.deepEqual([...myTeamIds(S, [], null)], []);
});

// ---- the tab's read -------------------------------------------------------------------------

type Sent = { method: string; url: string; auth: string | null };

async function deps(handler: (req: Sent) => Response | Promise<Response>, token: string | null, saved: TeamCode[] = []): Promise<LeagueDeps & { sent: Sent[] }> {
  const sent: Sent[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = { method: init?.method ?? "GET", url: String(input), auth: new Headers(init?.headers).get("authorization") };
    sent.push(req);
    return handler(req);
  }) as typeof globalThis.fetch;
  const map = new Map<string, string>();
  const store: KeyStore = {
    getItemAsync: async (k) => map.get(k) ?? null,
    setItemAsync: async (k, v) => void map.set(k, v),
    deleteItemAsync: async (k) => void map.delete(k),
  };
  const codes = createTeamCodes(store);
  for (const s of saved) await codes.put(s);
  return { api: createApi({ baseUrl: BASE, getToken: async () => token, fetch }), codes, sent };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const bracket = view([division([[match("s0", 0, 1, 4), match("s1", 1, 2, 3)]])]);

test("the tab reads the bracket as a public read and marks the team held on this phone", async () => {
  const held: TeamCode = { leagueId: L, seasonId: S, teamId: "team-3", teamName: "Team 3", role: "player", at: "2027-01-10T20:00:00.000Z" };
  const d = await deps((req) => (req.url.endsWith("/schedule") ? json(200, { data: { season: season(), divisions: [], fixtures: [] } }) : json(200, { data: bracket })), null, [held]);
  const out = await readPlayoffs(d, { leagueId: L, seasonId: S }, [], TODAY);
  assert.equal(out.ok, true);
  assert.deepEqual(
    d.sent,
    [
      { method: "GET", url: `${BASE}/api/v1/leagues/${L}/seasons/${S}/playoffs`, auth: null },
      { method: "GET", url: `${BASE}/api/v1/leagues/${L}/seasons/${S}/schedule`, auth: null },
    ],
    "signed out: the bracket and the schedule, both public reads, no token",
  );
  if (out.ok) assert.deepEqual(out.data.divisions[0].rounds[0].matches.map((m) => m.mine), [false, true]);
});

test("signed in, the person's leagues mark their team; a failed My leagues read only drops the marks", async () => {
  const mine = { players: [], rows: [{ team: { id: "team-1", name: "Team 1", withdrawn: false }, season: { id: S }, leftAt: null }] };
  const d = await deps((req) => (req.url.endsWith("/leagues/me") ? json(200, { data: mine }) : json(200, { data: bracket })), "token");
  const out = await readPlayoffs(d, { leagueId: L, seasonId: S }, [], TODAY);
  assert.ok(out.ok && out.data.divisions[0].rounds[0].matches[0].mine);
  assert.equal(d.sent.find((s) => s.url.endsWith("/playoffs"))?.auth, null, "the bracket read never carries the sign-in token");
  const broken = await deps((req) => (req.url.endsWith("/leagues/me") ? json(500, { error: { code: "internal", message: "x", fields: [] } }) : json(200, { data: bracket })), "token");
  const still = await readPlayoffs(broken, { leagueId: L, seasonId: S }, [], TODAY);
  assert.ok(still.ok && still.data.divisions[0].rounds[0].matches.every((m) => !m.mine));
});

test("offline or a missing season fails the tab with the server's words and code", async () => {
  const offline = await deps(() => Promise.reject(new TypeError("Network request failed")), null);
  const out = await readPlayoffs(offline, { leagueId: L, seasonId: S }, [], TODAY);
  assert.equal(out.ok, false);
  if (!out.ok) {
    assert.equal(out.code, "offline");
    assert.match(out.message, /Check your connection/);
  }
  const gone = await deps(() => json(404, { error: { code: "not-found", message: "Not found.", fields: [], requestId: "r" } }), null);
  const missing = await readPlayoffs(gone, { leagueId: L, seasonId: S }, [], TODAY);
  assert.ok(!missing.ok && missing.code === "not-found");
});

// ---- the screens ----------------------------------------------------------------------------

const src = (f: string) => readFileSync(join(root, f), "utf8");

test("the season screen has a Playoffs tab drawn by PlayoffsTab, opening on it during playoffs", () => {
  const s = src("app/leagues/[leagueId]/[seasonId].tsx");
  assert.match(s, /\{ key: "playoffs", label: "Playoffs" \}/);
  assert.match(s, /<PlayoffsTab leagueId=\{leagueId\} seasonId=\{seasonId\} fixtures=\{schedule\.fixtures\} \/>/);
  assert.match(s, /tab \?\? openingTab\(season, schedule\.fixtures\)/);
});

test("the tab handles loading, offline with Try again and no bracket, and the bracket scrolls sideways", () => {
  const tab = src("components/leagues/playoffs-tab.tsx");
  assert.match(tab, /readPlayoffs\(appLeagueDeps\(\)/);
  assert.match(tab, /Loading the playoffs/);
  assert.match(tab, /playoffsFailTitle\(load\.code\)/);
  assert.match(tab, /onRetry=\{again\}/);
  assert.match(tab, /if \(empty\) return <Notice/);
  const b = src("components/leagues/bracket.tsx");
  assert.match(b, /export function Bracket\(/);
  assert.match(b, /<ScrollView\s+horizontal/);
  assert.match(b, /aria-label=\{m\.label\}/);
  assert.match(b, /Your team/);
  for (const [name, text] of [["playoffs-tab.tsx", tab], ["bracket.tsx", b]] as const) {
    assert.doesNotMatch(text, /\bfetch\(|lib\/api"|console\./, `${name} reads only through calls.ts and logs nothing`);
    assert.doesNotMatch(text, /\bpost\(|\.delete\(/, `${name} is read-only`);
  }
});
