// When this device last heard from the database about each event (#255,
// docs/decisions/0021-match-clock.md): the time it asked a question the
// database then answered with a newer copy or with word that its copy is
// current. Kept in memory only, so a reload starts again from not heard.
// The match clock waits for this after a phone wakes before it trusts a copy.

import type { PushOutcome } from "./store";

const heard = new Map<string, number>();

/** Notes an answer from the database to a question asked at `askedAt`. Keeps the latest. */
export function noteHeard(eventId: string, askedAt: number): void {
  const was = heard.get(eventId);
  if (was === undefined || askedAt > was) heard.set(eventId, askedAt);
}

/** When this device last asked about the event and got an answer, or null if it hasn't since loading. */
export function lastHeard(eventId: string): number | null {
  return heard.get(eventId) ?? null;
}

/** What a save's answer says about hearing from the database. Only "saved" means this
 * device's copy is now the database's copy. "stale" goes on to take the database's copy,
 * which notes its own time; every other answer says nothing about the copy. */
export function heardOnSave(status: PushOutcome["status"]): boolean {
  switch (status) {
    case "saved":
      return true;
    case "stale":
    case "deleted":
    case "refused":
    case "error":
    case "off":
      return false;
    default: {
      const never: never = status;
      return never;
    }
  }
}

/** What to do with the database's answer to "which revision do you have?", given the
 * revision this device holds:
 * - "follow": the database has a newer copy; take it (that notes its own time).
 * - "check-deleted": the database has no such event; ask whether it was deleted. Never
 *   counts as heard, even when that check fails or says no, because the copy is not current.
 * - "current": the database has nothing newer, so the copy is up to date: note it as heard.
 * - "nothing": no answer (offline) or a database too old to say; note nothing. */
export type RevStep = "follow" | "check-deleted" | "current" | "nothing";

export function revStep(rev: number | "none" | "unsupported" | "error", held: number): RevStep {
  if (typeof rev === "number") return rev > held ? "follow" : "current";
  switch (rev) {
    case "none":
      return "check-deleted";
    case "unsupported":
    case "error":
      return "nothing";
    default: {
      const never: never = rev;
      return never;
    }
  }
}
