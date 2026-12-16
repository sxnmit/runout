// Sends a director's next unsent change, so that a save whose reply was lost
// is never read as another device's change. No React here, so tests run it in
// Node against the real save rule.
//
// Before a change goes, the copy records it as `unanswered`. Any answer from
// the server clears it; a lost reply leaves it, across reloads too. A change
// made after that gets a new save id and is based on the old revision, so on
// its own it would be refused as stale even when the earlier save landed. So
// the earlier save is sent again first, exactly as it went, with its own save
// id: the server answers it again if it landed, or saves it now if it never
// arrived. The newer change then goes on top, at the revision that answer
// gives. If another device saved in between, the earlier save is stale and the
// director is told of the conflict as before.

import type { PushOutcome, Saved, Stored } from "./store";

export type SendDeps<T extends Stored> = {
  /** The copy held now. Read again after every await: the director may have tapped meanwhile. */
  current: () => Saved<T>;
  /** Makes a copy the current one and stores it on this device. */
  keep: (copy: Saved<T>) => unknown;
  push: (state: Stored, key: string, priv: T, baseRev: number, saveId: string) => Promise<PushOutcome>;
  publish: (t: T) => Stored;
  newSaveId: () => string;
};

/**
 * - saved: a save went through (maybe the earlier one only); send again while the copy is unsent.
 * - again: the earlier save was refused as it is now and let go; send the newer change, which carries it.
 * - stale: another device saved first. Nothing of this device's was written.
 * - refused: the server will not take `t` as it is.
 * - offline: no clear answer; try again later.
 */
export type SendResult<T> = { status: "saved" } | { status: "again" } | { status: "stale" } | { status: "refused"; message: string; t: T } | { status: "offline" };

export async function sendNext<T extends Stored>(deps: SendDeps<T>): Promise<SendResult<T>> {
  let copy = deps.current();
  const earlier = copy.unanswered;
  if (earlier && earlier.saveId !== copy.saveId) return sendEarlier(earlier, deps);

  // Copies queued before save ids existed get one now, kept with the copy for every retry.
  const saveId = copy.saveId ?? deps.newSaveId();
  // Recorded before it goes. A retry of the same change is already recorded.
  if (copy.saveId !== saveId || !earlier) {
    copy = { ...copy, saveId, unanswered: { t: copy.t, rev: copy.rev ?? 0, saveId, undo: copy.undo.length } };
    deps.keep(copy);
  }
  const sending = copy;
  const result = await deps.push(deps.publish(sending.t), sending.key, sending.t, sending.rev ?? 0, saveId);
  const now = deps.current();
  if (result.status === "saved") {
    // A change made while that save was in flight is still unsent, under its own save id.
    const more = now.saveId !== saveId;
    deps.keep({
      ...now,
      rev: result.rev,
      unsent: more,
      synced: more ? { t: sending.t, undo: sending.undo.length } : undefined,
      saveId: more ? now.saveId : undefined,
      unanswered: undefined,
    });
    return { status: "saved" };
  }
  if (result.status === "stale" || result.status === "refused") {
    deps.keep({ ...now, unanswered: undefined });
    return result.status === "stale" ? { status: "stale" } : { status: "refused", message: result.message, t: sending.t };
  }
  return { status: "offline" };
}

/** Sends again the save whose reply was lost, before the change made after it. */
async function sendEarlier<T extends Stored>(earlier: NonNullable<Saved<T>["unanswered"]>, deps: SendDeps<T>): Promise<SendResult<T>> {
  const result = await deps.push(deps.publish(earlier.t), deps.current().key, earlier.t, earlier.rev, earlier.saveId);
  const now = deps.current();
  if (result.status === "saved") {
    // The database holds the earlier change now: the newer one goes on top of it.
    deps.keep({ ...now, rev: result.rev, synced: { t: earlier.t, undo: earlier.undo }, unanswered: undefined });
    return { status: "saved" };
  }
  if (result.status === "stale") {
    deps.keep({ ...now, unanswered: undefined });
    return { status: "stale" };
  }
  // Refused as it is now: let it go and send the newer change, which carries it, the usual way.
  if (result.status === "refused") {
    deps.keep({ ...now, unanswered: undefined });
    return { status: "again" };
  }
  return { status: "offline" };
}
