"use client";

// How long each match has been on its table, on the director's Round tab (#255).

import { useState } from "react";
import { clockText, longSummary, LONG_MATCH_MAX_MIN, LONG_MATCH_MIN_MIN } from "@runout/domain/match-clock";
import { NumberField } from "@/components/fields";
import { saveLimit, useLongMatchLimit, useTableClock, useTableClocks } from "@/lib/match-clock";
import "../app/match-clock.css";

/** "12 min" beside the table's name, or "On for 24 min" once it's past the director's limit. */
export function TableClockTag({ eventId, matchId }: { eventId: string; matchId: string }) {
  const c = useTableClock(eventId, matchId);
  if (!c) return null;
  return <span className={`match-clock${c.long ? " long" : ""}`}>{clockText(c)}</span>;
}

/** "2 matches running long: tables 2 and 5", at the top of the Round tab. */
export function LongMatches({ eventId }: { eventId: string }) {
  const line = longSummary(useTableClocks(eventId));
  // Always in the page, so a screen reader hears the line when it appears or changes, not every minute.
  return (
    <p className="long-matches" role="status">
      {line}
    </p>
  );
}

/** The director's limit for a long match, kept on this device only. */
export function LongMatchSetting() {
  const limit = useLongMatchLimit();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="stack" style={{ gap: 4 }}>
      <NumberField
        label="Flag a match after (min)"
        value={limit}
        onCommit={(n) => {
          const saved = saveLimit(n);
          setError(saved.ok ? null : saved.error);
        }}
      />
      {error ? (
        <p className="small" role="alert" style={{ color: "var(--warn)" }}>
          {error}
        </p>
      ) : (
        <p className="small muted">
          A match on its table this long is flagged on the Round tab. {LONG_MATCH_MIN_MIN} to {LONG_MATCH_MAX_MIN} minutes. Kept on this
          device only; players don&apos;t see it.
        </p>
      )}
    </div>
  );
}
