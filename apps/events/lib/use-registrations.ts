"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchRegistrations, type SignupAdmin } from "./signup-api";
import { cloudEnabled } from "./store";

const POLL_MS = 6000;

export type Registrations = {
  /** Null until the first answer. */
  data: SignupAdmin | null;
  problem: { message: string; scriptMissing: boolean } | null;
  refresh: () => Promise<void>;
};

/**
 * The event's sign-ups, as the director sees them, asked for again every few
 * seconds while `active`. The Sign-ups tab reads them, and so does the Players
 * tab, to flag a player whose sign-up was cancelled after they were added.
 */
export function useRegistrations(id: string, directorKey: string, active: boolean): Registrations {
  const [data, setData] = useState<SignupAdmin | null>(null);
  const [problem, setProblem] = useState<Registrations["problem"]>(null);

  const refresh = useCallback(async () => {
    const result = await fetchRegistrations(id, directorKey);
    if (result.ok) {
      setData(result.value);
      setProblem(null);
    } else {
      setProblem({ message: result.error, scriptMissing: Boolean(result.scriptMissing) });
    }
  }, [id, directorKey]);

  useEffect(() => {
    if (!cloudEnabled || !active || !directorKey) return;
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
  }, [refresh, active, directorKey]);

  return { data, problem, refresh };
}
