// What a player is told about one event they signed up for on this device
// (the "My sign-ups" page). Pure: the page reads the public sign-up summary
// and the public copy's status, and this decides what to show.
//
// Everything here works from public data and from what this device holds for
// the sign-up: the name typed and the answer the server gave. The public
// summary lists confirmed names only and a count of people waiting. Names
// aren't unique in an event (two players can share one, or a typo can match
// someone else), so a name on the confirmed list is never enough on its own:
// - "in" needs this device's own answer to have been "confirmed", the name to
//   be on the confirmed list exactly once, and this device never to have seen
//   the player off the list since.
// - any other name match is "maybe": a player with that name is confirmed, and
//   the page says plainly it may be someone else.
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
  /** Confirmed: this device was told "confirmed", and the name is on the confirmed list once. */
  | { kind: "in"; phase: Phase }
  /**
   * A player with this name is on the confirmed list, but it may be someone
   * else: this device was told "waiting list" or "already on the list", the
   * name is on the list more than once, or this device saw the player off the
   * list since.
   */
  | { kind: "maybe"; phase: Phase }
  /**
   * Was put on the waiting list, and someone is still waiting; `waiting` is
   * how many in all. Only a count is public, so it can't show the player is
   * still one of them.
   */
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
 * keeps showing the last state it knew. `mine.last` is the state this device
 * showed before, if any.
 */
export function myState(
  mine: { name: string; reply: SignupReplyStatus; last?: { state: MyState } },
  signups: PublicSignups | null,
  status: PublicStatus,
): MyState | null {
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
  const matches = signups.confirmed.filter((n) => sameName(n, mine.name)).length;
  if (matches > 0) {
    // The server's own "confirmed" answer is what makes it this player. Once
    // this device has seen them off the list (or unsure), a name coming back
    // may be someone else who signed up with the same name.
    const seenOff = mine.last?.state.kind === "off" || mine.last?.state.kind === "maybe";
    return mine.reply === "confirmed" && matches === 1 && !seenOff ? { kind: "in", phase } : { kind: "maybe", phase };
  }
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
