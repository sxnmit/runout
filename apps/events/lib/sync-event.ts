// The steps every save of a stored event shares, whether the director screen
// (useSavedEvent in use-event.ts) or the launch flush (flush.ts) sends it.
// No React here, so both use the same code and tests can run it in Node.

import { adopt, sameState } from "./adopt.ts";
import { kindOf, type KindOptions } from "./kinds.ts";
import { fetchEvent, fetchRev, type CloudEvent, type Saved, type Stored } from "./store.ts";

/**
 * The copy brought up to date by `upgrade`. Undo steps saved in the old shape
 * cannot be replayed. A copy changed here is a new change, so it loses its
 * save id: the server refuses an old id with another body.
 */
export function upToDate<T extends Stored>(copy: Saved<T>, upgrade?: (t: T) => T): Saved<T> {
  const current = upgrade ? upgrade(copy.t) : copy.t;
  return current === copy.t ? copy : { ...copy, t: current, undo: [], saveId: undefined };
}

/**
 * The copy to keep once the database accepted `sending` as `rev`. `now` is the
 * copy held now: a change made while that save was in flight has its own save
 * id and stays unsent, with `sending` as the last state both sides agree on.
 */
export function afterSaved<T extends Stored>(now: Saved<T>, sending: Saved<T>, rev: number): Saved<T> {
  const more = now.saveId !== sending.saveId;
  return {
    ...now,
    rev,
    unsent: more,
    synced: more ? { t: sending.t, undo: sending.undo.length } : undefined,
    saveId: more ? now.saveId : undefined,
  };
}

/**
 * Another tab, or the launch flush, may have sent `mine`'s change while this
 * screen waited for the event's save lock. `stored` is this device's stored
 * copy. Returns `mine` at the stored revision when the stored copy shows that
 * (the same event sent whole, or the same change still unsent at a newer
 * base), so it is not sent again; null otherwise.
 */
export function sentElsewhere<T extends Stored>(mine: Saved<T>, stored: Saved<T> | null): Saved<T> | null {
  if (!stored || stored.rev === undefined) return null;
  const pending = mine.unsent === true || mine.rev === undefined;
  if (!pending || (mine.rev !== undefined && stored.rev <= mine.rev)) return null;
  const same = stored.unsent ? stored.saveId !== undefined && stored.saveId === mine.saveId : sameState(stored.t, mine.t);
  return same ? { ...mine, rev: stored.rev, unsent: stored.unsent === true, synced: stored.synced, saveId: stored.saveId } : null;
}

/**
 * The copy a director's change makes. `held` is the screen's copy and
 * `stored` this device's stored one: another tab's screen or launch flush may
 * have sent `held` since this screen last looked, so the change starts from
 * that revision (sentElsewhere). Otherwise it would be sent at the old
 * revision, refused as stale, and read as another device's change. `make`
 * builds the change from that start. `synced` remembers where this device and
 * the database last agreed, in case the change is refused.
 */
export function nextChange<T extends Stored>(held: Saved<T>, stored: Saved<T> | null, make: (base: Saved<T>) => Saved<T>, saveId: string): Saved<T> {
  const base = sentElsewhere(held, stored) ?? held;
  const synced = base.unsent ? base.synced : { t: base.t, undo: base.undo.length };
  return { ...make(base), unsent: true, synced, saveId };
}

/** The director's copy held by the database, brought up to date, or null if it cannot be used. */
export function directorCopy<T extends Stored>(event: CloudEvent, { kind, upgrade, fromLegacyPublic }: KindOptions<T>): T | null {
  const raw = (event.priv as T | null) ?? (event.pub && fromLegacyPublic ? fromLegacyPublic(event.pub) : null);
  if (!raw || kindOf(raw) !== kind) return null;
  return upgrade ? upgrade(raw) : raw;
}

/**
 * A copy stored before revisions existed has no revision to send. It is
 * settled once the old way, by which copy is newer, and from then on by
 * revision. "none" when the database holds no revision for it (never saved,
 * or a database from before revisions); "error" when the database could not
 * be reached or the key was refused.
 */
export async function settleLegacy<T extends Stored>(id: string, copy: Saved<T>, opts: KindOptions<T>): Promise<Saved<T> | "none" | "error"> {
  const rev = await fetchRev(id);
  if (rev === "error") return "error";
  if (rev === "none" || rev === "unsupported") return "none";
  const event = await fetchEvent(id, copy.key);
  if (!event) return "error";
  const theirs = directorCopy(event, opts);
  // The database's copy is newer: take it, and this device has nothing to send.
  if (theirs && theirs.updatedAt > copy.t.updatedAt) return adopt({ ...copy, unsent: false }, theirs, event.rev);
  return { ...copy, rev: event.rev, unsent: true };
}

/**
 * Runs `fn` while holding this event's save lock, which every tab of this
 * browser shares, so two tabs (or one tab's director screen and another's
 * launch flush) never send the same event at once. With `ifFree`, answers
 * "busy" at once instead of waiting when another tab holds it. Browsers
 * without the Web Locks API run `fn` straight away.
 */
export async function withEventLock<R>(id: string, fn: () => Promise<R>, opts: { ifFree?: boolean } = {}): Promise<R | "busy"> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) return fn();
  return locks.request(`runout:save:${id}`, { ifAvailable: opts.ifFree ?? false }, (lock) => (lock ? fn() : "busy"));
}

// The events whose director screen is open in this tab. Each one sends its own
// changes, so the launch flush leaves them alone.
const openHere = new Map<string, number>();

/** Marks the event's director screen as open in this tab. Call the result when it closes. */
export function markOpen(id: string): () => void {
  openHere.set(id, (openHere.get(id) ?? 0) + 1);
  return () => {
    const left = (openHere.get(id) ?? 1) - 1;
    if (left > 0) openHere.set(id, left);
    else openHere.delete(id);
  };
}

export const isOpenHere = (id: string) => openHere.has(id);

// What a director can do about each refusal. The server's message says what
// is wrong; this says what to do next.
const NEXT_STEP: Record<string, string> = {
  "too-large": "Undo your last change and it will save again.",
  "wrong-key": "Run this event from the phone that created it.",
  "no-key": "Run this event from the phone that created it.",
  // The server's own message already says the next change will save.
  "save-id-reused": "",
};
const KEPT = "Your changes are kept on this phone.";
const RELOAD = "Reload the page to try again. If this shows again, undo your last change.";

/**
 * The line a director reads when the server refuses a save for good (403,
 * 413, 415, 422 and the like): what is wrong, that nothing on this phone was
 * lost, and what to do. Saving stops until the next change.
 */
export function refusalNote(code: string, message: string): string {
  const next = NEXT_STEP[code] ?? RELOAD;
  return [message.trim(), KEPT, next].filter(Boolean).join(" ");
}
