"use client";

// Keeps, on this device only, when it first saw each match on its table, and the
// director's limit for a long match (#255, docs/decisions/0021-match-clock.md).
// Nothing here goes into the event, the database or the public copy.

import { useEffect, useState, useSyncExternalStore } from "react";
import type { PublicTournament } from "@runout/domain/engine";
import {
  LONG_MATCH_DEFAULT_MIN,
  checkLongMatchLimit,
  readWatch,
  tableClock,
  watchTables,
  type TableClock,
  type TableWatch,
} from "@runout/domain/match-clock";
import { lastHeard } from "./heard.ts";
import type { Sync } from "./use-event.ts";

const PREFIX = "runout:tables-seen:";
const LIMIT_KEY = "runout:long-match-min";
/** How often an open director screen looks again. The cards show whole minutes, so this is plenty. */
export const TICK_MS = 30_000;
/** How soon a screen woken from sleep looks again while it waits to hear from the database. */
const RECHECK_MS = 5_000;
/** A record no screen has looked at for this long is removed, so finished events don't pile up. */
const FORGET_MS = 14 * 24 * 60 * 60_000;

const cache = new Map<string, TableWatch | null>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());
let pruned = false;

function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function loadWatch(eventId: string): TableWatch | null {
  if (!cache.has(eventId)) cache.set(eventId, readWatch(readJson(PREFIX + eventId)));
  return cache.get(eventId) ?? null;
}

/** Keeps the record for the screen even if the browser won't store it: the times then last until a reload. */
export function saveWatch(eventId: string, w: TableWatch): void {
  cache.set(eventId, w);
  try {
    localStorage.setItem(PREFIX + eventId, JSON.stringify(w));
  } catch {
    // Storage full or blocked: the clock is a nudge, not worth a warning.
  }
  notify();
}

/** Removes other events' records that no screen has looked at for FORGET_MS. */
export function forgetOld(now: number, keep: string): void {
  try {
    const stale: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(PREFIX) || key === PREFIX + keep) continue;
      const w = readWatch(readJson(key));
      if (!w || now - w.checkedAt > FORGET_MS) stale.push(key);
    }
    for (const key of stale) {
      localStorage.removeItem(key);
      cache.delete(key.slice(PREFIX.length));
    }
  } catch {
    // Nothing to clean when storage can't be read.
  }
}

export function loadLimit(): number {
  const raw = readJson(LIMIT_KEY);
  const checked = typeof raw === "number" ? checkLongMatchLimit(raw) : null;
  return checked?.ok ? checked.minutes : LONG_MATCH_DEFAULT_MIN;
}

/** Sets the limit on this device. Takes effect at once on every open screen. */
export function saveLimit(minutes: number): { ok: true } | { ok: false; error: string } {
  const checked = checkLongMatchLimit(minutes);
  if (!checked.ok) return checked;
  try {
    localStorage.setItem(LIMIT_KEY, JSON.stringify(checked.minutes));
  } catch {
    return { ok: false, error: "This phone could not keep that setting. Free up storage and try again." };
  }
  notify();
  return { ok: true };
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  // Another tab of the app changed a record or the limit.
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key.startsWith(PREFIX)) cache.clear();
    if (e.key === null || e.key.startsWith(PREFIX) || e.key === LIMIT_KEY) fn();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", onStorage);
  };
}

/** A number that changes every `everyMs`, and as soon as the screen is shown again. */
function useTick(everyMs: number): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) setN((x) => x + 1);
    };
    const timer = setInterval(tick, everyMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [everyMs]);
  return n;
}

/**
 * Looks at the event's tables while the director screen is open: when a match
 * goes on a table, when a result takes it off, and every TICK_MS. Call it once,
 * on the director screen, whatever tab is showing, so a match that goes on
 * during a draw or on another tab is still seen at once. `t` is null while the
 * event is loading. Looks made while the app is still checking an opened copy
 * against the database (`sync` "saving") don't count as watching, and after a
 * gap no look does until the database has answered a question asked since
 * (see watchTables). With no database (`sync` "local") this device's copy is
 * the only one, so it is always current.
 */
export function useWatchTables(eventId: string, t: PublicTournament | null, sync: Sync): void {
  const tick = useTick(TICK_MS);
  const [recheck, setRecheck] = useState(0);
  const trusted = sync !== "saving";
  const local = sync === "local";
  useEffect(() => {
    if (!t) return;
    const now = Date.now();
    if (!pruned) {
      pruned = true;
      forgetOld(now, eventId);
    }
    const w = watchTables(loadWatch(eventId), t, now, trusted, local ? now : lastHeard(eventId));
    saveWatch(eventId, w);
    if (w.wokeAt == null) return;
    // Woken and still waiting to hear from the database: look again soon, not only at the next tick.
    const timer = setTimeout(() => {
      if (!document.hidden) setRecheck((n) => n + 1);
    }, RECHECK_MS);
    return () => clearTimeout(timer);
  }, [eventId, t, trusted, local, tick, recheck]);
}

function useWatch(eventId: string): TableWatch | null {
  return useSyncExternalStore(
    subscribe,
    () => loadWatch(eventId),
    () => null,
  );
}

export function useLongMatchLimit(): number {
  return useSyncExternalStore(subscribe, loadLimit, () => LONG_MATCH_DEFAULT_MIN);
}

/**
 * Every table's clock as of the screen's last look. Reading the time from the
 * record, not the wall clock, keeps all cards in step and the render pure.
 */
export function useTableClocks(eventId: string): TableClock[] {
  const w = useWatch(eventId);
  const limit = useLongMatchLimit();
  if (!w) return [];
  return Object.values(w.on)
    .map((seen) => tableClock(seen, w.checkedAt, limit))
    .sort((a, b) => a.table - b.table);
}

export function useTableClock(eventId: string, matchId: string): TableClock | null {
  const w = useWatch(eventId);
  const limit = useLongMatchLimit();
  const seen = w?.on[matchId];
  return w && seen ? tableClock(seen, w.checkedAt, limit) : null;
}
