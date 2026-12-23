// Pure helpers behind the league screens: paths, form checks, a team's matches, which result
// buttons a captain gets, standings rows and My leagues. Same words as the web screens
// (apps/events/lib/leagues/view.ts). PL8 (tests/pl8-contract.md). Stub: the Builder fills it in.

import type { StandingsRow } from "@runout/domain/league";
import type { TeamRef } from "./calls.ts";
import type { TeamCode } from "./codes.ts";
import type { Fixture, MyLeaguesReply, Season, StandingsView } from "./types.ts";
import type { JoinForm } from "./calls.ts";

const notBuilt = (): never => {
  throw new Error("not built");
};

export const teamPath = (ref: TeamRef): string => {
  void ref;
  return notBuilt();
};

export const seasonPath = (leagueId: string, seasonId: string): string => {
  void leagueId;
  void seasonId;
  return notBuilt();
};

export function joinProblems(form: JoinForm): Partial<Record<"name" | "phone" | "email" | "code", string>> {
  void form;
  return notBuilt();
}

export function teamMatches(fixtures: readonly Fixture[], teamId: string): Fixture[] {
  void fixtures;
  void teamId;
  return notBuilt();
}

export function nextMatch(fixtures: readonly Fixture[], teamId: string, today: string): Fixture | null {
  void fixtures;
  void teamId;
  void today;
  return notBuilt();
}

export function matchLine(f: Fixture, teamId: string): { opponent: string; date: string; score: string; status: string } {
  void f;
  void teamId;
  return notBuilt();
}

export type ResultAction = "enter" | "confirm" | "dispute" | "waiting";

export function resultActions(f: Fixture, season: Pick<Season, "status">, teamId: string, isCaptain: boolean): ResultAction[] {
  void f;
  void season;
  void teamId;
  void isCaptain;
  return notBuilt();
}

export function scoreBody(
  home: string,
  away: string,
  gamesPerMatch: number,
  stage: "regular" | "playoff",
): { ok: true; homeGames: number; awayGames: number } | { ok: false; message: string } {
  void home;
  void away;
  void gamesPerMatch;
  void stage;
  return notBuilt();
}

export function standingsTable(view: StandingsView, divisionId: string): { rows: (StandingsRow & { mark: string })[]; waiting: number; waitingText: string } {
  void view;
  void divisionId;
  return notBuilt();
}

export type MyLeagueItem = {
  rosterId: string | null;
  teamName: string;
  leagueName: string;
  seasonName: string;
  role: "captain" | "player";
  path: string;
  captainHere: boolean;
};

export function myLeaguesView(reply: MyLeaguesReply | null, saved: readonly TeamCode[]): { current: MyLeagueItem[]; past: MyLeagueItem[]; onThisPhone: MyLeagueItem[] } {
  void reply;
  void saved;
  return notBuilt();
}
