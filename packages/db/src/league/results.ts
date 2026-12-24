// Result statements (docs/specs/leagues.md, L5). No rules: the server decides
// with @runout/domain/league and calls these inside one LeagueTx.

import type { LeagueTx } from "./store.ts";

export type Side = "home" | "away" | "operator";
export type GameDetail = { winner: "home" | "away"; homePlayer: string | null; awayPlayer: string | null };

export type LockedFixture = {
  id: string;
  stage: "regular" | "playoff";
  status: "scheduled" | "played" | "postponed" | "forfeit" | "cancelled";
  homeTeamId: string;
  awayTeamId: string | null;
  homeCaptainHash: string;
  awayCaptainHash: string | null;
};

export type StoredResult = { homeGames: number; awayGames: number; games: GameDetail[]; state: "entered" | "confirmed" | "disputed"; enteredBy: Side; rev: number };

/** The fixture, locked, with both captains' code hashes; null when it isn't this season's. */
export async function lockFixture(tx: LeagueTx, seasonId: string, fixtureId: string): Promise<LockedFixture | null> {
  const { rows } = await tx.sql.query<{
    id: string; stage: "regular" | "playoff"; status: LockedFixture["status"]; home_team_id: string; away_team_id: string | null; home_hash: string; away_hash: string | null;
  }>(
    `select f.id, f.stage, f.status, f.home_team_id, f.away_team_id, h.captain_code_hash as home_hash, a.captain_code_hash as away_hash
       from league.fixtures f join league.teams h on h.id = f.home_team_id left join league.teams a on a.id = f.away_team_id
      where f.season_id = $1::uuid and f.id = $2::uuid for update of f`,
    [seasonId, fixtureId],
  );
  const r = rows[0];
  return r
    ? { id: r.id, stage: r.stage, status: r.status, homeTeamId: r.home_team_id, awayTeamId: r.away_team_id, homeCaptainHash: r.home_hash, awayCaptainHash: r.away_hash }
    : null;
}

export async function readResult(tx: LeagueTx, fixtureId: string): Promise<StoredResult | null> {
  const { rows } = await tx.sql.query<{ home_games: number; away_games: number; games: GameDetail[]; state: StoredResult["state"]; entered_by: Side; rev: number }>(
    "select home_games, away_games, games, state, entered_by, rev from league.results where fixture_id = $1::uuid",
    [fixtureId],
  );
  const r = rows[0];
  return r ? { homeGames: Number(r.home_games), awayGames: Number(r.away_games), games: r.games, state: r.state, enteredBy: r.entered_by, rev: Number(r.rev) } : null;
}

/** Writes the result (new or replacing), keeps the change in history, and marks the fixture. `at` is the server's clock in ms. */
export async function writeResult(
  tx: LeagueTx,
  fixtureId: string,
  r: { homeGames: number; awayGames: number; games: GameDetail[]; state: StoredResult["state"]; by: Side; at: number; fixtureStatus: "played" | "forfeit" },
  before: StoredResult | null,
): Promise<void> {
  const confirmedAt = r.state === "confirmed" ? r.at / 1000 : null;
  await tx.sql.query(
    `insert into league.results (fixture_id, home_games, away_games, games, state, entered_by, entered_at, confirmed_at)
     values ($1::uuid, $2::smallint, $3::smallint, $4::jsonb, $5::text, $6::text, to_timestamp($7::float8), to_timestamp($8::float8))
     on conflict (fixture_id) do update set home_games = excluded.home_games, away_games = excluded.away_games, games = excluded.games,
       state = excluded.state, entered_by = excluded.entered_by, entered_at = excluded.entered_at, confirmed_at = excluded.confirmed_at,
       rev = league.results.rev + 1`,
    [fixtureId, r.homeGames, r.awayGames, r.games, r.state, r.by, r.at / 1000, confirmedAt],
  );
  await tx.sql.query("update league.fixtures set status = $2::text where id = $1::uuid", [fixtureId, r.fixtureStatus]);
  await history(tx, fixtureId, before, { homeGames: r.homeGames, awayGames: r.awayGames, games: r.games, state: r.state }, r.by);
}

/** Confirms or disputes a stored result, kept in history. */
export async function setResultState(tx: LeagueTx, fixtureId: string, state: "confirmed" | "disputed", by: Side, at: number, before: StoredResult): Promise<void> {
  await tx.sql.query(
    "update league.results set state = $2::text, confirmed_at = case when $2::text = 'confirmed' then to_timestamp($3::float8) else null end, rev = rev + 1 where fixture_id = $1::uuid",
    [fixtureId, state, at / 1000],
  );
  await history(tx, fixtureId, before, { ...before, state }, by);
}

async function history(tx: LeagueTx, fixtureId: string, before: unknown, after: unknown, by: Side) {
  await tx.sql.query("insert into league.result_history (fixture_id, before, after, by) values ($1::uuid, $2::jsonb, $3::jsonb, $4::text)", [fixtureId, before, after, by]);
}

/** Which of these roster rows belong to `teamId` (left or not). */
export async function rosterOfTeam(tx: LeagueTx, teamId: string, rosterIds: string[]): Promise<Set<string>> {
  if (rosterIds.length === 0) return new Set();
  const { rows } = await tx.sql.query<{ id: string }>("select id from league.roster where team_id = $1::uuid and id in (select jsonb_array_elements_text($2::jsonb)::uuid)", [teamId, JSON.stringify(rosterIds)]);
  return new Set(rows.map((r) => r.id));
}

export async function resultHistory(tx: LeagueTx, fixtureId: string): Promise<{ before: unknown; after: unknown; by: Side; at: string }[]> {
  const { rows } = await tx.sql.query<{ before: unknown; after: unknown; by: Side; at: string }>(
    "select before, after, by, to_char(at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') as at from league.result_history where fixture_id = $1::uuid order by id",
    [fixtureId],
  );
  return rows;
}
