// Starting the next season with last season's teams (docs/decisions/0048-next-season.md). No
// rules here: the server decides with @runout/domain/league-carry and calls these inside one
// LeagueTx, after the league (operator key) and last season are locked.
//
// What is copied: a team's name, division (by name), captain code hash (or a new one the caller
// gives, when someone who could hold the old code doesn't come back) and its players' links to
// their player records, with names and roles. Never a result, fixture, standing, join code or
// leave code: a copied team gets a new join code nobody is shown (its captain makes a new join
// link), and copied players have no leave code (their captain or the operator takes them off).
// A player's phone and email stay on their player record: a copied roster row points at the same
// record, so they come along only while that record is still there (player_id not null).

import type { CarryTeam } from "@runout/domain/league-carry";
import type { LeagueTx } from "./store.ts";

type Row = {
  team_id: string; team_name: string; division_id: string; withdrawn: boolean; maker_left: boolean;
  roster_id: string | null; display_name: string | null; role: "captain" | "player" | null; on_record: boolean | null; made_team: boolean | null;
};

/**
 * Last season's teams with their active players (captains first), for the picker. No phone,
 * email, code or hash. Who holds the captain code is on record (0241): `holds_code` on the row
 * of the person given it (madeTeam), never found by time or role (leaving resets role to player).
 * makerLeft is true when that row left during the season, or when no row holds the code and the
 * code didn't go to the operator (code_from_operator): a holder whose row is gone, or a code a
 * captain code's bearer was given, always reads as gone.
 */
export async function carryTeams(tx: LeagueTx, seasonId: string): Promise<CarryTeam[]> {
  const { rows } = await tx.sql.query<Row>(
    `select t.id::text as team_id, t.name as team_name, t.division_id::text as division_id, t.withdrawn_at is not null as withdrawn,
            (exists (select 1 from league.roster m where m.team_id = t.id and m.holds_code and m.left_at is not null)
             or (not t.code_from_operator and not exists (select 1 from league.roster m where m.team_id = t.id and m.holds_code))) as maker_left,
            r.id::text as roster_id, r.display_name, r.role, r.player_id is not null as on_record, r.holds_code as made_team
       from league.teams t
       left join league.roster r on r.team_id = t.id and r.left_at is null
      where t.season_id = $1::uuid
      order by t.name, t.id, r.role = 'captain' desc, r.joined_at, r.id`,
    [seasonId],
  );
  const out: CarryTeam[] = [];
  for (const r of rows) {
    let team = out.at(-1);
    if (!team || team.id !== r.team_id) {
      team = { id: r.team_id, name: r.team_name, divisionId: r.division_id, withdrawn: r.withdrawn, makerLeft: r.maker_left === true, players: [] };
      out.push(team);
    }
    if (r.roster_id) team.players.push({ id: r.roster_id, name: r.display_name as string, role: r.role as "captain" | "player", onRecord: r.on_record === true, madeTeam: r.made_team === true });
  }
  return out;
}

/**
 * Copies one team into the new season: same name, the same captain code hash unless the caller
 * gives a new one (its raw code goes to the operator once and is never kept), a new join code
 * hash (the raw code is dropped by the caller), then each kept player with the same player record,
 * name and role and no leave code. The player record is read from last season's row here, so
 * a record deleted since the list was read is never brought back. Who holds the code comes along
 * with it (0241): with the same code, the holder's row and code_from_operator are copied; with a
 * new one, the code is the operator's to pass on, so no row holds it.
 */
export async function copyTeam(
  tx: LeagueTx,
  c: { fromTeamId: string; toSeasonId: string; toDivisionId: string; joinCodeHash: string; captainCodeHash?: string | null; rosterIds: readonly string[] },
): Promise<{ id: string; players: number }> {
  const { rows } = await tx.sql.query<{ id: string }>(
    `insert into league.teams (season_id, division_id, name, captain_code_hash, join_code_hash, code_from_operator)
       select $2::uuid, $3::uuid, t.name, coalesce($5::text, t.captain_code_hash), $4::text, $5::text is not null or t.code_from_operator
         from league.teams t where t.id = $1::uuid
     returning id`,
    [c.fromTeamId, c.toSeasonId, c.toDivisionId, c.joinCodeHash, c.captainCodeHash ?? null],
  );
  const id = rows[0].id;
  if (c.rosterIds.length === 0) return { id, players: 0 };
  const added = await tx.sql.query<{ id: string }>(
    `insert into league.roster (team_id, season_id, player_id, display_name, role, holds_code)
       select $1::uuid, $2::uuid, r.player_id, r.display_name, r.role, r.holds_code and not $5::boolean
         from league.roster r
        where r.team_id = $3::uuid and r.left_at is null and r.player_id is not null and r.id in (select (x #>> '{}')::uuid from jsonb_array_elements($4::jsonb) x)
        order by r.role = 'captain' desc, r.joined_at, r.id
     returning id`,
    [id, c.toSeasonId, c.fromTeamId, JSON.stringify(c.rosterIds), c.captainCodeHash != null],
  );
  return { id, players: added.rows.length };
}

export type LaterTeam = { seasonId: string; seasonName: string; seasonStatus: string; teamId: string; teamName: string };

/**
 * Teams in this league's other seasons that were brought back from this one: the ones made
 * after it with the same captain code (a team that got a new captain code isn't listed). Only a caller who holds that code (or the operator) is
 * ever shown them, and they open with the same code.
 */
export async function laterTeams(tx: LeagueTx, leagueId: string, teamId: string): Promise<LaterTeam[]> {
  const { rows } = await tx.sql.query<{ season_id: string; season_name: string; status: string; team_id: string; team_name: string }>(
    `select s2.id::text as season_id, s2.name as season_name, s2.status, t2.id::text as team_id, t2.name as team_name
       from league.teams t
       join league.teams t2 on t2.captain_code_hash = t.captain_code_hash and t2.id <> t.id and t2.created_at > t.created_at
       join league.seasons s2 on s2.id = t2.season_id
      where t.id = $2::uuid and s2.league_id = $1::uuid
      order by t2.created_at, t2.id`,
    [leagueId, teamId],
  );
  return rows.map((r) => ({ seasonId: r.season_id, seasonName: r.season_name, seasonStatus: r.status, teamId: r.team_id, teamName: r.team_name }));
}

/**
 * Whether the league already has a season (not cancelled) by this name, any case. Start next
 * season refuses a second one, so a double tap or two devices make one season, not two. The
 * caller holds the league lock, so two such steps run one after the other.
 */
export async function seasonNamed(tx: LeagueTx, leagueId: string, name: string): Promise<boolean> {
  const { rows } = await tx.sql.query<{ n: number }>(
    "select count(*)::int as n from league.seasons where league_id = $1::uuid and status <> 'cancelled' and lower(btrim(name)) = lower(btrim($2::text))",
    [leagueId, name],
  );
  return Number(rows[0].n) > 0;
}
