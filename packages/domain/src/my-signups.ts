// What a player is told about one event they signed up for on this device
// (the "My sign-ups" page). Pure: the page reads the public sign-up summary
// and the public copy's status, and this decides what to show.
//
// Everything here works from public data and from what the player typed. The
// public summary lists confirmed names only and a count of people waiting, so:
// - "in" is found by the name they typed being in the confirmed list. Two
//   players with the same name can't be told apart this way.
// - a place in the waiting line is not public, only how many are waiting.
// PR #137's private code answers both exactly; see MySignupEntry.cancelCode in
// apps/events/lib/my-signups.ts.

import { cleanName } from "./signup.ts";

/** The answer the player got when they signed up. "listed": the phone was already on the list. */
export type SignupReplyStatus = "confirmed" | "waitlisted" | "listed";

/** The public sign-up summary, as much of it as this needs. The server's SignupSummary fits. */
export type PublicSignups = { open: boolean; started: boolean; confirmed: string[]; waitlisted: number };

/**
 * The public copy's status. "missing" means the database answered that there
 * is no such event (deleted, or never published); null means it was not read
 * or could not be read.
 */
export type PublicStatus = "setup" | "running" | "done" | "missing" | null;

/** Where the event is: taking sign-ups, closed to them, or under way. */
export type Phase = "open" | "closed" | "started";

export type MyState =
  /** The event is not on Runout any more: the host deleted it. */
  | { kind: "gone" }
  | { kind: "finished" }
  /** On the confirmed list. */
  | { kind: "in"; phase: Phase }
  /** On the waiting list; `waiting` is how many are waiting in all. */
  | { kind: "waiting"; phase: Phase; waiting: number }
  /** Not on the confirmed list, and not known to be waiting: taken off, or moved to the waiting list. */
  | { kind: "off"; phase: Phase }
  /** The phone was already on the list when they signed up, and the name is not in the confirmed list. */
  | { kind: "listed"; phase: Phase; waiting: number };

export type MyStateKind = MyState["kind"];

/** Two names that the database would store the same way, ignoring case. */
export const sameName = (a: string, b: string) => cleanName(a).toLocaleLowerCase() === cleanName(b).toLocaleLowerCase();

/**
 * The player's state, or null when the reads don't say (offline, or the
 * summary is missing and the event's status couldn't be read): the page then
 * keeps showing the last state it knew.
 */
export function myState(mine: { name: string; reply: SignupReplyStatus }, signups: PublicSignups | null, status: PublicStatus): MyState | null {
  if (status === "missing") return { kind: "gone" };
  if (status === "done") return { kind: "finished" };
  if (!signups) {
    // The event is there but takes no sign-ups now. A player can't have signed
    // up without them, so they are not on a list any more.
    if (status === "setup") return { kind: "off", phase: "closed" };
    if (status === "running") return { kind: "off", phase: "started" };
    return null;
  }
  const phase: Phase = signups.started ? "started" : signups.open ? "open" : "closed";
  if (signups.confirmed.some((n) => sameName(n, mine.name))) return { kind: "in", phase };
  if (mine.reply === "listed") return { kind: "listed", phase, waiting: signups.waitlisted };
  // Nobody is waiting, so they were taken off the waiting list.
  if (mine.reply === "waitlisted" && signups.waitlisted > 0) return { kind: "waiting", phase, waiting: signups.waitlisted };
  return { kind: "off", phase };
}

/**
 * What the player was just told by the sign-up page, as a state, so the list
 * shows it before its first check. `waitingBefore`: how many were waiting
 * before this sign-up.
 */
export function stateAtSignup(reply: SignupReplyStatus, waitingBefore: number): MyState {
  if (reply === "confirmed") return { kind: "in", phase: "open" };
  if (reply === "waitlisted") return { kind: "waiting", phase: "open", waiting: waitingBefore + 1 };
  return { kind: "listed", phase: "open", waiting: waitingBefore };
}

/** Whether the public copy is worth reading: only it says "finished" or "deleted". */
export const needsStatus = (signups: PublicSignups | null) => !signups || signups.started;
