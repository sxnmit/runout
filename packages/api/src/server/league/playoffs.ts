// Playoff and finish routes (docs/specs/leagues.md, L6, D-B04). The operator
// seeds each division's playoff from final standings once the regular season
// is settled, moves winners on round by round, and finishes the season.

import { leagueNights, playoffSeeds, playoffWinner, standings, statusChangeRefusal, unsettledRefusal, type Result, type StandingsFixture } from "@runout/domain/league";
import type { LeagueTx, SeasonRow } from "@runout/db/league";
import { insertPlayoffFixtures, type PlayoffDraft } from "@runout/db/league/playoffs";
import { fixtures, type FixtureRow } from "@runout/db/league/schedule";
import { refuse } from "../http.ts";
import type { LeagueRoute } from "./handle.ts";
import { seasonOf } from "./setup.ts";

const S = "/api/v1/leagues/:leagueId/seasons/:seasonId";

const refused = (message: string): never => refuse({ code: "refused", message });
const resultOf = (f: FixtureRow): Result | null =>
  f.result ? { homeGames: f.result.homeGames, awayGames: f.result.awayGames, state: f.result.state, enteredAt: Date.parse(f.result.enteredAt) } : null;

/** The night after `date` on the season's league night, past the skipped dates. */
function nightAfter(season: SeasonRow, date: string): string {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return leagueNights(next.toISOString().slice(0, 10), season.weekday, 1, season.skipDates)[0];
}

type Round = { week: number; matches: { id: string; slot: number; home: string; away: string; winner: string | null; playDate: string }[] };

/** Each division's playoff rounds in order, with each match's winner once its result counts. */
function bracket(all: FixtureRow[], divisionId: string, now: number): Round[] {
  const rounds = new Map<number, Round>();
  for (const f of all.filter((x) => x.stage === "playoff" && x.divisionId === divisionId && x.away)) {
    const round = rounds.get(f.week) ?? { week: f.week, matches: [] };
    const away = f.away as { id: string };
    round.matches.push({ id: f.id, slot: f.playoffSlot ?? 0, home: f.home.id, away: away.id, winner: playoffWinner(f.home.id, away.id, resultOf(f), now), playDate: f.playDate });
    rounds.set(f.week, round);
  }
  return [...rounds.values()].sort((a, b) => a.week - b.week).map((r) => ({ ...r, matches: r.matches.sort((a, b) => a.slot - b.slot) }));
}

const champion = (rounds: Round[]) => {
  const last = rounds.at(-1);
  return last && last.matches.length === 1 ? last.matches[0].winner : null;
};

async function view(tx: LeagueTx, season: SeasonRow, now: number) {
  const all = await fixtures(tx, season.id);
  const names = new Map((await tx.teams(season.id)).map((t) => [t.id, t.name]));
  return {
    season,
    divisions: (await tx.divisions(season.id)).map((d) => {
      const rounds = bracket(all, d.id, now);
      const named = (id: string | null) => (id ? { id, name: names.get(id) ?? "" } : null);
      return {
        id: d.id,
        name: d.name,
        rounds: rounds.map((r) => ({ week: r.week, matches: r.matches.map((m) => ({ ...m, home: named(m.home), away: named(m.away), winner: named(m.winner) })) })),
        champion: named(champion(rounds)),
      };
    }),
  };
}

export const PLAYOFF_ROUTES: LeagueRoute[] = [
  {
    method: "POST",
    pattern: `${S}/playoffs`,
    access: "operator",
    async run(ctx) {
      if (ctx.league?.archived) refused("This league is archived.");
      const season = await seasonOf(ctx);
      const change = statusChangeRefusal(season.status, "playoffs");
      if (change) refused(change);
      if (season.playoffTeams === 0) refused("This season has no playoffs. Finish it instead.");
      const all = await fixtures(ctx.tx, season.id, true);
      const regular = all.filter((f) => f.stage === "regular");
      const unsettled = unsettledRefusal(regular.map((f) => ({ status: f.status, bye: f.away === null, result: resultOf(f) })), ctx.now);
      if (unsettled) refused(unsettled);
      const teams = await ctx.tx.teams(season.id);
      const lastDate = regular.reduce((d, f) => (f.playDate > d ? f.playDate : d), season.startsOn);
      const week = Math.max(0, ...regular.map((f) => f.week)) + 1;
      const playDate = nightAfter(season, lastDate);
      const drafts: PlayoffDraft[] = [];
      for (const d of await ctx.tx.divisions(season.id)) {
        const rows = standings(
          teams.filter((t) => t.divisionId === d.id).map((t) => ({ id: t.id, name: t.name, withdrawn: t.withdrawn })),
          regular.filter((f) => f.divisionId === d.id).map((f): StandingsFixture => ({ home: f.home.id, away: f.away?.id ?? null, stage: "regular", result: resultOf(f) })),
          season,
          ctx.now,
        );
        let seeds;
        try {
          seeds = playoffSeeds(rows, season.playoffTeams);
        } catch (e) {
          return refused(`Division ${d.name}: ${(e as Error).message}`);
        }
        for (const s of seeds) drafts.push({ divisionId: d.id, week, playDate, slot: s.slot, home: s.home, away: s.away });
      }
      await insertPlayoffFixtures(ctx.tx, season.id, drafts);
      await ctx.tx.setSeasonStatus(season.id, "playoffs");
      return { data: await view(ctx.tx, (await ctx.tx.lockSeason(season.leagueId, season.id)) as SeasonRow, ctx.now) };
    },
  },
  {
    // Moves every division whose current round is decided on to its next round.
    method: "POST",
    pattern: `${S}/playoffs/next`,
    access: "operator",
    async run(ctx) {
      if (ctx.league?.archived) refused("This league is archived.");
      const season = await seasonOf(ctx);
      if (season.status !== "playoffs") refused("Playoffs haven't started.");
      const all = await fixtures(ctx.tx, season.id, true);
      const drafts: PlayoffDraft[] = [];
      const waiting: string[] = [];
      for (const d of await ctx.tx.divisions(season.id)) {
        const rounds = bracket(all, d.id, ctx.now);
        const current = rounds.at(-1);
        if (!current || current.matches.length <= 1) continue;
        if (current.matches.some((m) => !m.winner)) {
          waiting.push(d.name);
          continue;
        }
        const playDate = nightAfter(season, current.matches.reduce((x, m) => (m.playDate > x ? m.playDate : x), ""));
        for (let i = 0; i < current.matches.length; i += 2) {
          drafts.push({ divisionId: d.id, week: current.week + 1, playDate, slot: i / 2, home: current.matches[i].winner as string, away: current.matches[i + 1].winner as string });
        }
      }
      if (drafts.length === 0) refused(waiting.length ? `Waiting for results in ${waiting.join(", ")}.` : "Every division has its champion. Finish the season.");
      await insertPlayoffFixtures(ctx.tx, season.id, drafts);
      return { data: { waiting, ...(await view(ctx.tx, season, ctx.now)) } };
    },
  },
  {
    method: "GET",
    pattern: `${S}/playoffs`,
    access: "public",
    async run(ctx) {
      const season = (await ctx.tx.seasons(ctx.params.leagueId)).find((s) => s.id === ctx.params.seasonId) ?? refuse({ code: "not-found" });
      return { data: await view(ctx.tx, season, ctx.now) };
    },
  },
  {
    // Finishes the season: every regular match settled, and once playoffs have started every division has its champion.
    // Finishing a running season skips its playoffs (the operator's call).
    method: "POST",
    pattern: `${S}/finish`,
    access: "operator",
    async run(ctx) {
      if (ctx.league?.archived) refused("This league is archived.");
      const season = await seasonOf(ctx);
      const change = statusChangeRefusal(season.status, "done");
      if (change) refused(change);
      const all = await fixtures(ctx.tx, season.id, true);
      const unsettled = unsettledRefusal(all.filter((f) => f.stage === "regular").map((f) => ({ status: f.status, bye: f.away === null, result: resultOf(f) })), ctx.now);
      if (unsettled) refused(unsettled);
      if (season.status === "playoffs") {
        const open = (await ctx.tx.divisions(season.id)).filter((d) => !champion(bracket(all, d.id, ctx.now))).map((d) => d.name);
        if (open.length) refused(`No champion yet in ${open.join(", ")}.`);
      }
      await ctx.tx.setSeasonStatus(season.id, "done");
      return { data: await view(ctx.tx, (await ctx.tx.lockSeason(season.leagueId, season.id)) as SeasonRow, ctx.now) };
    },
  },
];
