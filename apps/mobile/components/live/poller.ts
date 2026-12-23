// Keeps one event's public copy up to date while the app is on screen. Every tick asks the
// server for the event's revision first (GET /api/v1/events/:id/rev, a few bytes) and reads
// the whole public copy only when the revision moved. In the background it asks nothing.
// Pure: the reads, the clock, the timers and AppState are passed in, so tests drive it.

import type { SignupSummary } from "@runout/api/contract";
import { isNewer } from "@runout/domain/sync";
import type { Fetched } from "../../lib/public-event.ts";
import { parseEvent, updatedAtOf, type LiveEvent } from "./model.ts";

/** Well inside the 10 s a saved result has to reach the phone. */
export const POLL_MS = 5000;
/** The sign-up list changes without a new revision (players sign up, not the director). */
export const SUMMARY_MS = 30_000;

export type RevRead =
  | { kind: "rev"; rev: number | null }
  /** No answer: the phone is offline or the server stalled. Nothing else is asked this tick. */
  | { kind: "offline" }
  /** The server answered without a revision (route off, an error): read the copy directly. */
  | { kind: "unknown" };

export type SummaryRead = { kind: "summary"; summary: SignupSummary | null } | { kind: "failed" };

export type Load = "loading" | "ready" | "missing" | "deleted" | "unreadable" | "error";

export type Snapshot = {
  event: LiveEvent | null;
  load: Load;
  summary: SignupSummary | null;
  /** True once a sign-up summary read has answered, so a null summary means the server has none. */
  summaryRead: boolean;
  /** When the last tick that reached Runout finished. */
  lastGood: number | null;
  /** Ticks in a row that reached nothing. */
  failures: number;
  /** When the latest tick finished. */
  checkedAt: number;
};

export type AppStateLike = {
  /** Null or undefined before the platform has said (some web builds). */
  currentState: string | null | undefined;
  addEventListener(type: "change", listener: (state: string) => void): { remove(): void };
};

export type PollerDeps = {
  readRev: (signal: AbortSignal) => Promise<RevRead>;
  readState: (signal: AbortSignal) => Promise<Fetched>;
  readSummary: (signal: AbortSignal) => Promise<SummaryRead>;
  appState: AppStateLike;
  onChange: (snapshot: Snapshot) => void;
  now?: () => number;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
  pollMs?: number;
  summaryMs?: number;
};

/** iOS reports "unknown" on a cold start, so only a state that means out of sight stops polling. */
export const inSight = (state: string | null | undefined) => state !== "background" && state !== "inactive";

export function createPoller(deps: PollerDeps) {
  const now = deps.now ?? Date.now;
  const every = deps.setInterval ?? ((fn: () => void, ms: number) => globalThis.setInterval(fn, ms));
  const stopTimer = deps.clearInterval ?? ((h: unknown) => globalThis.clearInterval(h as ReturnType<typeof globalThis.setInterval>));
  const pollMs = deps.pollMs ?? POLL_MS;
  const summaryMs = deps.summaryMs ?? SUMMARY_MS;

  let snap: Snapshot = { event: null, load: "loading", summary: null, summaryRead: false, lastGood: null, failures: 0, checkedAt: 0 };
  /** The revision the shown copy was read at. undefined: the copy has never been read. */
  let seenRev: number | null | undefined = undefined;
  let summaryAt: number | null = null;
  let pending: AbortController | null = null;
  let timer: unknown = null;
  let sub: { remove(): void } | null = null;
  let stopped = true;

  const emit = (next: Partial<Snapshot>) => {
    snap = { ...snap, ...next };
    deps.onChange(snap);
  };

  // The sign-up list matters before play starts; after that it is read no more.
  const wantsSummary = (at: number, event: LiveEvent | null) => {
    const t = event?.kind === "lives" ? event.t : null;
    const before = !t || (t.status === "setup" && !t.cancelled);
    return before && (summaryAt === null || at - summaryAt >= summaryMs);
  };

  // A tick stopped part way (the app went to the background, the screen closed) changes
  // nothing: its read was cut off, not lost.
  async function tick(): Promise<void> {
    if (stopped || pending || !inSight(deps.appState.currentState)) return;
    const request = new AbortController();
    pending = request;
    try {
      const rev = await deps.readRev(request.signal);
      if (stopped || request.signal.aborted) return;
      if (rev.kind === "offline") {
        const at = now();
        emit({ failures: snap.failures + 1, checkedAt: at, load: snap.load === "loading" ? "error" : snap.load });
        return;
      }
      const changes: Partial<Snapshot> = {};
      const mustRead = rev.kind === "unknown" || seenRev === undefined || rev.rev !== seenRev;
      if (mustRead) {
        const got = await deps.readState(request.signal);
        if (stopped || request.signal.aborted) return;
        if (got.status === "error") {
          const at = now();
          emit({ failures: snap.failures + 1, checkedAt: at, load: snap.load === "loading" ? "error" : snap.load });
          return;
        }
        seenRev = rev.kind === "rev" ? rev.rev : undefined;
        if (got.status === "deleted") {
          changes.event = null;
          changes.load = "deleted";
        } else if (got.status === "missing") {
          // Not published (yet): a copy already shown stays, since a later read decides.
          if (!snap.event) changes.load = "missing";
        } else {
          const next = parseEvent(got.state);
          if (!next) {
            if (!snap.event) changes.load = "unreadable";
          } else {
            // Only ever forwards, so a slow reply never puts an older state back.
            const current = snap.event && snap.event.kind === next.kind ? { updatedAt: updatedAtOf(snap.event) } : null;
            if (isNewer({ updatedAt: updatedAtOf(next) }, current)) changes.event = next;
            changes.load = "ready";
          }
        }
      }
      const before = now();
      if (wantsSummary(before, changes.event !== undefined ? changes.event : snap.event)) {
        const s = await deps.readSummary(request.signal);
        if (stopped || request.signal.aborted) return;
        if (s.kind === "summary") {
          changes.summary = s.summary;
          changes.summaryRead = true;
          summaryAt = before;
        }
      }
      const at = now();
      emit({ ...changes, lastGood: at, failures: 0, checkedAt: at });
    } finally {
      if (pending === request) pending = null;
    }
  }

  const startTimer = () => {
    if (timer === null) timer = every(() => void tick(), pollMs);
  };
  const clearTimer = () => {
    if (timer !== null) stopTimer(timer);
    timer = null;
  };

  return {
    tick,
    snapshot: () => snap,
    start() {
      if (!stopped) return;
      stopped = false;
      sub = deps.appState.addEventListener("change", (state) => {
        if (inSight(state)) {
          startTimer();
          // Back on screen: catch up now rather than at the next tick.
          void tick();
        } else {
          clearTimer();
          pending?.abort();
        }
      });
      if (inSight(deps.appState.currentState)) {
        startTimer();
        void tick();
      }
    },
    stop() {
      stopped = true;
      clearTimer();
      sub?.remove();
      sub = null;
      pending?.abort();
      pending = null;
    },
  };
}
