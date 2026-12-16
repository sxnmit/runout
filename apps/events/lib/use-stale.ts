"use client";

// Whether a public screen has stopped getting updates (D18). The screen asks for a fresh
// copy every 5 seconds; when none has arrived for STALE_MS, "Live" would be a lie, so the
// screen says "Reconnecting" with the time of the last update instead.

import { useEffect, useState } from "react";

/** About four missed updates in a row. */
export const STALE_MS = 20_000;
const TICK_MS = 5_000;

/**
 * True when nothing has arrived for STALE_MS while the page was on screen. A phone in a
 * pocket stops asking, so the clock starts again when the page comes back into view, and
 * the first answer after that has time to arrive before the screen says anything.
 */
export function useStale(heardAt: number | null): boolean {
  const [now, setNow] = useState(() => Date.now());
  const [shownSince, setShownSince] = useState(() => Date.now());

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, TICK_MS);
    const onVisible = () => {
      if (document.hidden) return;
      setShownSince(Date.now());
      tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const since = Math.max(heardAt ?? 0, shownSince);
  return now - since > STALE_MS;
}

/** A time of day in the viewer's own clock, like "9:42 PM": at the venue, the venue's time. */
export const clockTime = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
