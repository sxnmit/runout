"use client";

// "Leagues near you" on /leagues: leagues with a season taking teams or in
// play, nearest first, from GET /api/v1/leagues/near. The browser's location
// is read only when the person taps "Use my location", or straight away when
// they already allowed it for this site; otherwise, or when it isn't shared,
// they type a city. Nothing near: the venue finder is the next step. Public
// fields only: league, hall and season names, never a phone, email or code.

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { leagueCall } from "@/lib/leagues/api";
import { DEFAULT_RADIUS_KM, NEAR_RADII, addPage, distanceText, hallAddress, nearPath, nearStatus, seasonNext, seasonStart, seasonTag, seasonTeams, seasonWhen, type FoundLeague, type LeaguesNearReply, type NearSearch } from "@/lib/leagues/near";

type Busy = "near" | "city" | "more" | null;

export function LeaguesNear() {
  const cityId = useId();
  const radiusId = useId();
  const cityInput = useRef<HTMLInputElement>(null);
  const [city, setCity] = useState("");
  const [radius, setRadius] = useState<number>(DEFAULT_RADIUS_KM);
  const [search, setSearch] = useState<NearSearch | null>(null);
  const [reply, setReply] = useState<LeaguesNearReply | null>(null);
  const [shown, setShown] = useState<FoundLeague[]>([]);
  const [busy, setBusy] = useState<Busy>(null);
  const [problem, setProblem] = useState<{ message: string; field?: string } | null>(null);

  const run = useCallback(async (next: NearSearch, kind: "near" | "city") => {
    setBusy(kind);
    setProblem(null);
    const r = await leagueCall<LeaguesNearReply>("GET", nearPath(next));
    setBusy(null);
    if (!r.ok) {
      setReply(null);
      setShown([]);
      return setProblem({ message: r.error.code === "use-legacy" ? "Finding leagues isn't switched on here yet." : r.error.message, field: r.error.fields[0]?.path });
    }
    setSearch(next);
    setReply(r.data);
    setShown(r.data.results);
  }, []);

  const locate = useCallback(
    (km: number) => {
      if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
        setProblem({ message: "This browser can't share your location. Type a city instead.", field: "city" });
        return cityInput.current?.focus();
      }
      setBusy("near");
      setProblem(null);
      navigator.geolocation.getCurrentPosition(
        (pos) => void run({ latitude: pos.coords.latitude, longitude: pos.coords.longitude, radiusKm: km }, "near"),
        () => {
          setBusy(null);
          // Old results would contradict "nothing was searched".
          setReply(null);
          setShown([]);
          setProblem({ message: "Your location wasn't shared, so nothing was searched. Type a city instead.", field: "city" });
          cityInput.current?.focus();
        },
        { enableHighAccuracy: false, timeout: 15_000, maximumAge: 5 * 60_000 },
      );
    },
    [run],
  );

  useEffect(() => {
    // Search near the person at once only when they already let this site read their location.
    let live = true;
    const perms = typeof navigator === "undefined" ? undefined : navigator.permissions;
    perms
      ?.query({ name: "geolocation" })
      .then((p) => {
        if (live && p.state === "granted") locate(DEFAULT_RADIUS_KM);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [locate]);

  const more = async () => {
    if (!search || !reply || reply.nextOffset === null) return;
    setBusy("more");
    const r = await leagueCall<LeaguesNearReply>("GET", nearPath(search, reply.nextOffset));
    setBusy(null);
    if (!r.ok) return setProblem({ message: r.error.message });
    setReply(r.data);
    setShown((s) => addPage(s, r.data.results));
  };

  const cityProblem = problem?.field === "city" ? problem.message : null;
  return (
    <section className="stack" aria-labelledby={`${cityId}-h`}>
      <h2 className="lg-sub" id={`${cityId}-h`}>
        Leagues near you
      </h2>
      <div className="card stack lg-near-search">
        <div className="lg-near-row">
          <label className="field" htmlFor={radiusId}>
            <span>Within</span>
            <select id={radiusId} className="input" value={radius} onChange={(e) => setRadius(Number(e.target.value))}>
              {NEAR_RADII.map((km) => (
                <option key={km} value={km}>
                  {km} km
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="btn primary" onClick={() => locate(radius)} disabled={busy !== null}>
            {busy === "near" ? "Finding you" : "Use my location"}
          </button>
        </div>
        <form
          className="lg-near-row"
          role="search"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void run({ city }, "city");
          }}
        >
          <label className="field" htmlFor={cityId}>
            <span>Or a city</span>
            <input
              id={cityId}
              ref={cityInput}
              className="input"
              name="city"
              autoComplete="address-level2"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              aria-invalid={cityProblem ? true : undefined}
              aria-describedby={cityProblem ? `${cityId}-err` : undefined}
            />
          </label>
          <button type="submit" className="btn" disabled={busy !== null}>
            {busy === "city" ? "Searching" : "Search"}
          </button>
        </form>
        {problem && (
          <p className="field-error" role="alert" id={cityProblem ? `${cityId}-err` : undefined}>
            {problem.message}
          </p>
        )}
      </div>

      <p className="small muted" role="status" aria-live="polite">
        {reply ? nearStatus(reply, shown.length) : busy === "near" || busy === "city" ? "Searching for leagues." : ""}
      </p>

      {reply && shown.length === 0 && (
        <div className="card stack lg-near-empty">
          <p className="lg-near-empty-head">No leagues here yet.</p>
          <p className="small muted">Halls near you may still run weekly tournaments, or start a league of their own soon.</p>
          <div className="btn-row">
            <Link className="btn primary" href="/venues">
              Find a place to play
            </Link>
          </div>
        </div>
      )}

      {shown.length > 0 && (
        <ul className="lg-near-list" aria-label="Leagues near you">
          {shown.map((l) => (
            <li key={l.id} className="card stack lg-near-card">
              <div className="lg-near-head">
                <h3 className="lg-near-title">
                  <Link className="lg-near-name" href={`/leagues/${l.id}`}>
                    {l.name}
                  </Link>
                </h3>
                {distanceText(l) && <span className="lg-near-km">{distanceText(l)}</span>}
              </div>
              <p className="lg-near-hall">
                <Link className="lg-near-hall-name" href={`/venues/${l.hall.id}`}>
                  {l.hall.name}
                </Link>
                {hallAddress(l) && <span className="small muted"> · {hallAddress(l)}</span>}
              </p>
              <ul className="lg-plain lg-near-seasons">
                {l.seasons.map((s) => {
                  const next = seasonNext(l.id, s);
                  return (
                    <li key={s.id} className="lg-near-season">
                      <div className="lg-near-season-head">
                        <span className="lg-near-season-name">{s.name}</span>
                        <span className={`lg-tag ${s.status === "open" ? "ok" : ""}`}>{seasonTag(s)}</span>
                      </div>
                      <p className="lg-near-when">
                        <span className="lg-near-start">{seasonStart(s)}</span>
                        {seasonWhen(s) && <span className="muted"> · {seasonWhen(s)}</span>}
                      </p>
                      <div className="lg-near-foot">
                        <span className="small muted lg-near-teams">{seasonTeams(s)}</span>
                        <Link className={`btn small${next.primary ? " primary" : ""}`} href={next.href} aria-label={`${next.label}: ${l.name}, ${s.name}`}>
                          {next.label}
                        </Link>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}

      {reply && reply.nextOffset !== null && (
        <button type="button" className="btn" onClick={() => void more()} disabled={busy !== null}>
          {busy === "more" ? "Loading" : "Show more leagues"}
        </button>
      )}
    </section>
  );
}
