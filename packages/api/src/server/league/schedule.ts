// Schedule routes (docs/specs/leagues.md, L4): start a season (teams lock and
// the round robin is written), make the schedule again before any result,
// read it, postpone or move a whole night or one match.

import { z } from "zod";
import { LIMITS, buildSchedule, isDate, regenerateRefusal, startRefusals, statusChangeRefusal } from "@runout/domain/league";
import type { LeagueTx, SeasonRow } from "@runout/db/league";
import { deleteRegularFixtures, fixtures, insertFixtures, resultCount, setSeasonDates, updateFixture } from "@runout/db/league/schedule";
import { refuse } from "../http.ts";
import type { LeagueRoute } from "./handle.ts";
import { seasonOf } from "./setup.ts";

const S = "/api/v1/leagues/:leagueId/seasons/:seasonId";

const Day = z.string().max(10).refine(isDate, "a real date like 2027-01-12");
const Regenerate = z.object({ startsOn: Day.optional(), weekday: z.number().int().min(0).max(6).optional(), skipDates: z.array(Day).max(LIMITS.skipDatesMax).optional() }).strict();
const Night = z.object({ date: Day, to: Day.optional() }).strict();
const FixturePatch = z
  .object({ playDate: Day.optional(), status: z.enum(["scheduled", "postponed", "cancelled"]).optional() })
  .strict()
  .refine((p) => Object.keys(p).length > 0);

const refused = (message: string): never => refuse({ code: "refused", message });

function notArchived(archived: boolean | undefined) {
  if (archived) refused("This league is archived.");
}

/** Writes the regular season from the teams that haven't withdrawn. */
async function writeSchedule(tx: LeagueTx, season: SeasonRow, s: Pick<SeasonRow, "startsOn" | "weekday" | "rounds" | "skipDates">) {
  const teams = (await tx.teams(season.id)).filter((t) => !t.withdrawn);
  const divisions = (await tx.divisions(season.id)).map((d) => ({ id: d.id, teamIds: teams.filter((t) => t.divisionId === d.id).map((t) => t.id).sort() }));
  return insertFixtures(tx, season.id, buildSchedule(divisions, s));
}

async function view(tx: LeagueTx, season: SeasonRow) {
  return { season, divisions: await tx.divisions(season.id), fixtures: await fixtures(tx, season.id) };
}

export const SCHEDULE_ROUTES: LeagueRoute[] = [
  {
    method: "POST",
    pattern: `${S}/start`,
    access: "operator",
    async run(ctx) {
      notArchived(ctx.league?.archived);
      const season = await seasonOf(ctx);
      const teams = await ctx.tx.teams(season.id);
      const divisions = (await ctx.tx.divisions(season.id)).map((d) => ({ name: d.name, teams: teams.filter((t) => t.divisionId === d.id) }));
      const why = startRefusals({ status: season.status, rosterMin: season.rosterMin, divisions });
      if (why.length) refused(why.join(" "));
      const change = statusChangeRefusal(season.status, "running");
      if (change) refused(change);
      await writeSchedule(ctx.tx, season, season);
      await ctx.tx.setSeasonStatus(season.id, "running");
      return { data: await view(ctx.tx, (await ctx.tx.lockSeason(season.leagueId, season.id)) as SeasonRow) };
    },
  },
  {
    method: "POST",
    pattern: `${S}/schedule`,
    access: "operator",
    async run(ctx) {
      notArchived(ctx.league?.archived);
      const body = await ctx.read(Regenerate, "Making the schedule again may give a new start date, league night or skipped nights, nothing else.");
      const season = await seasonOf(ctx);
      const why = regenerateRefusal(season.status, await resultCount(ctx.tx, season.id));
      if (why) refused(why);
      const dates = { startsOn: body.startsOn ?? season.startsOn, weekday: body.weekday ?? season.weekday, skipDates: [...new Set(body.skipDates ?? season.skipDates)].sort() };
      await setSeasonDates(ctx.tx, season.id, dates);
      await deleteRegularFixtures(ctx.tx, season.id);
      await writeSchedule(ctx.tx, season, { ...season, ...dates });
      return { data: await view(ctx.tx, (await ctx.tx.lockSeason(season.leagueId, season.id)) as SeasonRow) };
    },
  },
  {
    method: "GET",
    pattern: `${S}/schedule`,
    access: "public",
    async run(ctx) {
      const season = (await ctx.tx.seasons(ctx.params.leagueId)).find((s) => s.id === ctx.params.seasonId) ?? refuse({ code: "not-found" });
      return { data: await view(ctx.tx, season) };
    },
  },
  {
    // Postpone a whole league night; with `to`, move it to that date.
    method: "POST",
    pattern: `${S}/nights`,
    access: "operator",
    async run(ctx) {
      notArchived(ctx.league?.archived);
      const { date, to } = await ctx.read(Night, "A night change gives the night's date, and the new date to move it to if there is one.");
      const season = await seasonOf(ctx);
      if (season.status !== "running" && season.status !== "playoffs") refused("Only a season in play has nights to move.");
      const night = (await fixtures(ctx.tx, season.id, true)).filter((f) => f.playDate === date && (f.status === "scheduled" || f.status === "postponed") && !f.result);
      if (night.length === 0) refused("There's no match left to play that night.");
      for (const f of night) await updateFixture(ctx.tx, f.id, to ? { playDate: to, status: "scheduled" } : { status: "postponed" });
      return { data: { moved: night.length, ...(await view(ctx.tx, season)) } };
    },
  },
  {
    method: "PATCH",
    pattern: `${S}/fixtures/:fixtureId`,
    access: "operator",
    async run(ctx) {
      notArchived(ctx.league?.archived);
      const patch = await ctx.read(FixturePatch, "A match change gives a new date or a status of scheduled, postponed or cancelled.");
      const season = await seasonOf(ctx);
      const f = (await fixtures(ctx.tx, season.id, true)).find((x) => x.id === ctx.params.fixtureId) ?? refuse({ code: "not-found" });
      if (f.result || f.status === "played" || f.status === "forfeit") refused("This match has a result. Correct the result instead.");
      if (f.away === null) refused("A bye has nothing to move.");
      await updateFixture(ctx.tx, f.id, patch);
      return { data: await view(ctx.tx, season) };
    },
  },
];
