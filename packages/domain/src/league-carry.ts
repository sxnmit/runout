// Starting a league's next season with last season's teams (docs/decisions/0048-next-season.md).
// Pure rules, shared by the server route (packages/api/src/server/league/carry.ts) and both
// operator screens. What comes across: the season's settings unchanged (format, game, points,
// roster limits, playoffs), its divisions by name, and the teams the operator keeps, with their
// names, captains and the players the operator keeps. Never a result, a fixture or a standing.
// A team keeps its captain code, so its captain runs it in the new season with the code or the
// device key they already hold (decision 0041), unless someone who could hold that code doesn't
// come back (newCodeNeeded). Then the new team gets a new captain code, shown to the operator once.

import { cleanName, type SeasonSettings, type SeasonStatus } from "./league.ts";

/** Seasons a next season can start from: ones that have started, so their teams can't be deleted later. */
export const CARRY_FROM: readonly SeasonStatus[] = ["running", "playoffs", "done"];

export const CARRY_WORDS = {
  title: "Start next season",
  intro: "Bring back last season's teams and players. Results and standings stay with last season. Nobody gets a message.",
  notStarted: "A next season starts from one that has started. Start or finish this one first.",
  settingsKept: "Same settings as last season: game, format, points, team sizes and playoffs. Change them in the new season before it starts.",
  captainsKeep: "Each captain runs their team in the new season with the code or phone they already use, unless the team gets a new captain code.",
  newCode: (team: string) =>
    `${team} gets a new captain code, because someone who could run the team with the old one isn't coming back. You'll see the new code once, after you start. Pass it to the captain.`,
  newCodes: (n: number) => (n === 1 ? "1 team gets a new captain code. You'll see it once, after you start." : `${n} teams get a new captain code. You'll see them once, after you start.`),
  codesShown: "New captain codes, shown this once. Pass each one to that team's captain: the old code doesn't open the new team.",
  offRecord: "No longer on record, so can't come back",
  withdrawn: "Withdrew last season, so doesn't come back",
  needsCaptain: (team: string) => `${team} needs one of its captains to come back, or leave the whole team out.`,
  done: (teams: number) =>
    teams === 0 ? "Next season made with no teams. Open it so captains can make teams." : `Next season made with ${teams === 1 ? "1 team" : `${teams} teams`}. Check it, then open it for teams.`,
  noTeams: "No teams to bring back.",
  // Removing the person who holds the captain code (0241) gives the team a new one, shown once to whoever removed them.
  holderRemoved: (player: string) =>
    `${player} held the team's captain code, so the team has a new one. The old code, and any phone or account that used it, no longer runs the team.`,
  holderCodeKept: "This device uses the new code now. Pass it to your other captains: it's shown here this once.",
  holderCodeNotKept: "This device couldn't keep the new code. Copy it now: it's shown here this once.",
} as const;

/**
 * `madeTeam`: this row's person holds the team's current captain code, on record (0241): the
 * person who made the team, or that person brought back with the same code. A captain made
 * later by a role change never gets it, and a row keeps it after stepping down to player.
 */
export type CarryPlayer = { id: string; name: string; role: "captain" | "player"; onRecord: boolean; madeTeam: boolean };
/**
 * `makerLeft`: the person holding the captain code left during the season, or no row holds it
 * and the code didn't go to the operator (their row is gone, or a captain code's bearer was given it).
 */
export type CarryTeam = { id: string; name: string; divisionId: string; withdrawn: boolean; makerLeft: boolean; players: CarryPlayer[] };

/** What the operator leaves out. Everything else on record comes back (all by default). */
export type CarrySkip = { teams: readonly string[]; players: readonly string[] };

/** `newCode`: the team gets a new captain code (newCodeNeeded). */
export type CarryPlan = { teams: { team: CarryTeam; players: CarryPlayer[]; newCode: boolean }[] };

export function carryFromRefusal(status: SeasonStatus): string | null {
  return CARRY_FROM.includes(status) ? null : CARRY_WORDS.notStarted;
}

/** Whether a team can come back at all (a withdrawn one doesn't). */
export const teamCanCome = (t: Pick<CarryTeam, "withdrawn">) => !t.withdrawn;
/** Whether a player can come back: only while their player record is still there. */
export const playerCanCome = (p: Pick<CarryPlayer, "onRecord">) => p.onRecord;

/**
 * Whether a brought-back team needs a new captain code: last season's code stays with the
 * person holding it, and with any captain. If one of them doesn't come back (left out, no longer
 * on record, or left during the season), the old code must not open the new team. Removing the
 * holder during a season already gives the team a new code (the team route), so a holder taken
 * off by the operator or a captain never reaches this with the old one.
 */
export function newCodeNeeded(team: CarryTeam, coming: readonly Pick<CarryPlayer, "id">[]): boolean {
  if (team.makerLeft) return true;
  const back = new Set(coming.map((p) => p.id));
  return team.players.some((p) => (p.role === "captain" || p.madeTeam) && !back.has(p.id));
}

/**
 * The teams and players that come back, or the problems that stop it. An id in `skip` that
 * isn't one of last season's teams or players is refused, so a stale screen can't pass.
 */
export function carryPlan(teams: readonly CarryTeam[], skip: CarrySkip): { ok: true; plan: CarryPlan } | { ok: false; problems: { path: string; message: string }[] } {
  const problems: { path: string; message: string }[] = [];
  const teamIds = new Set(teams.map((t) => t.id));
  const playerIds = new Set(teams.flatMap((t) => t.players.map((p) => p.id)));
  if (skip.teams.some((id) => !teamIds.has(id))) problems.push({ path: "skipTeams", message: "A team left out isn't one of last season's. Load the list again." });
  if (skip.players.some((id) => !playerIds.has(id))) problems.push({ path: "skipPlayers", message: "A player left out isn't on last season's teams. Load the list again." });
  const skipTeams = new Set(skip.teams);
  const skipPlayers = new Set(skip.players);
  const out: CarryPlan["teams"] = [];
  for (const team of teams) {
    if (!teamCanCome(team) || skipTeams.has(team.id)) continue;
    const players = team.players.filter((p) => playerCanCome(p) && !skipPlayers.has(p.id));
    if (!players.some((p) => p.role === "captain")) problems.push({ path: `team:${team.id}`, message: CARRY_WORDS.needsCaptain(team.name) });
    out.push({ team, players, newCode: newCodeNeeded(team, players) });
  }
  return problems.length ? { ok: false, problems } : { ok: true, plan: { teams: out } };
}

/** The new season's settings: last season's, with the new name, first night and league night. Nights off don't carry. */
export function nextSettings(last: SeasonSettings, next: { name: string; startsOn: string; weekday?: number }): SeasonSettings {
  return { ...last, name: next.name, startsOn: next.startsOn, weekday: next.weekday ?? last.weekday, skipDates: [] };
}

/** A name for the next season the screens offer: "<last> (next)" cut to fit, which the operator changes. */
export function suggestedName(last: string): string {
  const base = cleanName(last) ?? "Season";
  const out = `${base} (next)`;
  return out.length <= 80 ? out : `${base.slice(0, 80 - 7).trimEnd()} (next)`;
}

/** The first night the screens offer: a week after today (YYYY-MM-DD), which the operator changes. */
export function suggestedStart(today: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today);
  if (!m) return today;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 7));
  return d.toISOString().slice(0, 10);
}

// ---- the picker, as both operator screens hold it ---------------------------------------------

/** The picker's state: what's left out. Starts empty (everyone who can come is in). */
export type CarryPick = { teams: string[]; players: string[] };
export const emptyPick = (): CarryPick => ({ teams: [], players: [] });

export function teamIn(pick: CarryPick, t: CarryTeam): boolean {
  return teamCanCome(t) && !pick.teams.includes(t.id);
}
export function playerIn(pick: CarryPick, t: CarryTeam, p: CarryPlayer): boolean {
  return teamIn(pick, t) && playerCanCome(p) && !pick.players.includes(p.id);
}
export function toggleTeam(pick: CarryPick, t: CarryTeam): CarryPick {
  if (!teamCanCome(t)) return pick;
  return pick.teams.includes(t.id) ? { ...pick, teams: pick.teams.filter((id) => id !== t.id) } : { ...pick, teams: [...pick.teams, t.id] };
}
export function togglePlayer(pick: CarryPick, t: CarryTeam, p: CarryPlayer): CarryPick {
  if (!teamIn(pick, t) || !playerCanCome(p)) return pick;
  return pick.players.includes(p.id) ? { ...pick, players: pick.players.filter((id) => id !== p.id) } : { ...pick, players: [...pick.players, p.id] };
}

/** The body the screens send: only ids of teams that could come and players on them who could. */
export function skipBody(pick: CarryPick, teams: readonly CarryTeam[]): CarrySkip {
  const can = teams.filter(teamCanCome);
  return {
    teams: can.filter((t) => pick.teams.includes(t.id)).map((t) => t.id),
    players: can.filter((t) => !pick.teams.includes(t.id)).flatMap((t) => t.players.filter((p) => playerCanCome(p) && pick.players.includes(p.id)).map((p) => p.id)),
  };
}

/** One line under the picker: how many teams and players come back. */
export function pickSummary(pick: CarryPick, teams: readonly CarryTeam[]): string {
  const coming = teams.filter((t) => teamIn(pick, t));
  const players = coming.reduce((n, t) => n + t.players.filter((p) => playerIn(pick, t, p)).length, 0);
  if (coming.length === 0) return "No teams come back. The new season starts empty.";
  return `${coming.length === 1 ? "1 team" : `${coming.length} teams`} and ${players === 1 ? "1 player" : `${players} players`} come back.`;
}

/** Teams the picker would send with no captain coming back, by the server's own rule, for the screen to say before sending. */
export function pickProblems(pick: CarryPick, teams: readonly CarryTeam[]): { teamId: string; message: string }[] {
  const r = carryPlan(teams, skipBody(pick, teams));
  return r.ok ? [] : r.problems.filter((p) => p.path.startsWith("team:")).map((p) => ({ teamId: p.path.slice(5), message: p.message }));
}

/** Teams the picker would send that get a new captain code, for the screen to say before sending. */
export function pickNewCodes(pick: CarryPick, teams: readonly CarryTeam[]): { teamId: string; message: string }[] {
  const r = carryPlan(teams, skipBody(pick, teams));
  return r.ok ? r.plan.teams.filter((t) => t.newCode).map((t) => ({ teamId: t.team.id, message: CARRY_WORDS.newCode(t.team.name) })) : [];
}
