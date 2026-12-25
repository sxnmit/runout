// Leagues near a player (GET /api/v1/leagues/near), through 0227's
// server_league_find_near and server_league_find_city: runout_server can't
// read hall pages itself, so the functions join a league to its hall. Every
// parameter is cast in the SQL, because the deployed connection sends
// parameters as text.

import type { LeagueTx } from "./store.ts";

/** An open or running season, as a league list shows it. */
export type FoundSeason = {
  id: string;
  name: string;
  gameType: string;
  status: "open" | "running";
  /** YYYY-MM-DD */
  startsOn: string;
  /** 0 Sunday to 6 Saturday. */
  weekday: number;
  rosterMin: number;
  rosterMax: number;
  /** Teams in the season that haven't withdrawn. */
  teams: number;
};

/** A league in the list: public fields only (no key, code, contact field, player or account id). */
export type FoundLeague = {
  id: string;
  name: string;
  /** Km from the searched point; null for a city search. */
  distanceKm: number | null;
  hall: { id: string; name: string; addressLine: string; city: string; region: string; country: string };
  seasons: FoundSeason[];
};

const json = <T>(x: unknown): T => (typeof x === "string" ? JSON.parse(x) : x) as T;

function leagueOf(raw: Record<string, unknown>): FoundLeague {
  const hall = (raw.hall ?? {}) as Record<string, unknown>;
  return {
    id: String(raw.id),
    name: String(raw.name),
    distanceKm: raw.distanceKm === null || raw.distanceKm === undefined ? null : Number(raw.distanceKm),
    hall: {
      id: String(hall.id),
      name: String(hall.name),
      addressLine: String(hall.addressLine ?? ""),
      city: String(hall.city ?? ""),
      region: String(hall.region ?? ""),
      country: String(hall.country ?? ""),
    },
    seasons: ((raw.seasons ?? []) as Record<string, unknown>[]).map((s) => ({
      id: String(s.id),
      name: String(s.name),
      gameType: String(s.gameType),
      status: s.status === "open" ? "open" : "running",
      startsOn: String(s.startsOn),
      weekday: Number(s.weekday),
      rosterMin: Number(s.rosterMin),
      rosterMax: Number(s.rosterMax),
      teams: Number(s.teams),
    })),
  };
}

async function list(tx: LeagueTx, text: string, params: unknown[]): Promise<FoundLeague[]> {
  const { rows } = await tx.sql.query<{ r: unknown }>(text, params);
  return (json<Record<string, unknown>[]>(rows[0]?.r) ?? []).map(leagueOf);
}

/** Leagues whose hall is within `radiusKm` of the point, nearest first, `limit` from `offset`. */
export const leaguesNear = (tx: LeagueTx, latitude: number, longitude: number, radiusKm: number, limit: number, offset: number) =>
  list(
    tx,
    "select public.server_league_find_near($1::double precision, $2::double precision, $3::double precision, $4::integer, $5::integer) as r",
    [latitude, longitude, radiusKm, limit, offset],
  );

/** Leagues whose hall is in the city (the finder's city key), by hall then league name, `limit` from `offset`. */
export const leaguesInCity = (tx: LeagueTx, cityKey: string, limit: number, offset: number) =>
  list(tx, "select public.server_league_find_city($1::text, $2::integer, $3::integer) as r", [cityKey, limit, offset]);

/** The most leagues a hall's public page lists (0237 caps it the same). */
export const MAX_LEAGUES_AT_HALL = 50;

/**
 * The leagues played at a hall page, for its public page (0237): the ones
 * "Leagues near you" would show for it, by name, with no distance. A hidden or
 * unknown hall page gives an empty list, like a hall with none.
 */
export const leaguesPlayedAt = (tx: LeagueTx, hallId: string) =>
  list(tx, "select public.server_league_find_hall($1::uuid, $2::integer) as r", [hallId, MAX_LEAGUES_AT_HALL]);
