// The league screens' calls to /api/v1/leagues, all through lib/api.ts. A captain code or
// leave code goes as the bearer instead of the sign-in token; public reads send neither.
// PL8 (tests/pl8-contract.md, lines 2, 4, 5, 6, 8, 9). Rules and checks stay on the server
// (packages/api/src/server/league); this only sends, reads the answer and keeps the codes.

import { route, type Api, type ApiCall, type CallOptions } from "../../lib/api.ts";
import { trimPhone } from "@runout/domain/signup";
import type { TeamCode, TeamCodes } from "./codes.ts";
import { bracketLayout, myTeamIds, type BracketLayout } from "./bracket-layout.ts";
import { inviteCodeFrom } from "./invite.ts";
import type { Fixture, JoinReply, MyLeaguesReply, PlayoffsView, PublicLeague, ResultReply, ScheduleView, StandingsView, TeamView } from "./types.ts";
import { joinProblems, teamPath } from "./view.ts";

export type TeamRef = { leagueId: string; seasonId: string; teamId: string };
export type FixtureRef = { leagueId: string; seasonId: string; fixtureId: string };
export type Outcome<T = undefined> = { ok: true; data: T } | { ok: false; message: string; field: string | null; code: string };

export type LeagueCalls = {
  league(leagueId: string): Promise<ApiCall<{ league: PublicLeague }>>;
  schedule(leagueId: string, seasonId: string): Promise<ApiCall<ScheduleView>>;
  standings(leagueId: string, seasonId: string): Promise<ApiCall<StandingsView>>;
  playoffs(leagueId: string, seasonId: string): Promise<ApiCall<PlayoffsView>>;
  team(ref: TeamRef, code: string): Promise<ApiCall<{ team: TeamView; as: "captain" | "operator" }>>;
  join(body: { code: string; name: string; phone: string; email?: string }): Promise<ApiCall<JoinReply>>;
  enterResult(ref: FixtureRef, captainCode: string, body: { homeGames: number; awayGames: number; rev?: number }): Promise<ApiCall<ResultReply>>;
  confirm(ref: FixtureRef, captainCode: string): Promise<ApiCall<ResultReply>>;
  dispute(ref: FixtureRef, captainCode: string): Promise<ApiCall<ResultReply>>;
  leave(ref: TeamRef, rosterId: string, leaveCode: string): Promise<ApiCall<{ left: true }>>;
  mine(): Promise<ApiCall<MyLeaguesReply>>;
};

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
  };
}

export type LeagueDeps = { api: Api; codes: TeamCodes; now?: () => Date };
export type JoinForm = { code: string; name: string; phone: string; email: string };

const failed = <T>(call: Extract<ApiCall<T>, { ok: false }>): Extract<Outcome<never>, { ok: false }> => ({
  ok: false,
  message: call.message,
  field: call.field,
  code: call.code,
});

const nowIso = (deps: LeagueDeps) => (deps.now ? deps.now() : new Date()).toISOString();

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
    const kept = await deps.codes.put({ ...ref, teamName: team.name, role: "player", rosterId, leaveCode, at: nowIso(deps) });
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
  // The operator key works wherever a captain code does, but it runs the whole league: it stays off phones.
  if (call.data.as !== "captain") return { ok: false, message: "That's the league's operator key. Run the league on the web.", field: "code", code: "operator-key" };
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

/** Leaves a team with this phone's leave code, then forgets the team here. */
export async function leaveTeam(deps: LeagueDeps, ref: TeamRef): Promise<Outcome> {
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
  return { ok: true, data: undefined };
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
