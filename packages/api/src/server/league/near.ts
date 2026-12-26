// GET /api/v1/leagues/near: leagues with a season open for sign-up or
// running, found by their hall's location, nearest first. Public, with no
// sign-in or key; counted per caller address like the venue finder (the
// handler's publicReads). The place and page are checked in
// @runout/domain/league-near (the finder's own limits); the statements are
// in @runout/db/league/near. Only public fields go out: the league, its hall's
// public address and each season's settings and team count. The request log
// keeps the route pattern only, never the searched point.
//
// GET /api/v1/leagues/at/:hallId: the same leagues for one hall page (0237),
// for the hall's public page; public and counted like the search. No such
// hall page, a hidden one and a hall with none all answer { leagues: [] }.

import { checkLeagueNearQuery } from "@runout/domain/league-near";
import { leaguesInCity, leaguesNear, leaguesPlayedAt, type FoundLeague } from "@runout/db/league/near";
import { refuse } from "../http.ts";
import type { LeagueRoute } from "./handle.ts";

type Page = { limit: number; offset: number; nextOffset: number | null; results: FoundLeague[] };
export type LeaguesNearReply =
  | ({ mode: "near"; latitude: number; longitude: number; radiusKm: number } & Page)
  | ({ mode: "city"; city: string } & Page);

/** One page from the rows the database gave for limit + 1: the extra row only says another page follows. */
function page(rows: FoundLeague[], limit: number, offset: number): Page {
  const more = rows.length > limit;
  return { limit, offset, nextOffset: more ? offset + limit : null, results: rows.slice(0, limit) };
}

/** The leagues at one hall page, as its public page lists them. */
export type LeaguesAtHallReply = { leagues: FoundLeague[] };

export const NEAR_ROUTES: LeagueRoute[] = [
  {
    method: "GET",
    pattern: "/api/v1/leagues/at/:hallId",
    access: "public",
    publicReads: true,
    async run(ctx) {
      const reply: LeaguesAtHallReply = { leagues: await leaguesPlayedAt(ctx.tx, ctx.params.hallId) };
      return { data: reply };
    },
  },
  {
    method: "GET",
    pattern: "/api/v1/leagues/near",
    access: "public",
    publicReads: true,
    async run(ctx) {
      const q = (name: string) => ctx.query.get(name);
      const checked = checkLeagueNearQuery({ city: q("city"), latitude: q("latitude"), longitude: q("longitude"), radiusKm: q("radiusKm"), limit: q("limit"), offset: q("offset") });
      if (!checked.ok) return refuse({ code: "invalid", message: checked.message, fields: [{ path: checked.field, message: checked.message }] });
      const s = checked.value;
      if (s.mode === "near") {
        const rows = await leaguesNear(ctx.tx, s.latitude, s.longitude, s.radiusKm, s.limit + 1, s.offset);
        const reply: LeaguesNearReply = { mode: "near", latitude: s.latitude, longitude: s.longitude, radiusKm: s.radiusKm, ...page(rows, s.limit, s.offset) };
        return { data: reply };
      }
      const rows = await leaguesInCity(ctx.tx, s.cityKey, s.limit + 1, s.offset);
      const reply: LeaguesNearReply = { mode: "city", city: s.city, ...page(rows, s.limit, s.offset) };
      return { data: reply };
    },
  },
];
