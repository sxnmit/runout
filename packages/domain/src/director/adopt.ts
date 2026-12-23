// DMS1 STUB (test-first). Contract: apps/mobile/tests/dms1-contract.md.
// Moved here from apps/events/lib/adopt.ts by the Builder (same rules, same words), and
// apps/events/lib/adopt.ts then imports from @runout/domain/director/adopt.
// What a device's undo steps become when it takes a newer copy of the event from the server.

import type { Saved, Stored } from "./save-state.ts";

const notBuilt = (name: string): never => {
  throw new Error(`DMS1: ${name} is not built yet`);
};

/** True if two copies differ only in when they were last touched (key order ignored). */
export function sameState(a: Stored, b: Stored): boolean {
  return notBuilt(`sameState(${a.id}, ${b.id})`);
}

/** This device's copy after taking `theirs`, the server's copy at `rev`. Unsent changes are dropped with their undo steps. */
export function adopt<T extends Stored>(mine: Saved<T>, theirs: T, rev: number): Saved<T> {
  return notBuilt(`adopt(${mine.t.id}, ${theirs.id}, ${rev})`);
}
