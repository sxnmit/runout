// /leagues/<league>: where a shared league page link lands on the phone (lib/links.ts). The
// web page (apps/events/app/leagues/league-page.tsx) shows one season with pills for the
// others; the phone draws each season on its own screen (/leagues/<league>/<season>), so this
// picks the season the web would show and opens it, or lists the seasons when the link
// names none and there's more than one. Pure, so Node tests run it.

import { registerTeamPath, seasonTakesTeams } from "./season-register.ts";
import type { LeagueSeason, PublicLeague } from "./types.ts";

/** The seasons a visitor sees: every one but a draft, oldest first, as the server lists them. */
export const shownSeasons = (league: Pick<PublicLeague, "seasons">) => league.seasons.filter((s) => s.status !== "draft");

/** The season the web page opens on: the one asked for, else the newest that isn't cancelled, else the newest. */
export function pickSeason(league: Pick<PublicLeague, "seasons">, wanted: string | null | undefined): LeagueSeason | null {
  const shown = shownSeasons(league);
  return shown.find((s) => s.id === wanted?.toLowerCase()) ?? shown.filter((s) => s.status !== "cancelled").at(-1) ?? shown.at(-1) ?? null;
}

export type LeagueLanding =
  /** Straight to a season (or its register screen, for ?team=new while it takes teams). */
  | { kind: "go"; path: string }
  /** No season out yet. */
  | { kind: "empty" }
  /** Several seasons and none named: newest first, with the one the web would open marked. */
  | { kind: "list"; seasons: LeagueSeason[]; current: string };

export function leagueLanding(league: PublicLeague, params: { season?: string | null; team?: string | null }): LeagueLanding {
  const shown = shownSeasons(league);
  const named = params.season ? shown.find((s) => s.id === params.season!.toLowerCase()) : undefined;
  const season = pickSeason(league, named?.id);
  if (!season) return { kind: "empty" };
  if (named || shown.length === 1) {
    const s = named ?? season;
    if (params.team === "new" && named && seasonTakesTeams(league, s, s.divisions)) return { kind: "go", path: registerTeamPath(league.id, s.id) };
    return { kind: "go", path: `/leagues/${encodeURIComponent(league.id)}/${encodeURIComponent(s.id)}` };
  }
  return { kind: "list", seasons: [...shown].reverse(), current: season.id };
}
