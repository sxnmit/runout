"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchRegistrations, type SignupAdmin } from "./signup-api";
import { cloudEnabled } from "./store";

const POLL_MS = 6000;

export type Registrations = {
  /** Null until the first answer. */
  data: SignupAdmin | null;
  problem: { message: string; scriptMissing: boolean } | null;
  /** Asks again now; answers what came back, or null when it failed. */
  refresh: () => Promise<SignupAdmin | null>;
  /** True once the server or the database said this device's key is not the event's; nothing is asked again for that key. */
  notDirector: boolean;
  /** Marks this device's key as refused, after a change came back with that answer. */
  refuse: () => void;
};

/** How often the list is read: every few seconds, once (and again when the page comes back into view), or not at all. */
export type ReadMode = "poll" | "once" | "off";

/**
 * The event's sign-ups, as the director sees them, held by the director page so
 * the Sign-ups tab, check-in, and the Players tab (its cancelled flags and Start)
 * see the same copy. The phone and email in it stay in memory only.
 */
export function useRegistrations(id: string, directorKey: string, mode: ReadMode): Registrations {
  const [data, setData] = useState<SignupAdmin | null>(null);
  const [problem, setProblem] = useState<Registrations["problem"]>(null);
  // Set once the server or the database says this device's key is not the event's. Asking again would get
  // the same answer and, on the server path, count one more wrong key a time, so polling stops until the
  // page is opened again or the device gets another key. Held as the key that was refused.
  const [refusedKey, setRefusedKey] = useState<string | null>(null);
  const notDirector = refusedKey === directorKey;
  const refuse = useCallback(() => setRefusedKey(directorKey), [directorKey]);

  const refresh = useCallback(async () => {
    const result = await fetchRegistrations(id, directorKey);
    if (result.ok) {
      setData(result.value);
      setProblem(null);
      return result.value;
    }
    setProblem({ message: result.error, scriptMissing: Boolean(result.scriptMissing) });
    if (result.notDirector) setRefusedKey(directorKey);
    return null;
  }, [id, directorKey]);

  useEffect(() => {
    if (!cloudEnabled || mode === "off" || !directorKey || notDirector) return;
    const tick = () => {
      if (!document.hidden) void refresh();
    };
    const first = setTimeout(tick, 0);
    const timer = mode === "poll" ? setInterval(tick, POLL_MS) : undefined;
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(first);
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [refresh, mode, directorKey, notDirector]);

  return { data, problem, refresh, notDirector, refuse };
}
