// PL8 Leagues in the app: the logic behind the league screens (components/leagues/*.ts) and
// a source check on the screens. Written before the code (test-first). Each block names the
// acceptance line it covers in tests/pl8-contract.md. The server is a stand-in fetch behind
// the app's real lib/api.ts wrapper.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { resultRefusal, type StandingsRow } from "@runout/domain/league";
import { isPhone } from "@runout/domain/signup";
import { createApi } from "../lib/api.ts";
import type { KeyStore } from "../lib/session-store.ts";
import { INVITE_PATH, inviteCodeFrom } from "../components/leagues/invite.ts";
import { createTeamCodes, type TeamCode } from "../components/leagues/codes.ts";
import { joinTeam, leagueCalls, leaveTeam, saveCaptainCode, sendResult, type JoinForm, type LeagueDeps } from "../components/leagues/calls.ts";
import {
  joinProblems,
  matchLine,
  myLeaguesView,
  nextMatch,
  resultActions,
  scoreBody,
  seasonPath,
  standingsTable,
  teamMatches,
  teamPath,
} from "../components/leagues/view.ts";
import type { Fixture, MyLeaguesReply, Season, StandingsView } from "../components/leagues/types.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = "https://runout-dev.vercel.app";
const TOKEN = "eyJhbGciOiJIUzI1NiJ9.sign-in-token.sig";
const L = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const T = "33333333-3333-4333-8333-333333333333";
const T2 = "44444444-4444-4444-8444-444444444444";
const T3 = "55555555-5555-4555-8555-555555555555";
const D = "66666666-6666-4666-8666-666666666666";
const F = "77777777-7777-4777-8777-777777777777";
const R = "88888888-8888-4888-8888-888888888888";
const JOIN = "Abc_def-1234";
const CAPTAIN = "9f0c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f";
const LEAVE = "0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d";

// ---- stand-ins ----------------------------------------------------------------------------

/** A secure store stand-in that refuses what the real one refuses. */
function fakeStore() {
  const map = new Map<string, string>();
  const store: KeyStore = {
    async getItemAsync(k) {
      assert.match(k, /^[A-Za-z0-9._-]+$/, `secure store key ${k} has a character it refuses`);
      return map.get(k) ?? null;
    },
    async setItemAsync(k, v) {
      assert.match(k, /^[A-Za-z0-9._-]+$/, `secure store key ${k} has a character it refuses`);
      assert.ok(Buffer.byteLength(v) <= 2048, `value for ${k} is over the store's 2 KB guidance`);
      map.set(k, v);
    },
    async deleteItemAsync(k) {
      map.delete(k);
    },
  };
  return { map, store };
}

type Sent = { method: string; url: string; auth: string | null; body: unknown };
type Handler = (req: Sent, n: number) => Response | Promise<Response>;

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const data = (status: number, d: unknown) => reply(status, { data: d });
const error = (status: number, code: string, message: string, extra: Record<string, unknown> = {}) =>
  reply(status, { error: { code, message, fields: [], requestId: "req_x", ...extra } });

/** The app's real api wrapper over a stand-in server; `token` is the signed-in person's. */
function server(handler: Handler, token: string | null = TOKEN) {
  const sent: Sent[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req: Sent = {
      method: init?.method ?? "GET",
      url: String(input),
      auth: new Headers(init?.headers).get("authorization"),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    sent.push(req);
    return handler(req, sent.length);
  }) as typeof globalThis.fetch;
  const api = createApi({ baseUrl: BASE, getToken: async () => token, fetch });
  return { api, sent };
}

function deps(handler: Handler, token: string | null = TOKEN): LeagueDeps & { sent: Sent[]; map: Map<string, string> } {
  const { api, sent } = server(handler, token);
  const { map, store } = fakeStore();
  return { api, codes: createTeamCodes(store), sent, map, now: () => new Date("2027-01-19T23:00:00.000Z") };
}

const saved = (t: Partial<TeamCode> = {}): TeamCode => ({ leagueId: L, seasonId: S, teamId: T, teamName: "Break Point", role: "player", at: "2027-01-10T20:00:00.000Z", ...t });

const fixture = (f: Partial<Fixture> = {}): Fixture => ({
  id: F,
  divisionId: D,
  stage: "regular",
  week: 2,
  playDate: "2027-01-19",
  home: { id: T, name: "Break Point" },
  away: { id: T2, name: "Cue Crew" },
  status: "scheduled",
  playoffSlot: null,
  result: null,
  ...f,
});

const entered = (by: "home" | "away" | "operator", state: "entered" | "confirmed" | "disputed" = "entered"): Fixture["result"] => ({
  homeGames: 5,
  awayGames: 4,
  state,
  enteredAt: "2027-01-19T23:00:00.000Z",
  enteredBy: by,
});

const running: Pick<Season, "status"> = { status: "running" };

// ---- 1. invite link -----------------------------------------------------------------------

test("1. an invite link, a runout:// link or a pasted code gives the join code", () => {
  assert.equal(INVITE_PATH, "/leagues/team/join");
  assert.equal(inviteCodeFrom(`https://runout-dev.vercel.app/leagues/team/join#${JOIN}`), JOIN);
  assert.equal(inviteCodeFrom(`https://runout-dev.vercel.app/leagues/team/join#code=${JOIN}`), JOIN);
  assert.equal(inviteCodeFrom(`runout://leagues/team/join#${JOIN}`), JOIN);
  assert.equal(inviteCodeFrom(`  ${JOIN}  `), JOIN);
});

test("1. a look-alike site, another page, http or a badly shaped code gives nothing", () => {
  for (const bad of [
    `https://evil.example/leagues/team/join#${JOIN}`,
    `https://runout-dev.vercel.app.evil.example/leagues/team/join#${JOIN}`,
    `http://runout-dev.vercel.app/leagues/team/join#${JOIN}`,
    `https://runout-dev.vercel.app/live/abc#${JOIN}`,
    `https://runout-dev.vercel.app/leagues/team/join`,
    `https://runout-dev.vercel.app/leagues/team/join#short`,
    `https://runout-dev.vercel.app/leagues/team/join#${"a".repeat(65)}`,
    `https://runout-dev.vercel.app/leagues/team/join#abc/def/ghi`,
    "two words here",
    "",
  ]) {
    assert.equal(inviteCodeFrom(bad), null, bad);
  }
});

test("1. the join screen reads the whole opened address, fragment included", () => {
  const file = join(root, "app/leagues/team/join.tsx");
  const src = readFileSync(file, "utf8");
  assert.match(src, /from "expo-linking"/, "join.tsx reads the opened address with expo-linking");
  assert.match(src, /inviteCodeFrom\(/, "join.tsx passes the address through inviteCodeFrom");
});

// ---- 2. join a team -----------------------------------------------------------------------

const form = (f: Partial<JoinForm> = {}): JoinForm => ({ code: JOIN, name: "Ann Lee", phone: "905-555-0123", email: "", ...f });

const joined = { team: { id: T, name: "Break Point", seasonId: S, leagueId: L }, rosterId: R, leaveCode: LEAVE };

test("2. the join form names an empty or bad name, phone, email or code before sending", () => {
  assert.deepEqual(joinProblems(form()), {});
  const empty = joinProblems(form({ name: "  ", phone: "" }));
  assert.ok(empty.name, "empty name");
  assert.ok(empty.phone, "empty phone");
  assert.ok(joinProblems(form({ email: "not-an-email" })).email, "bad email");
  assert.ok(joinProblems(form({ code: "" })).code, "no code");
  for (const phone of ["905-555-0123", "(905) 555 0123", "abc", "905555012x"]) {
    assert.equal(joinProblems(form({ phone })).phone === undefined, isPhone(phone), `phone ${phone} judged like @runout/domain/signup`);
  }
});

test("2. joining sends the code, name and phone with no sign-in token, and keeps the leave code", async () => {
  const d = deps(() => data(201, joined));
  const out = await joinTeam(d, form());
  assert.equal(out.ok, true);
  assert.equal(d.sent.length, 1);
  assert.equal(d.sent[0].method, "POST");
  assert.equal(d.sent[0].url, `${BASE}/api/v1/leagues/join`);
  assert.equal(d.sent[0].auth, null, "a join carries no Authorization header");
  assert.deepEqual(d.sent[0].body, { code: JOIN, name: "Ann Lee", phone: "905-555-0123" });
  if (out.ok) assert.equal(out.data.path, `/leagues/team/${L}/${S}/${T}`);
  const kept = await d.codes.get(T);
  assert.ok(kept);
  assert.equal(kept.role, "player");
  assert.equal(kept.rosterId, R);
  assert.equal(kept.leaveCode, LEAVE);
  assert.equal(kept.leagueId, L);
  assert.equal(kept.seasonId, S);
  assert.equal(kept.teamName, "Break Point");
  assert.equal(kept.playerName, "Ann Lee", "the name they joined with stays beside the leave code");
});

test("2. the name kept with the leave code is the one sent, trimmed, and a later join on this phone replaces it", async () => {
  const d = deps(() => data(201, joined));
  await joinTeam(d, form({ name: "  Bo Chen " }));
  assert.equal((await d.codes.get(T))?.playerName, "Bo Chen");
  await joinTeam(d, form({ name: "Cy Diaz" }));
  assert.equal((await d.codes.get(T))?.playerName, "Cy Diaz");
});

test("2. an email is sent only when one was typed", async () => {
  const d = deps(() => data(201, joined));
  await joinTeam(d, form({ email: " ann@example.com " }));
  assert.deepEqual(d.sent[0].body, { code: JOIN, name: "Ann Lee", phone: "905-555-0123", email: "ann@example.com" });
});

test("2. a refused or offline join shows why and saves nothing", async () => {
  const msg = "That join link doesn't work. Ask your captain for a new one.";
  const d = deps(() => error(404, "not-found", msg));
  const out = await joinTeam(d, form());
  assert.equal(out.ok, false);
  if (!out.ok) assert.equal(out.message, msg);
  assert.deepEqual(await d.codes.list(), []);

  const full = deps(() => error(422, "refused", "This team is full.", { fields: [{ path: "phone", message: "x" }] }));
  const out2 = await joinTeam(full, form());
  assert.equal(out2.ok, false);
  if (!out2.ok) {
    assert.equal(out2.message, "This team is full.");
    assert.equal(out2.field, "phone");
  }

  const off = deps(() => {
    throw new TypeError("Network request failed");
  });
  const out3 = await joinTeam(off, form());
  assert.equal(out3.ok, false);
  if (!out3.ok) assert.equal(out3.code, "offline");
  assert.deepEqual(await off.codes.list(), []);
});

test("2. a form with problems sends nothing", async () => {
  const d = deps(() => data(201, joined));
  const out = await joinTeam(d, form({ name: "" }));
  assert.equal(out.ok, false);
  if (!out.ok) assert.equal(out.field, "name");
  assert.equal(d.sent.length, 0);
});

// ---- 3. codes on the phone ----------------------------------------------------------------

test("3. team codes go in and come back, and one team's change merges", async () => {
  const { store } = fakeStore();
  const codes = createTeamCodes(store);
  await codes.put(saved({ rosterId: R, leaveCode: LEAVE }));
  await codes.put(saved({ teamId: T3, teamName: "Rack Attack", role: "captain", captainCode: CAPTAIN }));
  assert.equal((await codes.list()).length, 2);
  const merged = await codes.put(saved({ role: "captain", captainCode: CAPTAIN }));
  assert.equal(merged.role, "captain");
  assert.equal(merged.captainCode, CAPTAIN);
  assert.equal(merged.leaveCode, LEAVE, "adding a captain code keeps the leave code");
  assert.deepEqual(await codes.get(T), merged);
  await codes.remove(T);
  assert.equal(await codes.get(T), null);
  assert.deepEqual((await codes.list()).map((c) => c.teamId), [T3]);
});

test("3. the player's name goes in and comes back with the leave code; a broken one never costs the codes", async () => {
  const { map, store } = fakeStore();
  const codes = createTeamCodes(store);
  await codes.put(saved({ rosterId: R, leaveCode: LEAVE, playerName: "  Bo Chen  " }));
  assert.equal((await codes.get(T))?.playerName, "Bo Chen");
  const merged = await codes.put(saved({ role: "captain", captainCode: CAPTAIN }));
  assert.equal(merged.playerName, "Bo Chen", "adding a captain code keeps the name with the leave code");
  await codes.put(saved({ teamId: T3, leaveCode: LEAVE, playerName: "x".repeat(150) }));
  assert.equal((await codes.get(T3))?.playerName?.length, 100, "cut like the team name, so the entry stays small");
  // A name the store holds that isn't text: the leave code still reads, with no name.
  for (const [k, v] of map) {
    if (!k.endsWith(T)) continue;
    map.set(k, JSON.stringify({ ...JSON.parse(v), playerName: 42 }));
  }
  const odd = await codes.get(T);
  assert.equal(odd?.leaveCode, LEAVE);
  assert.equal(odd?.playerName, undefined);
  const dropped = await codes.drop(T3, ["rosterId", "leaveCode", "playerName"]);
  assert.equal(dropped?.playerName, undefined);
});

test("3. an unreadable store counts as nothing", async () => {
  const { map, store } = fakeStore();
  const codes = createTeamCodes(store);
  await codes.put(saved({ leaveCode: LEAVE, rosterId: R }));
  assert.ok(map.size > 0, "the codes are in the secure store");
  for (const k of map.keys()) map.set(k, "{not json");
  assert.deepEqual(await codes.list(), []);
  assert.equal(await codes.get(T), null);
});

// ---- 4. captain code ----------------------------------------------------------------------

const teamReply = (as: "captain" | "operator") =>
  data(200, { team: { id: T, seasonId: S, divisionId: D, name: "Break Point", withdrawn: false, roster: [{ id: R, name: "Ann Lee", role: "captain" }] }, as });

test("4. a captain code is checked with the code as the bearer, then kept", async () => {
  const d = deps(() => teamReply("captain"));
  await d.codes.put(saved({ rosterId: R, leaveCode: LEAVE }));
  const out = await saveCaptainCode(d, { leagueId: L, seasonId: S, teamId: T, teamName: "Break Point" }, `  ${CAPTAIN} `);
  assert.equal(out.ok, true);
  assert.equal(d.sent[0].method, "GET");
  assert.equal(d.sent[0].url, `${BASE}/api/v1/leagues/${L}/seasons/${S}/teams/${T}`);
  assert.equal(d.sent[0].auth, `Bearer ${CAPTAIN}`, "the captain code, never the sign-in token");
  const kept = await d.codes.get(T);
  assert.equal(kept?.role, "captain");
  assert.equal(kept?.captainCode, CAPTAIN);
  assert.equal(kept?.leaveCode, LEAVE);
});

test("4. a wrong code or the operator key is refused and nothing is kept", async () => {
  for (const [res, words] of [
    [() => error(403, "wrong-key", "That isn't this league's operator key."), "That isn't this team's captain code."],
    [() => error(401, "no-key", "This needs the league's operator key."), "That isn't this team's captain code."],
    [() => teamReply("operator"), "That's the league's operator key, which this phone doesn't keep. Link the league to your account in a browser, then tap Get my events back here to run it from Leagues you run."],
  ] as const) {
    const d = deps(res);
    const out = await saveCaptainCode(d, { leagueId: L, seasonId: S, teamId: T, teamName: "Break Point" }, CAPTAIN);
    assert.equal(out.ok, false);
    if (!out.ok) assert.equal(out.message, words);
    assert.equal(await d.codes.get(T), null);
  }
});

// ---- 5. schedule --------------------------------------------------------------------------

test("5. league, schedule and standings are public reads with no token", async () => {
  const d = deps(() => data(200, {}));
  const calls = leagueCalls(d.api);
  await calls.league(L);
  await calls.schedule(L, S);
  await calls.standings(L, S);
  assert.deepEqual(
    d.sent.map((s) => [s.method, s.url, s.auth]),
    [
      ["GET", `${BASE}/api/v1/leagues/${L}`, null],
      ["GET", `${BASE}/api/v1/leagues/${L}/seasons/${S}/schedule`, null],
      ["GET", `${BASE}/api/v1/leagues/${L}/seasons/${S}/standings`, null],
    ],
  );
  assert.equal(teamPath({ leagueId: L, seasonId: S, teamId: T }), `/leagues/team/${L}/${S}/${T}`);
  assert.equal(seasonPath(L, S), `/leagues/${L}/${S}`);
});

test("5. a team's matches in play order, and the next one from today", () => {
  const w1 = fixture({ id: "f1", week: 1, playDate: "2027-01-12", status: "played", result: entered("home", "confirmed") });
  const w2 = fixture({ id: "f2", week: 2, playDate: "2027-01-19" });
  const w3 = fixture({ id: "f3", week: 3, playDate: "2027-01-26", home: { id: T2, name: "Cue Crew" }, away: { id: T, name: "Break Point" } });
  const other = fixture({ id: "fx", home: { id: T3, name: "Rack Attack" }, away: { id: T2, name: "Cue Crew" } });
  const all = [w3, other, w1, w2];
  assert.deepEqual(teamMatches(all, T).map((f) => f.id), ["f1", "f2", "f3"]);
  assert.equal(nextMatch(all, T, "2027-01-19")?.id, "f2");
  assert.equal(nextMatch(all, T, "2027-01-20")?.id, "f3");
  assert.equal(nextMatch([w1, fixture({ id: "fc", playDate: "2027-01-26", status: "cancelled" })], T, "2027-01-13"), null);
});

test("5. a match line names the other team, the date, the score and the status words", () => {
  const played = matchLine(fixture({ status: "played", playDate: "2027-01-12", result: entered("home", "confirmed") }), T);
  assert.equal(played.opponent, "Cue Crew");
  assert.equal(played.score, "5 to 4");
  assert.match(played.date, /Tue/);
  assert.match(played.date, /Jan/);
  assert.match(played.date, /12/);
  assert.equal(matchLine(fixture(), T2).opponent, "Break Point");
  assert.equal(matchLine(fixture({ away: null }), T).opponent, "Bye");
  assert.equal(matchLine(fixture({ status: "postponed" }), T).status, "Postponed");
  assert.equal(matchLine(fixture({ status: "cancelled" }), T).status, "Cancelled");
  assert.equal(matchLine(fixture({ status: "forfeit" }), T).status, "Forfeit");
  assert.equal(matchLine(fixture(), T).score, "");
});

// ---- 6. enter and confirm results ---------------------------------------------------------

test("6. which result buttons a captain gets", () => {
  assert.deepEqual(resultActions(fixture(), running, T, true), ["enter"]);
  assert.deepEqual(resultActions(fixture(), running, T, false), [], "not a captain here");
  assert.deepEqual(resultActions(fixture({ result: entered("away") }), running, T, true), ["confirm", "dispute"]);
  assert.deepEqual(resultActions(fixture({ result: entered("home") }), running, T, true), ["waiting"]);
  assert.deepEqual(resultActions(fixture({ result: entered("home", "disputed") }), running, T, true), ["enter"]);
  assert.deepEqual(resultActions(fixture({ result: entered("away", "disputed") }), running, T, true), ["enter"]);
  assert.deepEqual(resultActions(fixture({ result: entered("away", "confirmed") }), running, T, true), []);
  assert.deepEqual(resultActions(fixture({ result: entered("operator", "confirmed") }), running, T, true), []);
  assert.deepEqual(resultActions(fixture({ away: null }), running, T, true), [], "a bye");
  assert.deepEqual(resultActions(fixture({ status: "cancelled" }), running, T, true), []);
  assert.deepEqual(resultActions(fixture({ status: "forfeit", result: entered("operator", "confirmed") }), running, T, true), []);
  assert.deepEqual(resultActions(fixture(), { status: "open" }, T, true), []);
  assert.deepEqual(resultActions(fixture(), { status: "done" }, T, true), []);
  assert.deepEqual(resultActions(fixture({ stage: "playoff" }), running, T, true), [], "a playoff match before the playoffs");
  assert.deepEqual(resultActions(fixture({ stage: "playoff" }), { status: "playoffs" }, T, true), ["enter"]);
  assert.deepEqual(resultActions(fixture(), running, T3, true), [], "not this team's match");
});

test("6. the score form refuses what the server's rule refuses", () => {
  assert.deepEqual(scoreBody("5", "4", 9, "regular"), { ok: true, homeGames: 5, awayGames: 4 });
  assert.deepEqual(scoreBody(" 5 ", "5", 10, "regular"), { ok: true, homeGames: 5, awayGames: 5 });
  assert.deepEqual(scoreBody("5", "5", 9, "regular"), { ok: false, message: resultRefusal(5, 5, 9, "regular") });
  assert.deepEqual(scoreBody("5", "5", 10, "playoff"), { ok: false, message: resultRefusal(5, 5, 10, "playoff") });
  for (const [h, a] of [["4.5", "4.5"], ["-1", "10"], ["x", "9"], ["", ""]]) {
    assert.equal(scoreBody(h, a, 9, "regular").ok, false, `${h} to ${a}`);
  }
});

test("6. results, confirms and disputes send the captain code, never the sign-in token", async () => {
  const shown = { result: { homeGames: 5, awayGames: 4, state: "entered", enteredBy: "home", rev: 1 }, history: [] };
  const d = deps(() => data(200, shown));
  const calls = leagueCalls(d.api);
  const ref = { leagueId: L, seasonId: S, fixtureId: F };
  const out = await sendResult(d, ref, CAPTAIN, { homeGames: 5, awayGames: 4 }, false);
  assert.equal(out.ok, true);
  await calls.confirm(ref, CAPTAIN);
  await calls.dispute(ref, CAPTAIN);
  const at = `${BASE}/api/v1/leagues/${L}/seasons/${S}/fixtures/${F}`;
  assert.deepEqual(
    d.sent.map((s) => [s.method, s.url, s.auth]),
    [
      ["POST", `${at}/result`, `Bearer ${CAPTAIN}`],
      ["POST", `${at}/result/confirm`, `Bearer ${CAPTAIN}`],
      ["POST", `${at}/result/dispute`, `Bearer ${CAPTAIN}`],
    ],
  );
  assert.deepEqual(d.sent[0].body, { homeGames: 5, awayGames: 4 });
});

test("6. entering a disputed result again resends once with the rev the server hands back", async () => {
  const shown = { result: { homeGames: 4, awayGames: 5, state: "entered", enteredBy: "home", rev: 4 }, history: [] };
  const d = deps((req) => ((req.body as { rev?: number }).rev === 3 ? data(200, shown) : error(409, "stale", "The result changed since you looked.", { rev: 3 })));
  const out = await sendResult(d, { leagueId: L, seasonId: S, fixtureId: F }, CAPTAIN, { homeGames: 4, awayGames: 5 }, true);
  assert.equal(out.ok, true);
  assert.equal(d.sent.length, 2);
  assert.deepEqual(d.sent[1].body, { homeGames: 4, awayGames: 5, rev: 3 });

  const again = deps(() => error(409, "stale", "The result changed since you looked.", { rev: 3 }));
  const out2 = await sendResult(again, { leagueId: L, seasonId: S, fixtureId: F }, CAPTAIN, { homeGames: 4, awayGames: 5 }, true);
  assert.equal(out2.ok, false);
  assert.equal(again.sent.length, 2, "only one resend");

  const fresh = deps(() => error(409, "stale", "The result changed since you looked.", { rev: 3 }));
  const out3 = await sendResult(fresh, { leagueId: L, seasonId: S, fixtureId: F }, CAPTAIN, { homeGames: 4, awayGames: 5 }, false);
  assert.equal(out3.ok, false);
  if (!out3.ok) assert.equal(out3.code, "stale");
  assert.equal(fresh.sent.length, 1, "no resend when the result wasn't disputed");
});

// ---- 7. standings -------------------------------------------------------------------------

const row = (teamId: string, name: string, rank: number, withdrawn = false): StandingsRow => ({
  teamId,
  name,
  withdrawn,
  played: 2,
  won: 1,
  tied: 0,
  lost: 1,
  gamesWon: 9,
  gamesLost: 9,
  points: 2,
  rank,
});

test("7. standings rows by rank, withdrawn marked, and how many results still wait", () => {
  const D2 = "99999999-9999-4999-8999-999999999999";
  const view = {
    season: { id: S, leagueId: L, status: "running" } as Season,
    divisions: [
      { id: D, name: "A", rows: [row(T2, "Cue Crew", 2), row(T3, "Rack Attack", 3, true), row(T, "Break Point", 1)] },
      { id: D2, name: "B", rows: [row("t9", "Nine Ball", 1)] },
    ],
    pending: ["f1", "f2"],
  } satisfies StandingsView;
  const table = standingsTable(view, D);
  assert.deepEqual(table.rows.map((r) => r.teamId), [T, T2, T3]);
  assert.deepEqual(table.rows.map((r) => r.mark), ["", "", "Withdrawn"]);
  assert.equal(table.waiting, 2);
  assert.equal(table.waitingText, "2 results waiting to be confirmed");
  assert.equal(standingsTable({ ...view, pending: ["f1"] }, D).waitingText, "1 result waiting to be confirmed");
  assert.equal(standingsTable({ ...view, pending: [] }, D).waitingText, "");
  assert.deepEqual(standingsTable(view, "nope").rows, []);
});

// ---- 8. my leagues ------------------------------------------------------------------------

test("8. My leagues needs a sign-in: signed out sends nothing", async () => {
  const out = deps(() => data(200, { players: [], rows: [] }), null);
  const r = await leagueCalls(out.api).mine();
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.code, "not-signed-in");
  assert.equal(out.sent.length, 0);

  const d = deps(() => data(200, { players: [], rows: [] }));
  const r2 = await leagueCalls(d.api).mine();
  assert.equal(r2.ok, true);
  assert.deepEqual([d.sent[0].method, d.sent[0].url, d.sent[0].auth], ["GET", `${BASE}/api/v1/leagues/me`, `Bearer ${TOKEN}`]);
});

test("8. My leagues splits current from past and adds teams kept only on this phone", () => {
  const base = { playerId: "p1", displayName: "Ann Lee", role: "player" as const, joinedAt: "2026-09-01T00:00:00.000Z", division: { id: D, name: "A" } };
  const reply: MyLeaguesReply = {
    players: [{ id: "p1", name: "Ann Lee" }],
    rows: [
      { ...base, rosterId: "r1", leftAt: null, team: { id: T, name: "Break Point", withdrawn: false }, season: { id: S, name: "Winter", status: "running", gameType: "8-ball", startsOn: "2027-01-05" }, league: { id: L, name: "Tuesday 8-ball", archived: false } },
      { ...base, rosterId: "r2", leftAt: "2026-12-01T00:00:00.000Z", team: { id: T2, name: "Cue Crew", withdrawn: false }, season: { id: S, name: "Winter", status: "running", gameType: "8-ball", startsOn: "2027-01-05" }, league: { id: L, name: "Tuesday 8-ball", archived: false } },
      { ...base, rosterId: "r3", leftAt: null, team: { id: "t-old", name: "Old Team", withdrawn: false }, season: { id: "s-old", name: "Fall", status: "done", gameType: "9-ball", startsOn: "2026-09-08" }, league: { id: L, name: "Tuesday 8-ball", archived: false } },
    ],
  };
  const phone = [saved({ role: "captain", captainCode: CAPTAIN }), saved({ teamId: T3, teamName: "Rack Attack", rosterId: R, leaveCode: LEAVE })];
  const v = myLeaguesView(reply, phone);
  assert.deepEqual(v.current.map((i) => i.teamName), ["Break Point"]);
  assert.equal(v.current[0].captainHere, true);
  assert.equal(v.current[0].leagueName, "Tuesday 8-ball");
  assert.equal(v.current[0].path, `/leagues/team/${L}/${S}/${T}`);
  assert.deepEqual(v.past.map((i) => i.teamName).sort(), ["Cue Crew", "Old Team"]);
  assert.ok(v.past.every((i) => i.captainHere === false));
  assert.deepEqual(v.onThisPhone.map((i) => [i.teamName, i.path]), [["Rack Attack", `/leagues/team/${L}/${S}/${T3}`]]);

  const signedOut = myLeaguesView(null, phone);
  assert.deepEqual(signedOut.current, []);
  assert.deepEqual(signedOut.past, []);
  assert.deepEqual(signedOut.onThisPhone.map((i) => i.teamName).sort(), ["Break Point", "Rack Attack"]);
});

// ---- 9. leave a team ----------------------------------------------------------------------

test("9. leaving sends the leave code and forgets the team on success", async () => {
  const d = deps(() => data(200, { left: true }));
  await d.codes.put(saved({ rosterId: R, leaveCode: LEAVE }));
  const out = await leaveTeam(d, { leagueId: L, seasonId: S, teamId: T });
  assert.equal(out.ok, true);
  assert.deepEqual([d.sent[0].method, d.sent[0].url, d.sent[0].auth], ["DELETE", `${BASE}/api/v1/leagues/${L}/seasons/${S}/teams/${T}/players/${R}`, `Bearer ${LEAVE}`]);
  assert.equal(await d.codes.get(T), null);
  assert.deepEqual(out, { ok: true, data: undefined }, "a player's leave answers no code");
});

// Decision 0048 D-N03 (Reviewer, PR 402 r4): a captain leaving changes the team's captain code; the
// server says only that, and this phone forgets the team, keeps no code and hands none on.
test("9. a captain leaving is told the code changed; this phone still forgets the team and keeps no code", async () => {
  const d = deps(() => data(200, { left: true, captainCodeChanged: true }));
  await d.codes.put(saved({ rosterId: R, leaveCode: LEAVE }));
  assert.deepEqual(await leaveTeam(d, { leagueId: L, seasonId: S, teamId: T }), { ok: true, data: { codeChanged: true } });
  assert.equal(await d.codes.get(T), null);
  // Even a code in the answer (an older server) is never handed on or kept.
  const old = deps(() => data(200, { left: true, captainCode: "1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e" }));
  await old.codes.put(saved({ rosterId: R, leaveCode: LEAVE }));
  assert.deepEqual(await leaveTeam(old, { leagueId: L, seasonId: S, teamId: T }), { ok: true, data: undefined });
  assert.equal(await old.codes.get(T), null);
});

test("9. a refused leave keeps the team, and no leave code sends nothing", async () => {
  const d = deps(() => error(422, "refused", "A team needs a captain. Make someone else captain first."));
  await d.codes.put(saved({ rosterId: R, leaveCode: LEAVE }));
  const out = await leaveTeam(d, { leagueId: L, seasonId: S, teamId: T });
  assert.equal(out.ok, false);
  if (!out.ok) assert.equal(out.message, "A team needs a captain. Make someone else captain first.");
  assert.ok(await d.codes.get(T));

  const none = deps(() => data(200, { left: true }));
  const out2 = await leaveTeam(none, { leagueId: L, seasonId: S, teamId: T });
  assert.equal(out2.ok, false);
  assert.equal(none.sent.length, 0);
});

// ---- 10. screens --------------------------------------------------------------------------

const SCREENS = ["app/leagues/index.tsx", "app/leagues/[leagueId]/[seasonId].tsx", "app/leagues/team/[leagueId]/[seasonId]/[teamId].tsx", "app/leagues/team/join.tsx"];
const COMPONENTS: [string, string][] = [
  ["components/leagues/schedule-list.tsx", "ScheduleList"],
  ["components/leagues/standings-table.tsx", "StandingsTable"],
  ["components/leagues/result-form.tsx", "ResultForm"],
  ["components/leagues/join-form.tsx", "JoinForm"],
  ["components/leagues/app-deps.ts", "appLeagueDeps"],
];
/** The two files that may hold the app's own api instance: calls.ts takes it, app-deps.ts hands it over. */
// operator.ts is the operator screens' calls.ts (docs/decisions/0043): the same routes, with the device key.
const API_FILES = new Set(["components/leagues/calls.ts", "components/leagues/app-deps.ts", "components/leagues/operator.ts"]);

const filesUnder = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? filesUnder(join(dir, n)) : [join(dir, n)])) : [];

test("10. every league screen and component exists with its export", () => {
  for (const s of SCREENS) {
    const file = join(root, s);
    assert.ok(existsSync(file), `${s} exists`);
    assert.match(readFileSync(file, "utf8"), /export default function/, `${s} has a default export`);
  }
  for (const [f, name] of COMPONENTS) {
    const file = join(root, f);
    assert.ok(existsSync(file), `${f} exists`);
    assert.match(readFileSync(file, "utf8"), new RegExp(`export function ${name}\\(`), `${f} exports ${name}`);
  }
  assert.match(readFileSync(join(root, "app/leagues/team/join.tsx"), "utf8"), /joinTeam\(/, "the join screen joins through joinTeam");
});

test("10. league screens reach the server only through calls.ts and the codes only through codes.ts", () => {
  const files = [...filesUnder(join(root, "app/leagues")), ...filesUnder(join(root, "components/leagues"))].filter((f) => /\.tsx?$/.test(f));
  assert.ok(files.length >= SCREENS.length + COMPONENTS.length, "the screens are built");
  for (const file of files) {
    const name = relative(root, file);
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /console\./, `${name} logs nothing (codes must never reach a log)`);
    assert.doesNotMatch(src, /\bfetch\(/, `${name} calls no fetch of its own`);
    assert.doesNotMatch(src, /localStorage|AsyncStorage/, `${name} keeps nothing in plain storage`);
    if (!API_FILES.has(name)) assert.doesNotMatch(src, /lib\/api(\.ts)?"/, `${name} reaches the server through components/leagues/calls.ts`);
    if (name !== "components/leagues/codes.ts") assert.doesNotMatch(src, /expo-secure-store/, `${name} reaches the codes through components/leagues/codes.ts`);
  }
});
