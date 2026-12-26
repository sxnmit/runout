// Start next season on the web (docs/decisions/0048-next-season.md): the answers the operator's
// picker reads, and what a captain's device keeps for their team in the new season. The rules
// and words are @runout/domain/league-carry's, shared with the phone. Pure, for node tests.

import type { CarryTeam } from "@runout/domain/league-carry";
import type { SeasonSettings, SeasonStatus } from "@runout/domain/league";
import type { SavedTeam } from "./saved.ts";

/** GET .../seasons/:seasonId/next (operator key): last season, its settings for the next one, divisions and teams. */
export type CarryView = { from: { id: string; name: string; status: SeasonStatus }; settings: SeasonSettings; divisions: { id: string; name: string; sort: number }[]; teams: CarryTeam[] };
/**
 * POST .../seasons/:seasonId/next: the new season and the teams that came. A team that got a new
 * captain code carries it this once, for the operator to hand on; no other code of any kind.
 */
export type CarryReply = { season: { id: string; name: string }; teams: { id: string; name: string; from: string; players: number; captainCode?: string }[] };
/** A new captain code to show the operator once. */
export type NewCaptainCode = { teamId: string; name: string; code: string };

/** The new captain codes in a reply, to show once and never keep on this device. */
export const newCaptainCodes = (reply: CarryReply): NewCaptainCode[] =>
  reply.teams.flatMap((t) => (typeof t.captainCode === "string" && t.captainCode ? [{ teamId: t.id, name: t.name, code: t.captainCode }] : []));
/** A team read with its captain code lists the same team in later seasons. */
export type LaterTeam = { seasonId: string; seasonName: string; seasonStatus: SeasonStatus; teamId: string; teamName: string };

/**
 * What this device keeps for the captain's team in the new season: the same captain code (or
 * device key) it already holds, which opens the new team too. Never last season's join link or a
 * leave code: the new team has its own join link, made on its page.
 */
export function carriedTeam(saved: SavedTeam, later: LaterTeam): SavedTeam | null {
  if (!saved.captainCode) return null;
  return { leagueId: saved.leagueId, seasonId: later.seasonId, teamId: later.teamId, name: later.teamName, captainCode: saved.captainCode };
}

/** The newest later season, which is the one a captain's page points to. */
export const latestOf = (later: readonly LaterTeam[] | undefined): LaterTeam | null => later?.at(-1) ?? null;

export const teamPagePath = (leagueId: string, seasonId: string, teamId: string) =>
  `/leagues/team/${encodeURIComponent(leagueId)}/${encodeURIComponent(seasonId)}/${encodeURIComponent(teamId)}`;

/** A new captain code in a reply (a captain came off, stepped down or left), or null. */
export const newCodeIn = (reply: { captainCode?: unknown } | null | undefined): string | null =>
  typeof reply?.captainCode === "string" && reply.captainCode ? reply.captainCode : null;

/**
 * After a captain takes someone off or steps a captain down: when that was a captain, the server
 * gives the team a new captain code and answers it this once (decision 0048 D-N03). This device
 * keeps it in place of the old code (which stopped working), and the page shows it once to pass
 * to the other captains.
 */
export function newCodeAfterChange(saved: SavedTeam, reply: { captainCode?: unknown } | null | undefined): { code: string; save: SavedTeam } | null {
  const code = newCodeIn(reply);
  return code ? { code, save: { ...saved, captainCode: code } } : null;
}
