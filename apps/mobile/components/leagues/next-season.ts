// Start next season on the phone (docs/decisions/0048-next-season.md), the captain's side: a
// team read with the captain code lists the same team in later seasons, and the phone keeps the
// code it already holds (a captain code or a device key) for the new team too, since it opens
// both. Never last season's join code, roster row or leave code: the new team has its own join
// link, made on its page. Pure (the codes store is passed in), so Node tests run it.

import type { TeamCode, TeamCodes } from "./codes.ts";
import type { SeasonStatus } from "./types.ts";
import { teamPath } from "./view.ts";

/** One later season's team, as GET .../teams/:teamId answers it under `later`. */
export type LaterTeam = { seasonId: string; seasonName: string; seasonStatus: SeasonStatus; teamId: string; teamName: string };

/** The newest later season, which is the one the team page points to. */
export const latestOf = (later: readonly LaterTeam[] | undefined | null): LaterTeam | null => (Array.isArray(later) ? (later.at(-1) ?? null) : null);

export const KEEP_FAILED = "This phone couldn't keep your code for next season's team. Try again.";

/**
 * Keeps the captain's code for the new team on this phone and answers its page. Only a phone
 * that holds a captain code for last season's team does this; the code is never typed or shown.
 */
export async function keepForNextSeason(
  codes: Pick<TeamCodes, "put">,
  held: TeamCode,
  later: LaterTeam,
  now: () => Date = () => new Date(),
): Promise<{ ok: true; path: string; team: TeamCode } | { ok: false; message: string }> {
  if (!held.captainCode) return { ok: false, message: KEEP_FAILED };
  try {
    const team = await codes.put({ leagueId: held.leagueId, seasonId: later.seasonId, teamId: later.teamId, teamName: later.teamName, role: "captain", captainCode: held.captainCode, at: now().toISOString() });
    return { ok: true, path: teamPath({ leagueId: held.leagueId, seasonId: later.seasonId, teamId: later.teamId }), team };
  } catch {
    return { ok: false, message: KEEP_FAILED };
  }
}
