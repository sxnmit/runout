// DMS1 STUB (test-first). Contract: apps/mobile/tests/dms1-contract.md, "lib/director/use-director-event.ts".
// The hook every director tab uses: the copy, its save state, apply, undo. Wraps
// createEventController (event-core.ts) on the phone's store and sync, polls sync.check every
// REV_POLL_MS (sync.ts) while the screen is open and the app is in the foreground, and calls
// sync.flushAll when the app comes back to the foreground.

import type { SaveState, Saved, Stored } from "@runout/domain/director/save-state";
import type { ApplyResult } from "./event-core.ts";

export type DirectorEvent<T extends Stored> = {
  saved: Saved<T> | null;
  /** "loading" until the copy is read; "missing" when it isn't on this phone. */
  status: "loading" | "ready" | "missing";
  save: SaveState;
  apply: (fn: (t: T) => T, opts?: { undoable?: boolean }) => Promise<ApplyResult>;
  undo: () => Promise<boolean>;
  canUndo: boolean;
};

export function useDirectorEvent<T extends Stored>(id: string): DirectorEvent<T> {
  throw new Error(`DMS1: useDirectorEvent(${id}) is not built yet`);
}
