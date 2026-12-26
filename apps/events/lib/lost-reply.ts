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
//
// A stored record is resent only when it fits the copy held now: same event,
// same base revision, a save id. An older app version keeps the copy but not
// this record, and can save newer revisions on top; resending a record left
// from before that would be refused as stale and throw away the newer change.
// Such a record is dropped quietly. Decision record: docs/decisions/0019-lost-reply.md.

import { sameState } from "@runout/domain/director/adopt";
import type { CloudEvent, PushOutcome, Saved, Stored } from "./store";

type Unanswered<T extends Stored> = NonNullable<Saved<T>["unanswered"]>;

export type SendDeps<T extends Stored> = {
  /** The copy held now. Read again after every await: the director may have tapped meanwhile. */
  current: () => Saved<T>;
  /** Makes a copy the current one and stores it on this device. */
  keep: (copy: Saved<T>) => unknown;
  load: (id: string, key: string) => Promise<CloudEvent | null>;
  push: (state: Stored, key: string, priv: T, baseRev: number, saveId: string) => Promise<PushOutcome>;
  publish: (t: T) => Stored;
  newSaveId: () => string;
};

/**
 * - saved: a save went through (maybe the earlier one only); send again while the copy is unsent.
 * - again: the earlier save was refused as it is now and let go; send the newer change, which carries it.
 * - stale: another device saved first. Nothing of this device's was written.
 * - refused: the server will not take `t` as it is.
 * - deleted: the event was deleted. Nothing is kept: the caller lets go of the copy.
 * - offline: no clear answer; try again later.
 */
export type SendResult<T> =
  | { status: "saved" }
  | { status: "again" }
  | { status: "stale" }
  | { status: "refused"; message: string; t: T }
  | { status: "deleted" }
  | { status: "offline" };

export async function sendNext<T extends Stored>(deps: SendDeps<T>): Promise<SendResult<T>> {
  let copy = deps.current();
  let earlier = copy.unanswered;
  if (earlier && !fits(earlier, copy)) {
    // Left by another app version, or based on a revision this copy has moved past:
    // it no longer describes a save this copy is waiting on. Let it go quietly.
    copy = { ...copy, unanswered: undefined };
    deps.keep(copy);
    earlier = undefined;
  }
  // A mismatched record left on disk must never let an older payload acknowledge
  // the current edit. Split the IDs and settle the original payload first.
  if (earlier && earlier.saveId === copy.saveId && !sameSnapshot(earlier.t, copy.t)) {
    copy = { ...copy, saveId: deps.newSaveId() };
    deps.keep(copy);
  }
  if (earlier && earlier.saveId !== copy.saveId) return sendEarlier(earlier, deps);

  // Copies queued before save ids existed get one now, kept with the copy for every retry.
  const saveId = copy.saveId ?? deps.newSaveId();
  // Recorded before it goes. A retry of the same change is already recorded.
  if (copy.saveId !== saveId || !earlier) {
    copy = { ...copy, saveId, unanswered: { t: copy.t, rev: copy.rev ?? 0, saveId, undo: copy.undo.length } };
    deps.keep(copy);
  }
  const sending = copy;
  const result = earlier
    ? await resend(earlier, deps)
    : await deps.push(deps.publish(sending.t), sending.key, sending.t, sending.rev ?? 0, saveId);
  const now = deps.current();
  switch (result.status) {
    case "saved": {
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
    case "stale":
      deps.keep({ ...now, unanswered: undefined });
      return { status: "stale" };
    case "refused":
      deps.keep({ ...now, unanswered: undefined });
      return { status: "refused", message: result.message, t: sending.t };
    case "deleted":
      // Not kept: storing the copy again would undo the caller letting go of it.
      return { status: "deleted" };
    case "error":
    case "off":
      return { status: "offline" };
    default:
      return unknownOutcome(result);
  }
}

/** True if a stored record is a save this copy is waiting on: same event, same base revision. */
function fits<T extends Stored>(earlier: Unanswered<T>, copy: Saved<T>): boolean {
  return (
    typeof earlier.saveId === "string" &&
    earlier.saveId !== "" &&
    earlier.rev === (copy.rev ?? 0) &&
    typeof earlier.undo === "number" &&
    typeof earlier.t === "object" &&
    earlier.t !== null &&
    earlier.t.id === copy.t.id
  );
}

// The older save function has no save IDs. If either attempt used it, even our own
// write can look stale. Only the exact next private snapshot can settle that retry.
// A failed read must leave the unanswered record in place for the next connection.
async function resend<T extends Stored>(earlier: Unanswered<T>, deps: SendDeps<T>): Promise<PushOutcome> {
  const { key } = deps.current();
  const result = await deps.push(deps.publish(earlier.t), key, earlier.t, earlier.rev, earlier.saveId);
  if (result.status !== "stale") return result;
  const stored = await deps.load(earlier.t.id, key);
  if (!stored) return { status: "error" };
  if (!stored.exactPrivate || !stored.priv || stored.rev !== earlier.rev + 1) return result;
  return sameSnapshot(stored.priv, earlier.t) ? { status: "saved", rev: stored.rev } : result;
}

// sameState handles reordered JSON keys but deliberately ignores the timestamp.
function sameSnapshot(a: Stored, b: Stored): boolean {
  return a === b || (a.updatedAt === b.updatedAt && sameState(a, b));
}

/** Sends again the save whose reply was lost, before the change made after it. */
async function sendEarlier<T extends Stored>(earlier: Unanswered<T>, deps: SendDeps<T>): Promise<SendResult<T>> {
  const result = await resend(earlier, deps);
  const now = deps.current();
  switch (result.status) {
    case "saved":
      // The database holds the earlier change now: the newer one goes on top of it.
      deps.keep({ ...now, rev: result.rev, synced: { t: earlier.t, undo: earlier.undo }, unanswered: undefined });
      return { status: "saved" };
    case "stale":
      deps.keep({ ...now, unanswered: undefined });
      return { status: "stale" };
    case "refused":
      // Refused as it is now: let it go and send the newer change, which carries it, the usual way.
      deps.keep({ ...now, unanswered: undefined });
      return { status: "again" };
    case "deleted":
      return { status: "deleted" };
    case "error":
    case "off":
      return { status: "offline" };
    default:
      return unknownOutcome(result);
  }
}

/**
 * Every PushOutcome needs its own case above. A new one (as #131's "deleted"
 * was) is a type error here until it is mapped, so it can never pass as
 * offline and be retried forever.
 */
function unknownOutcome(result: never): never {
  throw new Error(`lost-reply: unmapped save outcome ${JSON.stringify(result)}`);
}
