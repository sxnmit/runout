// What the /api/v1/leagues routes answer (packages/api/src/server/league), as the phone's
// league screens read it. Restated from apps/events/lib/leagues/types.ts: the server's row
// types live in @runout/db, which the app may not import. Never a phone, email, code or key,
// except the codes a join answers once.

import type { SeasonSettings, SeasonStatus, StandingsRow } from "@runout/domain/league";

export type { SeasonSettings, SeasonStatus, StandingsRow };

export type Season = SeasonSettings & { id: string; leagueId: string; status: SeasonStatus; rev: number };
export type Division = { id: string; seasonId: string; name: string; sort: number; teams: number };
export type PublicTeam = { id: string; seasonId: string; divisionId: string; name: string; withdrawn: boolean; players: number };
export type LeagueSeason = Season & { divisions: Division[]; teams: PublicTeam[] };
export type PublicLeague = { id: string; name: string; archived: boolean; createdAt: string; seasons: LeagueSeason[] };

export type ResultState = "entered" | "confirmed" | "disputed";
export type FixtureStatus = "scheduled" | "played" | "postponed" | "forfeit" | "cancelled";
export type Fixture = {
  id: string;
  divisionId: string;
  stage: "regular" | "playoff";
  week: number;
  playDate: string;
  home: { id: string; name: string };
  away: { id: string; name: string } | null;
  status: FixtureStatus;
  playoffSlot: number | null;
  /** enteredBy is the side (or the operator) that last entered the result. */
  result: { homeGames: number; awayGames: number; state: ResultState; enteredAt: string; enteredBy: "home" | "away" | "operator" } | null;
};

export type ScheduleView = { season: Season; divisions: Division[]; fixtures: Fixture[] };
export type StandingsView = { season: Season; divisions: { id: string; name: string; rows: StandingsRow[] }[]; pending: string[] };

export type RosterEntry = { id: string; name: string; role: "captain" | "player" };
export type TeamView = { id: string; seasonId: string; divisionId: string; name: string; withdrawn: boolean; roster: RosterEntry[] };

export type StoredResult = { homeGames: number; awayGames: number; state: ResultState; enteredBy: "home" | "away" | "operator"; rev: number };
export type ResultReply = { result: StoredResult | null; history: unknown[] };

/** What making a team answers, once: the codes are never shown again. */
export type NewTeamReply = { team: TeamView; captainCode: string; joinCode: string; leaveCode: string };

export type JoinReply = { team: { id: string; name: string; seasonId: string; leagueId: string }; rosterId: string; leaveCode: string };

export type MyLeagueRow = {
  rosterId: string;
  playerId: string;
  displayName: string;
  role: "captain" | "player";
  joinedAt: string;
  leftAt: string | null;
  team: { id: string; name: string; withdrawn: boolean };
  division: { id: string; name: string };
  season: { id: string; name: string; status: string; gameType: string; startsOn: string };
  league: { id: string; name: string; archived: boolean };
};
export type MyLeaguesReply = { players: { id: string; name: string }[]; rows: MyLeagueRow[] };

/** One playoff match as GET .../playoffs answers it: the winner once the result counts. */
export type PlayoffMatch = {
  id: string;
  slot: number;
  home: { id: string; name: string } | null;
  away: { id: string; name: string } | null;
  winner: { id: string; name: string } | null;
  playDate: string;
};
export type PlayoffRound = { week: number; matches: PlayoffMatch[] };
export type PlayoffDivision = { id: string; name: string; rounds: PlayoffRound[]; champion: { id: string; name: string } | null };
export type PlayoffsView = { season: Season; divisions: PlayoffDivision[] };
