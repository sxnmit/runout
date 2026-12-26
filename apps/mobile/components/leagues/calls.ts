// The league screens' calls to /api/v1/leagues, all through lib/api.ts. A captain code or
// leave code goes as the bearer instead of the sign-in token; public reads send neither.
// PL8 (tests/pl8-contract.md, lines 2, 4, 5, 6, 8, 9). Rules and checks stay on the server
// (packages/api/src/server/league); this only sends, reads the answer and keeps the codes.

import { route, type Api, type ApiCall, type CallOptions } from "../../lib/api.ts";
import { cleanName as cleanTeamName, LIMITS } from "@runout/domain/league";
import { trimPhone } from "@runout/domain/signup";
import { CARRY_WORDS } from "@runout/domain/league-carry";
import type { TeamCode, TeamCodes } from "./codes.ts";
import { bracketLayout, myTeamIds, type BracketLayout } from "./bracket-layout.ts";
import { inviteCodeFrom, inviteLink } from "./invite.ts";
import { nearPath, type LeaguesNearReply } from "./near.ts";
import type { Search } from "../finder/data.ts";
import type { LaterTeam } from "./next-season.ts";
import type { Fixture, JoinReply, MyLeaguesReply, NewTeamReply, PlayoffsView, PublicLeague, ResultReply, ScheduleView, StandingsView, TeamView } from "./types.ts";
import { joinProblems, personProblems, teamPath } from "./view.ts";

export type SeasonRef = { leagueId: string; seasonId: string };
export type TeamRef = { leagueId: string; seasonId: string; teamId: string };
export type FixtureRef = { leagueId: string; seasonId: string; fixtureId: string };
export type Outcome<T = undefined> = { ok: true; data: T } | { ok: false; message: string; field: string | null; code: string };

export type LeagueCalls = {
  league(leagueId: string): Promise<ApiCall<{ league: PublicLeague }>>;
  schedule(leagueId: string, seasonId: string): Promise<ApiCall<ScheduleView>>;
  standings(leagueId: string, seasonId: string): Promise<ApiCall<StandingsView>>;
  playoffs(leagueId: string, seasonId: string): Promise<ApiCall<PlayoffsView>>;
  team(ref: TeamRef, code: string): Promise<ApiCall<{ team: TeamView; as: "captain" | "operator"; later?: LaterTeam[] }>>;
  join(body: { code: string; name: string; phone: string; email?: string }): Promise<ApiCall<JoinReply>>;
  enterResult(ref: FixtureRef, captainCode: string, body: { homeGames: number; awayGames: number; rev?: number }): Promise<ApiCall<ResultReply>>;
  confirm(ref: FixtureRef, captainCode: string): Promise<ApiCall<ResultReply>>;
  dispute(ref: FixtureRef, captainCode: string): Promise<ApiCall<ResultReply>>;
  leave(ref: TeamRef, rosterId: string, leaveCode: string): Promise<ApiCall<{ left: true; captainCodeChanged?: true }>>;
  mine(): Promise<ApiCall<MyLeaguesReply>>;
  newTeam(ref: SeasonRef, body: NewTeamBody): Promise<ApiCall<NewTeamReply>>;
  renameTeam(ref: TeamRef, captainCode: string, name: string): Promise<ApiCall<{ team: TeamView }>>;
  withdrawTeam(ref: TeamRef, captainCode: string): Promise<ApiCall<{ withdrawn: true; removed: boolean }>>;
  newJoinCode(ref: TeamRef, captainCode: string): Promise<ApiCall<{ joinCode: string }>>;
  setRole(ref: TeamRef, rosterId: string, role: "captain" | "player", captainCode: string): Promise<ApiCall<{ team: TeamView; captainCode?: string }>>;
  removePlayer(ref: TeamRef, rosterId: string, captainCode: string): Promise<ApiCall<{ left: true; captainCode?: string }>>;
};

export type NewTeamBody = { name: string; divisionId: string; captain: { name: string; phone: string; email?: string } };

/** Public reads: never the sign-in token, so they can be cached and say nothing about who asked. */
const PUBLIC: CallOptions = { auth: "none" };

/** A league code as the bearer, and never the sign-in token beside it. */
const withCode = (code: string): CallOptions => ({ auth: "none", headers: { authorization: `Bearer ${code}` } });

const fixtureAt = (r: FixtureRef) => route`/leagues/${r.leagueId}/seasons/${r.seasonId}/fixtures/${r.fixtureId}`;
const teamAt = (r: TeamRef) => route`/leagues/${r.leagueId}/seasons/${r.seasonId}/teams/${r.teamId}`;

export function leagueCalls(api: Api): LeagueCalls {
  return {
    league: (leagueId) => api.get(route`/leagues/${leagueId}`, PUBLIC),
    schedule: (leagueId, seasonId) => api.get(route`/leagues/${leagueId}/seasons/${seasonId}/schedule`, PUBLIC),
    standings: (leagueId, seasonId) => api.get(route`/leagues/${leagueId}/seasons/${seasonId}/standings`, PUBLIC),
    playoffs: (leagueId, seasonId) => api.get(route`/leagues/${leagueId}/seasons/${seasonId}/playoffs`, PUBLIC),
    team: (ref, code) => api.get(teamAt(ref), withCode(code)),
    // A join needs no account: the join code is the permission.
    join: (body) => api.post("/leagues/join", body, PUBLIC),
    enterResult: (ref, captainCode, body) => api.post(`${fixtureAt(ref)}/result`, body, withCode(captainCode)),
    confirm: (ref, captainCode) => api.post(`${fixtureAt(ref)}/result/confirm`, undefined, withCode(captainCode)),
    dispute: (ref, captainCode) => api.post(`${fixtureAt(ref)}/result/dispute`, undefined, withCode(captainCode)),
    leave: (ref, rosterId, leaveCode) => api.delete(`${teamAt(ref)}${route`/players/${rosterId}`}`, undefined, withCode(leaveCode)),
    mine: () => api.get("/leagues/me", { auth: "required" }),
    // Making a team needs no account, as on the web: the captain code it answers is the permission from then on.
    newTeam: (ref, body) => api.post(route`/leagues/${ref.leagueId}/seasons/${ref.seasonId}/teams`, body, PUBLIC),
    renameTeam: (ref, captainCode, name) => api.patch(teamAt(ref), { name }, withCode(captainCode)),
    withdrawTeam: (ref, captainCode) => api.delete(teamAt(ref), undefined, withCode(captainCode)),
    newJoinCode: (ref, captainCode) => api.post(`${teamAt(ref)}/join-code`, undefined, withCode(captainCode)),
    setRole: (ref, rosterId, role, captainCode) => api.patch(`${teamAt(ref)}${route`/players/${rosterId}`}`, { role }, withCode(captainCode)),
    removePlayer: (ref, rosterId, captainCode) => api.delete(`${teamAt(ref)}${route`/players/${rosterId}`}`, undefined, withCode(captainCode)),
  };
}

/** "Leagues near me": one page of a search (GET /api/v1/leagues/near). Public, so it says nothing about who asked. */
export const loadNear = (api: Api, search: Search, offset = 0) => api.get<LeaguesNearReply>(nearPath(search, offset), PUBLIC);

export type LeagueDeps = { api: Api; codes: TeamCodes; now?: () => Date };
export type JoinForm = { code: string; name: string; phone: string; email: string };

const failed = <T>(call: Extract<ApiCall<T>, { ok: false }>): Extract<Outcome<never>, { ok: false }> => ({
  ok: false,
  message: call.message,
  field: call.field,
  code: call.code,
});

const nowIso = (deps: LeagueDeps) => (deps.now ? deps.now() : new Date()).toISOString();

/** An operator key typed as a captain code: it isn't kept here; the way to run the league on this phone. */
export const OPERATOR_KEY_TYPED = "That's the league's operator key, which this phone doesn't keep. Link the league to your account in a browser, then tap Get my events back here to run it from Leagues you run.";

/** Words for a code this phone couldn't keep: the call worked, but the next screen needs the code. */
const NOT_KEPT = "This phone couldn't save the team's code. Try again, and keep the team page open.";

/** Joins a team with its join code, and keeps the leave code on this phone. */
export async function joinTeam(deps: LeagueDeps, form: JoinForm): Promise<Outcome<{ path: string; team: TeamCode }>> {
  const problems = joinProblems(form);
  const first = (["code", "name", "phone", "email"] as const).find((k) => problems[k]);
  if (first) return { ok: false, message: problems[first] as string, field: first, code: "invalid" };
  const email = form.email.trim();
  const body = { code: inviteCodeFrom(form.code) as string, name: form.name.trim(), phone: trimPhone(form.phone), ...(email ? { email } : {}) };
  const call = await leagueCalls(deps.api).join(body);
  if (!call.ok) return failed(call);
  const { team, rosterId, leaveCode } = call.data;
  const ref = { leagueId: team.leagueId, seasonId: team.seasonId, teamId: team.id };
  try {
    const kept = await deps.codes.put({ ...ref, teamName: team.name, role: "player", rosterId, leaveCode, playerName: body.name, at: nowIso(deps) });
    return { ok: true, data: { path: teamPath(ref), team: kept } };
  } catch {
    // On the team, but the leave code is lost on this phone: say so instead of a quiet success.
    return { ok: false, message: `You're on ${team.name}, but this phone couldn't save your leave code. Ask your captain if you need to leave.`, field: null, code: "not-kept" };
  }
}

/** Checks a captain code against the team, then keeps it on this phone. */
export async function saveCaptainCode(deps: LeagueDeps, ref: TeamRef & { teamName: string }, code: string): Promise<Outcome<{ team: TeamCode }>> {
  const typed = code.trim();
  if (!typed) return { ok: false, message: "Enter the captain code you were given when the team was made.", field: "code", code: "invalid" };
  const call = await leagueCalls(deps.api).team(ref, typed);
  if (!call.ok) {
    if (call.code === "wrong-key" || call.code === "no-key") return { ok: false, message: "That isn't this team's captain code.", field: "code", code: call.code };
    return failed(call);
  }
  // The operator key works wherever a captain code does, but it runs the whole league: phones keep only device keys for it (0043).
  if (call.data.as !== "captain") return { ok: false, message: OPERATOR_KEY_TYPED, field: "code", code: "operator-key" };
  try {
    const kept = await deps.codes.put({ ...ref, teamName: call.data.team.name || ref.teamName, role: "captain", captainCode: typed, at: nowIso(deps) });
    return { ok: true, data: { team: kept } };
  } catch {
    return { ok: false, message: NOT_KEPT, field: null, code: "not-kept" };
  }
}

/**
 * Enters a result with the captain code. After a dispute the server asks for the result's
 * revision, which the schedule doesn't show: a `stale` answer hands it back, so this resends
 * once with it. Any other stale answer is shown, so the captain looks again first.
 */
export async function sendResult(
  deps: LeagueDeps,
  ref: FixtureRef,
  captainCode: string,
  scores: { homeGames: number; awayGames: number },
  disputed: boolean,
): Promise<Outcome<ResultReply>> {
  const calls = leagueCalls(deps.api);
  const body = { homeGames: scores.homeGames, awayGames: scores.awayGames };
  let call = await calls.enterResult(ref, captainCode, body);
  if (!call.ok && disputed && call.code === "stale" && Number.isInteger(call.rev)) {
    call = await calls.enterResult(ref, captainCode, { ...body, rev: call.rev });
  }
  return call.ok ? { ok: true, data: call.data } : failed(call);
}

/**
 * Leaves a team with this phone's leave code, then forgets the team here. A captain leaving gives
 * the team a new captain code (decision 0048 D-N03) that nobody is answered: the server says only
 * that it changed (`codeChanged`), so the screen can say the captains who stay get it from the
 * league operator. This phone keeps no code for a team it left, and never sees the new one.
 */
export async function leaveTeam(deps: LeagueDeps, ref: TeamRef): Promise<Outcome<{ codeChanged: true } | undefined>> {
  const held = await deps.codes.get(ref.teamId);
  if (!held?.rosterId || !held.leaveCode) {
    return { ok: false, message: "This phone doesn't have your leave code for this team. Ask your captain to take you off.", field: null, code: "no-code" };
  }
  const call = await leagueCalls(deps.api).leave(ref, held.rosterId, held.leaveCode);
  if (!call.ok) return failed(call);
  try {
    await deps.codes.remove(ref.teamId);
  } catch {
    // Left on the server either way; a code left behind here only fails the next time it's used.
  }
  return { ok: true, data: call.data?.captainCodeChanged === true ? { codeChanged: true } : undefined };
}

// ---- A new team and the captain's tools ---------------------------------------------------
// Each sends the captain code held on this phone as the bearer (the routes in
// packages/api/src/server/league/teams.ts check it); the server's rules and words decide.

export type NewTeamForm = { name: string; divisionId: string; captain: string; phone: string; email: string };
export type NewTeamField = "name" | "divisionId" | "captain" | "phone" | "email";

/** What the new team form says is wrong, by field, before anything is sent. */
export function newTeamProblems(form: NewTeamForm): Partial<Record<NewTeamField, string>> {
  const out: Partial<Record<NewTeamField, string>> = {};
  if (!form.name.trim()) out.name = "Give the team a name.";
  else if (!cleanTeamName(form.name)) out.name = `A team name is 1 to ${LIMITS.nameMax} characters.`;
  if (!form.divisionId) out.divisionId = "Pick a division.";
  const person = personProblems({ name: form.captain, phone: form.phone, email: form.email }, "the league");
  if (person.name) out.captain = person.name;
  if (person.phone) out.phone = person.phone;
  if (person.email) out.email = person.email;
  return out;
}

/** The server's field names (captain.phone) as the form's (phone). */
const formField = (field: string | null): NewTeamField | null =>
  field === "name" || field === "divisionId" ? field : field === "captain.name" ? "captain" : field === "captain.phone" ? "phone" : field === "captain.email" ? "email" : null;

export type MadeTeam = {
  path: string;
  teamName: string;
  /** Shown once: the person keeps a copy even when this phone kept it too. */
  captainCode: string;
  joinCode: string;
  link: string;
  /** False when this phone couldn't save the codes: the screen says to write them down. */
  kept: boolean;
};

/** Makes a team in an open season with this person as its captain, and keeps its codes on this phone. */
export async function registerTeam(deps: LeagueDeps, ref: SeasonRef, form: NewTeamForm): Promise<Outcome<MadeTeam>> {
  const problems = newTeamProblems(form);
  const first = (["name", "divisionId", "captain", "phone", "email"] as const).find((k) => problems[k]);
  if (first) return { ok: false, message: problems[first] as string, field: first, code: "invalid" };
  const email = form.email.trim();
  const body: NewTeamBody = { name: form.name.trim(), divisionId: form.divisionId, captain: { name: form.captain.trim(), phone: trimPhone(form.phone), ...(email ? { email } : {}) } };
  const call = await leagueCalls(deps.api).newTeam(ref, body);
  if (!call.ok) return { ...failed(call), field: formField(call.field) };
  const { team, captainCode, joinCode, leaveCode } = call.data;
  const teamRef = { leagueId: ref.leagueId, seasonId: team.seasonId || ref.seasonId, teamId: team.id };
  const rosterId = team.roster.find((r) => r.role === "captain")?.id;
  const made = { path: teamPath(teamRef), teamName: team.name, captainCode, joinCode, link: inviteLink(joinCode) };
  try {
    await deps.codes.put({ ...teamRef, teamName: team.name, role: "captain", captainCode, joinCode, leaveCode, playerName: body.captain.name, ...(rosterId ? { rosterId } : {}), at: nowIso(deps) });
    return { ok: true, data: { ...made, kept: true } };
  } catch {
    // The team is made either way: the screen shows the codes and says to write them down.
    return { ok: true, data: { ...made, kept: false } };
  }
}

/** A captain call's failure in the captain's words: a code the server no longer takes says so. */
function captainFailed<T>(call: Extract<ApiCall<T>, { ok: false }>): Extract<Outcome<never>, { ok: false }> {
  if (call.code === "wrong-key" || call.code === "no-key") {
    return { ok: false, message: `${CARRY_WORDS.codeChanged} Nothing was changed.`, field: null, code: call.code };
  }
  return failed(call);
}

/** The captain code this phone holds for a team, or a failure that says there is none. */
async function heldCaptainCode(deps: LeagueDeps, teamId: string): Promise<{ ok: true; code: string; held: TeamCode } | Extract<Outcome<never>, { ok: false }>> {
  const held = await deps.codes.get(teamId);
  if (!held?.captainCode) return { ok: false, message: "Only a captain can do this. Add your captain code on this team's page first.", field: null, code: "not-captain" };
  return { ok: true, code: held.captainCode, held };
}

/** Renames the team (the server checks the name is free this season), and the name kept on this phone. */
export async function renameTeam(deps: LeagueDeps, ref: TeamRef, name: string): Promise<Outcome<TeamView>> {
  const clean = cleanTeamName(name);
  if (!clean) return { ok: false, message: `A team name is 1 to ${LIMITS.nameMax} characters.`, field: "name", code: "invalid" };
  const held = await heldCaptainCode(deps, ref.teamId);
  if (!held.ok) return held;
  const call = await leagueCalls(deps.api).renameTeam(ref, held.code, clean);
  if (!call.ok) return captainFailed(call);
  try {
    // Only the name: a join link made while this was in flight must not be written back to the old one.
    await deps.codes.update(ref.teamId, { teamName: call.data.team.name });
  } catch {
    // Renamed on the server; this phone's list shows the old name until the next save.
  }
  return { ok: true, data: call.data.team };
}

/**
 * Withdraws the team. Before the season starts the team is removed and this phone forgets it;
 * after, it stays in the standings marked withdrawn and its unplayed matches become forfeits.
 */
export async function withdrawTeam(deps: LeagueDeps, ref: TeamRef): Promise<Outcome<{ removed: boolean }>> {
  const held = await heldCaptainCode(deps, ref.teamId);
  if (!held.ok) return held;
  const call = await leagueCalls(deps.api).withdrawTeam(ref, held.code);
  if (!call.ok) return captainFailed(call);
  if (call.data.removed) {
    try {
      await deps.codes.remove(ref.teamId);
    } catch {
      // Removed on the server; a code left here only fails the next time it's used.
    }
  }
  return { ok: true, data: { removed: call.data.removed } };
}

/** A new join link: the old one stops working at once. The new code is kept here so it can be shared again. */
export async function newJoinLink(deps: LeagueDeps, ref: TeamRef): Promise<Outcome<{ joinCode: string; link: string; kept: boolean }>> {
  const held = await heldCaptainCode(deps, ref.teamId);
  if (!held.ok) return held;
  const call = await leagueCalls(deps.api).newJoinCode(ref, held.code);
  if (!call.ok) return captainFailed(call);
  const { joinCode } = call.data;
  try {
    // Only the code: a rename that finished while this was in flight keeps its new name.
    const kept = await deps.codes.update(ref.teamId, { joinCode });
    return { ok: true, data: { joinCode, link: inviteLink(joinCode), kept: kept !== null } };
  } catch {
    return { ok: true, data: { joinCode, link: inviteLink(joinCode), kept: false } };
  }
}

/**
 * Makes a player a captain (co-captain), or a captain a player. The server keeps at least one
 * captain. Stepping a captain down gives the team a new captain code (decision 0048 D-N03): this
 * phone keeps it in place of the old one and answers it, for the screen to show once.
 */
export async function setPlayerRole(
  deps: LeagueDeps,
  ref: TeamRef,
  rosterId: string,
  role: "captain" | "player",
): Promise<Outcome<{ team: TeamView; newCode?: NewCaptainCode }>> {
  const held = await heldCaptainCode(deps, ref.teamId);
  if (!held.ok) return held;
  const call = await leagueCalls(deps.api).setRole(ref, rosterId, role, held.code);
  if (!call.ok) return captainFailed(call);
  const fresh = freshCode(call.data);
  return { ok: true, data: fresh ? { team: call.data.team, newCode: await keepNewCode(deps, held.held, fresh) } : { team: call.data.team } };
}

/**
 * A new captain code after a captain came off or stepped down (decision 0048 D-N03): the server
 * answers it once. `kept`: this phone holds it now in place of the old code, which stopped working.
 */
export type NewCaptainCode = { captainCode: string; kept: boolean };

/** A new captain code in a reply, or null. */
const freshCode = (reply: { captainCode?: unknown } | null | undefined): string | null =>
  typeof reply?.captainCode === "string" && reply.captainCode ? reply.captainCode : null;

/** Keeps a new captain code on this phone in place of the old one. put() merges, so the join link and anything else held here stay. */
async function keepNewCode(deps: LeagueDeps, held: TeamCode, captainCode: string): Promise<NewCaptainCode> {
  try {
    const { leagueId, seasonId, teamId, teamName, role } = held;
    const kept = (await deps.codes.put({ leagueId, seasonId, teamId, teamName, role, captainCode, at: (deps.now?.() ?? new Date()).toISOString() })).captainCode === captainCode;
    return { captainCode, kept };
  } catch {
    // The screen says to copy it now.
    return { captainCode, kept: false };
  }
}

/**
 * Takes a player off the roster. If it was this phone's own place on the team, its leave code is
 * forgotten. If they were a captain, the team has a new captain code: this phone keeps it in place
 * of the old one and answers it, for the screen to show once.
 */
export async function removePlayer(deps: LeagueDeps, ref: TeamRef, rosterId: string): Promise<Outcome<NewCaptainCode | undefined>> {
  const held = await heldCaptainCode(deps, ref.teamId);
  if (!held.ok) return held;
  const call = await leagueCalls(deps.api).removePlayer(ref, rosterId, held.code);
  if (!call.ok) return captainFailed(call);
  if (held.held.rosterId === rosterId) {
    try {
      await deps.codes.drop(ref.teamId, ["rosterId", "leaveCode", "playerName"]);
    } catch {
      // Off the roster either way; the old leave code only fails the next time it's used.
    }
  }
  const fresh = freshCode(call.data);
  return { ok: true, data: fresh ? await keepNewCode(deps, held.held, fresh) : undefined };
}

/**
 * The Playoffs tab's read: the season's bracket and its schedule again (both public reads), and
 * which teams are this phone's, from the codes held here and the signed-in person's leagues.
 * Scores come from the fresh schedule, so a retry shows a result counted since the page loaded;
 * if that read fails, the page's `fixtures` stand in. Only the bracket read can fail it:
 * your-team marks are a nicety, so a store or sign-in problem only drops them.
 */
export async function readPlayoffs(
  deps: LeagueDeps,
  ref: { leagueId: string; seasonId: string },
  fixtures: readonly Fixture[],
  today: string,
): Promise<Outcome<BracketLayout>> {
  const calls = leagueCalls(deps.api);
  const [playoffs, schedule, saved, mine] = await Promise.all([
    calls.playoffs(ref.leagueId, ref.seasonId),
    calls.schedule(ref.leagueId, ref.seasonId).catch(() => null),
    deps.codes.list().catch(() => []),
    calls.mine().catch(() => null),
  ]);
  if (!playoffs.ok) return failed(playoffs);
  const ids = myTeamIds(ref.seasonId, saved, mine?.ok ? mine.data : null);
  const scores = schedule?.ok && Array.isArray(schedule.data?.fixtures) ? schedule.data.fixtures : fixtures;
  return { ok: true, data: bracketLayout(playoffs.data, scores, ids, today) };
}
