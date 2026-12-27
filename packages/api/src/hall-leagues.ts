// "Leagues listed at your hall": the words and the list's shape, shared by the
// web hall editor (apps/events/lib/leagues/hall-leagues.ts) and the phone's
// (apps/mobile/lib/hall-tools/hall-leagues.ts), so both say the same. The
// server decides who sees the list and who may remove (0228's clear):
//
//   GET    /api/v1/leagues/halls/:hallId   sign-in: the hall page's owner gets the list; anyone else a 404
//   DELETE /api/v1/leagues/:leagueId/hall  sign-in, no key: the hall's owner takes the league off it

/** A league that names the hall (packages/db/src/league/hall.ts HallLeague). */
export type HallLeague = { id: string; name: string; archived: boolean; through: "hall" | "venue" };

/** The list's path under /api/v1/leagues. */
export const hallLeaguesPath = (hallId: string) => `/halls/${encodeURIComponent(hallId)}`;

/** What the card says above the list. */
export const HALL_LEAGUES_INTRO = "These leagues name your hall, so players find them here in Leagues near you. If one doesn't play here, remove it.";
export const HALL_LEAGUES_NONE = "No league names your hall right now.";

/** What Remove does, said before the owner confirms. */
export const removeWarning = (name: string) =>
  `Remove ${name} from your hall? It stops showing at your hall in Leagues near you. The league itself, its seasons and teams stay as they are, and its operator can pick a hall again.`;

/** What the card says once the server has taken it off. */
export const removedNote = (name: string) => `${name} is off your hall. It no longer shows at your hall in Leagues near you.`;

/** The short tag beside a league in the list. */
export function leagueTag(l: Pick<HallLeague, "archived" | "through">): string {
  if (l.archived) return "Archived";
  // "venue": the league names the venue account linked to this hall. The hall
  // page's owner may not be on that account's staff, so the words don't say "your".
  return l.through === "venue" ? "Listed through the venue account linked to this hall" : "Listed at this hall";
}
