// The database side of the league routes (docs/specs/leagues.md, L2): plain
// SQL over a Connection, no rules. The rules are in @runout/domain/league;
// the server decides, this file reads, locks and writes.
//
// Later tickets add their statements in their own files next to this one
// (teams.ts, schedule.ts, results.ts, playoffs.ts) over the same LeagueTx.

import type { Connection, Sql } from "../store.ts";
import type { GameType, SeasonFormat, SeasonSettings, SeasonStatus } from "@runout/domain/league";

export type LeagueRow = { id: string; name: string; archived: boolean; createdAt: string };
export type LockedLeague = LeagueRow & { keyHash: string | null };
export type SeasonRow = SeasonSettings & { id: string; leagueId: string; status: SeasonStatus; rev: number };
export type DivisionRow = { id: string; seasonId: string; name: string; sort: number; teams: number };
export type PublicTeam = { id: string; seasonId: string; divisionId: string; name: string; withdrawn: boolean; players: number };

/** What anyone may read about a league: no key, no code, no contact field. */
export type PublicLeague = LeagueRow & { seasons: (SeasonRow & { divisions: DivisionRow[]; teams: PublicTeam[] })[] };

const SEASON_COLUMNS = `id, league_id, name, game_type, format, status, to_char(starts_on, 'YYYY-MM-DD') as starts_on, weekday, rounds,
  games_per_match, points_win, points_tie, points_loss, roster_min, roster_max, playoff_teams,
  array(select to_char(d, 'YYYY-MM-DD') from unnest(skip_dates) d order by d) as skip_dates, rev`;

type SeasonDb = {
  id: string; league_id: string; name: string; game_type: GameType; format: SeasonFormat; status: SeasonStatus; starts_on: string;
  weekday: number; rounds: number; games_per_match: number; points_win: number; points_tie: number; points_loss: number;
  roster_min: number; roster_max: number; playoff_teams: number; skip_dates: string[]; rev: number;
};

const season = (r: SeasonDb): SeasonRow => ({
  id: r.id,
  leagueId: r.league_id,
  name: r.name,
  gameType: r.game_type,
  format: r.format,
  status: r.status,
  startsOn: r.starts_on,
  weekday: Number(r.weekday),
  rounds: Number(r.rounds),
  gamesPerMatch: Number(r.games_per_match),
  pointsWin: Number(r.points_win),
  pointsTie: Number(r.points_tie),
  pointsLoss: Number(r.points_loss),
  rosterMin: Number(r.roster_min),
  rosterMax: Number(r.roster_max),
  playoffTeams: Number(r.playoff_teams),
  skipDates: r.skip_dates ?? [],
  rev: Number(r.rev),
});

const settingsParams = (s: SeasonSettings) => [
  s.name, s.gameType, s.format, s.startsOn, s.weekday, s.rounds, s.gamesPerMatch,
  s.pointsWin, s.pointsTie, s.pointsLoss, s.rosterMin, s.rosterMax, s.playoffTeams, JSON.stringify(s.skipDates),
];

/**
 * A date[] built from parameter $n, a JSON list of 'YYYY-MM-DD' strings. The
 * server's connection sends every parameter as text (server.ts, asText), so
 * each one is cast in SQL and a list goes as JSON, never as a Postgres array.
 */
export const DATES_FROM_JSON = (n: number) => `array(select jsonb_array_elements_text($${n}::jsonb)::date)`;

/** The statements one league transaction may run. */
export class LeagueTx {
  readonly sql: Sql;
  constructor(sql: Sql) {
    this.sql = sql;
  }

  async createLeague(name: string, keyHash: string): Promise<string> {
    const { rows } = await this.sql.query<{ id: string }>("insert into league.leagues (name) values ($1::text) returning id", [name]);
    await this.sql.query("insert into league.operator_keys (league_id, key_hash) values ($1::uuid, $2::text)", [rows[0].id, keyHash]);
    return rows[0].id;
  }

  /** The league row locked for this transaction, with its key hash; null when there is no such league. */
  async lockLeague(id: string): Promise<LockedLeague | null> {
    const { rows } = await this.sql.query<{ id: string; name: string; archived: boolean; created_at: string; key_hash: string | null }>(
      `select l.id, l.name, l.archived_at is not null as archived, l.created_at::text as created_at, k.key_hash
         from league.leagues l left join league.operator_keys k on k.league_id = l.id
        where l.id = $1::uuid for update of l`,
      [id],
    );
    const r = rows[0];
    return r ? { id: r.id, name: r.name, archived: r.archived, createdAt: r.created_at, keyHash: r.key_hash } : null;
  }

  async updateLeague(id: string, patch: { name?: string; archived?: boolean }): Promise<void> {
    if (patch.name !== undefined) await this.sql.query("update league.leagues set name = $2::text where id = $1::uuid", [id, patch.name]);
    if (patch.archived !== undefined) {
      await this.sql.query("update league.leagues set archived_at = case when $2::boolean then coalesce(archived_at, now()) else null end where id = $1::uuid", [id, patch.archived]);
    }
  }

  async deleteLeague(id: string): Promise<void> {
    await this.sql.query("delete from league.leagues where id = $1::uuid", [id]);
  }

  async seasons(leagueId: string): Promise<SeasonRow[]> {
    const { rows } = await this.sql.query<SeasonDb>(`select ${SEASON_COLUMNS} from league.seasons where league_id = $1::uuid order by starts_on, created_at`, [leagueId]);
    return rows.map(season);
  }

  /** One season of this league, locked; null when it isn't this league's. */
  async lockSeason(leagueId: string, seasonId: string): Promise<SeasonRow | null> {
    const { rows } = await this.sql.query<SeasonDb>(`select ${SEASON_COLUMNS} from league.seasons where league_id = $1::uuid and id = $2::uuid for update`, [leagueId, seasonId]);
    return rows[0] ? season(rows[0]) : null;
  }

  async insertSeason(leagueId: string, s: SeasonSettings): Promise<string> {
    const { rows } = await this.sql.query<{ id: string }>(
      `insert into league.seasons (league_id, name, game_type, format, starts_on, weekday, rounds, games_per_match,
         points_win, points_tie, points_loss, roster_min, roster_max, playoff_teams, skip_dates)
       values ($1::uuid, $2::text, $3::text, $4::text, $5::date, $6::smallint, $7::smallint, $8::smallint, $9::smallint, $10::smallint,
         $11::smallint, $12::smallint, $13::smallint, $14::smallint, ${DATES_FROM_JSON(15)}) returning id`,
      [leagueId, ...settingsParams(s)],
    );
    return rows[0].id;
  }

  async updateSeasonSettings(seasonId: string, s: SeasonSettings): Promise<number> {
    const { rows } = await this.sql.query<{ rev: number }>(
      `update league.seasons set name = $2::text, game_type = $3::text, format = $4::text, starts_on = $5::date, weekday = $6::smallint,
         rounds = $7::smallint, games_per_match = $8::smallint, points_win = $9::smallint, points_tie = $10::smallint,
         points_loss = $11::smallint, roster_min = $12::smallint, roster_max = $13::smallint, playoff_teams = $14::smallint,
         skip_dates = ${DATES_FROM_JSON(15)}, rev = rev + 1, updated_at = now()
       where id = $1::uuid returning rev`,
      [seasonId, ...settingsParams(s)],
    );
    return Number(rows[0].rev);
  }

  async setSeasonStatus(seasonId: string, status: SeasonStatus): Promise<number> {
    const { rows } = await this.sql.query<{ rev: number }>("update league.seasons set status = $2::text, rev = rev + 1, updated_at = now() where id = $1::uuid returning rev", [seasonId, status]);
    return Number(rows[0].rev);
  }

  async deleteSeason(seasonId: string): Promise<void> {
    await this.sql.query("delete from league.seasons where id = $1::uuid", [seasonId]);
  }

  async divisions(seasonId: string): Promise<DivisionRow[]> {
    const { rows } = await this.sql.query<{ id: string; season_id: string; name: string; sort: number; teams: number }>(
      `select d.id, d.season_id, d.name, d.sort, (select count(*)::int from league.teams t where t.division_id = d.id) as teams
         from league.divisions d where d.season_id = $1::uuid order by d.sort, d.name`,
      [seasonId],
    );
    return rows.map((r) => ({ id: r.id, seasonId: r.season_id, name: r.name, sort: Number(r.sort), teams: Number(r.teams) }));
  }

  /** Null when the name is taken in this season. */
  async insertDivision(seasonId: string, name: string, sort: number): Promise<string | null> {
    const { rows } = await this.sql.query<{ id: string }>(
      "insert into league.divisions (season_id, name, sort) values ($1::uuid, $2::text, $3::smallint) on conflict (season_id, name) do nothing returning id",
      [seasonId, name, sort],
    );
    return rows[0]?.id ?? null;
  }

  /** False when the name is taken in this season. */
  async updateDivision(divisionId: string, patch: { name?: string; sort?: number }): Promise<boolean> {
    if (patch.name !== undefined) {
      const { rows } = await this.sql.query<{ taken: boolean }>(
        "select exists (select 1 from league.divisions o join league.divisions d on d.season_id = o.season_id where d.id = $1::uuid and o.id <> $1::uuid and o.name = $2::text) as taken",
        [divisionId, patch.name],
      );
      if (rows[0].taken) return false;
      await this.sql.query("update league.divisions set name = $2::text where id = $1::uuid", [divisionId, patch.name]);
    }
    if (patch.sort !== undefined) await this.sql.query("update league.divisions set sort = $2::smallint where id = $1::uuid", [divisionId, patch.sort]);
    return true;
  }

  async deleteDivision(divisionId: string): Promise<void> {
    await this.sql.query("delete from league.divisions where id = $1::uuid", [divisionId]);
  }

  async teams(seasonId: string): Promise<PublicTeam[]> {
    const { rows } = await this.sql.query<{ id: string; season_id: string; division_id: string; name: string; withdrawn: boolean; players: number }>(
      `select t.id, t.season_id, t.division_id, t.name, t.withdrawn_at is not null as withdrawn,
              (select count(*)::int from league.roster r where r.team_id = t.id and r.left_at is null) as players
         from league.teams t where t.season_id = $1::uuid order by t.name`,
      [seasonId],
    );
    return rows.map((r) => ({ id: r.id, seasonId: r.season_id, divisionId: r.division_id, name: r.name, withdrawn: r.withdrawn, players: Number(r.players) }));
  }

  /** The public view of a league: its seasons with divisions and teams. Null when there is no such league. */
  async publicLeague(id: string): Promise<PublicLeague | null> {
    const { rows } = await this.sql.query<{ id: string; name: string; archived: boolean; created_at: string }>(
      "select id, name, archived_at is not null as archived, created_at::text as created_at from league.leagues where id = $1::uuid",
      [id],
    );
    if (!rows[0]) return null;
    const seasons = await this.seasons(id);
    // One statement at a time: a transaction's statements run in order on both drivers.
    const out: PublicLeague["seasons"] = [];
    for (const s of seasons) out.push({ ...s, divisions: await this.divisions(s.id), teams: await this.teams(s.id) });
    return {
      id: rows[0].id,
      name: rows[0].name,
      archived: rows[0].archived,
      createdAt: rows[0].created_at,
      seasons: out,
    };
  }
}

export type LeagueStore = { transaction<T>(fn: (tx: LeagueTx) => Promise<T>): Promise<T> };

export function leagueStoreOver(connection: Connection): LeagueStore {
  return { transaction: (fn) => connection.transaction((sql) => fn(new LeagueTx(sql))) };
}
