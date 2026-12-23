// DMS1 STUB (test-first). Contract: apps/mobile/tests/dms1-contract.md, "lib/director/store.ts".
// The director's events on this phone. The event copy (with its undo steps) goes in the copy
// store; the director key goes ONLY in the key store (the device's secure store), under
// keyName(id). The key is never written into the copy store, the list, a log or a URL.
// Pure: both stores are passed in, so tests run it with stand-ins.

import type { Saved, Stored } from "@runout/domain/director/save-state";
import type { KeyStore } from "../session-store.ts";

/** Plain device storage for event copies (a file per event on the phone, the browser storage on web). */
export interface CopyStore {
  getItem(name: string): Promise<string | null>;
  setItem(name: string, value: string): Promise<void>;
  removeItem(name: string): Promise<void>;
}

/** One line of "Events I run on this phone". No key in it. */
export type DirectorRow = {
  id: string;
  name: string;
  date: string;
  updatedAt: number;
  kind: "lives" | "team";
  /** The event's own status: "setup", "running", "done" (cancelled shows as the event says). */
  status: string;
  /** True while this phone holds a change the server has not accepted. */
  unsent: boolean;
};

/** The secure store entry for an event's director key. Secure store keys allow only letters, digits, ".", "-" and "_". */
export const keyName = (id: string) => `runout_director-key.${id}`;
/** The copy store entry for an event's copy (without the key). */
export const copyName = (id: string) => `runout.director.${id}`;
/** The copy store entry for the list of events on this phone. */
export const INDEX_NAME = "runout.director.index";

export type DirectorStore = {
  /** Every event on this phone, most recently changed first. */
  list(): Promise<DirectorRow[]>;
  /** The copy joined with its key, or null when either is missing or broken. */
  load<T extends Stored = Stored>(id: string): Promise<Saved<T> | null>;
  /**
   * Stores the copy and its key. Undo is cut to UNDO_DEPTH; if the copy store refuses it
   * (full), it tries again with no undo steps. Answers false when the copy could not be stored.
   * Throws on an id that isn't an event id (a bug in the caller).
   */
  save<T extends Stored>(saved: Saved<T>): Promise<boolean>;
  /** Takes the copy, the key and the list line off this phone. The server's copy is not touched. */
  remove(id: string): Promise<void>;
};

export function createDirectorStore(deps: { copies: CopyStore; keys: KeyStore }): DirectorStore {
  const notBuilt = (name: string): never => {
    throw new Error(`DMS1: DirectorStore.${name} is not built yet (${typeof deps.copies}, ${typeof deps.keys})`);
  };
  return {
    list: async () => notBuilt("list"),
    load: async () => notBuilt("load"),
    save: async () => notBuilt("save"),
    remove: async () => notBuilt("remove"),
  };
}
