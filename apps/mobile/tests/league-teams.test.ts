// A new league team and the captain's tools on the phone (app/leagues/team/new.tsx and
// components/leagues/captain-tools.tsx): the logic in calls.ts, captain.ts, codes.ts and
// invite.ts, over the app's real lib/api.ts with a stand-in server, and a source check that the
// tools show only to captains. One block per journey: register, rename, join link, roles,
// remove a player, withdraw.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createApi } from "../lib/api.ts";
import type { KeyStore } from "../lib/session-store.ts";
import { newJoinLink, newTeamProblems, registerTeam, removePlayer, renameTeam, setPlayerRole, withdrawTeam, type LeagueDeps, type NewTeamForm } from "../components/leagues/calls.ts";
import { captainState, rosterButtons, takesTeams, withdrawWords } from "../components/leagues/captain.ts";
import { createTeamCodes, type TeamCode } from "../components/leagues/codes.ts";
import { inviteCodeFrom, inviteLink, leagueLinkFrom } from "../components/leagues/invite.ts";
import type { RosterEntry, TeamView } from "../components/leagues/types.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = "https://runout-dev.vercel.app";
const TOKEN = "eyJhbGciOiJIUzI1NiJ9.sign-in-token.sig";
const L = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const T = "33333333-3333-4333-8333-333333333333";
const D = "66666666-6666-4666-8666-666666666666";
const R1 = "88888888-8888-4888-8888-888888888888";
const R2 = "99999999-9999-4999-8999-999999999999";
const JOIN = "Abc_def-1234";
const JOIN2 = "Zyx_wvu-9876";
const CAPTAIN = "9f0c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f";
const LEAVE = "0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d";
const TEAM_URL = `${BASE}/api/v1/leagues/${L}/seasons/${S}/teams/${T}`;

// ---- stand-ins ----------------------------------------------------------------------------

function fakeStore(failWrites = false) {
  const map = new Map<string, string>();
  const store: KeyStore = {
    async getItemAsync(k) {
      return map.get(k) ?? null;
    },
    async setItemAsync(k, v) {
      if (failWrites) throw new Error("keychain locked");
      assert.match(k, /^[A-Za-z0-9._-]+$/);
      assert.ok(Buffer.byteLength(v) <= 2048);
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
const error = (status: number, code: string, message: string, fields: { path: string; message: string }[] = []) =>
  reply(status, { error: { code, message, fields, requestId: "req_x" } });
const offline: Handler = () => {
  throw new TypeError("Network request failed");
};

function deps(handler: Handler, opts: { failWrites?: boolean } = {}): LeagueDeps & { sent: Sent[]; map: Map<string, string> } {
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
  const api = createApi({ baseUrl: BASE, getToken: async () => TOKEN, fetch });
  const { map, store } = fakeStore(opts.failWrites);
  return { api, codes: createTeamCodes(store), sent, map, now: () => new Date("2027-01-05T20:00:00.000Z") };
}

const ref = { leagueId: L, seasonId: S, teamId: T };
const held = (t: Partial<TeamCode> = {}): TeamCode => ({ ...ref, teamName: "Break Point", role: "captain", captainCode: CAPTAIN, at: "2027-01-01T20:00:00.000Z", ...t });
const roster = (...r: RosterEntry[]): RosterEntry[] => r;
const cap = (id: string, name = "Ana"): RosterEntry => ({ id, name, role: "captain" });
const pl = (id: string, name = "Bo"): RosterEntry => ({ id, name, role: "player" });
const team = (t: Partial<TeamView> = {}): TeamView => ({ id: T, seasonId: S, divisionId: D, name: "Break Point", withdrawn: false, roster: roster(cap(R1), pl(R2)), ...t });
const form = (f: Partial<NewTeamForm> = {}): NewTeamForm => ({ name: "Break Point", divisionId: D, captain: "Ana Silva", phone: "416 555 0101", email: "", ...f });

// ---- register a team ----------------------------------------------------------------------

test("register: the form names an empty name, division, captain or bad phone and sends nothing", async () => {
  const p = newTeamProblems(form({ name: " ", divisionId: "", captain: "", phone: "12", email: "nope" }));
  assert.deepEqual(Object.keys(p).sort(), ["captain", "divisionId", "email", "name", "phone"]);
  assert.match(newTeamProblems(form({ name: "x".repeat(81) })).name ?? "", /1 to 80/);
  assert.match(newTeamProblems(form({ phone: "" })).phone ?? "", /so the league can reach you/);
  assert.deepEqual(newTeamProblems(form()), {});
  const d = deps(() => data(201, {}));
  const out = await registerTeam(d, { leagueId: L, seasonId: S }, form({ captain: "" }));
  assert.equal(out.ok, false);
  if (!out.ok) assert.equal(out.field, "captain");
  assert.equal(d.sent.length, 0);
});

test("register: sends the team with no sign-in token, keeps every code, and answers a join link that reads back", async () => {
  const d = deps(() => data(201, { team: team({ roster: [cap(R1, "Ana Silva")] }), captainCode: CAPTAIN, joinCode: JOIN, leaveCode: LEAVE }));
  const out = await registerTeam(d, { leagueId: L, seasonId: S }, form({ name: "  Break Point ", email: " ana@example.com " }));
  assert.equal(out.ok, true);
  assert.deepEqual([d.sent[0].method, d.sent[0].url, d.sent[0].auth], ["POST", `${BASE}/api/v1/leagues/${L}/seasons/${S}/teams`, null]);
  assert.deepEqual(d.sent[0].body, { name: "Break Point", divisionId: D, captain: { name: "Ana Silva", phone: "416 555 0101", email: "ana@example.com" } });
  if (!out.ok) return;
  assert.equal(out.data.path, `/leagues/team/${L}/${S}/${T}`);
  assert.equal(out.data.kept, true);
  assert.equal(inviteCodeFrom(out.data.link), JOIN);
  const kept = await d.codes.get(T);
  assert.deepEqual(kept && { role: kept.role, captainCode: kept.captainCode, joinCode: kept.joinCode, leaveCode: kept.leaveCode, rosterId: kept.rosterId, playerName: kept.playerName }, {
    role: "captain",
    captainCode: CAPTAIN,
    joinCode: JOIN,
    leaveCode: LEAVE,
    rosterId: R1,
    playerName: "Ana Silva",
  });
});

test("register: no email is sent when none was typed", async () => {
  const d = deps(() => data(201, { team: team(), captainCode: CAPTAIN, joinCode: JOIN, leaveCode: LEAVE }));
  await registerTeam(d, { leagueId: L, seasonId: S }, form());
  assert.equal("email" in (d.sent[0].body as { captain: object }).captain, false);
});

test("register: a refusal shows the server's words on the right field; offline saves nothing", async () => {
  const d = deps(() => error(422, "refused", "You're already on a team this season. Leave it first.", [{ path: "captain.phone", message: "x" }]));
  const out = await registerTeam(d, { leagueId: L, seasonId: S }, form());
  assert.equal(out.ok, false);
  if (!out.ok) assert.deepEqual([out.field, out.message], ["phone", "You're already on a team this season. Leave it first."]);
  assert.equal(d.map.size, 0);

  const off = deps(offline);
  const out2 = await registerTeam(off, { leagueId: L, seasonId: S }, form());
  assert.equal(out2.ok, false);
  if (!out2.ok) assert.equal(out2.code, "offline");
  assert.equal(off.map.size, 0);
});

test("register: when this phone can't save the codes, the team is still made and the screen is told to show them", async () => {
  const d = deps(() => data(201, { team: team(), captainCode: CAPTAIN, joinCode: JOIN, leaveCode: LEAVE }), { failWrites: true });
  const out = await registerTeam(d, { leagueId: L, seasonId: S }, form());
  assert.equal(out.ok, true);
  if (out.ok) assert.deepEqual([out.data.kept, out.data.captainCode], [false, CAPTAIN]);
});

test("register: a pasted league link, season page link, runout:// link or bare id finds the league; other links don't", () => {
  assert.deepEqual(leagueLinkFrom(`https://runout-dev.vercel.app/leagues/${L}`), { leagueId: L, seasonId: null });
  assert.deepEqual(leagueLinkFrom(`https://runout-dev.vercel.app/leagues/${L}/${S}/`), { leagueId: L, seasonId: S });
  assert.deepEqual(leagueLinkFrom(`runout://leagues/${L}/${S}`), { leagueId: L, seasonId: S });
  assert.deepEqual(leagueLinkFrom(`  ${L.toUpperCase()} `), { leagueId: L, seasonId: null });
  for (const bad of [`https://evil.example/leagues/${L}`, `http://runout-dev.vercel.app/leagues/${L}`, `https://runout-dev.vercel.app/t/${L}`, `https://runout-dev.vercel.app/leagues/new`, "hello", ""]) {
    assert.equal(leagueLinkFrom(bad), null, bad);
  }
  assert.equal(takesTeams("open"), true);
  for (const s of ["draft", "running", "playoffs", "done", "cancelled"] as const) assert.equal(takesTeams(s), false, s);
});

test("register: the join link is Runout's own invite address", () => {
  assert.equal(inviteLink(JOIN), `https://runout-dev.vercel.app/leagues/team/join#${JOIN}`);
});

// ---- who sees the captain's tools ---------------------------------------------------------

test("captain only: no captain code shows nothing; a working code shows the tools; offline or a dead code says so", () => {
  assert.deepEqual(captainState(null, null), { kind: "none" });
  assert.deepEqual(captainState(held({ captainCode: undefined, role: "player" }), null), { kind: "none" });
  const ok = captainState(held(), { ok: true, data: { team: team(), as: "captain" } });
  assert.equal(ok.kind, "tools");
  assert.deepEqual(captainState(held(), { ok: true, data: { team: team(), as: "operator" } }), { kind: "none" });
  const off = captainState(held(), { ok: false, code: "offline", message: "Couldn't reach Runout. Check your connection and try again." });
  assert.deepEqual(off, { kind: "broken", message: "Couldn't reach Runout. Check your connection and try again.", codeGone: false });
  const gone = captainState(held(), { ok: false, code: "wrong-key", message: "That isn't this league's operator key." });
  assert.equal(gone.kind === "broken" && gone.codeGone, true);
});

test("captain only: every captain action with no captain code on this phone sends nothing", async () => {
  const d = deps(() => data(200, {}));
  await d.codes.put(held({ captainCode: undefined, role: "player", rosterId: R2, leaveCode: LEAVE }));
  for (const out of [await renameTeam(d, ref, "New Name"), await withdrawTeam(d, ref), await newJoinLink(d, ref), await setPlayerRole(d, ref, R2, "captain"), await removePlayer(d, ref, R2)]) {
    assert.equal(out.ok, false);
    if (!out.ok) assert.equal(out.code, "not-captain");
  }
  assert.equal(d.sent.length, 0);
});

test("captain only: the team screen shows the tools only for a working captain code, and new.tsx registers through registerTeam", () => {
  const screen = readFileSync(join(root, "app/leagues/team/[leagueId]/[seasonId]/[teamId].tsx"), "utf8");
  assert.match(screen, /tools\.kind === "tools" \? \(\s*<CaptainTools/);
  assert.match(screen, /captainState\(held, team\)/);
  const tools = readFileSync(join(root, "components/leagues/captain-tools.tsx"), "utf8");
  assert.match(tools, /export function CaptainTools\(/);
  assert.doesNotMatch(tools, /lib\/api|expo-secure-store|console\./);
  const make = readFileSync(join(root, "app/leagues/team/new.tsx"), "utf8");
  assert.match(make, /export default function NewTeam\(/);
  assert.match(make, /registerTeam\(/);
  assert.match(readFileSync(join(root, "app/leagues/index.tsx"), "utf8"), /\/leagues\/team\/new/);
});

// ---- rename -------------------------------------------------------------------------------

test("rename: sends the new name with the captain code as the bearer and renames the team on this phone", async () => {
  const d = deps(() => data(200, { team: team({ name: "Cue Crew" }) }));
  await d.codes.put(held());
  const out = await renameTeam(d, ref, "  Cue   Crew ");
  assert.equal(out.ok, true);
  assert.deepEqual([d.sent[0].method, d.sent[0].url, d.sent[0].auth, d.sent[0].body], ["PATCH", TEAM_URL, `Bearer ${CAPTAIN}`, { name: "Cue Crew" }]);
  assert.equal((await d.codes.get(T))?.teamName, "Cue Crew");
});

test("rename: a bad name sends nothing; a taken name or a dead code shows why", async () => {
  const d = deps(() => error(422, "refused", "This season already has a team with that name.", [{ path: "name", message: "x" }]));
  await d.codes.put(held());
  const empty = await renameTeam(d, ref, "   ");
  assert.equal(empty.ok, false);
  assert.equal(d.sent.length, 0);
  const taken = await renameTeam(d, ref, "Cue Crew");
  assert.equal(taken.ok, false);
  if (!taken.ok) assert.equal(taken.message, "This season already has a team with that name.");
  assert.equal((await d.codes.get(T))?.teamName, "Break Point");

  const dead = deps(() => error(403, "wrong-key", "That isn't this league's operator key. Nothing was changed."));
  await dead.codes.put(held());
  const out = await renameTeam(dead, ref, "Cue Crew");
  assert.equal(out.ok, false);
  if (!out.ok) assert.match(out.message, /captain code doesn't work for this team any more/);
});

// ---- join link ----------------------------------------------------------------------------

test("join link: a new link replaces the code kept on this phone; a failure keeps the old one", async () => {
  const d = deps(() => data(200, { joinCode: JOIN2 }));
  await d.codes.put(held({ joinCode: JOIN }));
  const out = await newJoinLink(d, ref);
  assert.deepEqual([d.sent[0].method, d.sent[0].url, d.sent[0].auth], ["POST", `${TEAM_URL}/join-code`, `Bearer ${CAPTAIN}`]);
  assert.equal(out.ok, true);
  if (out.ok) assert.equal(inviteCodeFrom(out.data.link), JOIN2);
  assert.equal((await d.codes.get(T))?.joinCode, JOIN2);

  const off = deps(offline);
  await off.codes.put(held({ joinCode: JOIN }));
  assert.equal((await newJoinLink(off, ref)).ok, false);
  assert.equal((await off.codes.get(T))?.joinCode, JOIN);
});

// ---- roles --------------------------------------------------------------------------------

test("roles: sends the role for that roster row with the captain code", async () => {
  const d = deps(() => data(200, { team: team({ roster: [cap(R1), cap(R2, "Bo")] }) }));
  await d.codes.put(held());
  const out = await setPlayerRole(d, ref, R2, "captain");
  assert.deepEqual([d.sent[0].method, d.sent[0].url, d.sent[0].auth, d.sent[0].body], ["PATCH", `${TEAM_URL}/players/${R2}`, `Bearer ${CAPTAIN}`, { role: "captain" }]);
  assert.equal(out.ok, true);
  if (out.ok) assert.equal(out.data.team.roster[1].role, "captain");
  assert.equal(out.ok && out.data.newCode, undefined, "making a captain gives no new code");

  const no = deps(() => error(422, "refused", "A team needs a captain. Make someone else captain first."));
  await no.codes.put(held());
  const refused = await setPlayerRole(no, ref, R1, "player");
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.equal(refused.message, "A team needs a captain. Make someone else captain first.");
});

test("roles: the only captain can't be stepped down or removed; with two captains either can; a finished season removes no one", () => {
  const one = roster(cap(R1), pl(R2));
  assert.deepEqual(rosterButtons(one[0], one, "running"), { role: null, remove: false, note: "The team's only captain. Make someone else captain first to change this." });
  assert.deepEqual(rosterButtons(one[1], one, "running"), { role: { to: "captain", label: "Make captain" }, remove: true, note: null });
  const two = roster(cap(R1), cap(R2, "Bo"));
  assert.deepEqual(rosterButtons(two[0], two, "open"), { role: { to: "player", label: "Make player" }, remove: true, note: null });
  assert.equal(rosterButtons(one[1], one, "done").remove, false);
  assert.equal(rosterButtons(one[1], one, "cancelled").remove, false);
});

// ---- remove a player ----------------------------------------------------------------------

test("remove: takes that roster row off with the captain code and keeps this phone's own codes", async () => {
  const d = deps(() => data(200, { left: true }));
  await d.codes.put(held({ rosterId: R1, leaveCode: LEAVE }));
  const out = await removePlayer(d, ref, R2);
  assert.equal(out.ok, true);
  assert.deepEqual([d.sent[0].method, d.sent[0].url, d.sent[0].auth], ["DELETE", `${TEAM_URL}/players/${R2}`, `Bearer ${CAPTAIN}`]);
  assert.equal((await d.codes.get(T))?.leaveCode, LEAVE);
});

test("remove: taking off this phone's own place forgets its leave code but keeps the captain code", async () => {
  const d = deps(() => data(200, { left: true }));
  await d.codes.put(held({ rosterId: R1, leaveCode: LEAVE, joinCode: JOIN, playerName: "Ana Silva" }));
  await removePlayer(d, ref, R1);
  const kept = await d.codes.get(T);
  assert.deepEqual(kept && [kept.captainCode, kept.joinCode, kept.rosterId, kept.leaveCode, kept.playerName, kept.role], [CAPTAIN, JOIN, undefined, undefined, undefined, "captain"]);
});

test("remove: a refusal or offline changes nothing here", async () => {
  const d = deps(() => error(422, "refused", "Hand the captain role to a teammate before you leave."));
  await d.codes.put(held({ rosterId: R1, leaveCode: LEAVE }));
  const out = await removePlayer(d, ref, R1);
  assert.equal(out.ok, false);
  if (!out.ok) assert.equal(out.message, "Hand the captain role to a teammate before you leave.");
  assert.equal((await d.codes.get(T))?.leaveCode, LEAVE);
  const off = deps(offline);
  await off.codes.put(held({ rosterId: R1, leaveCode: LEAVE }));
  assert.equal((await removePlayer(off, ref, R1)).ok, false);
  assert.equal((await off.codes.get(T))?.leaveCode, LEAVE);
});

// Decision 0048 D-N03: taking off any captain gives the team a new captain code, answered once.
// This phone keeps it in place of the old code, which stopped working.
const NEW_CODE = "1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e";
test("remove a captain: the new captain code replaces this phone's old one, keeps the join link, and is answered once", async () => {
  const TEAM = { id: T, seasonId: S, divisionId: D, name: "Break Point", withdrawn: false, roster: [] };
  const d = deps((_req, n) => (n === 1 ? data(200, { left: true, captainCode: NEW_CODE }) : data(200, { team: TEAM })));
  await d.codes.put(held({ rosterId: R1, leaveCode: LEAVE, joinCode: JOIN }));
  const out = await removePlayer(d, ref, R2);
  assert.deepEqual(out, { ok: true, data: { captainCode: NEW_CODE, kept: true } });
  const kept = await d.codes.get(T);
  assert.deepEqual(kept && [kept.captainCode, kept.joinCode, kept.rosterId, kept.leaveCode, kept.role], [NEW_CODE, JOIN, R1, LEAVE, "captain"]);
  // The next captain step goes with the new code.
  await setPlayerRole(d, ref, R1, "captain");
  assert.deepEqual(d.sent.map((x) => x.auth), [`Bearer ${CAPTAIN}`, `Bearer ${NEW_CODE}`]);
});

test("remove a captain: when this phone can't keep the new code it still answers it, so the screen says to copy it now", async () => {
  const d = deps(() => data(200, { left: true, captainCode: NEW_CODE }));
  await d.codes.put(held({ rosterId: R1, leaveCode: LEAVE }));
  d.codes.put = async () => {
    throw new Error("keychain locked");
  };
  assert.deepEqual(await removePlayer(d, ref, R2), { ok: true, data: { captainCode: NEW_CODE, kept: false } });
  // A reply with no code (an ordinary player) changes no code here.
  const plain = deps(() => data(200, { left: true }));
  await plain.codes.put(held({}));
  assert.deepEqual(await removePlayer(plain, ref, R2), { ok: true, data: undefined });
  assert.equal((await plain.codes.get(T))?.captainCode, CAPTAIN);
});

// Reviewer, PR 402 r3 (minor): `kept` is what the store answered, not that put() didn't throw.
test("a new captain code counts as kept only when the store answers that code back", async () => {
  const TEAM = { id: T, seasonId: S, divisionId: D, name: "Break Point", withdrawn: false, roster: [] };
  for (const [name, run, answer] of [
    ["remove", (d: LeagueDeps) => removePlayer(d, ref, R2), { left: true, captainCode: NEW_CODE }],
    ["step down", (d: LeagueDeps) => setPlayerRole(d, ref, R2, "player"), { team: TEAM, captainCode: NEW_CODE }],
  ] as const) {
    const d = deps(() => data(200, answer));
    await d.codes.put(held({}));
    const put = d.codes.put.bind(d.codes);
    // A store that saves but answers the code it already had (another write won): not kept.
    d.codes.put = async (c) => ({ ...(await put(c)), captainCode: CAPTAIN });
    const out = await run(d);
    const code = out.ok ? (name === "remove" ? out.data : (out.data as { newCode?: unknown }).newCode) : null;
    assert.deepEqual(code, { captainCode: NEW_CODE, kept: false }, name);
    // The same store answering the new code: kept.
    const ok = deps(() => data(200, answer));
    await ok.codes.put(held({}));
    const out2 = await run(ok);
    const code2 = out2.ok ? (name === "remove" ? out2.data : (out2.data as { newCode?: unknown }).newCode) : null;
    assert.deepEqual(code2, { captainCode: NEW_CODE, kept: true }, name);
  }
});

test("step a captain down: the new captain code replaces this phone's old one and comes back with the team", async () => {
  const TEAM = { id: T, seasonId: S, divisionId: D, name: "Break Point", withdrawn: false, roster: [] };
  const d = deps(() => data(200, { team: TEAM, captainCode: NEW_CODE }));
  await d.codes.put(held({ rosterId: R1, leaveCode: LEAVE, joinCode: JOIN }));
  const out = await setPlayerRole(d, ref, R2, "player");
  assert.deepEqual(out, { ok: true, data: { team: TEAM, newCode: { captainCode: NEW_CODE, kept: true } } });
  const kept = await d.codes.get(T);
  assert.deepEqual(kept && [kept.captainCode, kept.joinCode, kept.leaveCode], [NEW_CODE, JOIN, LEAVE]);
  // A phone that can't keep it still answers it.
  const locked = deps(() => data(200, { team: TEAM, captainCode: NEW_CODE }));
  await locked.codes.put(held({}));
  locked.codes.put = async () => {
    throw new Error("keychain locked");
  };
  assert.deepEqual(await setPlayerRole(locked, ref, R2, "player"), { ok: true, data: { team: TEAM, newCode: { captainCode: NEW_CODE, kept: false } } });
});

// ---- withdraw -----------------------------------------------------------------------------

test("withdraw: before the start the team is removed and this phone forgets it", async () => {
  const d = deps(() => data(200, { withdrawn: true, removed: true }));
  await d.codes.put(held());
  const out = await withdrawTeam(d, ref);
  assert.deepEqual([d.sent[0].method, d.sent[0].url, d.sent[0].auth], ["DELETE", TEAM_URL, `Bearer ${CAPTAIN}`]);
  assert.deepEqual(out, { ok: true, data: { removed: true } });
  assert.equal(await d.codes.get(T), null);
});

test("withdraw: after the start the team stays (marked withdrawn) and this phone keeps its codes; a refusal shows why", async () => {
  const d = deps(() => data(200, { withdrawn: true, removed: false }));
  await d.codes.put(held());
  assert.deepEqual(await withdrawTeam(d, ref), { ok: true, data: { removed: false } });
  assert.equal((await d.codes.get(T))?.captainCode, CAPTAIN);

  const over = deps(() => error(422, "refused", "This season is over."));
  await over.codes.put(held());
  const out = await withdrawTeam(over, ref);
  assert.equal(out.ok, false);
  if (!out.ok) assert.equal(out.message, "This season is over.");
  assert.ok(await over.codes.get(T));
});

test("withdraw: the confirm step says what will happen now, and a finished season offers nothing", () => {
  assert.match(withdrawWords("open", "Break Point")?.ask ?? "", /removed/);
  assert.match(withdrawWords("running", "Break Point")?.ask ?? "", /forfeits/);
  assert.match(withdrawWords("playoffs", "Break Point")?.ask ?? "", /forfeits/);
  assert.equal(withdrawWords("done", "Break Point"), null);
  assert.equal(withdrawWords("cancelled", "Break Point"), null);
});

// ---- codes --------------------------------------------------------------------------------

test("codes: a join code is kept and read back; drop forgets only what it names; a dropped captain code makes the phone a player's", async () => {
  const { store } = fakeStore();
  const codes = createTeamCodes(store);
  await codes.put(held({ joinCode: JOIN, rosterId: R1, leaveCode: LEAVE }));
  assert.equal((await codes.get(T))?.joinCode, JOIN);
  const left = await codes.drop(T, ["captainCode", "joinCode"]);
  assert.deepEqual(left && [left.role, left.captainCode, left.joinCode, left.leaveCode], ["player", undefined, undefined, LEAVE]);
  assert.equal(await codes.drop("44444444-4444-4444-8444-444444444444", ["leaveCode"]), null);
  await assert.rejects(async () => codes.put(held({ joinCode: "bad code!" })), TypeError);
});

test("codes: update changes only what it names and leaves the rest as it is now", async () => {
  const { store } = fakeStore();
  const codes = createTeamCodes(store);
  await codes.put(held({ joinCode: JOIN, rosterId: R1, leaveCode: LEAVE }));
  const after = await codes.update(T, { teamName: "Cue Crew" });
  assert.deepEqual(after && [after.teamName, after.joinCode, after.captainCode, after.leaveCode, after.rosterId], ["Cue Crew", JOIN, CAPTAIN, LEAVE, R1]);
  assert.equal((await codes.update(T, { joinCode: JOIN2 }))?.teamName, "Cue Crew");
  assert.equal(await codes.update("44444444-4444-4444-8444-444444444444", { teamName: "x" }), null);
  await assert.rejects(async () => codes.update(T, { joinCode: "bad code!" }), TypeError);
});

test("rename and a new join link in flight together: this phone keeps the new name and the new link, in either order", async () => {
  for (const renameFirst of [true, false]) {
    const gates: Record<string, () => void> = {};
    const d = deps(async (req) => {
      const which = req.url.endsWith("/join-code") ? "link" : "rename";
      await new Promise<void>((r) => (gates[which] = r));
      return which === "link" ? data(200, { joinCode: JOIN2 }) : data(200, { team: team({ name: "Cue Crew" }) });
    });
    await d.codes.put(held({ joinCode: JOIN }));
    const rename = renameTeam(d, ref, "Cue Crew");
    const link = newJoinLink(d, ref);
    while (!gates.link || !gates.rename) await new Promise((r) => setTimeout(r, 0));
    const [a, b] = renameFirst ? (["rename", "link"] as const) : (["link", "rename"] as const);
    gates[a]();
    await (a === "rename" ? rename : link);
    gates[b]();
    const [r, l] = await Promise.all([rename, link]);
    assert.deepEqual([r.ok, l.ok], [true, true]);
    if (l.ok) assert.equal(l.data.kept, true);
    const kept = await d.codes.get(T);
    assert.deepEqual(kept && [kept.teamName, kept.joinCode, kept.captainCode], ["Cue Crew", JOIN2, CAPTAIN], renameFirst ? "rename finished first" : "link finished first");
  }
});
