"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { NumberField } from "@/components/fields";
import type { Tournament } from "@runout/domain/engine";
import { addRegistrations, registrationsToAdd, type Registration, type RegistrationStatus } from "@runout/domain/signup";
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
    return (
      <div key={e.id} className="person">
        <div className="person-top">
          <strong>{e.name}</strong>
          {added && <span className="small muted">In the player list</span>}
        </div>
        <span className="small muted">{line(e)}</span>
        <div className="person-actions">
          {e.status === "confirmed" && !added && !locked && (
            <button className="btn small" onClick={() => apply((x) => addRegistrations(x, [e]))}>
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
        {/* Short labels under one "Share" heading, so each fits on one line on a phone. */}
        <span className="label muted">Share</span>
        <div className="grid-2">
          <button className="btn" aria-label="Share live view" onClick={() => share("public")}>
            Live view
          </button>
          <button className="btn" aria-label="Share sign-up form" onClick={() => share("register")}>
            Sign-up form
          </button>
        </div>
        <p className="small muted">
          The live view is the one link players need: while sign-ups are open it has a Sign up button, and once you start it shows the draw and
          standings. The sign-up form link opens the form on its own.
        </p>
        <p className="small muted">Players sign up with their name and phone number. Only you see their phone and email.</p>
      </div>

      {toAdd.length > 0 && !locked && (
        <button className="btn primary" onClick={() => apply((x) => addRegistrations(x, toAdd))}>
          Add {toAdd.length} to the player list
        </button>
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
