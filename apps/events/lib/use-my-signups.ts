"use client";

// The "My sign-ups" list, kept current. The list itself lives on this device
// (my-signups.ts); this checks each event against the public reads (the
// sign-up summary, and the public copy when only it can tell "finished" or
// "deleted") and stores what it saw, so the page can show it again offline.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { myState, needsStatus, type MyState, type PublicStatus } from "@runout/domain/my-signups";
import { MY_SIGNUPS_KEY, readMySignups, updateMySignups, withoutEvent, withState, writeMySignups, type MySignupEntry } from "./my-signups";
import { fetchEventStatus, fetchSignupInfo } from "./signup-api";

const CHECK_EVERY_MS = 30_000;
/** Events checked at once. A long list is checked a few at a time rather than all together. */
const AT_ONCE = 3;

// The list as a store React can read: other tabs change it through "storage"
// events, this tab through `changed`. The snapshot is the same array for the
// same stored text, so React only renders again when it really changed.
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
let cache: { raw: string | null; entries: MySignupEntry[] } = { raw: null, entries: [] };
const EMPTY: MySignupEntry[] = [];

function snapshot(): MySignupEntry[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(MY_SIGNUPS_KEY);
  } catch {
    return EMPTY;
  }
  if (raw !== cache.raw) cache = { raw, entries: readMySignups() };
  return cache.entries;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === MY_SIGNUPS_KEY || e.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** The player's state in one event now, or null when it could not be read. */
async function check(entry: MySignupEntry): Promise<MyState | null> {
  const summary = await fetchSignupInfo(entry.eventId);
  if (!summary.ok) return null;
  let status: PublicStatus = null;
  if (needsStatus(summary.value)) {
    const read = await fetchEventStatus(entry.eventId);
    if (read.ok) status = read.value;
  }
  return myState(entry, summary.value, status);
}

export type CheckProblem = "offline" | "unreachable" | null;

export function useMySignups() {
  const entries = useSyncExternalStore(subscribe, snapshot, () => EMPTY);
  // Events whose last check failed: their rows say when they were last checked.
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState<CheckProblem>(null);
  const [checking, setChecking] = useState(false);
  const running = useRef(false);

  const checkAll = useCallback(async () => {
    if (running.current || document.hidden) return;
    const list = readMySignups();
    if (list.length === 0) return;
    if (!navigator.onLine) {
      setProblem("offline");
      setFailed(new Set(list.map((e) => e.eventId)));
      return;
    }
    running.current = true;
    setChecking(true);
    const missed = new Set<string>();
    const queue = [...list];
    const worker = async () => {
      for (let entry = queue.shift(); entry; entry = queue.shift()) {
        const state = await check(entry);
        if (!state) {
          missed.add(entry.eventId);
          continue;
        }
        const { eventId } = entry;
        // Written straight away, and only if the entry is still there: it may have been removed meanwhile.
        updateMySignups((now) => withState(now, eventId, state, Date.now()));
        changed();
      }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, list.length) }, worker));
    running.current = false;
    setChecking(false);
    setFailed(missed);
    setProblem(missed.size === 0 ? null : navigator.onLine ? "unreachable" : "offline");
  }, []);

  useEffect(() => {
    const first = setTimeout(checkAll, 0);
    const timer = setInterval(checkAll, CHECK_EVERY_MS);
    const onVisible = () => void checkAll();
    const onOffline = () => setProblem("offline");
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    window.addEventListener("offline", onOffline);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
      window.removeEventListener("offline", onOffline);
    };
  }, [checkAll]);

  /** Takes one event off this device's list. It does not cancel the sign-up. */
  const remove = useCallback((eventId: string) => {
    updateMySignups((now) => withoutEvent(now, eventId));
    changed();
  }, []);

  /** Takes every event off this device's list, for a shared phone. */
  const removeAll = useCallback(() => {
    writeMySignups([]);
    changed();
  }, []);

  return { entries, failed, problem, checking, remove, removeAll };
}
