"use client";

// Whether a team event takes sign-ups right now, for its public page. Read from
// the database on every device, the director's included, so the page works the
// same with or without a director key in the browser.

import { useCallback, useState } from "react";
import { fetchTeamSignupInfo, type TeamSignupInfo } from "./signup-api";
import { usePolling } from "./use-polling";

const POLL_MS = 8000;

/**
 * `info` is undefined until the database has answered (or while it cannot be
 * reached), null when the event has never taken sign-ups. Pass a null id to
 * ask nothing, for an event that is not a team event.
 */
export function useTeamSignupInfo(id: string | null) {
  const [info, setInfo] = useState<TeamSignupInfo | null | undefined>(undefined);

  const refresh = useCallback(async () => {
    if (!id) return;
    const result = await fetchTeamSignupInfo(id);
    // A blip after the page has loaded should not replace what is on screen.
    if (result.ok) setInfo(result.value);
  }, [id]);

  usePolling(refresh, POLL_MS, id !== null);

  return { info, refresh };
}
