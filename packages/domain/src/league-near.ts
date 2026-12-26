// Leagues near a player (GET /api/v1/leagues/near): what a search may ask for.
// The place is the venue finder's (venue-finder.ts checkFinderQuery): a point
// with a radius of 1 to MAX_RADIUS_KM km (DEFAULT_RADIUS_KM when left out),
// or a city. On top of that, a page: how many leagues and from where.

import { checkFinderQuery, DEFAULT_RADIUS_KM, MAX_RADIUS_KM, type Checked, type FinderQuery } from "./venue-finder.ts";

export { DEFAULT_RADIUS_KM, MAX_RADIUS_KM };

/** Leagues per page when the caller doesn't say. */
export const LEAGUE_PAGE_SIZE = 20;
/** The most leagues one page may hold (the database caps it at the same number). */
export const MAX_LEAGUE_PAGE_SIZE = 50;
/** The furthest a page may start: a person never pages this far; a scraper walking the list stops here. */
export const MAX_LEAGUE_OFFSET = 1000;

export type LeagueNearQuery = FinderQuery & { limit: number; offset: number };

const whole = (raw: unknown): number | null => {
  if (raw === undefined || raw === null || raw === "") return null;
  const n = typeof raw === "string" && /^\d+$/.test(raw.trim()) ? Number(raw) : typeof raw === "number" ? raw : NaN;
  return Number.isInteger(n) ? n : NaN;
};

/** A search for leagues near a point or in a city, with its page. */
export function checkLeagueNearQuery(raw: {
  city?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  radiusKm?: unknown;
  limit?: unknown;
  offset?: unknown;
}): Checked<LeagueNearQuery> {
  const place = checkFinderQuery(raw);
  if (!place.ok) {
    return place.field === "city" ? { ok: false, field: "city", message: "Type a city, or share your location to find leagues near you." } : place;
  }
  const limit = whole(raw.limit) ?? LEAGUE_PAGE_SIZE;
  if (!(limit >= 1 && limit <= MAX_LEAGUE_PAGE_SIZE)) return { ok: false, field: "limit", message: `A page holds 1 to ${MAX_LEAGUE_PAGE_SIZE} leagues.` };
  const offset = whole(raw.offset) ?? 0;
  if (!(offset >= 0 && offset <= MAX_LEAGUE_OFFSET)) return { ok: false, field: "offset", message: `A page starts from 0 to ${MAX_LEAGUE_OFFSET}.` };
  return { ok: true, value: { ...place.value, limit, offset } };
}
