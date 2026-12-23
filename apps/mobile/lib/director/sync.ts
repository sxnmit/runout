// DMS1 STUB (test-first). Contract: apps/mobile/tests/dms1-contract.md, "lib/director/sync.ts".
// Sends each event's unsent change: one save at a time per event, the same Idempotency-Key on
// every retry, a lost reply resent before a newer change (decision 0019), a refusal kept until
// the next change, a conflict adopted with CONFLICT. Pure: store and server are passed in.

import type { SaveState } from "@runout/domain/director/save-state";
import type { DirectorServer } from "./server.ts";
import type { DirectorStore } from "./store.ts";

/** How often an open director screen asks for the server's revision (the web's director follow time, 5 s). Here so Node tests can read it. */
export const REV_POLL_MS = 0;

export type SyncDeps = {
  store: DirectorStore;
  server: DirectorServer;
  /** A new save id (crypto.randomUUID on the phone). */
  newSaveId: () => string;
};

/** What a check of the server's revision found. */
export type CheckResult = "same" | "updated" | "offline" | "refused" | "deleted";

export type DirectorSync = {
  /** Where this event's saving stands. Before anything is sent: "saved" if the copy has nothing unsent, else "offline". */
  state(id: string): SaveState;
  /** Called on every state change. Returns the unsubscribe. */
  subscribe(listener: (id: string, state: SaveState) => void): () => void;
  /** Sends the stored copy's unsent change, if any. Waits for a save already running for this event, then sends what is still unsent. */
  send(id: string): Promise<SaveState>;
  /** On app open and on reconnect: every event with an unsent change, oldest change first, one at a time. Stops at the first "offline". */
  flushAll(): Promise<void>;
  /** One poll: GET /rev, and when the server is ahead and nothing is unsent here, load and adopt its copy. With something unsent, sends it instead. */
  check(id: string): Promise<CheckResult>;
};

export function createDirectorSync(deps: SyncDeps): DirectorSync {
  const notBuilt = (name: string): never => {
    throw new Error(`DMS1: DirectorSync.${name} is not built yet (${typeof deps.store})`);
  };
  return {
    state: () => notBuilt("state"),
    subscribe: () => notBuilt("subscribe"),
    send: async () => notBuilt("send"),
    flushAll: async () => notBuilt("flushAll"),
    check: async () => notBuilt("check"),
  };
}
