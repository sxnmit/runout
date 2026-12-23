// POS2 (tests/pos2-contract.md): keeps one venue's floor up to date while the app is on
// screen: a read at once, then every FLOOR_POLL_MS in the foreground, none in the
// background, a catch-up read on coming back. The last floor read for a venue is kept in
// memory only (tab names are customers' names: never on disk), so reopening the floor
// shows it at once. Pure: reads, clock, timers and AppState are passed in.

import type { FloorReply } from "@runout/api/venue-floor-contract";
import type { ApiCall } from "../api.ts";
import type { Received } from "./floor-view.ts";

export const FLOOR_POLL_MS = 5000;

/**
 * - loading: nothing read yet. ready: a floor is shown.
 * - gone: the venue answered not-found (not on its staff any more, or no such venue): the
 *   floor is cleared, `message` is the server's words.
 * - signed-out: not-signed-in. unavailable: use-legacy or no-server.
 * - error: any other refusal; a floor already shown stays, `message` says why.
 * Offline and timeout never change `load`: they set `online` false and keep the floor.
 */
export type FloorLoad = "loading" | "ready" | "gone" | "signed-out" | "unavailable" | "error";

export type FloorSnapshot = {
  venueId: string;
  received: Received | null;
  load: FloorLoad;
  /** False after a read that got no answer (offline, timeout), true again after one that did. */
  online: boolean;
  /** Phone clock when the shown floor arrived. */
  lastGoodMs: number | null;
  message: string | null;
};

export type AppStateLike = {
  currentState: string | null | undefined;
  addEventListener(type: "change", listener: (state: string) => void): { remove(): void };
};

/** The app's memory of the last floor read per venue. Never written to the device. */
export type FloorMemory = {
  get(venueId: string): Received | null;
  set(venueId: string, received: Received): void;
  /** A venue that answered not-found is forgotten at once. */
  forget(venueId: string): void;
  /** Sign-out forgets every venue. */
  clear(): void;
};

export function createFloorMemory(): FloorMemory {
  const kept = new Map<string, Received>();
  return {
    get: (venueId) => kept.get(venueId) ?? null,
    set: (venueId, received) => void kept.set(venueId, received),
    forget: (venueId) => void kept.delete(venueId),
    clear: () => kept.clear(),
  };
}

export type FloorPollerDeps = {
  venueId: string;
  read: (signal: AbortSignal) => Promise<ApiCall<FloorReply>>;
  appState: AppStateLike;
  memory: FloorMemory;
  onChange: (snapshot: FloorSnapshot) => void;
  now?: () => number;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
  pollMs?: number;
};

export type FloorPoller = {
  /** One read now, unless one is already running or the app is out of sight. */
  tick(): Promise<void>;
  /** A read now, for after an action; waits for one already running, then reads again. */
  refresh(): Promise<void>;
  snapshot(): FloorSnapshot;
  start(): void;
  stop(): void;
};

/** Out of sight: in the background, or on the way there (iOS's inactive). */
const outOfSight = (state: string | null | undefined) => state === "background" || state === "inactive";

export function createFloorPoller(deps: FloorPollerDeps): FloorPoller {
  const { venueId, memory } = deps;
  const now = deps.now ?? (() => Date.now());
  const every = deps.setInterval ?? ((fn: () => void, ms: number) => setInterval(fn, ms));
  const unevery = deps.clearInterval ?? ((handle: unknown) => clearInterval(handle as ReturnType<typeof setInterval>));
  const pollMs = deps.pollMs ?? FLOOR_POLL_MS;

  const kept = memory.get(venueId);
  // A new object on every change and the same one in between, so a screen can subscribe to it.
  let snap: FloorSnapshot = kept
    ? { venueId, received: kept, load: "ready", online: true, lastGoodMs: kept.receivedAtMs, message: null }
    : { venueId, received: null, load: "loading", online: true, lastGoodMs: null, message: null };

  let started = false;
  let timer: unknown = null;
  let listener: { remove(): void } | null = null;
  let inFlight: { abort: AbortController; done: Promise<void> } | null = null;

  const change = (next: Partial<FloorSnapshot>) => {
    snap = { ...snap, ...next };
    deps.onChange(snap);
  };

  const inSight = () => !outOfSight(deps.appState.currentState);

  function apply(result: ApiCall<FloorReply>) {
    if (result.ok) {
      const shown = snap.received;
      // An older answer (a slow read overtaken by a newer one) never replaces a newer floor.
      if (shown && Date.parse(result.data.asOf) < Date.parse(shown.reply.asOf)) {
        if (!snap.online) change({ online: true });
        return;
      }
      const received: Received = { reply: result.data, receivedAtMs: now() };
      memory.set(venueId, received);
      change({ received, load: "ready", online: true, lastGoodMs: received.receivedAtMs, message: null });
      return;
    }
    switch (result.code) {
      case "cancelled":
        return;
      case "offline":
      case "timeout":
        // No answer: keep whatever is shown, and say it may be out of date.
        change({ online: false });
        return;
      case "not-found":
        // Not on this venue's staff any more: customers' tab names leave the screen and memory.
        memory.forget(venueId);
        change({ received: null, load: "gone", online: true, lastGoodMs: null, message: result.message });
        return;
      case "not-signed-in":
        memory.forget(venueId);
        change({ received: null, load: "signed-out", online: true, lastGoodMs: null, message: result.message });
        return;
      case "use-legacy":
      case "no-server":
        change({ load: "unavailable", online: true, message: result.message });
        return;
      default:
        change({ load: "error", online: true, message: result.message });
    }
  }

  /** Starts a read when none runs and the app is in front. Calls `read` before its first await. */
  function readNow(): Promise<void> {
    if (!started || inFlight || !inSight()) return inFlight?.done ?? Promise.resolve();
    const abort = new AbortController();
    const mine = {
      abort,
      done: deps.read(abort.signal).then(
        (result) => {
          // A read stopped by stop() or by going to the background changes nothing.
          if (!abort.signal.aborted) apply(result);
        },
        () => {
          if (!abort.signal.aborted) change({ online: false });
        },
      ).finally(() => {
        if (inFlight === mine) inFlight = null;
      }),
    };
    inFlight = mine;
    return mine.done;
  }

  function cancelRead() {
    if (!inFlight) return;
    inFlight.abort.abort();
    inFlight = null;
  }

  function runTimer() {
    if (timer === null) timer = every(() => void readNow(), pollMs);
  }

  function stopTimer() {
    if (timer !== null) unevery(timer);
    timer = null;
  }

  function onAppState(state: string) {
    if (!started) return;
    if (outOfSight(state)) {
      stopTimer();
      cancelRead();
    } else {
      runTimer();
      void readNow();
    }
  }

  return {
    tick: async () => {
      if (inFlight) return;
      await readNow();
    },
    refresh: async () => {
      while (inFlight) await inFlight.done;
      await readNow();
    },
    snapshot: () => snap,
    start() {
      if (started) return;
      started = true;
      listener = deps.appState.addEventListener("change", onAppState);
      if (inSight()) {
        runTimer();
        void readNow();
      }
    },
    stop() {
      started = false;
      listener?.remove();
      listener = null;
      stopTimer();
      cancelRead();
    },
  };
}
