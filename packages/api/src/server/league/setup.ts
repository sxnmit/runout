// League setup routes (L2): a league, its seasons and divisions. The operator
// key comes back once, when the league is made; the database keeps its hash.

import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  DEFAULT_SETTINGS,
  FORMATS,
  GAME_TYPES,
  LIMITS,
  cleanName,
  deleteDivisionRefusal,
  deleteLeagueRefusal,
  deleteSeasonRefusal,
  settingsEditRefusal,
  statusChangeRefusal,
  validateSeasonSettings,
  type SeasonSettings,
  type SeasonStatus,
} from "@runout/domain/league";
import type { DirectorKey } from "@runout/domain/access";
import type { LeagueTx, SeasonRow } from "@runout/db/league";
import { refuse } from "../http.ts";
import { hashKey } from "../save-event.ts";
import type { LeagueContext, LeagueRoute } from "./handle.ts";

const Name = z.string().max(200);
const LeagueBody = z.object({ name: Name }).strict();
const LeaguePatch = z.object({ name: Name.optional(), archived: z.boolean().optional() }).strict().refine((p) => Object.keys(p).length > 0);

const SettingsShape = {
  name: Name,
  gameType: z.enum(GAME_TYPES),
  format: z.enum(FORMATS),
  startsOn: z.string().max(10),
  weekday: z.number().int(),
  rounds: z.number().int(),
  gamesPerMatch: z.number().int(),
  pointsWin: z.number().int(),
  pointsTie: z.number().int(),
  pointsLoss: z.number().int(),
  rosterMin: z.number().int(),
  rosterMax: z.number().int(),
  playoffTeams: z.number().int(),
  skipDates: z.array(z.string().max(10)).max(LIMITS.skipDatesMax),
};
const SeasonBody = z
  .object(SettingsShape)
  .partial()
  .required({ name: true, startsOn: true, weekday: true })
  .strict();
const SeasonPatch = z.object(SettingsShape).partial().strict().refine((p) => Object.keys(p).length > 0);
/** running, playoffs and done are set by starting the season (L4), seeding playoffs and finishing it (L6), never here. */
const StatusBody = z.object({ status: z.enum(["draft", "open", "cancelled"]) }).strict();
const DivisionBody = z.object({ name: Name, sort: z.number().int().min(0).max(999).optional() }).strict();
const DivisionPatch = z.object({ name: Name.optional(), sort: z.number().int().min(0).max(999).optional() }).strict().refine((p) => Object.keys(p).length > 0);

const L = "/api/v1/leagues";
const S = `${L}/:leagueId/seasons/:seasonId`;

function name(raw: string, what: string): string {
  return cleanName(raw) ?? refuse({ code: "invalid", message: `${what} needs a name of 1 to ${LIMITS.nameMax} characters.`, fields: [{ path: "name", message: "name" }] });
}

function checkSettings(s: SeasonSettings): SeasonSettings {
  const problems = validateSeasonSettings(s);
  if (problems.length) refuse({ code: "invalid", message: problems.join(" "), fields: problems.map((m) => ({ path: "season", message: m })) });
  return { ...s, name: cleanName(s.name) as string, skipDates: [...new Set(s.skipDates)].sort() };
}

const settingsOf = (s: SeasonRow): SeasonSettings => ({
  name: s.name, gameType: s.gameType, format: s.format, startsOn: s.startsOn, weekday: s.weekday, rounds: s.rounds,
  gamesPerMatch: s.gamesPerMatch, pointsWin: s.pointsWin, pointsTie: s.pointsTie, pointsLoss: s.pointsLoss,
  rosterMin: s.rosterMin, rosterMax: s.rosterMax, playoffTeams: s.playoffTeams, skipDates: s.skipDates,
});

const notFound = (): never => refuse({ code: "not-found" });

/** An archived league takes only un-archiving and deletion. */
function writable(ctx: LeagueContext) {
  if (ctx.league?.archived) refuse({ code: "refused", message: "This league is archived. Bring it back first." });
}

/** The season, locked, when it belongs to this league. */
export async function seasonOf(ctx: LeagueContext): Promise<SeasonRow> {
  return (await ctx.tx.lockSeason(ctx.params.leagueId, ctx.params.seasonId)) ?? notFound();
}

async function divisionOf(tx: LeagueTx, seasonId: string, divisionId: string) {
  return (await tx.divisions(seasonId)).find((d) => d.id === divisionId) ?? notFound();
}

export const SETUP_ROUTES: LeagueRoute[] = [
  {
    method: "POST",
    pattern: L,
    access: "create",
    async run(ctx) {
      const body = await ctx.read(LeagueBody, "A new league needs a name, nothing else.");
      const key = randomUUID() as DirectorKey;
      const id = await ctx.tx.createLeague(name(body.name, "A league"), hashKey(key));
      return { status: 201, data: { league: await ctx.tx.publicLeague(id), operatorKey: key } };
    },
  },
  {
    method: "GET",
    pattern: `${L}/:leagueId`,
    access: "public",
    async run(ctx) {
      return { data: { league: (await ctx.tx.publicLeague(ctx.params.leagueId)) ?? notFound() } };
    },
  },
  {
    method: "PATCH",
    pattern: `${L}/:leagueId`,
    access: "operator",
    async run(ctx) {
      const patch = await ctx.read(LeaguePatch, "A league change names its name or whether it is archived, nothing else.");
      if (patch.name !== undefined) writable(ctx);
      await ctx.tx.updateLeague(ctx.params.leagueId, { name: patch.name === undefined ? undefined : name(patch.name, "A league"), archived: patch.archived });
      return { data: { league: await ctx.tx.publicLeague(ctx.params.leagueId) } };
    },
  },
  {
    method: "DELETE",
    pattern: `${L}/:leagueId`,
    access: "operator",
    async run(ctx) {
      const why = deleteLeagueRefusal((await ctx.tx.seasons(ctx.params.leagueId)).map((s) => s.status));
      if (why) refuse({ code: "refused", message: why });
      await ctx.tx.deleteLeague(ctx.params.leagueId);
      return { data: { deleted: true } };
    },
  },
  {
    method: "POST",
    pattern: `${L}/:leagueId/seasons`,
    access: "operator",
    async run(ctx) {
      writable(ctx);
      const body = await ctx.read(SeasonBody, "A new season needs a name, a start date and a league night; the other settings are optional.");
      const settings = checkSettings({ ...DEFAULT_SETTINGS, ...body } as SeasonSettings);
      const id = await ctx.tx.insertSeason(ctx.params.leagueId, settings);
      return { status: 201, data: { season: await ctx.tx.lockSeason(ctx.params.leagueId, id) } };
    },
  },
  {
    method: "PATCH",
    pattern: S,
    access: "operator",
    async run(ctx) {
      writable(ctx);
      const patch = await ctx.read(SeasonPatch, "A season change names at least one of its settings, nothing else.");
      const season = await seasonOf(ctx);
      const why = settingsEditRefusal(season.status);
      if (why) refuse({ code: "refused", message: why });
      await ctx.tx.updateSeasonSettings(season.id, checkSettings({ ...settingsOf(season), ...patch } as SeasonSettings));
      return { data: { season: await ctx.tx.lockSeason(ctx.params.leagueId, season.id) } };
    },
  },
  {
    method: "POST",
    pattern: `${S}/status`,
    access: "operator",
    async run(ctx) {
      writable(ctx);
      const { status } = await ctx.read(StatusBody, "A status change is to draft, open or cancelled.");
      const season = await seasonOf(ctx);
      const why = statusChangeRefusal(season.status, status as SeasonStatus);
      if (why) refuse({ code: "refused", message: why });
      await ctx.tx.setSeasonStatus(season.id, status);
      return { data: { season: await ctx.tx.lockSeason(ctx.params.leagueId, season.id) } };
    },
  },
  {
    method: "DELETE",
    pattern: S,
    access: "operator",
    async run(ctx) {
      const season = await seasonOf(ctx);
      const why = deleteSeasonRefusal(season.status);
      if (why) refuse({ code: "refused", message: why });
      await ctx.tx.deleteSeason(season.id);
      return { data: { deleted: true } };
    },
  },
  {
    method: "POST",
    pattern: `${S}/divisions`,
    access: "operator",
    async run(ctx) {
      writable(ctx);
      const body = await ctx.read(DivisionBody, "A new division needs a name, and may give its place in the list.");
      const season = await seasonOf(ctx);
      if (season.status !== "draft" && season.status !== "open") refuse({ code: "refused", message: "Divisions are locked once the season has started." });
      const id = await ctx.tx.insertDivision(season.id, name(body.name, "A division"), body.sort ?? 0);
      if (!id) refuse({ code: "refused", message: "This season already has a division with that name.", fields: [{ path: "name", message: "taken" }] });
      return { status: 201, data: { division: await divisionOf(ctx.tx, season.id, id as string) } };
    },
  },
  {
    method: "PATCH",
    pattern: `${S}/divisions/:divisionId`,
    access: "operator",
    async run(ctx) {
      writable(ctx);
      const patch = await ctx.read(DivisionPatch, "A division change names its name or its place, nothing else.");
      const season = await seasonOf(ctx);
      await divisionOf(ctx.tx, season.id, ctx.params.divisionId);
      const ok = await ctx.tx.updateDivision(ctx.params.divisionId, { name: patch.name === undefined ? undefined : name(patch.name, "A division"), sort: patch.sort });
      if (!ok) refuse({ code: "refused", message: "This season already has a division with that name.", fields: [{ path: "name", message: "taken" }] });
      return { data: { division: await divisionOf(ctx.tx, season.id, ctx.params.divisionId) } };
    },
  },
  {
    method: "DELETE",
    pattern: `${S}/divisions/:divisionId`,
    access: "operator",
    async run(ctx) {
      writable(ctx);
      const season = await seasonOf(ctx);
      const division = await divisionOf(ctx.tx, season.id, ctx.params.divisionId);
      const why = deleteDivisionRefusal(season.status, division.teams);
      if (why) refuse({ code: "refused", message: why });
      await ctx.tx.deleteDivision(division.id);
      return { data: { deleted: true } };
    },
  },
];
