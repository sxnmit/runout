"use client";

// The league's hall, on the operator screens (new league and manage). Picking
// one is what puts the league in "Leagues near you". Only places the signed-in
// operator owns or works at are listed (the server checks it again); the key
// alone can clear it. Logic and words: lib/leagues/hall.ts.

import Link from "next/link";
import { useCallback, useEffect, useId, useState } from "react";
import { accessToken, authClient, authEnabled } from "@/lib/auth";
import { SIGNED_OUT, canSave, clearHall, hallCall, hallNote, pickHall, placeLine, placeTag, readHall, signInHref, signInStep, startChoice, type HallState } from "@/lib/leagues/hall";
import { Problem } from "../shared";

/**
 * keyShownOnce: the operator key is only on this screen (new league, the device
 * couldn't keep it). Signing in leaves the page, so the picker asks for the key
 * to be copied before it shows the Sign in link.
 */
export function HallPicker({ leagueId, operatorKey, archived = false, keyShownOnce = false }: { leagueId: string; operatorKey: string; archived?: boolean; keyShownOnce?: boolean }) {
  const groupId = useId();
  const [signIn, setSignIn] = useState<string | null | undefined>(undefined);
  const [state, setState] = useState<HallState | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [keyCopied, setKeyCopied] = useState(false);

  const load = useCallback(async () => {
    const auth = authClient();
    const token = auth ? await accessToken(auth.auth) : null;
    const read = await readHall(hallCall, leagueId, operatorKey, token);
    setSignIn(token);
    setState(read);
    setPicked(startChoice(read.current, read.choices));
    setProblem(read.problem);
  }, [leagueId, operatorKey]);

  useEffect(() => {
    // The first read of the hall section is its sync with the server.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const save = async () => {
    if (!signIn || !picked || !canSave(busy, picked, state?.current ?? null)) return;
    setBusy(true);
    setNote("");
    const r = await pickHall(hallCall, leagueId, operatorKey, signIn, picked);
    setBusy(false);
    if (!r.ok) return setProblem(r.error.message);
    setProblem(null);
    setState((s) => (s ? { ...s, current: r.data.hall } : s));
    setNote(r.data.hall?.listed ? "Hall saved. The league now shows in Leagues near you." : "Hall saved.");
  };

  const clear = async () => {
    setBusy(true);
    setNote("");
    const r = await clearHall(hallCall, leagueId, operatorKey);
    setBusy(false);
    if (!r.ok) return setProblem(r.error.message);
    setProblem(null);
    setPicked(null);
    setState((s) => (s ? { ...s, current: null } : s));
    setNote("Hall cleared. The league no longer shows in Leagues near you.");
  };

  if (!state) {
    return (
      <section className="card stack" aria-label="Hall" aria-busy="true">
        <h2 className="lg-sub">Hall</h2>
        <p className="small muted">Reading the league&apos;s hall…</p>
      </section>
    );
  }

  const current = state.current;
  const tag = current ? placeTag(current) : null;
  const choices = state.choices;
  const needsSignIn = signIn === null || state.problem === SIGNED_OUT;

  return (
    <section className="card stack" aria-label="Hall">
      <h2 className="lg-sub">Hall</h2>
      <div className="lg-hall-now">
        {current && tag ? (
          <div className="lg-hall-head">
            <span className="lg-hall-name">{placeLine(current)}</span>
            <span className={`lg-tag ${tag.tone}`}>{tag.text}</span>
          </div>
        ) : (
          <span className="lg-hall-name muted">No hall yet</span>
        )}
        <p className="small muted">{hallNote(current)}</p>
      </div>

      {archived ? (
        <p className="small muted">Bring the league back to pick a hall.</p>
      ) : !authEnabled ? (
        <p className="small muted">Picking a hall needs a Runout account, and accounts aren&apos;t switched on here yet.</p>
      ) : needsSignIn && signInStep(keyShownOnce, keyCopied) === "copy-key-first" ? (
        <div className="lg-hall-empty stack">
          <p className="lg-hall-empty-head">Copy your operator key first</p>
          <p className="small">
            Picking a hall needs a sign-in, and signing in leaves this page. This phone couldn&apos;t keep the key, so copy it from above before you go. You&apos;ll come back to
            the league&apos;s page, where you can paste it.
          </p>
          <div className="btn-row">
            <button type="button" className="btn small" onClick={() => setKeyCopied(true)}>
              I copied the key
            </button>
          </div>
        </div>
      ) : needsSignIn ? (
        <div className="lg-hall-empty stack">
          <p className="small">Sign in with the account you use for your hall to pick it. Only halls you own or work at are listed. You&apos;ll come back to this league.</p>
          <Link className="btn small" href={signInHref(leagueId)}>
            Sign in
          </Link>
        </div>
      ) : choices && choices.length === 0 ? (
        <div className="lg-hall-empty stack">
          <p className="lg-hall-empty-head">No halls on your account yet</p>
          <p className="small muted">
            List your hall in the venue finder, or ask the hall&apos;s owner to add you to its staff. Then come back here to pick it.
          </p>
          <div className="btn-row">
            <Link className="btn small" href="/account/venues">
              Your venues
            </Link>
            <Link className="btn small" href="/venues">
              Venue finder
            </Link>
          </div>
        </div>
      ) : choices ? (
        <fieldset className="lg-hall-choices" aria-describedby={`${groupId}-hint`}>
          <legend className="small">Pick the hall this league plays at</legend>
          <p id={`${groupId}-hint`} className="small muted">
            Halls you own or work at.
          </p>
          <ul className="lg-hall-list">
            {choices.map((c) => {
              const t = placeTag(c);
              return (
                <li key={c.id}>
                  <label className={`lg-hall-choice${picked === c.id ? " on" : ""}`}>
                    <input type="radio" name={groupId} value={c.id} checked={picked === c.id} onChange={() => setPicked(c.id)} disabled={busy} />
                    <span className="lg-hall-choice-text">
                      <span className="lg-hall-name">{placeLine(c)}</span>
                      <span className={`lg-tag ${t.tone}`}>{t.text}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
      ) : null}

      <p className="small muted" role="status" aria-live="polite">
        {note}
      </p>
      <Problem text={problem} />
      {!archived && (choices?.length || current) ? (
        <div className="btn-row">
          {choices && choices.length > 0 && (
            <button type="button" className="btn small primary" onClick={save} disabled={!canSave(busy, picked, current)}>
              {busy ? "Saving…" : "Use this hall"}
            </button>
          )}
          {current && (
            <button type="button" className="btn small" onClick={clear} disabled={busy}>
              Clear the hall
            </button>
          )}
        </div>
      ) : null}
    </section>
  );
}
