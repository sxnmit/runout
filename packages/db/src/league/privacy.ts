// An account's own league rows (issue 320, docs/specs/leagues.md L9).
//
// There is one account-to-player link: the accounts area's account_players
// table (0100). runout_server can't read that table; it reads an account's
// links through accounts' own server_account_get (security definer, granted to
// runout_server), so this file adds no grant and no second link. A roster row
// is the account's when its player_id is one of the account's player records.

import type { LeagueTx } from "./store.ts";

export type AccountLeagueRow = {
  rosterId: string;
  playerId: string;
  displayName: string;
  role: "captain" | "player";
  /** ISO 8601, UTC. */
  joinedAt: string;
  /** ISO 8601, UTC; null while still on the team. */
  leftAt: string | null;
  team: { id: string; name: string; withdrawn: boolean };
  division: { id: string; name: string };
  season: { id: string; name: string; status: string; gameType: string; startsOn: string };
  league: { id: string; name: string; archived: boolean };
};

export type AccountLeagues = { players: { id: string; name: string }[]; rows: AccountLeagueRow[] };

/** The account's linked player records, as a table, from server_account_get ($1 is the user id). */
const LINKED = `select (x ->> 'playerId')::uuid as player_id, x ->> 'name' as name
  from jsonb_array_elements(coalesce(public.server_account_get($1::uuid) -> 'players', '[]'::jsonb)) x`;

const ISO = (col: string) => `to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

type RowDb = {
  id: string; player_id: string; display_name: string; role: "captain" | "player"; joined_at: string; left_at: string | null;
  team_id: string; team_name: string; withdrawn: boolean; division_id: string; division_name: string;
  season_id: string; season_name: string; status: string; game_type: string; starts_on: string;
  league_id: string; league_name: string; archived: boolean;
};

/** Every roster row (current and left) of every player record linked to the account, newest first. */
export async function accountLeagueRows(tx: LeagueTx, userId: string): Promise<AccountLeagues> {
  const players = await tx.sql.query<{ id: string; name: string }>(`select l.player_id::text as id, l.name from (${LINKED}) l order by l.name, l.player_id`, [userId]);
  if (players.rows.length === 0) return { players: [], rows: [] };
  const { rows } = await tx.sql.query<RowDb>(
    `select r.id::text as id, r.player_id::text as player_id, r.display_name, r.role,
            ${ISO("r.joined_at")} as joined_at, ${ISO("r.left_at")} as left_at,
            t.id::text as team_id, t.name as team_name, t.withdrawn_at is not null as withdrawn,
            d.id::text as division_id, d.name as division_name,
            s.id::text as season_id, s.name as season_name, s.status, s.game_type, to_char(s.starts_on, 'YYYY-MM-DD') as starts_on,
            g.id::text as league_id, g.name as league_name, g.archived_at is not null as archived
       from league.roster r
       join (${LINKED}) l on l.player_id = r.player_id
       join league.teams t on t.id = r.team_id
       join league.divisions d on d.id = t.division_id
       join league.seasons s on s.id = r.season_id
       join league.leagues g on g.id = s.league_id
      order by r.joined_at desc, r.id`,
    [userId],
  );
  return {
    players: players.rows.map((p) => ({ id: p.id, name: p.name })),
    rows: rows.map((r) => ({
      rosterId: r.id,
      playerId: r.player_id,
      displayName: r.display_name,
      role: r.role,
      joinedAt: r.joined_at,
      leftAt: r.left_at,
      team: { id: r.team_id, name: r.team_name, withdrawn: r.withdrawn },
      division: { id: r.division_id, name: r.division_name },
      season: { id: r.season_id, name: r.season_name, status: r.status, gameType: r.game_type, startsOn: r.starts_on },
      league: { id: r.league_id, name: r.league_name, archived: r.archived },
    })),
  };
}
