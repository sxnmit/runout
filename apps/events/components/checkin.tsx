"use client";

import { useEffect, useRef, useState } from "react";
import { setPaid, type Tournament } from "@runout/domain/engine";
import {
  checkIn,
  checkInCount,
  checkInRows,
  hereLabel,
  isRepeatTap,
  undoCheckIn,
  type CheckInRow,
  type Registration,
} from "@runout/domain/signup";
import type { Apply } from "@/lib/use-event";
import "./checkin.css";

/**
 * Check-in at the door (#252): the director taps a confirmed sign-up when the player walks
 * in, and they join the player list with the same add as "Add to players". Tapping again
 * before the start takes them off. Used at a busy door, so a row shows the name, rating and
 * lives only: never a phone, email or Fargo ID.
 */
export function CheckIn({
  t,
  registrations,
  apply,
  onBack,
  onWalkIn,
  focusCount = false,
  onFocused = () => {},
}: {
  t: Tournament;
  registrations: Registration[];
  apply: Apply<Tournament>;
  onBack: () => void;
  /** Opens the Players tab's add form. */
  onWalkIn: () => void;
  /** Check-in was just opened: the count takes the focus once, so keyboard and screen reader users land here. */
  focusCount?: boolean;
  onFocused?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [showWaiting, setShowWaiting] = useState(false);
  // When each row was last tapped, so a double tap counts once instead of checking in and straight out.
  const lastTap = useRef(new Map<string, number>());
  const countRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!focusCount) return;
    countRef.current?.focus();
    onFocused();
  }, [focusCount, onFocused]);
  // Closed once the tournament starts or is called off: the list is shown as it stands.
  const locked = t.status !== "setup" || t.cancelled != null;
  const closed = t.cancelled ? "The tournament was cancelled." : t.status === "done" ? "The tournament has finished." : null;
  const count = checkInCount(t, registrations);
  const { confirmed, waiting } = checkInRows(t, registrations, query);
  const waitingCount = registrations.filter((r) => r.status === "waitlisted").length;

  // `now` is the click's own time stamp, in milliseconds since the page opened.
  const tap = (row: CheckInRow, now: number) => {
    if (locked || row.status !== "confirmed") return;
    if (isRepeatTap(lastTap.current.get(row.registrationId), now)) return;
    lastTap.current.set(row.registrationId, now);
    const registration = registrations.find((r) => r.id === row.registrationId);
    if (!registration) return;
    apply((x) => (row.here ? undoCheckIn(x, row.registrationId) : checkIn(x, registration)));
  };

  const line = (row: CheckInRow) =>
    [row.fargoRating != null ? `Fargo ${row.fargoRating}` : "No rating", `${row.lives} ${row.lives === 1 ? "life" : "lives"}`].join(" · ");

  const item = (row: CheckInRow) => {
    const waitingRow = row.status !== "confirmed";
    const state = waitingRow ? "Waiting list" : row.here ? "Here" : locked ? "Not here" : "Tap when here";
    return (
      <div key={row.registrationId} className={`checkin-row${row.here ? " here" : ""}`}>
        <button
          className="checkin-tap"
          aria-pressed={waitingRow ? undefined : row.here}
          disabled={locked || waitingRow}
          onClick={(e) => tap(row, e.timeStamp)}
        >
          <span className="checkin-who">
            <strong className="checkin-name">{row.name}</strong>
            <span className="small muted">{line(row)}</span>
            {row.lockedNote && <span id={`receipt-${row.playerId}`} className="small muted">{row.lockedNote}</span>}
          </span>
          <span className="checkin-state">{state}</span>
        </button>
        {row.here && row.playerId && (
          <button
            className={`btn small${row.paid ? "" : " danger"}`}
            aria-pressed={row.paid}
            disabled={Boolean(row.lockedNote)}
            aria-describedby={row.lockedNote ? `receipt-${row.playerId}` : undefined}
            onClick={() => {
              const playerId = row.playerId;
              if (playerId) apply((x) => setPaid(x, playerId, !row.paid), { undoable: false });
            }}
          >
            {row.paid ? "Paid" : "Not paid"}
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="stack checkin">
      <div className="card">
        <span className="label">Check in at the door</span>
        <p ref={countRef} className="checkin-count" aria-live="polite" tabIndex={-1}>
          {hereLabel(count)}
        </p>
        {closed ? (
          <p className="small muted">{closed} Check-in is closed.</p>
        ) : locked ? (
          <p className="small muted">The tournament has started, so check-in is closed. Anyone who arrives now joins as a late player.</p>
        ) : (
          <p className="small muted">Tap a name when they arrive and they join the player list. Tap again to take them off before you start.</p>
        )}
        <div className={closed ? "stack" : "grid-2"}>
          {!closed && (
            <button className="btn" onClick={onWalkIn}>
              {locked ? "Add a late player" : "Add a walk-in"}
            </button>
          )}
          <button className="btn" onClick={onBack}>
            Back to sign-ups
          </button>
        </div>
      </div>

      <input
        className="input"
        type="search"
        placeholder="Search by name"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        aria-label="Search sign-ups by name"
      />

      {confirmed.length > 0 ? (
        <div className="list">{confirmed.map(item)}</div>
      ) : (
        <p className="empty">
          {count.of === 0
            ? "Nobody is confirmed yet."
            : closed
              ? `Nobody signed up matches “${query.trim()}”.`
              : `Nobody signed up matches “${query.trim()}”. ${locked ? "Add them as a late player." : "Add them as a walk-in."}`}
        </p>
      )}

      {waitingCount > 0 && (
        <>
          <button className="btn" aria-pressed={showWaiting} onClick={() => setShowWaiting((s) => !s)}>
            {showWaiting ? "Hide waiting list" : `Show waiting list (${waitingCount})`}
          </button>
          {showWaiting && (
            <>
              {!locked && <p className="small muted">People on the waiting list can be checked in once you confirm them on the Sign-ups tab.</p>}
              {waiting.length > 0 ? <div className="list">{waiting.map(item)}</div> : <p className="empty">Nobody on the waiting list matches.</p>}
            </>
          )}
        </>
      )}
    </div>
  );
}
