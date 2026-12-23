// The league screens' calls to /api/v1/leagues, all through lib/api.ts. A captain code or
// leave code goes as the bearer instead of the sign-in token; public reads send neither.
// PL8 (tests/pl8-contract.md, lines 2, 4, 5, 6, 8, 9). Stub: the Builder fills it in.

import type { Api, ApiCall } from "../../lib/api.ts";
import type { TeamCode, TeamCodes } from "./codes.ts";
import type { JoinReply, MyLeaguesReply, PublicLeague, ResultReply, ScheduleView, StandingsView, TeamView } from "./types.ts";

export type TeamRef = { leagueId: string; seasonId: string; teamId: string };
export type FixtureRef = { leagueId: string; seasonId: string; fixtureId: string };
export type Outcome<T = undefined> = { ok: true; data: T } | { ok: false; message: string; field: string | null; code: string };

export type LeagueCalls = {
  league(leagueId: string): Promise<ApiCall<{ league: PublicLeague }>>;
  schedule(leagueId: string, seasonId: string): Promise<ApiCall<ScheduleView>>;
  standings(leagueId: string, seasonId: string): Promise<ApiCall<StandingsView>>;
  team(ref: TeamRef, code: string): Promise<ApiCall<{ team: TeamView; as: "captain" | "operator" }>>;
  join(body: { code: string; name: string; phone: string; email?: string }): Promise<ApiCall<JoinReply>>;
  enterResult(ref: FixtureRef, captainCode: string, body: { homeGames: number; awayGames: number; rev?: number }): Promise<ApiCall<ResultReply>>;
  confirm(ref: FixtureRef, captainCode: string): Promise<ApiCall<ResultReply>>;
  dispute(ref: FixtureRef, captainCode: string): Promise<ApiCall<ResultReply>>;
  leave(ref: TeamRef, rosterId: string, leaveCode: string): Promise<ApiCall<{ left: true }>>;
  mine(): Promise<ApiCall<MyLeaguesReply>>;
};

const notBuilt = (): never => {
  throw new Error("not built");
};

export function leagueCalls(api: Api): LeagueCalls {
  void api;
  return {
    league: notBuilt,
    schedule: notBuilt,
    standings: notBuilt,
    team: notBuilt,
    join: notBuilt,
    enterResult: notBuilt,
    confirm: notBuilt,
    dispute: notBuilt,
    leave: notBuilt,
    mine: notBuilt,
  };
}

export type LeagueDeps = { api: Api; codes: TeamCodes; now?: () => Date };
export type JoinForm = { code: string; name: string; phone: string; email: string };

export async function joinTeam(deps: LeagueDeps, form: JoinForm): Promise<Outcome<{ path: string; team: TeamCode }>> {
  void deps;
  void form;
  return notBuilt();
}

export async function saveCaptainCode(deps: LeagueDeps, ref: TeamRef & { teamName: string }, code: string): Promise<Outcome<{ team: TeamCode }>> {
  void deps;
  void ref;
  void code;
  return notBuilt();
}

export async function sendResult(
  deps: LeagueDeps,
  ref: FixtureRef,
  captainCode: string,
  scores: { homeGames: number; awayGames: number },
  disputed: boolean,
): Promise<Outcome<ResultReply>> {
  void deps;
  void ref;
  void captainCode;
  void scores;
  void disputed;
  return notBuilt();
}

export async function leaveTeam(deps: LeagueDeps, ref: TeamRef): Promise<Outcome> {
  void deps;
  void ref;
  return notBuilt();
}
