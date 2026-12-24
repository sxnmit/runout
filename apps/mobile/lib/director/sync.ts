// Sends each event's unsent change: one save at a time per event, the same Idempotency-Key on
// every retry, a lost reply resent before a newer change (decision 0019), a refusal kept until
// the next change, a conflict adopted with CONFLICT. Pure: store and server are passed in.
// Contract: apps/mobile/tests/dms1-contract.md, "lib/director/sync.ts".

import { adopt } from "@runout/domain/director/adopt";
import {
  CONFLICT,
  DELETED_NOTE,
  afterSaved,
  fitsUnanswered,
  markSending,
  refusalNote,
  stepFor,
  type SaveState,
  type Saved,
  type Stored,
} from "@runout/domain/director/save-state";
import type { DirectorServer } from "./server.ts";
import type { DirectorStore } from "./store.ts";

/** How often an open director screen asks for the server's revision (the web's director follow time, 5 s). Here so Node tests can read it. */
export const REV_POLL_MS = 5000;

export type SyncDeps = {
  store: DirectorStore;
  server: DirectorServer;
  /** A new save id (lib/random.ts newSaveId: expo-crypto on the phone). */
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

const SAVED: SaveState = { status: "saved", message: null };
const OFFLINE: SaveState = { status: "offline", message: null };
/** More rounds than one send can need (a resent lost reply, then the newer change, then one made meanwhile). */
const MAX_ROUNDS = 8;

/** The save a copy still waits on, when its reply was lost: resent first, with its own save id (decision 0019). */
function waitingOn<T extends Stored>(copy: Saved<T>): Saved<T> | null {
  const earlier = copy.unanswered;
  if (!earlier || earlier.saveId === copy.saveId || !fitsUnanswered(earlier, copy)) return null;
  return { ...copy, t: earlier.t, rev: earlier.rev, saveId: earlier.saveId, undo: copy.undo.slice(0, earlier.undo) };
}

const withoutUnanswered = <T extends Stored>(now: Saved<T> | null): Saved<T> | null => {
  if (!now || !now.unanswered) return now;
  const rest = { ...now };
  delete rest.unanswered;
  return rest;
};

export function createDirectorSync(deps: SyncDeps): DirectorSync {
  const { store, server, newSaveId } = deps;
  const states = new Map<string, SaveState>();
  const listeners = new Set<(id: string, state: SaveState) => void>();
  // One conversation with the server per event at a time.
  const turns = new Map<string, Promise<unknown>>();
  // The save id the server refused for good, per event: not sent again until a change gives a
  // new one. Kept in memory only, as decision 0018: a restart tries it once more.
  const refusedId = new Map<string, string>();
  // Events the server says were deleted. Nothing is sent for them again.
  const deleted = new Set<string>();

  const set = (id: string, next: SaveState): SaveState => {
    const was = states.get(id);
    states.set(id, next);
    if (!was || was.status !== next.status || was.message !== next.message) for (const listener of [...listeners]) listener(id, next);
    return next;
  };
  const state = (id: string): SaveState => states.get(id) ?? (deleted.has(id) ? { status: "deleted", message: DELETED_NOTE } : SAVED);

  const inTurn = <R>(id: string, work: () => Promise<R>): Promise<R> => {
    const run = (turns.get(id) ?? Promise.resolve()).then(work, work);
    turns.set(
      id,
      run.catch(() => undefined),
    );
    return run;
  };

  /** Loads the server's copy and adopts it. "kept": a change landed here meanwhile, so it was left for the next save. */
  const takeServerCopy = async (id: string, key: string, onlyIfNothingUnsent: boolean): Promise<"taken" | "kept" | "offline" | { refused: string }> => {
    const loaded = await server.load({ id, key });
    if (loaded.status === "refused") return { refused: refusalNote(loaded.code, loaded.message) };
    if (loaded.status !== "loaded" || !loaded.event || loaded.event.id !== id) return "offline";
    const theirs = loaded.event as unknown as Stored;
    let kept = false;
    await store.update<Stored>(id, (now) => {
      if (!now || (onlyIfNothingUnsent && now.unsent)) {
        kept = true;
        return now;
      }
      return adopt(now, theirs, loaded.rev);
    });
    return kept ? "kept" : "taken";
  };

  const sendNow = async (id: string): Promise<SaveState> => {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      if (deleted.has(id)) return state(id);
      const copy = await store.load(id);
      if (!copy) return state(id);
      if (!copy.unsent) {
        // A conflict's line stays up until the director's next change.
        return state(id).status === "stale" ? state(id) : set(id, SAVED);
      }
      if (copy.saveId && refusedId.get(id) === copy.saveId) return state(id);

      let sending = waitingOn(copy);
      if (!sending) {
        // Record the save id before it goes out, so a lost reply is resent with the same one, after a restart too.
        let marked = false;
        const out = await store.update<Stored>(id, (now) => {
          // A tap landed since the read: go round again and send the newest copy.
          if (!now || !now.unsent || now.saveId !== copy.saveId) return now;
          marked = true;
          return markSending(now, newSaveId);
        });
        if (!marked || !out.saved) continue;
        sending = out.saved;
      }

      set(id, { status: "saving", message: null });
      const saveId = sending.saveId ?? newSaveId();
      const answer = await server.save({ id, key: sending.key, event: sending.t, baseRev: sending.rev ?? 0, saveId });
      const step = stepFor(answer);
      switch (step.do) {
        case "done": {
          const done = sending;
          await store.update<Stored>(id, (now) => now && afterSaved(now, done, step.rev));
          continue;
        }
        case "retry":
          return set(id, OFFLINE);
        case "stop":
          refusedId.set(id, saveId);
          // The refused save was not stored, so it is no longer one to wait on.
          await store.update<Stored>(id, withoutUnanswered);
          return set(id, { status: "refused", message: step.message });
        case "adopt": {
          const taken = await takeServerCopy(id, sending.key, false);
          if (taken === "offline") return set(id, OFFLINE);
          if (typeof taken === "object") return set(id, { status: "refused", message: taken.refused });
          return set(id, { status: "stale", message: CONFLICT });
        }
        case "gone":
          deleted.add(id);
          return set(id, { status: "deleted", message: DELETED_NOTE });
      }
    }
    return state(id);
  };

  const checkNow = async (id: string): Promise<CheckResult> => {
    if (deleted.has(id)) return "deleted";
    const copy = await store.load(id);
    if (!copy) return "same";
    if (copy.unsent) {
      const after = await sendNow(id);
      switch (after.status) {
        case "saved":
        case "saving":
          return "same";
        case "stale":
          return "updated";
        case "offline":
          return "offline";
        case "refused":
          return "refused";
        case "deleted":
          return "deleted";
      }
    }
    const rev = await server.rev(id);
    if (rev.status !== "rev") return "offline";
    if (rev.rev === null || rev.rev <= (copy.rev ?? 0)) return "same";
    const taken = await takeServerCopy(id, copy.key, true);
    if (taken === "taken") {
      set(id, SAVED);
      return "updated";
    }
    if (taken === "kept") return "same";
    return typeof taken === "object" ? "refused" : taken;
  };

  return {
    state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    send: (id) => inTurn(id, () => sendNow(id)),
    async flushAll() {
      const rows = (await store.list()).filter((r) => r.unsent && !deleted.has(r.id));
      rows.sort((a, b) => a.updatedAt - b.updatedAt);
      for (const row of rows) {
        const after = await inTurn(row.id, () => sendNow(row.id));
        if (after.status === "offline") return;
      }
    },
    check: (id) => inTurn(id, () => checkNow(id)),
  };
}
