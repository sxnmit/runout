// The leagues on a hall's public page (/venues/<id>), from GET
// /api/v1/leagues/at/:hallId (0237): the leagues "Leagues near you" would
// show for that hall, public fields only. Kept out of React so node tests run
// it. A hall with none shows no card at all; a failed read shows one line and
// Try again, never an empty card that looks like "no leagues".

import type { LeagueResult } from "./api.ts";
import type { FoundLeague } from "./near.ts";

export type LeaguesAtHallReply = { leagues: FoundLeague[] };

/** The path under /api/v1/leagues for one hall page's leagues. */
export const atHallPath = (hallId: string) => `/at/${encodeURIComponent(hallId)}`;

export const HALL_LEAGUES_WORDS = {
  title: "Leagues here",
  problem: "Couldn't load this hall's leagues.",
  retry: "Try again",
} as const;

export type AtHallView =
  | { kind: "loading" }
  | { kind: "none" }
  | { kind: "problem"; message: string }
  | { kind: "list"; leagues: FoundLeague[]; line: string };

/** What the card shows for an answer (null while it is read). */
export function atHallView(result: LeagueResult<LeaguesAtHallReply> | null): AtHallView {
  if (result === null) return { kind: "loading" };
  if (!result.ok) {
    // Not switched on here: the page reads as it did before leagues were listed.
    if (result.error.code === "use-legacy") return { kind: "none" };
    return { kind: "problem", message: result.error.code === "rate-limited" ? result.error.message : HALL_LEAGUES_WORDS.problem };
  }
  const leagues = result.data.leagues;
  if (leagues.length === 0) return { kind: "none" };
  const open = leagues.filter((l) => l.seasons.some((s) => s.status === "open")).length;
  const line = open === 0 ? (leagues.length === 1 ? "1 league plays here." : `${leagues.length} leagues play here.`) : `${leagues.length === 1 ? "1 league" : `${leagues.length} leagues`} here, ${open === 1 ? "1 taking teams" : `${open} taking teams`}.`;
  return { kind: "list", leagues, line };
}
