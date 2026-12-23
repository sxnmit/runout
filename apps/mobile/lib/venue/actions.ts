// POS2 (tests/pos2-contract.md): start, end and move table time, open and rename a tab.
// One action at a time. Nothing is sent offline and nothing is queued for later. A write
// the server refuses shows the server's words and changes nothing; a write with no answer
// is never sent again by itself: the floor is read again and staff check it first.
// Test-first stub: the Builder fills it in.

import type { FloorClient } from "./client.ts";
import type { FloorSnapshot } from "./poller.ts";

export const OFFLINE_NO_ACTIONS = "You're offline. Nothing was sent. Try again when you're back online.";
export const NOT_LOADED = "The floor hasn't loaded yet.";
export const BUSY = "Wait for the last change to finish.";
export const UNSURE = "Couldn't tell if that went through. Check the floor before trying again.";

export type ActionNoteKind = "done" | "refused" | "unsure" | "blocked" | "invalid";
export type ActionResult = { ok: true; note: string } | { ok: false; kind: Exclude<ActionNoteKind, "done">; message: string };
export type ActionState = { busy: boolean; note: string | null; kind: ActionNoteKind | null };

export type FloorActionsDeps = {
  client: FloorClient;
  venueId: string;
  /** The floor poller's snapshot and refresh. */
  floor: { snapshot(): FloorSnapshot; refresh(): Promise<void> };
  onChange?: (state: ActionState) => void;
};

export type FloorActions = {
  state(): ActionState;
  start(input: { tableId: string; rateId: string; label?: string | null; tabId?: string | null }): Promise<ActionResult>;
  end(tableTimeId: string): Promise<ActionResult>;
  move(tableTimeId: string, tableId: string, rateId?: string | null): Promise<ActionResult>;
  openTab(label: string): Promise<ActionResult>;
  renameTab(tabId: string, label: string): Promise<ActionResult>;
};

/** Notes after a success, in these words. */
export const notes = {
  started: (table: string) => `Started ${table}.`,
  ended: (table: string, amount: string) => `Stopped ${table} at ${amount}.`,
  moved: (to: string) => `Moved to ${to}.`,
  opened: (label: string) => `Tab opened: ${label}.`,
  renamed: (label: string) => `Tab renamed: ${label}.`,
};

/** Whether action buttons are on: online, a floor shown (load ready, or error with the floor kept), nothing pending. */
export function canAct(snapshot: FloorSnapshot, busy: boolean): boolean {
  void snapshot;
  void busy;
  throw new Error("POS2: canAct is not built yet");
}

/** "Offline, last updated 9:42 PM" (venue clock) while offline with a floor; "Offline. The floor hasn't loaded yet." with none; null online. */
export function freshnessLine(snapshot: FloorSnapshot, hour12: boolean): string | null {
  void snapshot;
  void hour12;
  throw new Error("POS2: freshnessLine is not built yet");
}

export function createFloorActions(deps: FloorActionsDeps): FloorActions {
  void deps;
  throw new Error("POS2: createFloorActions is not built yet");
}
