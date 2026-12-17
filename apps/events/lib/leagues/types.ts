// What the /api/v1/leagues routes answer (docs/specs/leagues.md, L2 to L6 and
// issue 320), as the league screens read it. The server's own row types live
// in @runout/db, which client code may not import, so they are restated here.
// Never a phone, email, code or key, except a team's roster read with the
// operator key (phone) and the codes a create or join answers once.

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

type Named = { id: string; name: string } | null;
export type PlayoffMatch = { id: string; slot: number; home: Named; away: Named; winner: Named; playDate: string };
export type PlayoffsView = { season: Season; divisions: { id: string; name: string; rounds: { week: number; matches: PlayoffMatch[] }[]; champion: Named }[] };

export type RosterEntry = { id: string; name: string; role: "captain" | "player"; phone?: string | null };
export type TeamView = { id: string; seasonId: string; divisionId: string; name: string; withdrawn: boolean; roster: RosterEntry[] };

export type StoredResult = { homeGames: number; awayGames: number; state: ResultState; enteredBy: "home" | "away" | "operator"; rev: number };
export type ResultReply = { result: StoredResult | null; history: unknown[] };

export type NewLeagueReply = { league: PublicLeague; operatorKey: string };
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
