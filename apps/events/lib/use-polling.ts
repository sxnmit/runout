"use client";

import { useEffect } from "react";

/** Runs `pull` now, every `ms` while the page is visible, and when it becomes visible again. */
export function usePolling(pull: () => Promise<void>, ms: number, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const tick = () => {
      if (!document.hidden) void pull();
    };
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, ms);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [pull, ms, enabled]);
}
