// Running a league from the phone (docs/decisions/0043-league-operator-on-phone.md): the
// operator key store (device keys only, per account), every operator step's route, method,
// body and key, the hall's two secrets, the web's button rules, and making a league with its
// failure paths. The api is the real lib/api.ts with a fetch stand-in, so headers are the
// ones a phone would send.
import assert from "node:assert/strict";
import test from "node:test";
import { createApi } from "../lib/api.ts";
import type { KeyStore } from "../lib/session-store.ts";
import { createOperatorKeys, keyFor, runnable } from "../components/leagues/operator-keys.ts";
import { claimHere } from "../lib/device-access.ts";
import {
  ACTION_DONE,
  CONFIRM,
  clearHall,
  discardLeague,
  emptySeasonForm,
  finishLeague,
  fixtureButtons,
  KEY_NOT_KEPT,
  KEY_STOPPED,
  makeLeague,
  NOT_LINKED,
  OTHER_ACCOUNT,
  SIGN_IN_AGAIN,
  nightMovable,
  nights,
  openDates,
  pickHall,
  readHall,
  resultStep,
  runStep,
  seasonActions,
  seasonBody,
  seasonErrors,
  seasonForm,
  stepCall,
  teamForCaptain,
  type Step,
} from "../components/leagues/operator.ts";
import type { Fixture, Season } from "../components/leagues/types.ts";

const BASE = "https://runout-dev.vercel.app";
const L = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const D = "33333333-3333-4333-8333-333333333333";
const T = "44444444-4444-4444-8444-444444444444";
const FX = "55555555-5555-4555-8555-555555555555";
const ACCOUNT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ACCOUNT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DEVICE_KEY = `rk1_${"K".repeat(43)}`;
const RAW_KEY = "0f1e2d3c-4b5a-4968-8776-655443322110";
const TOKEN = "sign-in-token-of-a";

type Seen = { url: string; method: string; headers: Record<string, string>; body: unknown };

function server(answer: (s: Seen) => { status: number; body: unknown } = () => ({ status: 200, body: { data: {} } }), token: string | null = TOKEN) {
  const seen: Seen[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const s: Seen = { url: String(url).replace(`${BASE}/api/v1`, ""), method: String(init.method), headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined };
    seen.push(s);
    const a = answer(s);
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof globalThis.fetch;
  return { api: createApi({ baseUrl: BASE, fetch, getToken: async () => token }), seen };
}

function memoryStore(): KeyStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItemAsync: async (k) => data.get(k) ?? null,
    setItemAsync: async (k, v) => void data.set(k, v),
    deleteItemAsync: async (k) => void data.delete(k),
  };
}

const season = (status: Season["status"], playoffTeams = 4): Season => ({
  id: S,
  leagueId: L,
  status,
  rev: 1,
  name: "Winter 2027",
  gameType: "8-ball",
  format: "team-round-robin",
  startsOn: "2027-01-12",
  weekday: 2,
  rounds: 1,
  gamesPerMatch: 9,
  pointsWin: 2,
  pointsTie: 1,
  pointsLoss: 0,
  rosterMin: 3,
  rosterMax: 8,
  playoffTeams,
  skipDates: [],
});

const fixture = (over: Partial<Fixture> = {}): Fixture => ({
  id: FX,
  divisionId: D,
  stage: "regular",
  week: 1,
  playDate: "2027-01-12",
  home: { id: "h", name: "Break Point" },
  away: { id: "a", name: "Cue Ball Club" },
  status: "scheduled",
  playoffSlot: null,
  result: null,
  ...over,
});

// ---- the key store --------------------------------------------------------------------------

test("operator keys: only device keys are kept; a raw operator key is refused and never written", async () => {
  const store = memoryStore();
  const keys = createOperatorKeys(store);
  assert.throws(() => keys.put({ leagueId: L, leagueName: "Tuesday", key: RAW_KEY, accountId: ACCOUNT_A, at: "2026-12-25T10:00:00Z" }), /device key/);
  assert.throws(() => keys.put({ leagueId: L, leagueName: "Tuesday", key: "rk1_short", accountId: ACCOUNT_A, at: "2026-12-25T10:00:00Z" }), /device key/);
  assert.equal(store.data.size, 0, "nothing written for a refused key");
  const kept = await keys.put({ leagueId: L, leagueName: "  Tuesday Night  ", key: DEVICE_KEY, accountId: ACCOUNT_A, at: "2026-12-25T10:00:00Z" });
  assert.equal(kept.leagueName, "Tuesday Night");
  assert.deepEqual(await keys.get(L), kept);
  assert.deepEqual((await keys.list()).map((k) => k.leagueId), [L]);
  assert.equal((await keys.rename(L, "Tuesday 8-Ball"))?.leagueName, "Tuesday 8-Ball");
  await keys.remove(L);
  assert.equal(await keys.get(L), null);
  assert.deepEqual(await keys.list(), []);
});

test("operator keys: an entry changed in the store to hold a raw key, or broken, reads as nothing", async () => {
  const store = memoryStore();
  const keys = createOperatorKeys(store);
  await keys.put({ leagueId: L, leagueName: "Tuesday", key: DEVICE_KEY, accountId: ACCOUNT_A, at: "2026-12-25T10:00:00Z" });
  const name = [...store.data.keys()].find((k) => k.includes(L)) as string;
  store.data.set(name, JSON.stringify({ ...JSON.parse(store.data.get(name) as string), key: RAW_KEY }));
  assert.equal(await keys.get(L), null);
  assert.deepEqual(await keys.list(), []);
  store.data.set(name, "{not json");
  assert.equal(await keys.get(L), null);
  store.data.set(name, JSON.stringify({ leagueId: L, leagueName: "x", key: DEVICE_KEY, at: "2026-12-25T10:00:00Z" }));
  assert.equal(await keys.get(L), null, "no account: nobody may use it");
});

test("keyFor and runnable: only the account that got the key, only while signed in", () => {
  const held = { leagueId: L, leagueName: "Tuesday", key: DEVICE_KEY, accountId: ACCOUNT_A, at: "2026-12-25T10:00:00Z" };
  assert.equal(keyFor(held, ACCOUNT_A), DEVICE_KEY);
  assert.equal(keyFor(held, ACCOUNT_B), null, "another account on the same phone gets nothing");
  assert.equal(keyFor(held, null), null, "signed out gets nothing");
  assert.equal(keyFor(null, ACCOUNT_A), null);
  assert.deepEqual(runnable([held], ACCOUNT_A), [held]);
  assert.deepEqual(runnable([held], ACCOUNT_B), []);
  assert.deepEqual(runnable([held], null), []);
});

// ---- every step -----------------------------------------------------------------------------

const P = `/leagues/${L}`;
const SP = `${P}/seasons/${S}`;
const body = emptySeasonForm("2027-01-12");
const settings = (() => {
  const b = seasonBody({ ...body, name: "Winter 2027" });
  assert.ok(b.ok);
  return b.body;
})();

const STEPS: [Step, string, string, unknown, string][] = [
  [{ kind: "rename", name: " Tuesday 8-Ball " }, "PATCH", P, { name: "Tuesday 8-Ball" }, "League renamed."],
  [{ kind: "archive", archived: true }, "PATCH", P, { archived: true }, "League archived."],
  [{ kind: "archive", archived: false }, "PATCH", P, { archived: false }, "League brought back."],
  [{ kind: "delete-league" }, "DELETE", P, undefined, "League deleted."],
  [{ kind: "new-season", body: settings }, "POST", `${P}/seasons`, settings, "Season made. Add divisions, then open it for teams."],
  [{ kind: "edit-season", seasonId: S, body: settings }, "PATCH", SP, settings, "Season settings saved."],
  [{ kind: "next-season", seasonId: S, body: { name: "Spring", startsOn: "2027-04-06", weekday: 3, skipTeams: [T], skipPlayers: [] } }, "POST", `${SP}/next`, { name: "Spring", startsOn: "2027-04-06", weekday: 3, skipTeams: [T], skipPlayers: [] }, "Next season made."],
  [{ kind: "season", seasonId: S, action: "open" }, "POST", `${SP}/status`, { status: "open" }, ACTION_DONE.open],
  [{ kind: "season", seasonId: S, action: "draft" }, "POST", `${SP}/status`, { status: "draft" }, ACTION_DONE.draft],
  [{ kind: "season", seasonId: S, action: "cancel" }, "POST", `${SP}/status`, { status: "cancelled" }, ACTION_DONE.cancel],
  [{ kind: "season", seasonId: S, action: "start" }, "POST", `${SP}/start`, undefined, ACTION_DONE.start],
  [{ kind: "season", seasonId: S, action: "playoffs" }, "POST", `${SP}/playoffs`, undefined, ACTION_DONE.playoffs],
  [{ kind: "season", seasonId: S, action: "next-round" }, "POST", `${SP}/playoffs/next`, undefined, ACTION_DONE["next-round"]],
  [{ kind: "season", seasonId: S, action: "finish" }, "POST", `${SP}/finish`, undefined, ACTION_DONE.finish],
  [{ kind: "season", seasonId: S, action: "delete" }, "DELETE", SP, undefined, ACTION_DONE.delete],
  [{ kind: "add-division", seasonId: S, name: " Division A ", sort: 2 }, "POST", `${SP}/divisions`, { name: "Division A", sort: 2 }, "Division added."],
  [{ kind: "rename-division", seasonId: S, divisionId: D, name: "North" }, "PATCH", `${SP}/divisions/${D}`, { name: "North" }, "Division renamed."],
  [{ kind: "delete-division", seasonId: S, divisionId: D }, "DELETE", `${SP}/divisions/${D}`, undefined, "Division deleted."],
  [{ kind: "move-team", seasonId: S, teamId: T, teamName: "Sharks", divisionId: D }, "PATCH", `${SP}/teams/${T}`, { divisionId: D }, "Sharks moved."],
  [{ kind: "withdraw-team", seasonId: S, teamId: T, teamName: "Sharks", locked: true }, "DELETE", `${SP}/teams/${T}`, undefined, "Sharks withdrawn."],
  [{ kind: "withdraw-team", seasonId: S, teamId: T, teamName: "Sharks", locked: false }, "DELETE", `${SP}/teams/${T}`, undefined, "Sharks removed."],
  [{ kind: "new-captain-code", seasonId: S, teamId: T, teamName: "Sharks" }, "POST", `${SP}/teams/${T}/captain-code`, undefined, "The new captain code for Sharks, shown this once. Pass it to the team's captains: the old code no longer runs the team."],
  [{ kind: "remake-schedule", seasonId: S }, "POST", `${SP}/schedule`, {}, "The schedule was made again."],
  [{ kind: "move-night", seasonId: S, date: "2027-01-12", to: "2027-01-19" }, "POST", `${SP}/nights`, { date: "2027-01-12", to: "2027-01-19" }, "The night of Tue, Jan 12 moved to Tue, Jan 19."],
  [{ kind: "move-night", seasonId: S, date: "2027-01-12", to: null }, "POST", `${SP}/nights`, { date: "2027-01-12" }, "The night of Tue, Jan 12 is postponed."],
  [{ kind: "result", seasonId: S, fixtureId: FX, homeGames: 5, awayGames: 4, correcting: false }, "POST", `${SP}/fixtures/${FX}/result`, { homeGames: 5, awayGames: 4 }, "Result saved and confirmed."],
  [{ kind: "result", seasonId: S, fixtureId: FX, homeGames: 4, awayGames: 5, correcting: true }, "POST", `${SP}/fixtures/${FX}/result`, { homeGames: 4, awayGames: 5 }, "Result corrected."],
  [{ kind: "confirm", seasonId: S, fixtureId: FX }, "POST", `${SP}/fixtures/${FX}/result/confirm`, undefined, "Result confirmed."],
  [{ kind: "fixture-date", seasonId: S, fixtureId: FX, label: "A v B", date: "2027-02-02" }, "PATCH", `${SP}/fixtures/${FX}`, { playDate: "2027-02-02", status: "scheduled" }, "A v B moved to Tue, Feb 2."],
  [{ kind: "postpone", seasonId: S, fixtureId: FX, label: "A v B" }, "PATCH", `${SP}/fixtures/${FX}`, { status: "postponed" }, "A v B postponed."],
  [{ kind: "forfeit", seasonId: S, fixtureId: FX, winner: "home", loser: "Cue Ball Club" }, "POST", `${SP}/fixtures/${FX}/forfeit`, { winner: "home" }, "Cue Ball Club forfeits."],
];

test("every operator step: the web's route, method and body, the device key as the bearer, never the sign-in token", async () => {
  for (const [step, method, path, sent, done] of STEPS) {
    assert.deepEqual(stepCall(L, step), { method, path, ...(sent === undefined ? {} : { body: sent }), done }, step.kind);
    const { api, seen } = server(() => ({ status: 200, body: { data: { ok: 1 } } }));
    const out = await runStep(api, L, DEVICE_KEY, step);
    assert.deepEqual(out, { ok: true, data: { ok: 1 }, said: done });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].method, method);
    assert.equal(seen[0].url, path);
    assert.deepEqual(seen[0].body, sent);
    assert.equal(seen[0].headers.authorization, `Bearer ${DEVICE_KEY}`);
    assert.ok(!JSON.stringify(seen[0].headers).includes(TOKEN), `${step.kind} sends no sign-in token`);
  }
});

test("every season action the web has is a step here, and the steps that can't be undone ask first", () => {
  assert.deepEqual(Object.keys(CONFIRM).sort(), ["cancel", "delete", "finish", "start"]);
});

test("a refused step says the server's words; a key that stopped working says so and nothing else is tried", async () => {
  const refused = server(() => ({ status: 422, body: { error: { code: "refused", message: "This season isn't in setup.", fields: [{ path: "season", message: "x" }] } } }));
  assert.deepEqual(await runStep(refused.api, L, DEVICE_KEY, { kind: "season", seasonId: S, action: "start" }), { ok: false, message: "This season isn't in setup.", field: "season", code: "refused" });
  for (const code of ["wrong-key", "no-key"]) {
    const stopped = server(() => ({ status: code === "no-key" ? 401 : 403, body: { error: { code, message: "That isn't this league's operator key. Nothing was changed.", fields: [] } } }));
    assert.deepEqual(await runStep(stopped.api, L, DEVICE_KEY, { kind: "rename", name: "x" }), { ok: false, message: KEY_STOPPED, field: null, code: "wrong-key" });
    assert.equal(stopped.seen.length, 1, "one call, no retry with anything else");
  }
});

// ---- the hall -------------------------------------------------------------------------------

test("the hall: read with the key and the sign-in; pick sends the key in Authorization and the token in x-runout-sign-in; clear sends the key only", async () => {
  const hall = { id: "v1", kind: "hall", name: "Shy Lounge", city: "Toronto", listed: true, missing: false };
  const { api, seen } = server((s) => ({ status: 200, body: { data: s.url.endsWith("/me/halls") ? { halls: [{ ...hall, kind: "hall" }] } : { hall } } }));
  const read = await readHall(api, L, DEVICE_KEY);
  assert.deepEqual(read, { current: hall, choices: [{ ...hall, kind: "hall" }], problem: null });
  const now = seen.find((s) => s.url === `${P}/hall`) as Seen;
  assert.equal(now.headers.authorization, `Bearer ${DEVICE_KEY}`);
  assert.ok(!JSON.stringify(now.headers).includes(TOKEN));
  const mine = seen.find((s) => s.url === "/leagues/me/halls") as Seen;
  assert.equal(mine.headers.authorization, `Bearer ${TOKEN}`);
  assert.ok(!JSON.stringify(mine.headers).includes(DEVICE_KEY), "the device key never goes to the account read");
  seen.length = 0;
  assert.deepEqual(await pickHall(api, L, DEVICE_KEY, "v1"), { ok: true, data: { hall }, said: "Hall saved. The league now shows in Leagues near you." });
  assert.equal(seen[0].method, "POST");
  assert.deepEqual(seen[0].body, { venueId: "v1" });
  assert.equal(seen[0].headers.authorization, `Bearer ${DEVICE_KEY}`);
  assert.equal(seen[0].headers["x-runout-sign-in"], `Bearer ${TOKEN}`);
  seen.length = 0;
  assert.ok((await clearHall(api, L, DEVICE_KEY)).ok);
  assert.deepEqual(seen[0].body, { venueId: null });
  assert.equal(seen[0].headers.authorization, `Bearer ${DEVICE_KEY}`);
  assert.equal(seen[0].headers["x-runout-sign-in"], undefined);
  assert.ok(!JSON.stringify(seen[0].headers).includes(TOKEN));
});

test("the hall signed out: pick sends nothing and says to sign in; the read keeps the hall now", async () => {
  const hall = { id: "v1", kind: "hall", name: "Shy Lounge", city: null, listed: false, missing: false };
  const { api, seen } = server(() => ({ status: 200, body: { data: { hall } } }), null);
  const read = await readHall(api, L, DEVICE_KEY);
  assert.deepEqual(read.current, hall);
  assert.equal(read.choices, null);
  assert.equal(read.problem, "Your sign-in has run out. Sign in again to pick a hall.");
  seen.length = 0;
  const out = await pickHall(api, L, DEVICE_KEY, "v1");
  assert.equal(out.ok, false);
  assert.equal(seen.length, 0, "nothing sent without a sign-in");
});

test("the hall read answering wrong-key marks the key stopped, so the screen shows the Key stopped card", async () => {
  const { api } = server((s) => (s.url === `${P}/hall` ? { status: 403, body: { error: { code: "wrong-key", message: "That key doesn't open this league.", fields: [] } } } : { status: 200, body: { data: { halls: [] } } }));
  const read = await readHall(api, L, DEVICE_KEY);
  assert.equal(read.stopped, true);
  assert.equal(read.problem, KEY_STOPPED);
  const other = server((s) => (s.url === `${P}/hall` ? { status: 503, body: { error: { code: "unavailable", message: "Down", fields: [] } } } : { status: 200, body: { data: { halls: [] } } }));
  assert.equal((await readHall(other.api, L, DEVICE_KEY)).stopped, undefined, "an outage is not a stopped key");
});

// ---- the web's rules ------------------------------------------------------------------------

test("season buttons by status, as the web shows them", () => {
  assert.deepEqual(seasonActions(season("draft")), ["edit", "open", "cancel", "delete"]);
  assert.deepEqual(seasonActions(season("open")), ["draft", "start", "cancel"]);
  assert.deepEqual(seasonActions(season("running")), ["playoffs", "finish", "cancel"]);
  assert.deepEqual(seasonActions(season("running", 0)), ["finish", "cancel"], "no playoffs: no seed button");
  assert.deepEqual(seasonActions(season("playoffs")), ["next-round", "finish", "cancel"]);
  assert.deepEqual(seasonActions(season("done")), []);
  assert.deepEqual(seasonActions(season("cancelled")), []);
});

test("the season form: settings round-trip; typos are named by field and never turned into numbers; server refusals land on their field", () => {
  const s = season("draft");
  const f = seasonForm({ ...s, skipDates: ["2027-02-16"] });
  const back = seasonBody(f);
  assert.ok(back.ok);
  assert.deepEqual(back.body, { name: s.name, gameType: s.gameType, format: "team-round-robin", startsOn: s.startsOn, weekday: 2, rounds: 1, gamesPerMatch: 9, pointsWin: 2, pointsTie: 1, pointsLoss: 0, rosterMin: 3, rosterMax: 8, playoffTeams: 4, skipDates: ["2027-02-16"] });
  const bad = seasonBody({ ...f, name: " ", gamesPerMatch: "9a", startsOn: "Jan 12", skipDates: "2027-02-16, soon", gameType: "snooker" });
  assert.ok(!bad.ok);
  assert.deepEqual(Object.keys(bad.fields).sort(), ["gameType", "gamesPerMatch", "name", "skipDates", "startsOn"]);
  assert.equal(emptySeasonForm("2027-01-14").weekday, "4", "starts on the day's weekday");
  assert.deepEqual(seasonErrors({ ok: false, message: "Rounds must be 1 to 4.", field: "season", code: "invalid" }), { "": "Rounds must be 1 to 4." });
  assert.deepEqual(seasonErrors({ ok: false, message: "Taken.", field: "name", code: "refused" }), { name: "Taken." });
});

test("a match's operator buttons follow the web: a bye has none; settled matches can be corrected; only open ones move or forfeit", () => {
  const running = season("running");
  assert.deepEqual(fixtureButtons(fixture({ away: null }), running), []);
  assert.deepEqual(fixtureButtons(fixture(), running), ["result", "date", "postpone", "forfeit"]);
  assert.deepEqual(fixtureButtons(fixture({ status: "postponed" }), running), ["result", "date", "forfeit"]);
  const entered = { homeGames: 5, awayGames: 4, state: "entered" as const, enteredAt: "2027-01-12T22:00:00Z", enteredBy: "home" as const };
  assert.deepEqual(fixtureButtons(fixture({ status: "played", result: entered }), running), ["confirm", "result"]);
  assert.deepEqual(fixtureButtons(fixture({ status: "played", result: { ...entered, state: "confirmed" } }), season("done")), ["result"], "a finished season's result can still be corrected");
  assert.deepEqual(fixtureButtons(fixture(), season("done")), []);
  assert.deepEqual(fixtureButtons(fixture({ status: "cancelled" }), running), []);
});

test("a result is checked by the season's rule first: whole numbers, the season's total, no playoff tie", () => {
  assert.deepEqual(resultStep(S, fixture(), 9, "5", "4"), { ok: true, step: { kind: "result", seasonId: S, fixtureId: FX, homeGames: 5, awayGames: 4, correcting: false } });
  assert.equal(resultStep(S, fixture(), 9, "5", "x").ok, false);
  assert.equal(resultStep(S, fixture(), 9, "5", "5").ok, false);
  assert.equal(resultStep(S, fixture({ stage: "playoff" }), 8, "4", "4").ok, false);
  const r = resultStep(S, fixture({ result: { homeGames: 5, awayGames: 4, state: "confirmed", enteredAt: "x", enteredBy: "operator" } }), 9, "4", "5");
  assert.ok(r.ok && r.step.kind === "result" && r.step.correcting);
});

test("nights: grouped by week, regular before playoffs, byes last; only a night with a match left can move", () => {
  const fx = [
    fixture({ id: "p1", stage: "playoff", week: 1, playDate: "2027-03-02" }),
    fixture({ id: "b1", away: null, home: { id: "z", name: "Aces" } }),
    fixture({ id: "r1" }),
    fixture({ id: "r2", week: 2, playDate: "2027-01-19", status: "played", result: { homeGames: 5, awayGames: 4, state: "confirmed", enteredAt: "x", enteredBy: "operator" } }),
  ];
  const n = nights(fx);
  assert.deepEqual(n.map((x) => x.title), ["Week 1 · Tue, Jan 12", "Week 2 · Tue, Jan 19", "Playoff round 1 · Tue, Mar 2"]);
  assert.deepEqual(n[0].fixtures.map((f) => f.id), ["r1", "b1"]);
  assert.deepEqual(openDates(fx), ["2027-01-12", "2027-03-02"]);
  assert.equal(nightMovable(season("running"), fx, "2027-01-12"), true);
  assert.equal(nightMovable(season("running"), fx, "2027-01-19"), false, "every match that night has a result");
  assert.equal(nightMovable(season("done"), fx, "2027-01-12"), false);
});

// ---- a team for a captain -------------------------------------------------------------------

test("a team for a captain: the create route with no key and no token; the codes come back to show once", async () => {
  const reply = { team: { id: T, seasonId: S, divisionId: D, name: "Sharks", withdrawn: false, roster: [] }, captainCode: "captain-code-0123456789", joinCode: "join-code-0123456789", leaveCode: "leave-code-0123456789" };
  const { api, seen } = server(() => ({ status: 201, body: { data: reply } }));
  const out = await teamForCaptain(api, L, S, { name: "Sharks", divisionId: D, captain: { name: "Bo", phone: "416 555 0101" } });
  assert.deepEqual(out, { ok: true, data: reply, said: "Sharks is in. Pass the codes on to its captain." });
  assert.equal(seen[0].url, `${SP}/teams`);
  assert.equal(seen[0].headers.authorization, undefined);
});

// ---- making a league ------------------------------------------------------------------------

const OTHER_L = "66666666-6666-4666-8666-666666666666";
const NEW_DEVICE_KEY = `rk1_${"N".repeat(43)}`;
const OLD_DEVICE_KEY = `rk1_${"O".repeat(43)}`;

/**
 * The make-a-league world: the real claimHere (lib/device-access.ts) and the real operator key
 * store, which already holds another league's key for A and one for B, beside a director event's
 * key and this phone's device id. `accounts` is who is signed in at each read, in turn.
 */
async function maker(answers: { create?: () => { status: number; body: unknown }; claim?: () => { status: number; body: unknown } } = {}, accounts: (string | null)[] = [ACCOUNT_A], keepFails = false) {
  const srv = server((s) => {
    if (s.url === "/leagues" && s.method === "POST") return answers.create?.() ?? { status: 201, body: { data: { league: { id: L, name: "Tuesday", archived: false, createdAt: "x", seasons: [] }, operatorKey: RAW_KEY } } };
    if (s.url === "/access/claim") return answers.claim?.() ?? { status: 200, body: { data: { status: "claimed", deviceId: "dev-1", key: NEW_DEVICE_KEY } } };
    if (s.method === "DELETE") return { status: 200, body: { data: { deleted: true } } };
    return { status: 404, body: {} };
  });
  const store = memoryStore();
  const keys = createOperatorKeys(store);
  await keys.put({ leagueId: OTHER_L, leagueName: "Thursday", key: OLD_DEVICE_KEY, accountId: ACCOUNT_A, at: "2026-12-20T10:00:00Z" });
  await keys.put({ leagueId: S, leagueName: "Bob's league", key: DEVICE_KEY, accountId: ACCOUNT_B, at: "2026-12-21T10:00:00Z" });
  // The director store's event key and this phone's device id, which making a league must leave alone.
  const notes = new Map<string, string>([["runout.access-device", "dev-1"], ["director.ev1abc", "director-key-0123456789"]]);
  const before = { store: new Map(store.data), notes: new Map(notes) };
  const who = [...accounts];
  const deps = {
    api: srv.api,
    account: async () => (who.length > 1 ? (who.shift() as string | null) : who[0]),
    async claim(leagueId: string, operatorKey: string) {
      const r = await claimHere({ api: srv.api, notes: { getItem: async (k) => notes.get(k) ?? null, setItem: async (k, v) => void notes.set(k, v) } }, "league", leagueId, operatorKey);
      return r.ok ? { ok: true as const, key: r.data.key ?? null } : { ok: false as const, code: r.code };
    },
    keep: async (e: { leagueId: string; leagueName: string; key: string; accountId: string }) => {
      if (keepFails) throw new Error("store full");
      return keys.put({ ...e, at: "2026-12-25T10:00:00Z" });
    },
  };
  return { ...srv, deps, keys, store, notes, before };
}

test("making a league: made with no sign-in token, linked with the key it answered (in the body only), and this phone gets its own key for this league alone", async () => {
  const m = await maker();
  assert.deepEqual(await makeLeague(m.deps, " Tuesday "), { state: "done", leagueId: L, name: "Tuesday" });
  assert.deepEqual(m.seen.map((s) => `${s.method} ${s.url}`), ["POST /leagues", "POST /access/claim"], "no recovery: no other key on the phone is replaced");
  assert.deepEqual(m.seen[0].body, { name: "Tuesday" });
  assert.ok(!JSON.stringify(m.seen[0].headers).includes(TOKEN), "the create call needs no account");
  assert.deepEqual(m.seen[1].body, { kind: "league", id: L, key: RAW_KEY, device: "phone", deviceId: "dev-1" });
  assert.equal(m.seen[1].headers.authorization, `Bearer ${TOKEN}`);
  assert.ok(m.seen.every((s) => !s.url.includes(RAW_KEY)), "the key is never in an address");
  assert.deepEqual(await m.keys.get(L), { leagueId: L, leagueName: "Tuesday", key: NEW_DEVICE_KEY, accountId: ACCOUNT_A, at: "2026-12-25T10:00:00.000Z" });
});

test("making a league: every other key on the phone survives, the director's and other leagues' for this account and another's", async () => {
  const m = await maker();
  await makeLeague(m.deps, "Tuesday");
  const entries = [...m.before.store].filter(([k]) => /^runout_league-operator\.[0-9a-f-]{36}$/.test(k));
  assert.equal(entries.length, 2);
  for (const [k, v] of entries) assert.equal(m.store.data.get(k), v, `${k} untouched`);
  assert.equal((await m.keys.get(OTHER_L))?.key, OLD_DEVICE_KEY, "A's other league still runs here");
  assert.equal((await m.keys.get(S))?.key, DEVICE_KEY, "B's league is still kept for B");
  assert.deepEqual((await m.keys.list()).map((k) => k.leagueId).sort(), [L, OTHER_L, S].sort());
  assert.deepEqual(m.notes, m.before.notes, "the director's event key and the device id are unchanged");
  // A league key that comes back as nothing is never written over what is held.
  const none = await maker({ claim: () => ({ status: 200, body: { data: { status: "already" } } }) });
  const out = await makeLeague(none.deps, "Tuesday");
  assert.equal(out.state === "pending" && out.message, KEY_NOT_KEPT);
  assert.equal(await none.keys.get(L), null);
  assert.equal((await none.keys.list()).length, 2);
});

test("making a league: a bad name or nobody signed in sends nothing; a refused make says why", async () => {
  const m = await maker();
  assert.deepEqual(await makeLeague(m.deps, "  "), { state: "failed", message: "Give the league a name.", field: "name" });
  assert.equal(m.seen.length, 0);
  const out = await maker({}, [null]);
  assert.equal((await makeLeague(out.deps, "Tuesday")).state, "failed");
  assert.equal(out.seen.length, 0, "the account is read before anything is sent");
  const r = await maker({ create: () => ({ status: 429, body: { error: { code: "rate-limited", message: "Too many new leagues.", fields: [] } } }) });
  assert.deepEqual(await makeLeague(r.deps, "Tuesday"), { state: "failed", message: "Too many new leagues.", field: null });
  assert.equal(r.seen.length, 1);
});

test("making a league: the key is kept only for the account that pressed Make; a switch before or during the link drops it", async () => {
  // A presses Make; B is signed in by the time the link would go: nothing is linked or kept.
  const before = await maker({}, [ACCOUNT_A, ACCOUNT_B]);
  const first = await makeLeague(before.deps, "Tuesday");
  assert.ok(first.state === "pending" && first.message === OTHER_ACCOUNT && first.accountId === ACCOUNT_A);
  assert.deepEqual(before.seen.map((s) => s.url), ["/leagues"], "no link under B's sign-in");
  assert.equal(await before.keys.get(L), null);
  // B signs in while the link step runs: the answer is dropped, never kept for B (or A).
  const during = await maker({}, [ACCOUNT_A, ACCOUNT_A, ACCOUNT_B]);
  const second = await makeLeague(during.deps, "Tuesday");
  assert.ok(second.state === "pending" && second.message === OTHER_ACCOUNT);
  assert.equal(await during.keys.get(L), null);
  assert.deepEqual((await during.keys.list()).filter((k) => k.accountId === ACCOUNT_B).map((k) => k.leagueId), [S], "B gets nothing new");
  // Signed out meanwhile: dropped too.
  const out = await maker({}, [ACCOUNT_A, ACCOUNT_A, null]);
  assert.equal((await makeLeague(out.deps, "Tuesday")).state, "pending");
  assert.equal(await out.keys.get(L), null);
  // Try again under B keeps refusing; back as A it finishes, for A.
  const again = await maker({}, [ACCOUNT_B]);
  const made = { leagueId: L, name: "Tuesday", operatorKey: RAW_KEY, accountId: ACCOUNT_A };
  const refused = await finishLeague(again.deps, made);
  assert.ok(refused.state === "pending" && refused.message === OTHER_ACCOUNT);
  assert.equal(again.seen.length, 0);
  const back = await maker({}, [ACCOUNT_A]);
  assert.deepEqual(await finishLeague(back.deps, made), { state: "done", leagueId: L, name: "Tuesday" });
  assert.equal((await back.keys.get(L))?.accountId, ACCOUNT_A);
});

test("making a league: a link that fails, or a key the phone can't keep, keeps the raw key in memory for Try again or Discard, with a plain message", async () => {
  const noLink = await maker({ claim: () => ({ status: 503, body: { error: { code: "unavailable", message: "Down", fields: [] } } }) });
  const first = await makeLeague(noLink.deps, "Tuesday");
  assert.ok(first.state === "pending" && first.operatorKey === RAW_KEY && first.message === NOT_LINKED);
  const signedOut = await maker({ claim: () => ({ status: 401, body: { error: { code: "not-signed-in", message: "Sign in", fields: [] } } }) });
  const second = await makeLeague(signedOut.deps, "Tuesday");
  assert.equal(second.state === "pending" && second.message, SIGN_IN_AGAIN);
  const full = await maker({}, [ACCOUNT_A], true);
  const third = await makeLeague(full.deps, "Tuesday");
  assert.equal(third.state === "pending" && third.message, KEY_NOT_KEPT, "a key that fails to save says so");
  assert.equal(await full.keys.get(L), null);
  // Try again: only the link step, not a second league.
  const again = await maker();
  assert.deepEqual(await finishLeague(again.deps, { leagueId: L, name: "Tuesday", operatorKey: RAW_KEY, accountId: ACCOUNT_A }), { state: "done", leagueId: L, name: "Tuesday" });
  assert.deepEqual(again.seen.map((s) => `${s.method} ${s.url}`), ["POST /access/claim"]);
  const gone = await maker();
  assert.deepEqual(await discardLeague(gone.api, { leagueId: L, operatorKey: RAW_KEY }), { ok: true, data: undefined, said: "The league was discarded." });
  assert.equal(gone.seen[0].method, "DELETE");
  assert.equal(gone.seen[0].url, P);
  assert.equal(gone.seen[0].headers.authorization, `Bearer ${RAW_KEY}`);
  assert.ok(!JSON.stringify(gone.seen[0].headers).includes(TOKEN));
});

test("operator keys: forgetAccount drops only that account's leagues (the account was deleted here)", async () => {
  const store = memoryStore();
  const keys = createOperatorKeys(store);
  await keys.put({ leagueId: L, leagueName: "A one", key: DEVICE_KEY, accountId: ACCOUNT_A, at: "2026-12-25T10:00:00Z" });
  await keys.put({ leagueId: OTHER_L, leagueName: "A two", key: OLD_DEVICE_KEY, accountId: ACCOUNT_A, at: "2026-12-25T11:00:00Z" });
  await keys.put({ leagueId: S, leagueName: "B one", key: NEW_DEVICE_KEY, accountId: ACCOUNT_B, at: "2026-12-25T12:00:00Z" });
  assert.equal(await keys.forgetAccount(ACCOUNT_A), 2);
  assert.deepEqual((await keys.list()).map((k) => k.leagueId), [S]);
  assert.ok(![...store.data.values()].some((v) => v.includes(DEVICE_KEY) || v.includes(OLD_DEVICE_KEY)), "A's keys and names are gone from the store");
  assert.equal(await keys.forgetAccount(ACCOUNT_A), 0);
});

// ---- lib/api.ts tokenHeader -----------------------------------------------------------------

test("lib/api.ts tokenHeader: the sign-in token goes in the named header and Authorization keeps the caller's value", async () => {
  const { api, seen } = server(() => ({ status: 200, body: { data: {} } }));
  await api.post("/x", {}, { headers: { authorization: "Bearer key" }, tokenHeader: "x-runout-sign-in" });
  assert.equal(seen[0].headers.authorization, "Bearer key");
  assert.equal(seen[0].headers["x-runout-sign-in"], `Bearer ${TOKEN}`);
  await api.post("/x", {});
  assert.equal(seen[1].headers.authorization, `Bearer ${TOKEN}`, "without it, as before");
});
