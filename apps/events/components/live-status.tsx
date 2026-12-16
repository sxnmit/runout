"use client";

import type { Stage } from "@runout/domain/board";
import { StatusDot } from "@/components/ui";
import { clockTime, useStale } from "@/lib/use-stale";

/**
 * The status in the header of a public screen: "Live", "Finished" or "Starting soon" while
 * updates arrive, and "Reconnecting" with the time of the last update once they stop, so a
 * phone or TV that lost its wifi never shows old tables as live (D18). Styles: .live-dot in
 * globals.css and .reconnecting in round-view.css.
 */
export function LiveStatus({ status, heardAt }: { status: Stage; heardAt: number | null }) {
  const stale = useStale(heardAt);
  if (!stale) return <StatusDot status={status} />;
  return (
    <span className="live-dot reconnecting" role="status">
      <span>Reconnecting</span>
      {heardAt != null && <span className="reconnecting-at">Last update {clockTime(heardAt)}</span>}
    </span>
  );
}
