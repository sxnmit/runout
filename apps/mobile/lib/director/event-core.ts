// One open event on the director screen, without React: apply(fn) runs an engine function on
// the copy, stores it and sends it; undo takes back the last step from either device.
// lib/director/use-director-event.ts wraps this in a hook for the tabs.
// Contract: apps/mobile/tests/dms1-contract.md, "lib/director/event-core.ts".

import { DELETED_NOTE, nextChange, undoChange, type Saved, type Stored } from "@runout/domain/director/save-state";
import type { DirectorStore } from "./store.ts";
import type { DirectorSync } from "./sync.ts";

export type ApplyResult = { ok: true } | { ok: false; message: string };

export type EventController<T extends Stored> = {
  /** Loads the copy from this phone and, if it has an unsent change, sends it (unsent saves go on open). Null: not on this phone. */
  open(): Promise<Saved<T> | null>;
  current(): Saved<T> | null;
  /**
   * Runs `fn` on the current copy. A thrown Error leaves everything as it was and answers its
   * message (the engine's own words). Returning the same object is no change. Otherwise the new
   * copy gets a new save id, is stored, then sent. Refused while the event is deleted.
   */
  apply(fn: (t: T) => T, opts?: { undoable?: boolean }): Promise<ApplyResult>;
  /** Takes back the last step (this phone's or another device's, see adopt) as a new change. False with nothing to undo. */
  undo(): Promise<boolean>;
  canUndo(): boolean;
  /** One poll through sync.check, then the copy is read again from this phone. */
  refresh(): Promise<void>;
  /** Reads the copy again from this phone (after a save or a poll changed it). */
  reread(): Promise<Saved<T> | null>;
};

export const NOT_HERE = "This event isn't on this phone any more.";
export const NOT_STORED = "This phone couldn't store that change, so it wasn't made. Free up some space on the phone and try again.";
const SOMETHING_WRONG = "That change didn't work. Nothing was changed.";

export function createEventController<T extends Stored>(deps: {
  id: string;
  store: DirectorStore;
  sync: DirectorSync;
  newSaveId: () => string;
  /** Called whenever the copy held here changes. */
  onChange?: (saved: Saved<T> | null) => void;
  /** The clock for an undo step's updatedAt. */
  now?: () => number;
}): EventController<T> {
  const { id, store, sync, newSaveId, onChange } = deps;
  const now = deps.now ?? Date.now;
  let held: Saved<T> | null = null;

  const hold = (next: Saved<T> | null) => {
    if (next === held) return held;
    held = next;
    onChange?.(held);
    return held;
  };
  const reread = async () => hold(await store.load<T>(id));

  /** Stores `change` of the newest copy, then sends it. */
  const commit = async (change: (copy: Saved<T>) => Saved<T> | null): Promise<ApplyResult | null> => {
    let changed = false;
    const out = await store.update<T>(id, (copy) => {
      if (!copy) return null;
      const next = change(copy);
      changed = next !== null && next !== copy;
      return next;
    });
    if (!out.saved) return { ok: false, message: NOT_HERE };
    if (!changed) {
      hold(out.saved);
      return null;
    }
    if (!out.stored) {
      // Not kept, so not sent either: the screen goes back to what this phone holds.
      await reread();
      return { ok: false, message: NOT_STORED };
    }
    hold(out.saved);
    await sync.send(id);
    await reread();
    return { ok: true };
  };

  return {
    async open() {
      const copy = await reread();
      if (copy?.unsent) {
        await sync.send(id);
        return reread();
      }
      return copy;
    },
    current: () => held,
    async apply(fn, opts = {}) {
      if (sync.state(id).status === "deleted") return { ok: false, message: DELETED_NOTE };
      let failed: string | null = null;
      let same = false;
      const result = await commit((copy) => {
        let next: T;
        try {
          next = fn(copy.t);
        } catch (e) {
          failed = e instanceof Error && e.message ? e.message : SOMETHING_WRONG;
          return copy;
        }
        if (next === copy.t) {
          same = true;
          return copy;
        }
        return nextChange(copy, next, newSaveId(), opts);
      });
      if (failed !== null) return { ok: false, message: failed };
      if (same || result === null) return { ok: true };
      return result;
    },
    async undo() {
      if (sync.state(id).status === "deleted" || !held || held.undo.length === 0) return false;
      let none = false;
      const result = await commit((copy) => {
        const undone = undoChange(copy, newSaveId());
        if (!undone) {
          none = true;
          return copy;
        }
        // Touched now, so the list and the other devices see the newest change.
        return { ...undone, t: { ...undone.t, updatedAt: now() } };
      });
      return !none && result !== null && result.ok;
    },
    canUndo: () => (held?.undo.length ?? 0) > 0,
    async refresh() {
      await sync.check(id);
      await reread();
    },
    reread,
  };
}
