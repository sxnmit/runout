"use client";

<<<<<<< HEAD
import { useEffect, useRef, useState } from "react";
import { NumberField, type FieldHandle } from "@/components/fields";
import { formatWhen } from "@/components/ui";
import { removePlayer, type Tournament } from "@runout/domain/engine";
import type { Typed } from "@runout/domain/money";
import {
  addRegistrations,
  cancelledByPlayers,
  checkInCount,
  hereLabel,
  MAX_CAP,
  registrationsToAdd,
  type Registration,
  type RegistrationStatus,
} from "@runout/domain/signup";
import { CheckIn } from "@/components/checkin";
import { saveSignup, setRegistrationStatus } from "@/lib/signup-api";
import { capFromSpots, settingsSender, spotsRefused, toggleOpen, type SignupSettings } from "@/lib/signup-settings";
=======
import { useCallback, useEffect, useRef, useState } from "react";
import { NumberField } from "@/components/fields";
import type { Tournament } from "@runout/domain/engine";
import { findSameName, sameNameMessage, tidyName, withNote } from "@runout/domain/names";
import { addRegistrations, registrationsToAdd, sameNameSignups, type Registration, type RegistrationStatus } from "@runout/domain/signup";
import { fetchRegistrations, saveSignup, setRegistrationStatus, type SignupAdmin } from "@/lib/signup-api";
>>>>>>> b13e9e20f38de5ff0d5c8d62404b6e694dc1cef8
import { cloudEnabled } from "@/lib/store";
import type { Apply, ShareLink } from "@/lib/use-event";
import type { Registrations } from "@/lib/use-registrations";

/** The director's side of player sign-up: open it, share the link, and bring people into the player list. */
export function SignupsTab({
  t,
  directorKey,
  signups,
  apply,
  share,
  say,
  checkingIn,
  onCheckIn,
  focusCheckIn = false,
  onCheckInFocused = () => {},
  goPlayers,
}: {
  t: Tournament;
  directorKey: string;
  /** The director page's one copy of the sign-up list, which check-in and the Players tab's Start read too. */
  signups: Registrations;
  apply: Apply<Tournament>;
  share: (which: ShareLink) => void;
  say: (msg: string) => void;
  /** The check-in view is open in place of the tab. */
  checkingIn: boolean;
  onCheckIn: (open: boolean) => void;
  /** Check-in has just been opened: its count takes the focus once. */
  focusCheckIn?: boolean;
  onCheckInFocused?: () => void;
  /** Opens the Players tab's add form, for a walk-in or a late player. */
  goPlayers: () => void;
}) {
  const id = t.id;
  const { data, problem, refresh, refuse } = signups;
  // A status change on its way: Remove, Restore and Confirm wait for it, so a double tap sends once.
  const [saving, setSaving] = useState(false);
  const sending = useRef(false);
<<<<<<< HEAD
  // Builds each change to the settings on the newest ones and saves them in order.
  const [sender] = useState(settingsSender);
  // Spots typed but not saved yet, so tapping open straight after typing keeps them.
  const [typedSpots, setTypedSpots] = useState<Typed | null>(null);
  const spotsField = useRef<FieldHandle>(null);
  // While an open or close tap is being saved, another tap does nothing.
  const [toggling, setToggling] = useState(false);
  // Back to sign-ups puts the focus back on the button that opened check-in.
  const checkInButton = useRef<HTMLButtonElement>(null);
  const backFromCheckIn = useRef(false);
=======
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

>>>>>>> b13e9e20f38de5ff0d5c8d62404b6e694dc1cef8
  useEffect(() => {
    if (!backFromCheckIn.current || !checkInButton.current) return;
    backFromCheckIn.current = false;
    checkInButton.current.focus();
  });

  // The sender builds on the settings as last loaded: from every poll, and straight after each save (reload),
  // before the next change is built on them (#161).
  useEffect(() => {
    if (data) sender.loaded({ open: data.open, cap: data.cap });
  }, [data, sender]);
  const reload = async () => {
    const loaded = await refresh();
    if (loaded) sender.loaded({ open: loaded.open, cap: loaded.cap });
  };
  if (!cloudEnabled) {
    return <p className="empty">Sign-ups need the database to be connected. See the README.</p>;
  }

  // A database without the sign-up script stays that way until someone runs it, so that problem
  // shows even over a list read earlier. Any other failed read (offline) keeps the last list.
  if (!data || problem?.scriptMissing) {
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
  // People who cancelled are listed apart, with when and no Restore: they chose to leave, and signing up
  // again sends them to the back of the line. People the director removed are listed with Restore.
  const cancelled = cancelledByPlayers(registrations);
  const removed = registrations.filter((e) => e.status === "withdrawn" && e.cancelledAt == null);
  const eventCancelled = t.cancelled != null;
  const locked = t.status !== "setup" || eventCancelled;
  const toAdd = registrationsToAdd(t, registrations);
  // Sign-ups whose name is already on the player list, or on an earlier sign-up: each needs a note first.
  const held = new Set(sameNameSignups(t, registrations).map((h) => h.registration.id));
  const clear = toAdd.filter((e) => !held.has(e.id));

  if (checkingIn) {
    return (
      <CheckIn
        t={t}
        registrations={registrations}
        apply={apply}
        onBack={() => {
          backFromCheckIn.current = true;
          onCheckIn(false);
        }}
        onWalkIn={goPlayers}
        focusCount={focusCheckIn}
        onFocused={onCheckInFocused}
      />
    );
  }

  const configure = async (fn: (s: SignupSettings) => SignupSettings, { spotsChanged }: { spotsChanged: boolean }) => {
    const result = await sender.change(fn, { save: (s) => saveSignup(id, directorKey, s.open, s.cap), reload });
    if (result.ok) return;
    if (result.notDirector) refuse();
    say(result.error);
    // Back to the field, so the spots can be typed again. Only when the spots were refused: a network
    // error on venue wifi should not pull the focus into the field and open the keyboard.
    if (spotsChanged && spotsRefused(result.error)) spotsField.current?.showProblem();
  };

  const toggle = async () => {
    if (toggling) return;
    if (typedSpots && !typedSpots.ok) {
      say(`Spots: ${typedSpots.error}`);
      spotsField.current?.showProblem();
      return;
    }
    setToggling(true);
    try {
      await configure(toggleOpen(open, typedSpots ? typedSpots.value : null), { spotsChanged: typedSpots != null });
    } finally {
      setToggling(false);
    }
  };

  const move = async (registration: Registration, status: RegistrationStatus) => {
    if (sending.current) return;
    sending.current = true;
    setSaving(true);
    try {
      const result = await setRegistrationStatus(id, directorKey, registration.id, status);
      if (!result.ok) {
        if (result.notDirector) refuse();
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
          // Not the disabled attribute, which would drop the keyboard focus mid-save.
          aria-disabled={toggling || undefined}
          aria-busy={toggling || undefined}
          onClick={() => void toggle()}
        >
          {eventCancelled ? "Closed: the event is cancelled" : locked ? "Closed: the tournament has started" : open ? "Sign-ups are open" : "Sign-ups are closed. Tap to open"}
        </button>
        <NumberField
          ref={spotsField}
          label="Spots (0 for no limit)"
          value={cap ?? 0}
          max={MAX_CAP}
          onDraft={setTypedSpots}
          onCommit={(n) => void configure((s) => ({ ...s, cap: capFromSpots(n) }), { spotsChanged: true })}
        />
        <button className="btn" onClick={() => share("register")}>
          Share the register link
        </button>
        <p className="small muted">Players sign up with their name and phone number. Only you see their phone and email.</p>
      </div>

<<<<<<< HEAD
      {!eventCancelled && (
        <button ref={checkInButton} className="btn" style={{ justifyContent: "space-between" }} onClick={() => onCheckIn(true)}>
          Check in at the door{" "}
          <span className="small muted">{hereLabel(checkInCount(t, registrations))}</span>
        </button>
      )}

      {toAdd.length > 0 && !locked && (
        <button className="btn primary" onClick={() => apply((x) => addRegistrations(x, toAdd))}>
          Add {toAdd.length} to the player list
=======
      {clear.length > 0 && !locked && (
        <button className="btn primary" onClick={() => apply((x) => addRegistrations(x, clear))}>
          Add {clear.length} to the player list
>>>>>>> b13e9e20f38de5ff0d5c8d62404b6e694dc1cef8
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

      {cancelled.length > 0 && (
        <>
          <span className="label muted">Cancelled by the player ({cancelled.length})</span>
          <div className="list">
            {cancelled.map((e) => {
              const inList = t.players.find((p) => p.registrationId === e.id);
              return (
                <div key={e.id} className="person">
                  <div className="person-top">
                    <strong>{e.name}</strong>
                    <span className="small muted">Cancelled {formatWhen(e.cancelledAt ?? 0)}</span>
                  </div>
                  <span className="small muted">{line(e)}</span>
                  {inList && (
                    <div className="person-actions">
                      <span className="small tag warn">Still in the player list</span>
                      {!locked && (
                        <button className="btn small danger" onClick={() => apply((x) => removePlayer(x, inList.id))}>
                          Remove from players
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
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
