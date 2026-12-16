"use client";

import { useEffect, useState } from "react";
import type { Stage } from "@runout/domain/board";
import { isStale, lastUpdateText } from "@/lib/freshness";
import "@/app/makeover/connection.css";

// Whether play is under way, on the public screens (live view and TV board), and whether
// this screen is still getting updates (D18). "Live" comes from the event's stage, so on its
// own it would stay up after the wifi drops. Once no update has arrived for a while it gives
// way to "Reconnecting" and the time of the last update, in the attention colour.

const STAGE_WORD: Record<Stage, string> = { running: "Live", done: "Finished", setup: "Starting soon" };

/** The time now, refreshed every few seconds while `active`. Starts at 0, so the first render is pure. */
function useNow(active: boolean, everyMs = 2000): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, everyMs);
    return () => clearInterval(timer);
  }, [active, everyMs]);
  return now;
}

export function ConnectionStatus({ status, heardAt }: { status: Stage; heardAt: number | null }) {
  const now = useNow(heardAt != null);
  const stale = heardAt != null && isStale(heardAt, now);
  return (
    <span className="connection" data-connection={stale ? "stale" : "live"} aria-live="polite">
      {stale ? (
        <>
          <span className="live-dot stale">Reconnecting</span>
          <span className="connection-last">{lastUpdateText(heardAt)}</span>
        </>
      ) : (
        <span className={`live-dot${status === "running" ? "" : " off"}`}>{STAGE_WORD[status]}</span>
      )}
    </span>
  );
}
