// A league's hall (league.leagues.venue_id), the place "Leagues near you"
// finds it by (0227). Decision log 2026-12-24 21:55 UTC: the league's operator
// sets it, only to a place they own or staff; an admin may set any; the hall's
// owner may clear a wrong link. The checks and the audit log lines are 0228's
// functions (@runout/db/league/hall), as for a hall page's link to a venue
// account (0193); writes are counted per caller like every league write.
//
//   GET    /api/v1/leagues/me/halls        signed in: the places you own or staff (the picker)
//   GET    /api/v1/leagues/:leagueId/hall  operator key: the league's hall, or null
//   POST   /api/v1/leagues/:leagueId/hall  operator key, { venueId }: set it (needs a sign-in in
//                                          SIGN_IN_HEADER: the place must be yours, or you an admin),
//                                          or { venueId: null }: clear it (the key is enough, even
//                                          with a sign-in that has run out)
//   DELETE /api/v1/leagues/:leagueId/hall  signed in, no key: the hall's owner or an admin clears it
//   GET    /api/v1/leagues/halls/:hallId   signed in: a hall page's owner sees the leagues that name it
//                                          (the page, or the venue account linked to it), to take a wrong
//                                          one off with the DELETE above. Public fields only; counted per
//                                          address like Leagues near you (publicReads)

import { z } from "zod";
import { clearLeagueHall, hallChoices, leagueHall, leaguesAtHall, setLeagueHall } from "@runout/db/league/hall";
import { Uuid } from "../../contract.ts";
import { refuse } from "../http.ts";
import type { LeagueRoute } from "./handle.ts";

const HallBody = z.object({ venueId: Uuid.nullable() }).strict();

const L = "/api/v1/leagues";

export const NOT_YOUR_HALL = "You can only pick a hall you own or work at. Nothing was changed.";
export const NOT_HALL_OWNER = "Only the hall's owner or a Runout admin can take a league off this hall. Nothing was changed.";
const SIGN_IN_FIRST = "Sign in to pick the league's hall: it can only be a hall you own or work at. Nothing was changed.";
/** The same answer for "no such hall page" and "not your hall", so a hidden page's id gives nothing away. */
export const NOT_YOUR_HALL_LIST = "There's no such hall, or it isn't yours. Only a hall's owner sees the leagues listed at it.";
export const SIGN_IN_RAN_OUT = "Your sign-in has run out. Sign in again, then pick the hall. Nothing was changed.";

export const HALL_ROUTES: LeagueRoute[] = [
  {
    method: "GET",
    pattern: `${L}/me/halls`,
    access: "account",
    async run(ctx) {
      return { data: { halls: await hallChoices(ctx.tx, ctx.userId as string) } };
    },
  },
  {
    method: "GET",
    pattern: `${L}/halls/:hallId`,
    access: "account",
    publicReads: true,
    async run(ctx) {
      const found = await leaguesAtHall(ctx.tx, ctx.userId as string, ctx.params.hallId);
      if (found.status !== "ok") return refuse({ code: "not-found", message: NOT_YOUR_HALL_LIST });
      return { data: { leagues: found.leagues } };
    },
  },
  {
    method: "GET",
    pattern: `${L}/:leagueId/hall`,
    access: "operator",
    async run(ctx) {
      const hall = await leagueHall(ctx.tx, ctx.params.leagueId);
      if (hall === undefined) refuse({ code: "not-found" });
      return { data: { hall } };
    },
  },
  {
    method: "POST",
    pattern: `${L}/:leagueId/hall`,
    access: "operator",
    signIn: "optional",
    async run(ctx) {
      const { venueId } = await ctx.read(HallBody, "A league's hall is { venueId: <a hall's id> }, or { venueId: null } to clear it.");
      const leagueId = ctx.params.leagueId;
      if (venueId === null) {
        const status = await clearLeagueHall(ctx.tx, ctx.userId, leagueId, true);
        if (status === "no-league") refuse({ code: "not-found" });
        return { data: { hall: null } };
      }
      if (!ctx.userId) refuse({ code: "not-signed-in", message: ctx.signInFailed ? SIGN_IN_RAN_OUT : SIGN_IN_FIRST });
      const { status, hall } = await setLeagueHall(ctx.tx, ctx.userId as string, leagueId, venueId.toLowerCase());
      switch (status) {
        case "set":
          return { data: { hall } };
        case "no-league":
          return refuse({ code: "not-found" });
        case "archived":
          return refuse({ code: "refused", message: "This league is archived. Bring it back first." });
        case "no-venue":
          return refuse({ code: "not-found", message: "There is no hall with that id. Nothing was changed.", fields: [{ path: "venueId", message: "no such hall" }] });
        case "not-yours":
        default:
          return refuse({ code: "forbidden", message: NOT_YOUR_HALL, fields: [{ path: "venueId", message: NOT_YOUR_HALL }] });
      }
    },
  },
  {
    method: "DELETE",
    pattern: `${L}/:leagueId/hall`,
    access: "account",
    async run(ctx) {
      const status = await clearLeagueHall(ctx.tx, ctx.userId, ctx.params.leagueId, false);
      if (status === "no-league") refuse({ code: "not-found" });
      if (status === "not-yours") refuse({ code: "forbidden", message: NOT_HALL_OWNER });
      return { data: { hall: null } };
    },
  },
];
