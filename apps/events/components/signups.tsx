"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { NumberField } from "@/components/fields";
import type { Tournament } from "@runout/domain/engine";
import { findSameName, sameNameMessage, tidyName, withNote } from "@runout/domain/names";
import { addRegistrations, registrationsToAdd, sameNameSignups, type Registration, type RegistrationStatus } from "@runout/domain/signup";
import { fetchRegistrations, saveSignup, setRegistrationStatus, type SignupAdmin } from "@/lib/signup-api";
import { cloudEnabled } from "@/lib/store";
import type { Apply, ShareLink } from "@/lib/use-event";

const POLL_MS = 6000;

/** The director's side of player sign-up: open it, share the link, and bring people into the player list. */
export function SignupsTab({
  t,
  directorKey,
  apply,
  share,
  say,
}: {
  t: Tournament;
  directorKey: string;
  apply: Apply<Tournament>;
  share: (which: ShareLink) => void;
  say: (msg: string) => void;
}) {
  const id = t.id;
  const [data, setData] = useState<SignupAdmin | null>(null);
  const [problem, setProblem] = useState<{ message: string; scriptMissing: boolean } | null>(null);
  // Set once the server or the database says this device's key is not the event's. Asking again would get
  // the same answer and, on the server path, count one more wrong key a time, so the tab stops asking until
  // the page is opened again or the device gets another key. Held as the key that was refused.
  const [refusedKey, setRefusedKey] = useState<string | null>(null);
  const notDirector = refusedKey === directorKey;
  // A status change on its way: Remove, Restore and Confirm wait for it, so a double tap sends once.
  const [saving, setSaving] = useState(false);
  const sending = useRef(false);
  // Notes, by sign-up id, for sign-ups whose name is already on the player list (#166).
  const [notes, setNotes] = useState<Record<string, string>>({});

  const refresh = useCallback(async () => {
    const result = await fetchRegistrations(id, directorKey);
    if (result.ok) {
      setData(result.value);
      setProblem(null);
    } else {
      setProblem({ message: result.error, scriptMissing: Boolean(result.scriptMissing) });
      if (result.notDirector) setRefusedKey(directorKey);
    }
  }, [id, directorKey]);

  useEffect(() => {
    if (!cloudEnabled || notDirector) return;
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
  }, [refresh, notDirector]);

  if (!cloudEnabled) {
    return <p className="empty">Sign-ups need the database to be connected. See the README.</p>;
  }

  if (!data) {
    return problem ? (
      <div className="stack">
        <p className="empty">{problem.message}</p>
        {problem.scriptMissing && (
          <p className="small muted">
            In the Supabase SQL editor, paste and run every file in <code>packages/db/supabase/migrations</code>, one at a time in number order, then reopen this tab.
          </p>
        )}
      </div>
    ) : (
      // Nothing to change until the settings have loaded: a tap now would send
      // a closed list with no limit and overwrite what the database holds.
      <p className="empty">Loading sign-ups</p>
    );
  }

  const { open, cap, registrations } = data;
  const confirmed = registrations.filter((e) => e.status === "confirmed");
  const waiting = registrations.filter((e) => e.status === "waitlisted");
  const removed = registrations.filter((e) => e.status === "withdrawn");
  const locked = t.status !== "setup";
  const toAdd = registrationsToAdd(t, registrations);
  // Sign-ups whose name is already on the player list, or on an earlier sign-up: each needs a note first.
  const held = new Set(sameNameSignups(t, registrations).map((h) => h.registration.id));
  const clear = toAdd.filter((e) => !held.has(e.id));

  const configure = async (nextOpen: boolean, nextCap: number | null) => {
    const result = await saveSignup(id, directorKey, nextOpen, nextCap);
    if (!result.ok) {
      if (result.notDirector) setRefusedKey(directorKey);
      return say(result.error);
    }
    await refresh();
  };

  const move = async (registration: Registration, status: RegistrationStatus) => {
    if (sending.current) return;
    sending.current = true;
    setSaving(true);
    try {
      const result = await setRegistrationStatus(id, directorKey, registration.id, status);
      if (!result.ok) {
        if (result.notDirector) setRefusedKey(directorKey);
        return say(result.error);
      }
      await refresh();
    } finally {
      sending.current = false;
      setSaving(false);
    }
  };

  const line = (e: Registration) =>
    [e.phone, e.email, e.fargoRating != null && `Fargo ${e.fargoRating}`, e.skill != null && `Skill ${e.skill}`, e.fargoId && `ID ${e.fargoId}`]
      .filter(Boolean)
      .join(" · ");

  const row = (e: Registration) => {
    const added = t.players.some((p) => p.registrationId === e.id);
    const addable = e.status === "confirmed" && !added && !locked;
    // Same name as a player already on the list: added only with a note that tells them apart.
    const needsNote = addable && findSameName(t.players, e.name) !== undefined;
    const note = notes[e.id] ?? "";
    const clash = needsNote ? findSameName(t.players, withNote(e.name, note)) : undefined;
    const noteId = `note-${e.id}`;
    return (
      <div key={e.id} className="person">
        <div className="person-top">
          <strong>{e.name}</strong>
          {added && <span className="small muted">In the player list</span>}
        </div>
        <span className="small muted">{line(e)}</span>
        {needsNote && (
          <>
            <p id={`${noteId}-same`} className="small" aria-live="polite" style={clash ? { color: "var(--warn)", fontWeight: 600 } : undefined}>
              {clash ? sameNameMessage(clash.name, tidyName(note) !== "") : `Listed as ${withNote(e.name, note)}.`}
            </p>
            <label className="field">
              <span>Note to tell them apart</span>
              <input
                id={noteId}
                className="input"
                value={note}
                onChange={(ev) => setNotes((n) => ({ ...n, [e.id]: ev.target.value }))}
                placeholder="Last initial or nickname"
                maxLength={30}
                autoComplete="off"
                aria-describedby={`${noteId}-same`}
              />
            </label>
          </>
        )}
        <div className="person-actions">
          {addable && (
            <button className="btn small" disabled={Boolean(clash)} onClick={() => apply((x) => addRegistrations(x, [e], needsNote ? { [e.id]: note } : {}))}>
              Add to players
            </button>
          )}
          {e.status === "waitlisted" && (
            <button className="btn small" disabled={saving} onClick={() => move(e, "confirmed")}>
              Confirm
            </button>
          )}
          {e.status === "withdrawn" && (
            <button className="btn small" disabled={saving} onClick={() => move(e, "waitlisted")}>
              Restore
            </button>
          )}
          {e.status !== "withdrawn" && !added && (
            <button className="btn small danger" disabled={saving} onClick={() => move(e, "withdrawn")}>
              Remove
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="stack">
      <div className="card">
        <span className="label">Player sign-up</span>
        <button
          className={`btn${open ? " primary" : ""}`}
          aria-pressed={open}
          disabled={locked}
          onClick={() => configure(!open, cap)}
        >
          {locked ? "Closed: the tournament has started" : open ? "Sign-ups are open" : "Sign-ups are closed. Tap to open"}
        </button>
        <NumberField label="Spots (0 for no limit)" value={cap ?? 0} onCommit={(n) => configure(open, n === 0 ? null : n)} />
        <button className="btn" onClick={() => share("register")}>
          Share the register link
        </button>
        <p className="small muted">Players sign up with their name and phone number. Only you see their phone and email.</p>
      </div>

      {clear.length > 0 && !locked && (
        <button className="btn primary" onClick={() => apply((x) => addRegistrations(x, clear))}>
          Add {clear.length} to the player list
        </button>
      )}
      {held.size > 0 && !locked && (
        <p className="small muted">
          {held.size === 1 ? "1 sign-up shares a name" : `${held.size} sign-ups share a name`} with another player, so{" "}
          {held.size === 1 ? "it is" : "they are"} not added with the rest. Add each one below: a name already on the player list needs a note to tell them apart.
        </p>
      )}

      <span className="label muted">Confirmed ({confirmed.length})</span>
      {confirmed.length === 0 ? (
        <p className="empty">{registrations.length === 0 ? "Nobody has signed up yet." : "Nobody is confirmed yet."}</p>
      ) : (
        <div className="list">{confirmed.map(row)}</div>
      )}

      {waiting.length > 0 && (
        <>
          <span className="label muted">Waiting list ({waiting.length})</span>
          <div className="list">{waiting.map(row)}</div>
        </>
      )}

      {removed.length > 0 && (
        <>
          <span className="label muted">Removed ({removed.length})</span>
          <p className="small muted">Restore puts a player back on the waiting list in the place they first signed up. If a spot is free, they are confirmed.</p>
          <div className="list">{removed.map(row)}</div>
        </>
      )}
    </div>
  );
}
