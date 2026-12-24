// A signed-in account's own league rows (issue 320, docs/specs/leagues.md L9).
// The account-to-player link is the accounts area's account_players table,
// read in @runout/db/league/privacy; no league table holds an account id for
// players.

import { accountLeagueRows } from "@runout/db/league/privacy";
import type { LeagueRoute } from "./handle.ts";

export const PRIVACY_ROUTES: LeagueRoute[] = [
  {
    // "My leagues": every roster row (current and left) of the player records
    // linked to the signed-in account, with team, division, season and league.
    // No codes, hashes or contact fields. An account with no links gets empty lists.
    method: "GET",
    pattern: "/api/v1/leagues/me",
    access: "account",
    async run(ctx) {
      return { data: await accountLeagueRows(ctx.tx, ctx.userId as string) };
    },
  },
];
