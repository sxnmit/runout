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

/**
 * The event's sign-ups, as the director sees them, asked for again every few
 * seconds while `active`. The Sign-ups tab reads them, and so does the Players
 * tab, to flag a player whose sign-up was cancelled after they were added.
 */
export function useRegistrations(id: string, directorKey: string, active: boolean): Registrations {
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
    if (!cloudEnabled || !active || !directorKey || notDirector) return;
    const tick = () => {
      if (!document.hidden) void refresh();
    };
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [refresh, active, directorKey, notDirector]);

  return { data, problem, refresh, notDirector, refuse };
}
