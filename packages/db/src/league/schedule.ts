// Schedule statements (docs/specs/leagues.md, L4). No rules: the server
// decides with @runout/domain/league and calls these inside one LeagueTx.

import type { FixtureDraft } from "@runout/domain/league";
import { DATES_FROM_JSON, type LeagueTx } from "./store.ts";

export type FixtureStatus = "scheduled" | "played" | "postponed" | "forfeit" | "cancelled";

export type FixtureRow = {
  id: string;
  divisionId: string;
  stage: "regular" | "playoff";
  week: number;
  playDate: string;
  home: { id: string; name: string };
  away: { id: string; name: string } | null;
  status: FixtureStatus;
  playoffSlot: number | null;
  /** enteredAt is an ISO time in UTC; enteredBy is the side (or the operator) that last entered it. */
  result: { homeGames: number; awayGames: number; state: "entered" | "confirmed" | "disputed"; enteredAt: string; enteredBy: "home" | "away" | "operator" } | null;
};

/** Writes the regular season's fixtures in one statement. */
export async function insertFixtures(tx: LeagueTx, seasonId: string, drafts: readonly FixtureDraft[]): Promise<number> {
  if (drafts.length === 0) return 0;
  const { count } = await tx.sql.query(
    `insert into league.fixtures (season_id, division_id, week, play_date, home_team_id, away_team_id)
     select $1::uuid, f.division_id, f.week, f.play_date, f.home, f.away
       from jsonb_to_recordset($2::jsonb) as f(division_id uuid, week smallint, play_date date, home uuid, away uuid)`,
    [seasonId, drafts.map((d) => ({ division_id: d.divisionId, week: d.week, play_date: d.playDate, home: d.home, away: d.away }))],
  );
  return count;
}

export async function deleteRegularFixtures(tx: LeagueTx, seasonId: string): Promise<void> {
  await tx.sql.query("delete from league.fixtures where season_id = $1::uuid and stage = 'regular'", [seasonId]);
}

export async function resultCount(tx: LeagueTx, seasonId: string): Promise<number> {
  const { rows } = await tx.sql.query<{ n: number }>(
    "select count(*)::int as n from league.results r join league.fixtures f on f.id = r.fixture_id where f.season_id = $1::uuid",
    [seasonId],
  );
  return Number(rows[0].n);
}

export async function setSeasonDates(tx: LeagueTx, seasonId: string, d: { startsOn: string; weekday: number; skipDates: string[] }): Promise<void> {
  await tx.sql.query(`update league.seasons set starts_on = $2::date, weekday = $3::smallint, skip_dates = ${DATES_FROM_JSON(4)}, rev = rev + 1, updated_at = now()
      where id = $1::uuid`,
    [seasonId, d.startsOn, d.weekday, JSON.stringify(d.skipDates)],
  );
}

/** Every fixture of the season with team names and its result, in week order. */
export async function fixtures(tx: LeagueTx, seasonId: string, lock = false): Promise<FixtureRow[]> {
  const { rows } = await tx.sql.query<{
    id: string; division_id: string; stage: "regular" | "playoff"; week: number; play_date: string; home_id: string; home_name: string;
    away_id: string | null; away_name: string | null; status: FixtureStatus; playoff_slot: number | null;
    home_games: number | null; away_games: number | null; state: "entered" | "confirmed" | "disputed" | null; entered_at: string | null;
    entered_by: "home" | "away" | "operator" | null;
  }>(
    `select f.id, f.division_id, f.stage, f.week, to_char(f.play_date, 'YYYY-MM-DD') as play_date, h.id as home_id, h.name as home_name,
            a.id as away_id, a.name as away_name, f.status, f.playoff_slot,
            r.home_games, r.away_games, r.state, r.entered_by,
            to_char(r.entered_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as entered_at
       from league.fixtures f
       join league.teams h on h.id = f.home_team_id
       left join league.teams a on a.id = f.away_team_id
       left join league.results r on r.fixture_id = f.id
      where f.season_id = $1::uuid
      order by f.stage desc, f.week, f.play_date, f.playoff_slot nulls last, h.name
      ${lock ? "for update of f" : ""}`,
    [seasonId],
  );
  return rows.map((r) => ({
    id: r.id,
    divisionId: r.division_id,
    stage: r.stage,
    week: Number(r.week),
    playDate: r.play_date,
    home: { id: r.home_id, name: r.home_name },
    away: r.away_id ? { id: r.away_id, name: r.away_name as string } : null,
    status: r.status,
    playoffSlot: r.playoff_slot === null ? null : Number(r.playoff_slot),
    result:
      r.home_games === null
        ? null
        : { homeGames: Number(r.home_games), awayGames: Number(r.away_games), state: r.state as "entered", enteredAt: r.entered_at as string, enteredBy: r.entered_by as "home" },
  }));
}

/** Moves or marks one fixture. */
export async function updateFixture(tx: LeagueTx, fixtureId: string, patch: { playDate?: string; status?: FixtureStatus }): Promise<void> {
  if (patch.playDate !== undefined) await tx.sql.query("update league.fixtures set play_date = $2::date where id = $1::uuid", [fixtureId, patch.playDate]);
  if (patch.status !== undefined) await tx.sql.query("update league.fixtures set status = $2::text where id = $1::uuid", [fixtureId, patch.status]);
}
