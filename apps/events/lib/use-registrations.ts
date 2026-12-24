"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchRegistrations, type SignupAdmin } from "./signup-api";
import { cloudEnabled } from "./store";

const POLL_MS = 6000;

/**
 * How often the list is asked for: "poll" every few seconds, "once" when the screen opens and when the
 * page comes back into view (the Players tab before the start, so Start knows who is not checked in),
 * "off" not at all.
 */
export type RegistrationsMode = "poll" | "once" | "off";

export type Registrations = {
  /** Null until the first answer. The last list read is kept when a later read fails, so check-in keeps working offline. */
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
 * The event's sign-ups, as the director sees them, asked for as `mode` says.
 * One copy is held by the director page: the Sign-ups tab and check-in read it,
 * and so does the Players tab, to flag a player whose sign-up was cancelled
 * after they were added and to have Start ask about sign-ups not checked in.
 * The phone and email in it stay in memory only: nothing is saved on the device.
 */
export function useRegistrations(id: string, directorKey: string, mode: RegistrationsMode): Registrations {
  const [data, setData] = useState<SignupAdmin | null>(null);
  const [problem, setProblem] = useState<Registrations["problem"]>(null);
  // Set once the server or the database says this device's key is not the event's. Asking again would get
  // the same answer and, on the server path, count one more wrong key a time, so polling stops until the
  // page is opened again or the device gets another key. Held as the key that was refused.
  const [refusedKey, setRefusedKey] = useState<string | null>(null);
  const notDirector = refusedKey === directorKey;
  const refuse = useCallback(() => setRefusedKey(directorKey), [directorKey]);

  const refresh = useCallback(async (): Promise<SignupAdmin | null> => {
    if (!directorKey) return null;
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
