"use client";

// The director's side of claiming past results (decision 0046), on a typed-in
// walk-in's row in the Players tab. "Claim code" makes a one-time code and shows
// it large, for the player to read off this screen in person and type on their
// own signed-in account. The code lives in this component's memory only: it is
// never saved on the device, and it is cleared once it runs out or the director
// taps Done. "Remove account link" undoes a wrong claim, after a second tap.

import { useEffect, useRef, useState } from "react";
import { CLAIM_CODE_HOW, CLAIM_LINK_REMOVED, CLAIM_REMOVE_CONFIRM, formatClaimCode } from "@runout/domain/claims";
import { makeClaimCode, removeClaim } from "@/lib/signup-api";
import "@/app/claims.css";

type Shown = { code: string; expiresAt: string };

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export const CODE_RAN_OUT = "That code ran out. Make a new one if they still need it.";

export function ClaimCode({ eventId, entryId, name, directorKey }: { eventId: string; entryId: string; name: string; directorKey: string }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const codeRef = useRef<HTMLParagraphElement | null>(null);
  const openRef = useRef<HTMLButtonElement | null>(null);

  // A code that ran out is taken off the screen.
  useEffect(() => {
    if (!shown) return;
    const left = Date.parse(shown.expiresAt) - Date.now();
    const t = setTimeout(() => {
      setShown(null);
      setNote(CODE_RAN_OUT);
    }, Math.max(0, left));
    return () => clearTimeout(t);
  }, [shown]);

  useEffect(() => {
    if (shown) codeRef.current?.focus();
  }, [shown]);

  // After Done the "Claim code" button is drawn again: focus goes back to it, not to the page's top.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (!open && wasOpen.current) openRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const make = async () => {
    setOpen(true);
    setBusy(true);
    setNote(null);
    setProblem(null);
    setAsking(false);
    const r = await makeClaimCode(eventId, directorKey, entryId);
    setBusy(false);
    if (!r.ok) return setProblem(r.error);
    setShown({ code: r.value.code, expiresAt: r.value.expiresAt });
  };

  const remove = async () => {
    setBusy(true);
    setNote(null);
    setProblem(null);
    const r = await removeClaim(eventId, directorKey, entryId);
    setBusy(false);
    setAsking(false);
    if (!r.ok) return setProblem(r.error);
    setShown(null);
    setNote(CLAIM_LINK_REMOVED);
  };

  const close = () => {
    setOpen(false);
    setShown(null);
    setAsking(false);
    setNote(null);
    setProblem(null);
  };

  if (!open) {
    return (
      <button ref={openRef} className="btn small" disabled={busy} onClick={() => void make()} aria-label={`Claim code for ${name}`}>
        Claim code
      </button>
    );
  }

  return (
    <div className="claim-panel" aria-live="polite">
      {shown ? (
        <>
          <p className="claim-for small">Claim code for {name}</p>
          <p ref={codeRef} tabIndex={-1} className="claim-code" aria-label={`Claim code ${shown.code.split("").join(" ")}`}>
            {formatClaimCode(shown.code)}
          </p>
          <p className="small">Works until {timeOf(shown.expiresAt)}. {CLAIM_CODE_HOW}</p>
        </>
      ) : (
        <p className="small muted">{busy ? "Making a code…" : `Claim code for ${name}`}</p>
      )}
      {note && <p className="small">{note}</p>}
      {problem && (
        <p className="small claim-problem" role="alert">
          {problem}
        </p>
      )}
      {asking ? (
        <div className="claim-confirm" role="alertdialog" aria-label="Remove the account link?">
          <p className="small">{CLAIM_REMOVE_CONFIRM}</p>
          <div className="btn-row">
            <button className="btn small danger" disabled={busy} onClick={() => void remove()}>
              Yes, remove the link
            </button>
            <button className="btn small" disabled={busy} onClick={() => setAsking(false)}>
              Keep it
            </button>
          </div>
        </div>
      ) : (
        <div className="btn-row">
          <button className="btn small primary" disabled={busy} onClick={close}>
            Done
          </button>
          <button className="btn small" disabled={busy} onClick={() => void make()}>
            New code
          </button>
          <button className="btn small" disabled={busy} onClick={() => setAsking(true)}>
            Remove account link
          </button>
        </div>
      )}
    </div>
  );
}
