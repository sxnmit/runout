// Team and roster statements (docs/specs/leagues.md, L3). No rules: the server
// decides with @runout/domain/league and calls these inside one LeagueTx.
//
// TODO(#320): a signed-in account finds its roster rows through the accounts
// area's account_players table (by player_id), the one account-to-player link;
// that needs the accounts PRs on dev. A roster row's own account_id is always null (0122).

import type { LeagueTx } from "./store.ts";

export type LockedTeam = {
  id: string;
  seasonId: string;
  divisionId: string;
  name: string;
  captainCodeHash: string;
  withdrawn: boolean;
};

/** `holdsCode`: this row's person was given the team's current captain code (0241). */
export type RosterRow = { id: string; playerId: string | null; displayName: string; role: "captain" | "player"; leaveCodeHash: string | null; phone: string | null; holdsCode: boolean };

type TeamDb = { id: string; season_id: string; division_id: string; name: string; captain_code_hash: string; withdrawn: boolean };
const team = (r: TeamDb): LockedTeam => ({ id: r.id, seasonId: r.season_id, divisionId: r.division_id, name: r.name, captainCodeHash: r.captain_code_hash, withdrawn: r.withdrawn });
const TEAM = "id, season_id, division_id, name, captain_code_hash, withdrawn_at is not null as withdrawn";

/** The new team's id, or null when the name is taken in this season. */
export async function insertTeam(tx: LeagueTx, t: { seasonId: string; divisionId: string; name: string; captainCodeHash: string; joinCodeHash: string }): Promise<string | null> {
  const { rows } = await tx.sql.query<{ id: string }>(
    `insert into league.teams (season_id, division_id, name, captain_code_hash, join_code_hash) values ($1::uuid, $2::uuid, $3::text, $4::text, $5::text)
     on conflict (season_id, name) do nothing returning id`,
    [t.seasonId, t.divisionId, t.name, t.captainCodeHash, t.joinCodeHash],
  );
  return rows[0]?.id ?? null;
}

/** The team, locked, when it is in this season. */
export async function lockTeam(tx: LeagueTx, seasonId: string, teamId: string): Promise<LockedTeam | null> {
  const { rows } = await tx.sql.query<TeamDb>(`select ${TEAM} from league.teams where season_id = $1::uuid and id = $2::uuid for update`, [seasonId, teamId]);
  return rows[0] ? team(rows[0]) : null;
}

/**
 * The team a join code opens, with its league; not locked. The caller locks
 * its season and then the team (lockSeason, lockTeam), the order every league
 * route takes, so a join never deadlocks with a season starting.
 */
export async function findTeamByJoinCode(tx: LeagueTx, joinCodeHash: string): Promise<(LockedTeam & { leagueId: string }) | null> {
  const { rows } = await tx.sql.query<TeamDb & { league_id: string }>(
    `select t.id, t.season_id, t.division_id, t.name, t.captain_code_hash, t.withdrawn_at is not null as withdrawn, s.league_id
       from league.teams t join league.seasons s on s.id = t.season_id where t.join_code_hash = $1::text`,
    [joinCodeHash],
  );
  return rows[0] ? { ...team(rows[0]), leagueId: rows[0].league_id } : null;
}

export async function updateTeam(tx: LeagueTx, teamId: string, patch: { name?: string; divisionId?: string }): Promise<boolean> {
  if (patch.name !== undefined) {
    const { rows } = await tx.sql.query<{ taken: boolean }>(
      "select exists (select 1 from league.teams o join league.teams t on t.season_id = o.season_id where t.id = $1::uuid and o.id <> $1::uuid and o.name = $2::text) as taken",
      [teamId, patch.name],
    );
    if (rows[0].taken) return false;
    await tx.sql.query("update league.teams set name = $2::text where id = $1::uuid", [teamId, patch.name]);
  }
  if (patch.divisionId !== undefined) await tx.sql.query("update league.teams set division_id = $2::uuid where id = $1::uuid", [teamId, patch.divisionId]);
  return true;
}

export async function setJoinCode(tx: LeagueTx, teamId: string, joinCodeHash: string): Promise<void> {
  await tx.sql.query("update league.teams set join_code_hash = $2::text where id = $1::uuid", [teamId, joinCodeHash]);
}

export async function deleteTeam(tx: LeagueTx, teamId: string): Promise<void> {
  await tx.sql.query("delete from league.teams where id = $1::uuid", [teamId]);
}

/** Marks the team withdrawn; its fixtures not yet played become forfeits. */
export async function withdrawTeam(tx: LeagueTx, teamId: string): Promise<void> {
  await tx.sql.query("update league.teams set withdrawn_at = coalesce(withdrawn_at, now()) where id = $1::uuid", [teamId]);
  await tx.sql.query(
    "update league.fixtures set status = 'forfeit' where (home_team_id = $1::uuid or away_team_id = $1::uuid) and status in ('scheduled', 'postponed')",
    [teamId],
  );
}

/** Active roster rows, captains first. `phone` is the player's, for the operator only. */
export async function activeRoster(tx: LeagueTx, teamId: string): Promise<RosterRow[]> {
  const { rows } = await tx.sql.query<{ id: string; player_id: string | null; display_name: string; role: "captain" | "player"; leave_code_hash: string | null; phone: string | null; holds_code: boolean }>(
    `select r.id, r.player_id, r.display_name, r.role, r.leave_code_hash, p.phone, r.holds_code
       from league.roster r left join public.players p on p.id = r.player_id
      where r.team_id = $1::uuid and r.left_at is null order by r.role = 'captain' desc, r.joined_at, r.id`,
    [teamId],
  );
  return rows.map((r) => ({ id: r.id, playerId: r.player_id, displayName: r.display_name, role: r.role, leaveCodeHash: r.leave_code_hash, phone: r.phone, holdsCode: r.holds_code === true }));
}

/** The player's active team this season, if any. */
export async function activeTeamOf(tx: LeagueTx, seasonId: string, playerId: string): Promise<string | null> {
  const { rows } = await tx.sql.query<{ team_id: string }>("select team_id from league.roster where season_id = $1::uuid and player_id = $2::uuid and left_at is null", [seasonId, playerId]);
  return rows[0]?.team_id ?? null;
}

/** The player row for this phone, added when new (same statement as a sign-up: a returning phone keeps its row). */
export async function playerFor(tx: LeagueTx, p: { name: string; phone: string; phoneKey: string; email: string | null }): Promise<string> {
  const add = await tx.sql.query<{ id: string }>(
    `with added as (
       insert into public.players (name, phone, phone_key, email) values ($1::text, $2::text, $3::text, $4::text)
       on conflict (phone_key) do nothing returning id)
     select id from added union all select id from public.players where phone_key = $3::text`,
    [p.name, p.phone, p.phoneKey, p.email],
  );
  if (add.rows[0]) return add.rows[0].id;
  // Another transaction added this phone at the same moment; its row is visible now.
  const again = await tx.sql.query<{ id: string }>("select id from public.players where phone_key = $1::text", [p.phoneKey]);
  return again.rows[0].id;
}

/** `holdsCode`: only for the person who makes the team, who is given its captain code (0241). */
export async function addToRoster(
  tx: LeagueTx,
  r: { teamId: string; seasonId: string; playerId: string; displayName: string; role: "captain" | "player"; leaveCodeHash: string; holdsCode?: boolean },
): Promise<string> {
  const { rows } = await tx.sql.query<{ id: string }>(
    `insert into league.roster (team_id, season_id, player_id, display_name, role, leave_code_hash, holds_code) values ($1::uuid, $2::uuid, $3::uuid, $4::text, $5::text, $6::text, $7::boolean) returning id`,
    [r.teamId, r.seasonId, r.playerId, r.displayName, r.role, r.leaveCodeHash, r.holdsCode === true],
  );
  return rows[0].id;
}

export async function setRole(tx: LeagueTx, rosterId: string, role: "captain" | "player"): Promise<void> {
  await tx.sql.query("update league.roster set role = $2::text where id = $1::uuid", [rosterId, role]);
}

/**
 * Gives the team a new captain code (its hash only; the caller answers the raw code once):
 * the old code, every device key for it and any account's claim on the team stop at once
 * (0232's trigger on captain_code_hash). No roster row holds the new code; `fromOperator`
 * says whether it went to the operator (who passes it to a captain) or to a captain code's bearer.
 */
export async function newCaptainCode(tx: LeagueTx, teamId: string, captainCodeHash: string, fromOperator: boolean): Promise<void> {
  await tx.sql.query("update league.roster set holds_code = false where team_id = $1::uuid and holds_code", [teamId]);
  await tx.sql.query("update league.teams set captain_code_hash = $2::text, code_from_operator = $3::boolean where id = $1::uuid", [teamId, captainCodeHash, fromOperator]);
}

export async function removeFromRoster(tx: LeagueTx, rosterId: string, how: "delete" | "mark-left"): Promise<void> {
  if (how === "delete") await tx.sql.query("delete from league.roster where id = $1::uuid", [rosterId]);
  else await tx.sql.query("update league.roster set left_at = now(), role = 'player' where id = $1::uuid", [rosterId]);
}
