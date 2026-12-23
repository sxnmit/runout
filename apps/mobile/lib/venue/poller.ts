// POS2 (tests/pos2-contract.md): keeps one venue's floor up to date while the app is on
// screen: a read at once, then every FLOOR_POLL_MS in the foreground, none in the
// background, a catch-up read on coming back. The last floor read for a venue is kept in
// memory only (tab names are customers' names: never on disk), so reopening the floor
// shows it at once. Pure: reads, clock, timers and AppState are passed in.
// Test-first stub: the Builder fills it in.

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
  throw new Error("POS2: createFloorMemory is not built yet");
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

export function createFloorPoller(deps: FloorPollerDeps): FloorPoller {
  void deps;
  throw new Error("POS2: createFloorPoller is not built yet");
}
