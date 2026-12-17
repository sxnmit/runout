"use client";

// How long each match has been on its table, on the director's Round tab (#255).

import { useId, useState } from "react";
import { clockText, longSummary, LONG_MATCH_MAX_MIN, LONG_MATCH_MIN_MIN } from "@runout/domain/match-clock";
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
  const clocks = useTableClocks(eventId);
  const line = longSummary(clocks);
  // Always in the page, so a screen reader hears the line when it appears or changes, not every minute.
  // While any match is on a table its room is kept, so the cards don't move under a finger when it appears.
  return (
    <div className={`long-matches-slot${clocks.length > 0 ? " reserve" : ""}`}>
      <p className="long-matches" role="status">
        {line}
      </p>
    </div>
  );
}

/** The director's limit for a long match, kept on this device only. */
export function LongMatchSetting() {
  const limit = useLongMatchLimit();
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  // The line under the field (the hint, or the error) is the field's description for screen readers.
  // Same behaviour as NumberField, which can't tie a description to its input yet.
  const noteId = useId();
  return (
    <div className="stack" style={{ gap: 4 }}>
      <label className="field">
        <span>Flag a match after (min)</span>
        <input
          className="input"
          inputMode="numeric"
          value={draft ?? String(limit)}
          aria-describedby={noteId}
          aria-invalid={error ? true : undefined}
          onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, ""))}
          onBlur={() => {
            if (draft != null && draft !== "" && Number(draft) !== limit) {
              const saved = saveLimit(Number(draft));
              setError(saved.ok ? null : saved.error);
            }
            setDraft(null);
          }}
        />
      </label>
      {error ? (
        <p id={noteId} className="small" role="alert" style={{ color: "var(--warn)" }}>
          {error}
        </p>
      ) : (
        <p id={noteId} className="small muted">
          A match on its table this long is flagged on the Round tab. {LONG_MATCH_MIN_MIN} to {LONG_MATCH_MAX_MIN} minutes. Kept on this
          device only; players don&apos;t see it.
        </p>
      )}
    </div>
  );
}
