// Pure rules behind the captain's tools on a team page (components/leagues/captain-tools.tsx):
// who sees them, which roster buttons each player gets, and what withdrawing will do. The
// server keeps the same rules (packages/api/src/server/league/teams.ts, @runout/domain/league);
// these only decide what to show, so a button the server would refuse isn't offered.

import { addTeamRefusal, captainLeaveRefusal, withdrawOutcome } from "@runout/domain/league";
import type { TeamCode } from "./codes.ts";
import type { RosterEntry, SeasonStatus, TeamView } from "./types.ts";

/**
 * What the team page shows of the captain's tools:
 * none: this phone holds no captain code (a player, or someone just looking);
 * tools: the code works and the roster is read;
 * broken: the code is held but the roster couldn't be read (offline, or the code no longer works).
 */
export type CaptainState =
  | { kind: "none" }
  | { kind: "tools"; team: TeamView; captainCode: string }
  | { kind: "broken"; message: string; codeGone: boolean };

/** The team read's answer, as calls.ts hands it back (an ApiCall). */
type TeamRead = { ok: true; data: { team: TeamView; as: "captain" | "operator" } } | { ok: false; code: string; message: string };

export function captainState(held: TeamCode | null, read: TeamRead | null): CaptainState {
  if (!held?.captainCode) return { kind: "none" };
  if (!read) return { kind: "broken", message: "Couldn't read the roster. Try again in a moment.", codeGone: false };
  if (read.ok) return read.data.as === "captain" ? { kind: "tools", team: read.data.team, captainCode: held.captainCode } : { kind: "none" };
  const codeGone = read.code === "wrong-key" || read.code === "no-key";
  return { kind: "broken", message: codeGone ? "This phone's captain code doesn't work for this team any more. Ask the league's operator for help." : read.message, codeGone };
}

export type RosterButtons = {
  /** "Make captain" for a player, "Make player" for a captain; null when the server would refuse it (the only captain). */
  role: { to: "captain" | "player"; label: string } | null;
  /** Whether "Remove" is offered: never for the team's only captain. */
  remove: boolean;
  /** Why a button is missing, for the row's small print. */
  note: string | null;
};

/** The buttons a captain gets for one roster row. A team always keeps at least one captain. */
export function rosterButtons(entry: RosterEntry, roster: readonly RosterEntry[], seasonStatus: SeasonStatus): RosterButtons {
  const captains = roster.filter((r) => r.role === "captain").length;
  const lastCaptain = captainLeaveRefusal(entry.role === "captain", captains) !== null;
  const over = seasonStatus === "done" || seasonStatus === "cancelled";
  const role = entry.role === "captain" ? (lastCaptain ? null : { to: "player" as const, label: "Make player" }) : { to: "captain" as const, label: "Make captain" };
  return {
    role,
    remove: !lastCaptain && !over,
    note: lastCaptain ? "The team's only captain. Make someone else captain first to change this." : null,
  };
}

/** What withdrawing does now, in the words the confirm step shows; null when the season is over and it can't be done. */
export function withdrawWords(status: SeasonStatus, teamName: string): { ask: string; button: string } | null {
  if (status === "done" || status === "cancelled") return null;
  if (withdrawOutcome(status) === "delete") {
    return { ask: `Withdraw ${teamName}? The season hasn't started, so the team and its roster are removed. This can't be undone.`, button: `Withdraw ${teamName}` };
  }
  return {
    ask: `Withdraw ${teamName}? The team stays in the standings marked withdrawn, and its unplayed matches become forfeits. This can't be undone.`,
    button: `Withdraw ${teamName}`,
  };
}

/** Whether a season takes new teams (the server refuses a new team in any other state). */
export const takesTeams = (status: SeasonStatus): boolean => status === "open" && addTeamRefusal(status) === null;
