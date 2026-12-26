"use client";

// The director's hall card (docs/decisions/0050-event-at-a-hall.md), on the Sign-ups tab:
// where the event is, a request waiting for a hall, or what a hall said; and the steps: pick a
// hall from the hall finder (by city), take a waiting request back, take the event off its
// hall. The hall's owner or a manager is put there at once; anyone else's request waits for
// the hall to say yes or no in the app. Nobody is emailed or texted.
//
// Reads go with the director key alone (no sign-in); asking, taking back and taking off send
// the signed-in account's newest token too. The words and steps are shared with the phone
// (@runout/domain/director/event-hall).

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { membershipClient } from "@runout/api/membership-client";
import { venueClient } from "@runout/api/venue-finder-client";
import { venueStaffClient } from "@runout/api/venue-staff-client";
import {
  NOBODY_TOLD,
  SIGN_IN_TO_ASK,
  askHall,
  choiceNote,
  hallDay,
  hallSummary,
  hallsRun,
  pickLabel,
  pickable,
  unlinkHall,
  withdrawHall,
  type HallCalls,
  type HallChoice,
  type HallView,
  type StepResult,
} from "@runout/domain/director/event-hall";
import { signInKey, tokenNow, useSignIn } from "@/lib/account-token";
import "@/app/event-hall.css";

function callsFor(eventId: string, directorKey: string): HallCalls {
  return {
    state: () => membershipClient(null).eventHall(eventId, directorKey),
    ask: async (venueId) => {
      const r = await membershipClient(tokenNow()).askHall(eventId, venueId, directorKey);
      return r.ok ? { ok: true, data: { status: r.data.status, venueName: r.data.venueName } } : r;
    },
    withdraw: () => membershipClient(tokenNow()).withdrawHall(eventId, directorKey),
    unlink: () => membershipClient(tokenNow()).setEventVenue(eventId, null, directorKey),
  };
}

/** Where Sign in comes back to: this page, when its path is a plain one (lib/auth.ts afterSignIn). */
function signInHref(): string {
  const here = typeof window === "undefined" ? "" : window.location.pathname;
  return /^\/(?![/\\])[A-Za-z0-9/_-]*$/.test(here) ? `/account/sign-in?next=${encodeURIComponent(here)}` : "/account/sign-in";
}

export function EventHallCard({ eventId, directorKey }: { eventId: string; directorKey: string }) {
  const signIn = useSignIn();
  const [view, setView] = useState<HallView | null>(null);
  const [readFailed, setReadFailed] = useState("");
  const [said, setSaid] = useState<{ text: string; failed: boolean }>({ text: "", failed: false });
  const [picking, setPicking] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const [busy, setBusy] = useState(false);
  // A second tap before the first answer sends nothing (state alone can lag a render behind).
  const sending = useRef(false);

  const read = useCallback(async () => {
    const r = await callsFor(eventId, directorKey).state();
    if (r.ok) {
      setView(r.data);
      setReadFailed("");
    } else setReadFailed(r.message);
  }, [eventId, directorKey]);

  useEffect(() => {
    const t = setTimeout(() => void read(), 0);
    return () => clearTimeout(t);
  }, [read]);

  const done = (r: StepResult) => {
    setSaid({ text: r.said, failed: r.failed });
    if (r.view) setView(r.view);
    if (!r.failed) {
      setPicking(false);
      setConfirmOff(false);
    }
  };
  const step = async (run: (calls: HallCalls) => Promise<StepResult>) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      done(await run(callsFor(eventId, directorKey)));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const head = `hall-card-${eventId}`;
  if (view === null) {
    return (
      <section className="card stack hall-card" aria-labelledby={head}>
        <span className="eyebrow">Hall</span>
        <strong id={head}>{readFailed ? "Couldn't check the hall" : "Checking the hall"}</strong>
        {readFailed && (
          <>
            <p className="small muted">{readFailed}</p>
            <button className="btn small" onClick={() => void read()}>
              Try again
            </button>
          </>
        )}
      </section>
    );
  }

  const summary = hallSummary(view, hallDay);
  const waitingAt = view.request?.status === "waiting" ? view.request.venueName : null;
  return (
    <section className={`card stack hall-card hall-card-${summary.kind}`} aria-labelledby={head}>
      <div className="hall-card-head">
        <span className="eyebrow">Hall</span>
        <strong id={head} className="hall-card-title">
          {summary.title}
        </strong>
      </div>
      <p className="small muted">{summary.detail}</p>
      <p className={said.text ? (said.failed ? "banner" : "hall-card-said") : "visually-hidden"} role={said.failed ? "alert" : "status"} aria-live="polite">
        {said.text}
      </p>
      {!picking && !confirmOff && (
        <div className="btn-row">
          {waitingAt && (
            <button className="btn" disabled={busy} onClick={() => void step((c) => withdrawHall(c, waitingAt))}>
              Take the request back
            </button>
          )}
          <button className={`btn${summary.kind === "none" || summary.kind === "refused" ? " primary" : ""}`} disabled={busy} onClick={() => setPicking(true)}>
            {summary.kind === "at" ? "Move to another hall" : summary.kind === "waiting" ? "Ask another hall" : "Pick a hall"}
          </button>
          {view.venue && (
            <button className="btn" disabled={busy} onClick={() => setConfirmOff(true)}>
              Take it off {view.venue.venueName}
            </button>
          )}
        </div>
      )}
      {confirmOff && view.venue && (
        <div className="stack hall-card-confirm" role="group" aria-label={`Take it off ${view.venue.venueName}?`}>
          <p>
            Take it off <strong>{view.venue.venueName}</strong>? Its members then pay the full entry, and it leaves the hall&apos;s events list.
          </p>
          <div className="btn-row">
            <button className="btn danger" disabled={busy} onClick={() => void step((c) => unlinkHall(c, view.venue?.venueName ?? "the hall"))}>
              Take it off
            </button>
            <button className="btn" onClick={() => setConfirmOff(false)}>
              Keep it there
            </button>
          </div>
        </div>
      )}
      {picking && (
        <HallPicker
          key={signInKey(signIn)}
          signedIn={signIn.kind === "in"}
          accountsOff={signIn.kind === "off"}
          busy={busy}
          onPick={(choice) => void step((c) => askHall(c, choice))}
          onClose={() => setPicking(false)}
        />
      )}
    </section>
  );
}

function HallPicker({
  signedIn,
  accountsOff,
  busy,
  onPick,
  onClose,
}: {
  signedIn: boolean;
  accountsOff: boolean;
  busy: boolean;
  onPick: (c: HallChoice) => void;
  onClose: () => void;
}) {
  const [city, setCity] = useState("");
  const [found, setFound] = useState<HallChoice[] | null>(null);
  const [problem, setProblem] = useState("");
  const [searching, setSearching] = useState(false);
  // The halls this account owns or manages: asking one puts the event there at once.
  const [runs, setRuns] = useState<ReadonlySet<string>>(new Set());

  if (accountsOff) {
    return (
      <div className="stack">
        <p className="small muted">Accounts aren&apos;t switched on in this build, so an event can&apos;t be put at a hall here.</p>
        <button className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    );
  }
  if (!signedIn) {
    return (
      <div className="stack">
        <p className="small">{SIGN_IN_TO_ASK}</p>
        <div className="btn-row">
          <Link className="btn primary" href={signInHref()}>
            Sign in
          </Link>
          <button className="btn" onClick={onClose}>
            Not now
          </button>
        </div>
      </div>
    );
  }
  const search = async () => {
    const typed = city.trim();
    if (!typed) return setProblem("Type the hall's city.");
    setSearching(true);
    setProblem("");
    const r = await venueClient(null).find({ city: typed });
    setSearching(false);
    if (!r.ok) {
      setFound(null);
      return setProblem(r.code === "use-legacy" ? "The hall finder isn't switched on here yet." : r.message);
    }
    const list = pickable(r.data.results.map((v) => ({ id: v.id, name: v.name, city: v.city, addressLine: v.addressLine, venueAccountId: v.venueAccountId })));
    setFound(list);
    const token = tokenNow();
    if (token && list.some((c) => c.venueAccountId)) {
      const mine = await venueStaffClient(token).myVenues();
      // When it can't be read, every hall says Ask; the server still puts it straight there.
      setRuns(mine.ok ? hallsRun(mine.data.venues) : new Set());
    }
  };
  return (
    <div className="stack hall-picker">
      <form
        className="hall-picker-search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <label className="field">
          <span>Hall&apos;s city</span>
          <input className="input" value={city} autoComplete="address-level2" onChange={(e) => setCity(e.target.value)} />
        </label>
        <button className="btn primary" type="submit" disabled={searching}>
          {searching ? "Searching" : "Find halls"}
        </button>
      </form>
      {problem && (
        <p className="banner" role="alert">
          {problem}
        </p>
      )}
      {found !== null && found.length === 0 && <p className="empty">No halls in the finder for that city yet.</p>}
      {found !== null && found.length > 0 && (
        <ul className="hall-picker-list" aria-label="Halls">
          {found.map((h) => {
            const note = choiceNote(h);
            return (
              <li key={h.id} className="hall-picker-row">
                <span className="hall-picker-name">
                  <strong>{h.name}</strong>
                  <span className="small muted">{[h.addressLine, h.city].filter(Boolean).join(", ")}</span>
                </span>
                {note ? (
                  <span className="small muted hall-picker-note">{note}</span>
                ) : (
                  <button className="btn small" disabled={busy} aria-label={pickLabel(h, runs) === "Put it here" ? `Put it at ${h.name}` : undefined} onClick={() => onPick(h)}>
                    {pickLabel(h, runs)}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="small muted">{NOBODY_TOLD}</p>
      <button className="btn" onClick={onClose}>
        Cancel
      </button>
    </div>
  );
}
