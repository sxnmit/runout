// Start next season (docs/decisions/0048-next-season.md): the operator brings last season's
// teams and players into a new season in one step, instead of every captain making their team
// again and every player rejoining by link. Rules are in @runout/domain/league-carry; statements
// in @runout/db/league/carry. Operator key only. Lock order as in every league route: league
// (the operator check), then last season.
//
// What carries: the settings (format, game, points, team sizes, playoffs: never changed here),
// divisions by name, team names, captains and players still on record. Never a result, fixture,
// standing, join code or leave code. Nobody is sent anything. A brought-back team keeps its
// captain code, so its captain's code or device key (decision 0041) opens it too.

import { randomBytes } from "node:crypto";
import { z } from "zod";
import { carryFromRefusal, carryPlan, nextSettings } from "@runout/domain/league-carry";
import { cleanName, LIMITS, validateSeasonSettings, type SeasonSettings } from "@runout/domain/league";
import type { DirectorKey } from "@runout/domain/access";
import type { SeasonRow } from "@runout/db/league";
import { carryTeams, copyTeam } from "@runout/db/league/carry";
import { refuse } from "../http.ts";
import { hashKey } from "../save-event.ts";
import { seasonOf } from "./setup.ts";
import type { LeagueContext, LeagueRoute } from "./handle.ts";

const S = "/api/v1/leagues/:leagueId/seasons/:seasonId";

/** Up to this many teams or players left out per request (the body stays well under the league routes' 8 KB). */
export const SKIP_MAX = 150;

const Ids = z.array(z.string().uuid()).max(SKIP_MAX);
const NextBody = z
  .object({
    name: z.string().max(200),
    startsOn: z.string().max(10),
    weekday: z.number().int().optional(),
    skipTeams: Ids.default([]),
    skipPlayers: Ids.default([]),
  })
  .strict();

const settingsOf = (s: SeasonRow): SeasonSettings => ({
  name: s.name, gameType: s.gameType, format: s.format, startsOn: s.startsOn, weekday: s.weekday, rounds: s.rounds,
  gamesPerMatch: s.gamesPerMatch, pointsWin: s.pointsWin, pointsTie: s.pointsTie, pointsLoss: s.pointsLoss,
  rosterMin: s.rosterMin, rosterMax: s.rosterMax, playoffTeams: s.playoffTeams, skipDates: s.skipDates,
});

function startable(ctx: LeagueContext, season: SeasonRow) {
  if (ctx.league?.archived) refuse({ code: "refused", message: "This league is archived. Bring it back first." });
  const why = carryFromRefusal(season.status);
  if (why) refuse({ code: "refused", message: why });
}

export const CARRY_ROUTES: LeagueRoute[] = [
  {
    // The picker: last season's teams and players, and the settings the new season gets.
    method: "GET",
    pattern: `${S}/next`,
    access: "operator",
    async run(ctx) {
      const season = await seasonOf(ctx);
      startable(ctx, season);
      const divisions = (await ctx.tx.divisions(season.id)).map((d) => ({ id: d.id, name: d.name, sort: d.sort }));
      return { data: { from: { id: season.id, name: season.name, status: season.status }, settings: { ...settingsOf(season), skipDates: [] }, divisions, teams: await carryTeams(ctx.tx, season.id) } };
    },
  },
  {
    method: "POST",
    pattern: `${S}/next`,
    access: "operator",
    async run(ctx) {
      const body = await ctx.read(NextBody, "Starting the next season needs its name and first night, and may give its league night and the teams and players left out.");
      const last = await seasonOf(ctx);
      startable(ctx, last);
      const name = cleanName(body.name) ?? refuse({ code: "invalid", message: `A season needs a name of 1 to ${LIMITS.nameMax} characters.`, fields: [{ path: "name", message: "name" }] });
      const settings = nextSettings(settingsOf(last), { name, startsOn: body.startsOn, weekday: body.weekday });
      const problems = validateSeasonSettings(settings);
      if (problems.length) refuse({ code: "invalid", message: problems.join(" "), fields: problems.map((m) => ({ path: "season", message: m })) });

      const teams = await carryTeams(ctx.tx, last.id);
      const planned = carryPlan(teams, { teams: body.skipTeams, players: body.skipPlayers });
      if (!planned.ok) refuse({ code: "refused", message: planned.problems.map((p) => p.message).join(" "), fields: planned.problems });

      const seasonId = await ctx.tx.insertSeason(ctx.params.leagueId, settings);
      const divisionFor = new Map<string, string>();
      for (const d of await ctx.tx.divisions(last.id)) divisionFor.set(d.id, (await ctx.tx.insertDivision(seasonId, d.name, d.sort)) as string);

      const made: { id: string; name: string; from: string; players: number }[] = [];
      for (const { team, players } of planned.ok ? planned.plan.teams : []) {
        // A new join code nobody is shown: last season's link stays last season's.
        const joinCodeHash = hashKey(randomBytes(9).toString("base64url") as DirectorKey);
        const copy = await copyTeam(ctx.tx, { fromTeamId: team.id, toSeasonId: seasonId, toDivisionId: divisionFor.get(team.divisionId) as string, joinCodeHash, rosterIds: players.map((p) => p.id) });
        made.push({ id: copy.id, name: team.name, from: team.id, players: copy.players });
      }
      return { status: 201, data: { season: await ctx.tx.lockSeason(ctx.params.leagueId, seasonId), teams: made } };
    },
  },
];
