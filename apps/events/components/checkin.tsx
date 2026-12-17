"use client";

import { useEffect, useRef, useState } from "react";
import { setPaid, type Tournament } from "@runout/domain/engine";
import { findSameName, sameNameMessage, tidyName, withNote } from "@runout/domain/names";
import {
  checkIn,
  checkInCount,
  checkInNeedsNote,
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
  // Notes typed for sign-ups whose name is already on the player list, by sign-up id (#166).
  const [notes, setNotes] = useState<Record<string, string>>({});
  // When each row was last tapped, so a double tap counts once instead of checking in and straight out.
  const lastTap = useRef(new Map<string, number>());
  const countRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!focusCount) return;
    countRef.current?.focus();
    onFocused();
  }, [focusCount, onFocused]);
  const locked = t.status !== "setup";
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
    const note = notes[row.registrationId] ?? "";
    apply((x) => (row.here ? undoCheckIn(x, row.registrationId) : checkIn(x, registration, note)));
  };

  const line = (row: CheckInRow) =>
    [row.fargoRating != null ? `Fargo ${row.fargoRating}` : "No rating", `${row.lives} ${row.lives === 1 ? "life" : "lives"}`].join(" · ");

  const item = (row: CheckInRow) => {
    const waitingRow = row.status !== "confirmed";
    // Same name as a player already on the list: checked in only with a note that tells them
    // apart, the same rule and field as the Sign-ups tab (#166), so the tap never hits a refusal.
    const needsNote = !waitingRow && checkInNeedsNote(t, { id: row.registrationId, name: row.name }) !== undefined;
    const note = notes[row.registrationId] ?? "";
    const clash = needsNote ? findSameName(t.players, withNote(row.name, note)) : undefined;
    const noteId = `checkin-note-${row.registrationId}`;
    const state = waitingRow ? "Waiting list" : row.here ? "Here" : locked ? "Not here" : clash ? "Add a note first" : "Tap when here";
    return (
      <div key={row.registrationId} className={`checkin-row${row.here ? " here" : ""}`}>
        <button
          className="checkin-tap"
          aria-pressed={waitingRow ? undefined : row.here}
          aria-describedby={needsNote ? `${noteId}-same` : undefined}
          disabled={locked || waitingRow || Boolean(clash)}
          onClick={(e) => tap(row, e.timeStamp)}
        >
          <span className="checkin-who">
            <strong className="checkin-name">{row.name}</strong>
            <span className="small muted">{line(row)}</span>
          </span>
          <span className="checkin-state">{state}</span>
        </button>
        {row.here && row.playerId && (
          <button
            className={`btn small${row.paid ? "" : " danger"}`}
            aria-pressed={row.paid}
            onClick={() => {
              const playerId = row.playerId;
              if (playerId) apply((x) => setPaid(x, playerId, !row.paid), { undoable: false });
            }}
          >
            {row.paid ? "Paid" : "Not paid"}
          </button>
        )}
        {needsNote && (
          <div className="checkin-note">
            <p id={`${noteId}-same`} className="small" aria-live="polite" style={clash ? { color: "var(--warn)", fontWeight: 600 } : undefined}>
              {clash ? sameNameMessage(clash.name, tidyName(note) !== "") : `Listed as ${withNote(row.name, note)}.`}
            </p>
            <label className="field">
              <span>Note to tell them apart</span>
              <input
                id={noteId}
                className="input"
                value={note}
                onChange={(ev) => setNotes((n) => ({ ...n, [row.registrationId]: ev.target.value }))}
                placeholder="Last initial or nickname"
                maxLength={30}
                autoComplete="off"
                aria-describedby={`${noteId}-same`}
              />
            </label>
          </div>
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
        {locked ? (
          <p className="small muted">The tournament has started, so check-in is closed. Anyone who arrives now joins as a late player.</p>
        ) : (
          <p className="small muted">Tap a name when they arrive and they join the player list. Tap again to take them off before you start.</p>
        )}
        <div className="grid-2">
          <button className="btn" onClick={onWalkIn}>
            {locked ? "Add a late player" : "Add a walk-in"}
          </button>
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
              <p className="small muted">People on the waiting list can be checked in once you confirm them on the Sign-ups tab.</p>
              {waiting.length > 0 ? <div className="list">{waiting.map(item)}</div> : <p className="empty">Nobody on the waiting list matches.</p>}
            </>
          )}
        </>
      )}
    </div>
  );
}
