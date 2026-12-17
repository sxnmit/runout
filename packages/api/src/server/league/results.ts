// Result and standings routes (docs/specs/leagues.md, L5, D-B06). Either
// captain enters a result for their own match; the other captain confirms or
// disputes it; the operator enters, confirms, corrects or records a forfeit
// at any time. Every change is kept in league.result_history. Standings are
// public and count a result once confirmed, or 48 hours after entry with no
// dispute.

import { z } from "zod";
import { LIMITS, resultCounts, resultRefusal, standings, type StandingsFixture } from "@runout/domain/league";
import type { SeasonRow } from "@runout/db/league";
import { fixtures } from "@runout/db/league/schedule";
import { lockFixture, readResult, resultHistory, rosterOfTeam, setResultState, writeResult, type GameDetail, type LockedFixture, type Side } from "@runout/db/league/results";
import { refuse } from "../http.ts";
import type { LeagueContext, LeagueRoute } from "./handle.ts";
import { WrongCode } from "./wrong-code.ts";

const S = "/api/v1/leagues/:leagueId/seasons/:seasonId";
const F = `${S}/fixtures/:fixtureId`;

const Game = z.object({ winner: z.enum(["home", "away"]), homePlayer: z.string().uuid().nullable().optional(), awayPlayer: z.string().uuid().nullable().optional() }).strict();
const ResultBody = z
  .object({ homeGames: z.number().int(), awayGames: z.number().int(), games: z.array(Game).max(LIMITS.gamesPerMatchMax).optional(), rev: z.number().int().optional() })
  .strict();
const ForfeitBody = z.object({ winner: z.enum(["home", "away"]) }).strict();

const refused = (message: string): never => refuse({ code: "refused", message });
const notFound = (): never => refuse({ code: "not-found" });

/** Locks league, season and fixture, and says whose code was sent. */
async function fixtureFor(ctx: LeagueContext): Promise<{ season: SeasonRow; fixture: LockedFixture; who: Side; archived: boolean }> {
  const league = (await ctx.tx.lockLeague(ctx.params.leagueId)) ?? notFound();
  const season = (await ctx.tx.lockSeason(league.id, ctx.params.seasonId)) ?? notFound();
  const fixture = (await lockFixture(ctx.tx, season.id, ctx.params.fixtureId)) ?? notFound();
  const who: Side | null =
    league.keyHash && ctx.keyHash === league.keyHash
      ? "operator"
      : ctx.keyHash === fixture.homeCaptainHash
        ? "home"
        : fixture.awayCaptainHash && ctx.keyHash === fixture.awayCaptainHash
          ? "away"
          : null;
  if (!who) throw new WrongCode(`fixture:${fixture.id}`);
  if (league.archived) refused("This league is archived.");
  return { season, fixture, who, archived: league.archived };
}

function inPlay(season: SeasonRow, fixture: LockedFixture) {
  if (fixture.awayTeamId === null) refused("A bye has no result.");
  const live = fixture.stage === "regular" ? season.status === "running" || season.status === "playoffs" : season.status === "playoffs";
  if (!live) refused(season.status === "done" ? "This season is finished. Only the operator can correct a result." : "This season isn't in play.");
  if (fixture.status === "cancelled") refused("This match was cancelled.");
}

async function checkGames(ctx: LeagueContext, f: LockedFixture, body: z.infer<typeof ResultBody>, gamesPerMatch: number): Promise<GameDetail[]> {
  const games = (body.games ?? []).map((g) => ({ winner: g.winner, homePlayer: g.homePlayer ?? null, awayPlayer: g.awayPlayer ?? null }));
  if (games.length === 0) return games;
  if (games.length !== gamesPerMatch) refused(`List all ${gamesPerMatch} games, or none.`);
  const home = games.filter((g) => g.winner === "home").length;
  if (home !== body.homeGames || games.length - home !== body.awayGames) refused("The games listed don't match the score.");
  const ids = (side: "homePlayer" | "awayPlayer") => [...new Set(games.map((g) => g[side]).filter((x): x is string => x !== null))];
  const ok = async (team: string, side: "homePlayer" | "awayPlayer") => {
    const want = ids(side);
    if ((await rosterOfTeam(ctx.tx, team, want)).size !== want.length) refused("A game lists a player who isn't on that team.");
  };
  await ok(f.homeTeamId, "homePlayer");
  await ok(f.awayTeamId as string, "awayPlayer");
  return games;
}

async function show(ctx: LeagueContext, fixtureId: string) {
  return { result: await readResult(ctx.tx, fixtureId), history: await resultHistory(ctx.tx, fixtureId) };
}

export const RESULT_ROUTES: LeagueRoute[] = [
  {
    method: "POST",
    pattern: `${F}/result`,
    access: "code",
    async run(ctx) {
      const body = await ctx.read(ResultBody, "A result gives each side's games won, and may list every game.");
      const { season, fixture, who } = await fixtureFor(ctx);
      if (who !== "operator") inPlay(season, fixture);
      else if (fixture.awayTeamId === null) refused("A bye has no result.");
      const why = resultRefusal(body.homeGames, body.awayGames, season.gamesPerMatch, fixture.stage);
      if (why) refused(why);
      const before = await readResult(ctx.tx, fixture.id);
      if (who !== "operator" && before) {
        if (before.state !== "disputed") refused(before.enteredBy === who ? "You've entered this result. Ask the operator to correct it." : "The other captain entered this result. Confirm it or dispute it.");
        if (body.rev !== before.rev) refuse({ code: "stale", message: "The result changed since you looked. Check it and enter it again.", rev: before.rev });
      }
      const games = await checkGames(ctx, fixture, body, season.gamesPerMatch);
      await writeResult(ctx.tx, fixture.id, { homeGames: body.homeGames, awayGames: body.awayGames, games, state: who === "operator" ? "confirmed" : "entered", by: who, at: ctx.now, fixtureStatus: "played" }, before);
      return { status: before ? 200 : 201, data: await show(ctx, fixture.id) };
    },
  },
  {
    method: "POST",
    pattern: `${F}/result/confirm`,
    access: "code",
    async run(ctx) {
      const { season, fixture, who } = await fixtureFor(ctx);
      if (who !== "operator") inPlay(season, fixture);
      const before = (await readResult(ctx.tx, fixture.id)) ?? refused("No result has been entered yet.");
      if (before.state === "confirmed") return { data: await show(ctx, fixture.id) };
      if (who !== "operator" && before.enteredBy === who) refused("The other captain or the operator confirms a result you entered.");
      await setResultState(ctx.tx, fixture.id, "confirmed", who, ctx.now, before);
      return { data: await show(ctx, fixture.id) };
    },
  },
  {
    method: "POST",
    pattern: `${F}/result/dispute`,
    access: "code",
    async run(ctx) {
      const { season, fixture, who } = await fixtureFor(ctx);
      if (who === "operator") refused("The operator corrects a result instead of disputing it.");
      inPlay(season, fixture);
      const before = (await readResult(ctx.tx, fixture.id)) ?? refused("No result has been entered yet.");
      if (before.enteredBy === who) refused("You entered this result. Ask the operator to correct it.");
      if (before.state === "confirmed") refused("This result is confirmed. Ask the operator to correct it.");
      await setResultState(ctx.tx, fixture.id, "disputed", who, ctx.now, before);
      return { data: await show(ctx, fixture.id) };
    },
  },
  {
    method: "POST",
    pattern: `${F}/forfeit`,
    access: "code",
    async run(ctx) {
      const { winner } = await ctx.read(ForfeitBody, "A forfeit names the side that wins it.");
      const { season, fixture, who } = await fixtureFor(ctx);
      if (who !== "operator") throw new WrongCode(`fixture:${fixture.id}`);
      if (fixture.awayTeamId === null) refused("A bye has no result.");
      const before = await readResult(ctx.tx, fixture.id);
      const n = season.gamesPerMatch;
      await writeResult(
        ctx.tx,
        fixture.id,
        { homeGames: winner === "home" ? n : 0, awayGames: winner === "away" ? n : 0, games: [], state: "confirmed", by: "operator", at: ctx.now, fixtureStatus: "forfeit" },
        before,
      );
      return { data: await show(ctx, fixture.id) };
    },
  },
  {
    method: "GET",
    pattern: `${S}/standings`,
    access: "public",
    async run(ctx) {
      const season = (await ctx.tx.seasons(ctx.params.leagueId)).find((s) => s.id === ctx.params.seasonId) ?? notFound();
      const [divisions, teams, all] = [await ctx.tx.divisions(season.id), await ctx.tx.teams(season.id), await fixtures(ctx.tx, season.id)];
      const asStandings = (f: (typeof all)[number]): StandingsFixture => ({
        home: f.home.id,
        away: f.away?.id ?? null,
        stage: f.stage,
        result: f.result ? { homeGames: f.result.homeGames, awayGames: f.result.awayGames, state: f.result.state, enteredAt: Date.parse(f.result.enteredAt) } : null,
      });
      return {
        data: {
          season,
          divisions: divisions.map((d) => ({
            id: d.id,
            name: d.name,
            rows: standings(
              teams.filter((t) => t.divisionId === d.id).map((t) => ({ id: t.id, name: t.name, withdrawn: t.withdrawn })),
              all.filter((f) => f.divisionId === d.id).map(asStandings),
              season,
              ctx.now,
            ),
          })),
          // Entered results that don't count yet (waiting for the other captain, or disputed).
          pending: all.filter((f) => f.result && !resultCounts(asStandings(f).result as NonNullable<StandingsFixture["result"]>, ctx.now)).map((f) => f.id),
        },
      };
    },
  },
];
