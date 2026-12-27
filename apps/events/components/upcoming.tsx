"use client";

// The web's upcoming events page (/events), the phone Events tab's twin: upcoming events at
// listed pool halls, in a city or near you, grouped by day, with each Runout event's entry fee
// and spots left. The rules are the server's (GET /api/v1/events/upcoming); the words and
// links are lib/upcoming-view.ts's.
//
// A city search is a page address (/events?city=Toronto&days=30): the server draws it, so it
// loads with its list and can be shared. Near me reads the browser's location only after a
// tap, rounds it to about a kilometre, asks the route from the browser (no sign-in, no
// cookies) and keeps it in memory for this page only; the address drops the city and never
// holds the location. Only a city the person typed is remembered, on this browser.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { SiteHeader } from "@/components/site-nav";
import {
  DEFAULT_UPCOMING_RADIUS_KM,
  fetchUpcoming,
  roundCoordinate,
  UPCOMING_RADIUS_KM,
  UPCOMING_WINDOWS,
  type UpcomingCall,
  type WindowDays,
} from "@runout/api/upcoming-client";
import type { UpcomingEvent, UpcomingReply } from "@runout/api/upcoming-contract";
import { kindText } from "@runout/api/hall-events-view";
import {
  byDay,
  countText,
  feeText,
  lastCity,
  NO_LOCATION,
  nearMeProblem,
  noEventsHint,
  pagePath,
  rememberCity,
  rowHref,
  rowLabel,
  rowTime,
  spotsText,
  whereLine,
  whereText,
} from "@/lib/upcoming-view";
import "@/app/venues.css";
import "@/app/upcoming.css";

type Point = { latitude: number; longitude: number; radiusKm: number };
type Shown = { kind: "idle" } | { kind: "loading" } | { kind: "ready"; reply: UpcomingReply; at: number } | { kind: "error"; message: string };
/** A Near me search: its rounded point (null when the browser gave none) and what came back. */
type Near = { at: Point | null; shown: Shown };

/** One Near me read, at the time it is asked; never throws. Outside the component, so its clock isn't read while drawing. */
async function readNear(at: Point, days: WindowDays, signal: AbortSignal): Promise<Shown> {
  const r = await fetchUpcoming({ kind: "near", ...at }, days, Date.now(), {}, signal);
  return r.ok ? { kind: "ready", reply: r.data, at: Date.now() } : { kind: "error", message: r.message };
}

const storage = (): Storage | null => {
  try {
    return window.localStorage;
  } catch {
    // Storage switched off: nothing is remembered.
    return null;
  }
};

export function UpcomingEvents({ city, days: startDays, initial, now }: { city: string | null; days: WindowDays; initial: UpcomingCall | null; now: number }) {
  const router = useRouter();
  const [navigating, startTransition] = useTransition();
  const [cityInput, setCityInput] = useState(city ?? "");
  const [radius, setRadius] = useState(DEFAULT_UPCOMING_RADIUS_KM);
  const [days, setDays] = useState<WindowDays>(startDays);
  const [near, setNear] = useState<Near | null>(null);
  const [finding, setFinding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);

  // A bare /events opens on the last city typed in this browser, as the phone's Events tab does.
  useEffect(() => {
    if (city) return;
    const last = lastCity(storage());
    if (last) router.replace(pagePath(last, startDays));
  }, [city, startDays, router]);
  useEffect(() => () => request.current?.abort(), []);

  /** A city search is a new page address, drawn on the server; the same address is read again. */
  const go = (c: string, d: WindowDays) => {
    const path = pagePath(c, d);
    const here = `${window.location.pathname}${window.location.search}`;
    startTransition(() => (path === here ? router.refresh() : router.push(path)));
  };

  const runNear = async (at: Point, d: WindowDays) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setNear({ at, shown: { kind: "loading" } });
    // The list is no longer the city's: the address says so, and never holds the location.
    window.history.replaceState(null, "", pagePath(null, d));
    const shown = await readNear(at, d, controller.signal);
    if (controller.signal.aborted) return;
    setNear({ at, shown });
  };

  const searchCity = (e: React.FormEvent) => {
    e.preventDefault();
    const typed = cityInput.replace(/\s+/g, " ").trim();
    if (!typed) return setNotice("Type a city, or tap Use my location.");
    setNotice(null);
    request.current?.abort();
    setNear(null);
    rememberCity(storage(), typed);
    go(typed, days);
  };

  const nearMe = () => {
    setNotice(null);
    if (!("geolocation" in navigator)) return setNotice(NO_LOCATION);
    setFinding(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setFinding(false);
        // Rounded at once: the exact spot is never kept or sent.
        void runNear({ latitude: roundCoordinate(pos.coords.latitude), longitude: roundCoordinate(pos.coords.longitude), radiusKm: radius }, days);
      },
      (err) => {
        setFinding(false);
        request.current?.abort();
        // Old results would contradict "nothing was searched" (the hall finder's QA B3).
        setNear({ at: null, shown: { kind: "error", message: nearMeProblem(err.code) } });
      },
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 5 * 60_000 },
    );
  };

  const pickDays = (d: WindowDays) => {
    setDays(d);
    if (near?.at) void runNear(near.at, d);
    // No Near me list (or the location wasn't shared): the window applies to the city's page.
    else if (city) go(city, d);
  };

  const shown: Shown = navigating
    ? { kind: "loading" }
    : near
      ? near.shown
      : initial === null
        ? { kind: "idle" }
        : initial.ok
          ? { kind: "ready", reply: initial.data, at: now }
          : { kind: "error", message: initial.message };
  const busy = navigating || finding || shown.kind === "loading";
  const kind = near ? "near" : city ? "city" : null;
  const radiusShown = near?.at?.radiusKm ?? null;
  const canRetry = near ? near.at !== null : city !== null;
  const retry = () => {
    if (near?.at) void runNear(near.at, days);
    else if (!near && city) go(city, days);
  };
  const status = shown.kind === "ready" ? `${countText(shown.reply, radiusShown)}.` : shown.kind === "loading" ? "Finding events" : "";

  return (
    <main className="app">
      <SiteHeader />
      <div className="content venues upcoming">
        <div className="stack" style={{ gap: 2 }}>
          <span className="eyebrow">Events</span>
          <h1 className="title">Upcoming events</h1>
        </div>
        <form className="card stack" role="search" aria-label="Where to look" noValidate onSubmit={searchCity}>
          <div className="venues-search">
            <label className="field">
              <span>City</span>
              <input className="input" name="city" autoComplete="address-level2" value={cityInput} onChange={(e) => setCityInput(e.target.value)} />
            </label>
            <button className="btn primary" type="submit" disabled={busy}>
              {navigating ? "Searching" : "Search"}
            </button>
          </div>
          <div className="venues-search">
            <label className="field">
              <span>Or near you, within</span>
              <select className="input" value={radius} onChange={(e) => setRadius(Number(e.target.value))} disabled={busy}>
                {UPCOMING_RADIUS_KM.map((km) => (
                  <option key={km} value={km}>
                    {km} km
                  </option>
                ))}
              </select>
            </label>
            <button className="btn" type="button" onClick={nearMe} disabled={busy}>
              {finding ? "Finding you" : "Use my location"}
            </button>
          </div>
          <p className="small muted">Your location is only read when you tap Use my location, rounded to about a kilometre, used for this search and not saved.</p>
        </form>
        <div className="upcoming-window">
          <span className="label muted" id="upcoming-window">
            How far ahead
          </span>
          <div className="seg" role="group" aria-labelledby="upcoming-window">
            {UPCOMING_WINDOWS.map((w) => (
              <button key={w.days} type="button" aria-pressed={w.days === days} onClick={() => pickDays(w.days)} disabled={busy}>
                {w.label}
              </button>
            ))}
          </div>
        </div>
        {notice && (
          <p className="field-error" role="alert">
            {notice}
          </p>
        )}
        <p className="venues-sr" role="status" aria-live="polite">
          {status}
        </p>

        {shown.kind === "idle" && (
          <div className="card stack upcoming-empty">
            <h2 className="venues-h2">Find events near you</h2>
            <p className="small muted">Type a city or tap Use my location to see what&apos;s on at the halls around you.</p>
          </div>
        )}
        {shown.kind === "loading" && (
          <p className="empty" aria-busy="true">
            Finding events
          </p>
        )}
        {shown.kind === "error" && (
          <div className="stack">
            <p className="banner" role="alert">
              {shown.message}
            </p>
            {canRetry && (
              <button type="button" className="btn upcoming-retry" onClick={retry}>
                Try again
              </button>
            )}
          </div>
        )}
        {shown.kind === "ready" && <Results reply={shown.reply} at={shown.at} kind={kind} days={days} radiusKm={radiusShown} />}

        <p className="small muted">
          Looking for a place to play? <Link href="/venues">Find a hall</Link>.
        </p>
      </div>
    </main>
  );
}

function Results({ reply, at, kind, days, radiusKm }: { reply: UpcomingReply; at: number; kind: "city" | "near" | null; days: number; radiusKm: number | null }) {
  if (reply.events.length === 0) {
    return (
      <div className="card stack upcoming-empty">
        <h2 className="venues-h2">
          Nothing posted {whereText(reply, radiusKm)} in the next {days} days
        </h2>
        <p className="small muted">{noEventsHint(kind)}</p>
        <Link className="btn upcoming-retry" href="/venues">
          Find a hall
        </Link>
      </div>
    );
  }
  return (
    <div className="stack upcoming-results">
      <p className="small muted" aria-hidden="true">
        {countText(reply, radiusKm)}
      </p>
      {byDay(reply.events, at).map((day) => (
        <section key={day.key} className="upcoming-day" aria-labelledby={`day-${day.key}`}>
          <h2 className="upcoming-day-title" id={`day-${day.key}`}>
            {day.title}
          </h2>
          <ul className="upcoming-list">
            {day.events.map((e) => (
              <li key={e.id}>
                <EventRow event={e} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** One event: when (the hall's clock, or "Time not set" for a day-only Runout event), what, where, and a Runout event's entry fee and spots. */
function EventRow({ event: e }: { event: UpcomingEvent }) {
  const spot = e.runout ? spotsText(e.runout) : null;
  return (
    <Link className="card upcoming-row" href={rowHref(e)} aria-label={rowLabel(e)}>
      <span className="upcoming-time">{rowTime(e)}</span>
      <span className="upcoming-main">
        <span className="upcoming-title">{e.title}</span>
        <span className="small muted upcoming-where">{whereLine(e)}</span>
        {e.runout ? (
          <span className="upcoming-pills">
            <span className="upcoming-pill">{feeText(e.runout.entryFee)}</span>
            {spot && <span className={`upcoming-pill ${spot.tone}`}>{spot.text}</span>}
          </span>
        ) : e.kind === "posted" && !e.eventId ? (
          <span className="small muted">{kindText(e)}</span>
        ) : null}
      </span>
      <span className="upcoming-chevron" aria-hidden="true">
        ›
      </span>
    </Link>
  );
}
