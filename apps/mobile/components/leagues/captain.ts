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

/**
 * The team page's Leave card. The leave code on this phone belongs to the last player who joined
 * on it, who may not be the person holding it (a captain who also joined a teammate), so it
 * names that player or says "the player who joined on this phone", never "yourself" or "you",
 * the same as the captain's Remove confirm. Its buttons say the same as its words.
 */
export function leaveWords(teamName: string, playerName: string | null): { about: string; ask: string; open: string; confirm: string; busy: string } {
  const who = playerName ?? "the player who joined on this phone";
  // Buttons don't wrap well and the sentence above them names the team and the whole name, so the
  // buttons carry a short form: the confirm leaves the team out and a long name is cut.
  const short = playerName === null ? null : buttonName(playerName);
  return {
    about: playerName ? `Take ${playerName} off this team's roster. ${playerName} joined on this phone.` : "Take the player who joined on this phone off this team's roster.",
    ask: `Take ${who} off ${teamName}?${playerName ? ` ${playerName} joined on this phone.` : ""} To come back they need a new invite from the captain.`,
    open: short ? `Take ${short} off the team` : "Leave the team",
    confirm: short ? `Take ${short} off` : `Leave ${buttonName(teamName)}`,
    busy: short ? `Taking ${short} off` : "Leaving",
  };
}

/** The most characters of a name a button shows. */
export const BUTTON_NAME_MAX = 24;

/** A name cut to fit a button, ending in an ellipsis when cut. Counts characters, not UTF-16 units. */
export function buttonName(name: string): string {
  const chars = Array.from(name.trim());
  if (chars.length <= BUTTON_NAME_MAX) return chars.join("");
  return `${chars
    .slice(0, BUTTON_NAME_MAX - 1)
    .join("")
    .trimEnd()}\u2026`;
}

/**
 * Who the Leave card names: the leave code's roster row as the captain's roster shows it now
 * (a shared phone with the captain code), else the name saved with the leave code when they
 * joined, else no one (a code saved before names were kept).
 */
export function leavePlayer(held: Pick<TeamCode, "rosterId" | "playerName"> | null, roster: readonly RosterEntry[] | null): string | null {
  if (!held) return null;
  const onRoster = held.rosterId ? roster?.find((p) => p.id === held.rosterId)?.name : undefined;
  return onRoster || held.playerName || null;
}

/** Whether a season takes new teams (the server refuses a new team in any other state). */
export const takesTeams = (status: SeasonStatus): boolean => status === "open" && addTeamRefusal(status) === null;

/**
 * What a captain's call just changed, from the server's own answer. The team page applies it
 * to the screen at once (applyChange), so the old name, role or removed row never shows while
 * the page reads the team again.
 */
export type CaptainChange =
  /** A rename or a role change: the server answers the whole team as it is now. */
  | { kind: "team"; team: TeamView }
  /** A player taken off the roster. */
  | { kind: "removed"; rosterId: string }
  /** Withdrawn after the start: the team stays, marked withdrawn. */
  | { kind: "withdrawn" }
  /** A new join link: the team itself is unchanged (the join card shows the new link). */
  | { kind: "join-code"; joinCode: string };

/** The team as the screen should show it after a change. */
export function applyChange(team: TeamView, change: CaptainChange): TeamView {
  switch (change.kind) {
    case "team":
      return change.team;
    case "removed":
      return { ...team, roster: team.roster.filter((r) => r.id !== change.rosterId) };
    case "withdrawn":
      return { ...team, withdrawn: true };
    case "join-code":
      return team;
  }
}

/**
 * Changes made on this screen since the team was last read. They count only against the read
 * they were made on: once a fresh read lands (a new object), it already holds them.
 */
export type Edits = { base: TeamView; team: TeamView } | null;

/** The team to show: the last read, with this screen's changes since. */
export const shownTeam = (loaded: TeamView, edits: Edits): TeamView => (edits && edits.base === loaded ? edits.team : loaded);

/** The edits after one more change, made on top of what the screen shows now. */
export const addEdit = (edits: Edits, loaded: TeamView, change: CaptainChange): Edits => ({ base: loaded, team: applyChange(shownTeam(loaded, edits), change) });

/**
 * Where a team withdrawn before the start lands: My leagues, which says so (leftWords). Only
 * fixed words come from the address, so a link can't put text of its own on that screen.
 */
export const WITHDRAWN_HREF = "/leagues?said=withdrawn";

/** What My leagues says for its `said` param, or null for none (or one it doesn't know). */
export function leftWords(said: string | string[] | undefined): string | null {
  return said === "withdrawn" ? "Your team was withdrawn. The season hadn't started, so the team and its roster are removed." : null;
}
