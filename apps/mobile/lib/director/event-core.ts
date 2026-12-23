// DMS1 STUB (test-first). Contract: apps/mobile/tests/dms1-contract.md, "lib/director/event-core.ts".
// One open event on the director screen, without React: apply(fn) runs an engine function on
// the copy, stores it and sends it; undo takes back the last step from either device.
// lib/director/use-director-event.ts wraps this in a hook for the tabs.

import type { Saved, Stored } from "@runout/domain/director/save-state";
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
};

export function createEventController<T extends Stored>(deps: { id: string; store: DirectorStore; sync: DirectorSync; newSaveId: () => string }): EventController<T> {
  const notBuilt = (name: string): never => {
    throw new Error(`DMS1: EventController.${name} is not built yet (${deps.id})`);
  };
  return {
    open: async () => notBuilt("open"),
    current: () => notBuilt("current"),
    apply: async () => notBuilt("apply"),
    undo: async () => notBuilt("undo"),
    canUndo: () => notBuilt("canUndo"),
    refresh: async () => notBuilt("refresh"),
  };
}
