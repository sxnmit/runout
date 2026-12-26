// The leagues on a hall's page (app/venues/[id].tsx), from GET /api/v1/leagues/at/:hallId
// (0237): the leagues "Leagues near you" shows for that hall, public fields only (no phone,
// email, code, player or account id), read without a sign-in. And the hall's own leaderboard,
// kept under the venue account its staff linked (the rankings routes take that id). Pure, so
// Node tests run it; the web's twin is apps/events/lib/leagues/at-hall.ts.

import { route, type Api, type ApiCall } from "../../lib/api.ts";
import { dayLabel, seasonPath } from "../leagues/view.ts";
import { registerTeamPath } from "../leagues/season-register.ts";

/** An open or running season (packages/db/src/league/near.ts FoundSeason). */
export type HallSeason = {
  id: string;
  name: string;
  gameType: string;
  status: "open" | "running";
  startsOn: string;
  weekday: number;
  rosterMin: number;
  rosterMax: number;
  teams: number;
};
export type HallLeague = { id: string; name: string; seasons: HallSeason[] };
export type LeaguesAtHallReply = { leagues: HallLeague[] };

export const fetchHallLeagues = (api: Api, hallId: string, signal?: AbortSignal): Promise<ApiCall<LeaguesAtHallReply>> =>
  api.get<LeaguesAtHallReply>(route`/leagues/at/${hallId}`, { auth: "none", signal });

/** The phone's own leaderboard for the hall (app/rankings/index.tsx reads ?venueId=). */
export const hallBoardPath = (venueAccountId: string) => `/rankings?venueId=${encodeURIComponent(venueAccountId)}`;

export const HALL_LEAGUES_WORDS = {
  title: "Leagues here",
  problem: "Couldn't load this hall's leagues.",
  rankingsTitle: "Rankings",
  rankingsNote: "Ratings from matches played here on Runout, best first.",
  board: "See the leaderboard",
} as const;

export type HallLeaguesView =
  | { kind: "loading" }
  | { kind: "none" }
  | { kind: "problem"; message: string }
  | { kind: "list"; leagues: HallLeague[]; line: string };

/** What the card shows (null while it is read). No card for a hall with none, or where leagues aren't switched on. */
export function hallLeaguesView(call: ApiCall<LeaguesAtHallReply> | null): HallLeaguesView {
  if (call === null) return { kind: "loading" };
  if (!call.ok) {
    if (call.code === "use-legacy" || call.code === "no-server" || call.code === "cancelled") return { kind: "none" };
    return { kind: "problem", message: call.code === "rate-limited" ? call.message : HALL_LEAGUES_WORDS.problem };
  }
  const leagues = call.data.leagues;
  if (leagues.length === 0) return { kind: "none" };
  const open = leagues.filter((l) => l.seasons.some((s) => s.status === "open")).length;
  const count = leagues.length === 1 ? "1 league" : `${leagues.length} leagues`;
  const line = open === 0 ? `${count} ${leagues.length === 1 ? "plays" : "play"} here.` : `${count} here, ${open} taking teams.`;
  return { kind: "list", leagues, line };
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "Starts Tue, Jan 12" while it takes teams; "Started Tue, Jan 12" once in play. */
export const seasonStart = (s: Pick<HallSeason, "status" | "startsOn">) => `${s.status === "open" ? "Starts" : "Started"} ${dayLabel(s.startsOn)}`;

/** "Tuesday nights · 8-ball". */
export const seasonWhen = (s: Pick<HallSeason, "weekday" | "gameType">) => [WEEKDAYS[s.weekday] ? `${WEEKDAYS[s.weekday]} nights` : null, s.gameType].filter(Boolean).join(" · ");

/** "2 teams so far" while it takes teams; "6 teams" once in play. */
export function seasonTeams(s: Pick<HallSeason, "status" | "teams">): string {
  const teams = s.teams === 0 ? "No teams yet" : s.teams === 1 ? "1 team" : `${s.teams} teams`;
  return s.status === "open" && s.teams > 0 ? `${teams} so far` : teams;
}

/** The step on a season: an open one registers a team; one in play shows its standings. */
export function seasonStep(leagueId: string, s: Pick<HallSeason, "id" | "status">): { label: string; path: string; primary: boolean } {
  return s.status === "open"
    ? { label: "Register a team", path: registerTeamPath(leagueId, s.id), primary: true }
    : { label: "See standings", path: seasonPath(leagueId, s.id), primary: false };
}
