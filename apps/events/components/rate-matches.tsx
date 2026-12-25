"use client";

// "Rate these matches", on the director's screen once the event is finished (lead decision
// 2026-12-25 06:40 UTC). One explicit tap, then a confirm that says ratings will change; the send
// is the rankings desk's own (sendResultsOnServer, POST /api/v1/rankings/events/:id/results)
// with the account's sign-in and this copy's director key, so all of the desk's rules hold.
// Nothing rates by itself. The steps and words are @runout/api/rate-event, shared with the phone.

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Tournament } from "@runout/domain/engine";
import type { GameType } from "@runout/domain/rating";
import { sendResultsOnServer } from "@runout/api/rankings-client";
import { venueStaffClient } from "@runout/api/venue-staff-client";
import { GAME_CHOICES, START, WORDS, createRateMatches, rateView, type RateCalls, type RateKv, type RateMatches as Steps, type RateState, type RateView } from "@runout/api/rate-event";
import { useAccount } from "@/lib/use-account";

/** This browser's note of what was sent: no key, only counts, the hall and the game. */
const browserKv: RateKv = {
  getItem: (name) => (typeof localStorage === "undefined" ? null : localStorage.getItem(name)),
  setItem: (name, value) => {
    if (typeof localStorage !== "undefined") localStorage.setItem(name, value);
  },
};

const signedOutCalls: RateCalls = {
  venues: async () => ({ ok: false, code: "not-signed-in", message: "", status: 0 }),
  send: async () => ({ ok: false, code: "not-signed-in", message: "", status: 0 }),
};
const offCalls: RateCalls = {
  venues: async () => ({ ok: false, code: "use-legacy", message: "", status: 0 }),
  send: async () => ({ ok: false, code: "use-legacy", message: WORDS.off, status: 0 }),
};

export function RateMatches({ t, directorKey }: { t: Tournament; directorKey: string }) {
  const { state: account } = useAccount();
  const token = account.kind === "ready" || account.kind === "new" ? account.token : null;
  const settled = account.kind !== "loading";
  // Who is signed in, as the card's restart key: the user id, so a refreshed token for the same
  // person (supabase-js sends SIGNED_IN on every return to the tab) keeps the pick and a running
  // send's result line. A missing id falls back to the token, which restarts rather than shares.
  const who = account.kind === "ready" || account.kind === "new" ? `in:${account.userId ?? (account.kind === "ready" ? account.account.userId : account.token)}` : account.kind;
  // The calls read the newest token when they run, so they need no restart for a refresh.
  const tokenNow = useRef(token);
  useEffect(() => {
    tokenNow.current = token;
  }, [token]);
  const calls = useMemo<RateCalls>(() => {
    if (who === "off") return offCalls;
    if (!who.startsWith("in:")) return signedOutCalls;
    return {
      venues: () => (tokenNow.current ? venueStaffClient(tokenNow.current).myVenues() : signedOutCalls.venues()),
      send: (eventId, body) => (tokenNow.current ? sendResultsOnServer(eventId, body, { token: tokenNow.current }) : signedOutCalls.send(eventId, body)),
    };
  }, [who]);
  const [state, setState] = useState<RateState>(START);
  const [steps, setSteps] = useState<Steps | null>(null);
  // The steps read the copy at each tap, so a result changed since the card opened counts.
  const latest = useRef(t);
  useEffect(() => {
    latest.current = t;
  }, [t]);

  useEffect(() => {
    if (!settled) return;
    const made = createRateMatches({ calls, kv: browserKv, eventId: t.id, directorKey, event: () => latest.current }, setState);
    const first = setTimeout(() => {
      setSteps(made);
      void made.start();
    }, 0);
    return () => {
      clearTimeout(first);
      made.stop();
    };
    // A new copy of the same event, or a refreshed token, keeps the card; only who is signed in, the
    // event or its key restarts it.
  }, [settled, calls, t.id, directorKey]);

  if (t.status !== "done") return null;
  return <RateMatchesCard view={rateView(t, state)} act={steps} gameType={state.gameType} venueId={state.venueId} signIn={account.kind === "signed-out"} />;
}

/** The card itself: no state of its own, so a test can press its buttons with the real steps. */
export function RateMatchesCard({
  view,
  act,
  gameType,
  venueId,
  signIn,
}: {
  view: RateView;
  act: Pick<Steps, "ask" | "back" | "confirm" | "pickGame" | "pickVenue"> | null;
  gameType: GameType | null;
  venueId: string | null;
  signIn: boolean;
}) {
  return (
    <section className="card" aria-labelledby="rate-title">
      <span id="rate-title" className="label">
        Ratings
      </span>
      {view.countLine && <p className="small">{view.countLine}</p>}
      {view.alreadyLine && (
        <p className="small" role="status">
          {view.alreadyLine}
        </p>
      )}
      {view.pickVenue && (
        <label className="field">
          <span>Hall</span>
          <select className="input" value={venueId ?? ""} disabled={view.sending} onChange={(e) => act?.pickVenue(e.target.value)}>
            <option value="" disabled>
              Pick the hall
            </option>
            {view.venues.map((v) => (
              <option key={v.venueId} value={v.venueId}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {view.pickGame && (
        <label className="field">
          <span>Game</span>
          <select className="input" value={gameType ?? ""} disabled={view.sending} onChange={(e) => act?.pickGame(e.target.value as GameType)}>
            <option value="" disabled>
              Pick the game
            </option>
            {GAME_CHOICES.map((g) => (
              <option key={g.value} value={g.value}>
                {g.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {view.problem && (
        <p className="small muted" role="status">
          {view.problem}
        </p>
      )}
      {signIn && (
        <Link className="btn small" href="/account/sign-in">
          Sign in
        </Link>
      )}
      {view.confirming || view.sending ? (
        <div className="stack" role="alertdialog" aria-labelledby="rate-confirm" style={{ gap: 8 }}>
          <p id="rate-confirm" className="small">
            {view.confirmLine}
          </p>
          <div className="btn-row">
            <button type="button" className="btn primary" disabled={view.sending} onClick={() => void act?.confirm()}>
              {view.sending ? WORDS.sending : WORDS.yes}
            </button>
            <button type="button" className="btn" disabled={view.sending} onClick={() => act?.back()}>
              {WORDS.no}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="btn" disabled={!view.canAsk || !act} onClick={() => act?.ask()}>
          {view.button}
        </button>
      )}
      {view.resultLine && (
        <p className={view.resultOk ? "small" : "field-error"} role={view.resultOk ? "status" : "alert"}>
          {view.resultLine}
        </p>
      )}
    </section>
  );
}
