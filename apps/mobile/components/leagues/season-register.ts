// The season screen's "Register a team" button: shown only while the season takes new teams,
// and opening the register screen (app/leagues/team/new.tsx) with the league and season filled.
// Pure, so Node tests run it.

import { addTeamRefusal } from "@runout/domain/league";
import type { Division, PublicLeague, Season } from "./types.ts";

/**
 * Whether a player can register a team in this season from its page: the league is known and
 * not archived, the season is open (the register screen lists open seasons only, and the
 * server refuses a new team once a season starts), and it has a division to put the team in.
 */
export function seasonTakesTeams(league: Pick<PublicLeague, "archived"> | null, season: Pick<Season, "status">, divisions: readonly Pick<Division, "id">[]): boolean {
  if (!league || league.archived) return false;
  return season.status === "open" && addTeamRefusal(season.status) === null && divisions.length > 0;
}

/** The register screen for this league and season: /leagues/team/new?leagueId=<league>&seasonId=<season>. */
export function registerTeamPath(leagueId: string, seasonId: string): string {
  return `/leagues/team/new?leagueId=${encodeURIComponent(leagueId)}&seasonId=${encodeURIComponent(seasonId)}`;
}
