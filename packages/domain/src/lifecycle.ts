// What a director can do to an event as a whole: call it off, open it again,
// and check a delete was meant. Pure functions, no I/O. Shared by lives
// tournaments and team events; each format adds its own rules on top (a
// finished tournament cannot be cancelled, for one).

/** Set while an event is called off. Public: players see that it was cancelled, and why. */
export type Cancelled = {
  /** When it was cancelled, in milliseconds since 1970. */
  at: number;
  /** What the director typed, "" when nothing. Shown to players. */
  reason: string;
};

type Cancellable = { cancelled?: Cancelled; updatedAt: number };

/** The longest reason a director can give. Long enough for "Venue lost power, back next week". */
export const REASON_MAX = 140;

export const CANCELLED = "This event is cancelled. Reopen it first.";

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** A reason as it is stored: trimmed, on one line, and no longer than REASON_MAX. */
export function cleanReason(reason: string): string {
  const one = (reason ?? "").replace(/\s+/g, " ").trim();
  if (one.length > REASON_MAX) throw new Error(`Keep the reason to ${REASON_MAX} characters`);
  return one;
}

export const isCancelled = (e: { cancelled?: Cancelled | null }): boolean => e.cancelled != null;

/** Throws the plain-language refusal when the event is cancelled. Rules that change play call this first. */
export function refuseIfCancelled(e: { cancelled?: Cancelled | null }): void {
  if (isCancelled(e)) throw new Error(CANCELLED);
}

/** Calls the event off. Everything in it is kept, so reopening puts it back as it was. */
export function cancelEvent<T extends Cancellable>(e0: T, reason: string, now = Date.now()): T {
  if (isCancelled(e0)) throw new Error("This event is already cancelled");
  const e = clone(e0);
  e.cancelled = { at: now, reason: cleanReason(reason) };
  e.updatedAt = now;
  return e;
}

/** Takes a cancellation back. */
export function reopenEvent<T extends Cancellable>(e0: T, now = Date.now()): T {
  if (!isCancelled(e0)) throw new Error("This event is not cancelled");
  const e = clone(e0);
  delete e.cancelled;
  e.updatedAt = now;
  return e;
}

/** How long an event under way can go without a change before it looks left running: longer than any night's event. */
export const QUIET_MS = 12 * 60 * 60 * 1000;

/**
 * Whether a running event has had no change for QUIET_MS, so it probably
 * finished at the hall without the last results entered. `since` is a later
 * time to count from instead, when the director said it is still being
 * played. Pure: the caller passes the clock.
 */
export function leftRunning(e: { status?: unknown; cancelled?: Cancelled | null; updatedAt: number }, now: number, since: number | null = null): boolean {
  if (e.status !== "running" || isCancelled(e)) return false;
  return now - Math.max(e.updatedAt, since ?? 0) >= QUIET_MS;
}

/**
 * Whether what the director typed is the event's name, the check before a
 * delete. Case and spaces at either end don't count; anything else does.
 */
export function confirmsDelete(name: string, typed: string): boolean {
  const want = name.trim().toLowerCase();
  return want.length > 0 && typed.trim().toLowerCase() === want;
}
