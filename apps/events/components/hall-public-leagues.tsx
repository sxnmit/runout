"use client";

// On a hall's public page (/venues/<id>): the leagues played there (GET
// /api/v1/leagues/at/:hallId, 0237) and, when the hall's staff linked their
// venue account, a link to the hall's own leaderboard (/rankings?venue=, the
// venue account's id, as the rankings routes take it). Public fields only:
// league, season and team counts, never a phone, email or code. The words and
// states are lib/leagues/at-hall.ts; the season lines are "Leagues near you"'s.

import Link from "next/link";
import { useEffect, useState } from "react";
import { leagueCall, type LeagueResult } from "@/lib/leagues/api";
import { atHallPath, atHallView, HALL_LEAGUES_WORDS, type LeaguesAtHallReply } from "@/lib/leagues/at-hall";
import { seasonNext, seasonStart, seasonTag, seasonTeams, seasonWhen } from "@/lib/leagues/near";
import { leaderboardPath } from "@/lib/venue-rankings";
import "@/app/leagues/leagues.css";

export function HallPublicLeagues({ hallId }: { hallId: string }) {
  const [answer, setAnswer] = useState<{ hallId: string; tries: number; result: LeagueResult<LeaguesAtHallReply> } | null>(null);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let live = true;
    void leagueCall<LeaguesAtHallReply>("GET", atHallPath(hallId)).then((result) => {
      if (live) setAnswer({ hallId, tries, result });
    });
    return () => {
      live = false;
    };
  }, [hallId, tries]);

  // An answer for another hall, or from before Try again, is never shown.
  const view = atHallView(answer && answer.hallId === hallId && answer.tries === tries ? answer.result : null);
  // Nothing shows until the first answer, and no card for a hall with none; after Try again the card stays.
  if (view.kind === "none" || (view.kind === "loading" && tries === 0)) return null;
  return (
    <section className="card stack" aria-labelledby="hall-leagues-h">
      <h2 className="venues-h2" id="hall-leagues-h">
        {HALL_LEAGUES_WORDS.title}
      </h2>
      {view.kind === "loading" ? (
        <p className="empty">Loading</p>
      ) : view.kind === "problem" ? (
        <>
          <p className="small muted" role="status">
            {view.message}
          </p>
          <button type="button" className="btn small" style={{ justifySelf: "start" }} onClick={() => setTries((n) => n + 1)}>
            {HALL_LEAGUES_WORDS.retry}
          </button>
        </>
      ) : (
        <>
          <p className="small muted">{view.line}</p>
          <ul className="lg-plain lg-near-seasons" aria-label={HALL_LEAGUES_WORDS.title}>
            {view.leagues.map((l) => (
              <li key={l.id} className="lg-near-season">
                <div className="lg-near-season-head">
                  <Link className="lg-near-name" href={`/leagues/${encodeURIComponent(l.id)}`}>
                    {l.name}
                  </Link>
                </div>
                {l.seasons.map((s) => {
                  const next = seasonNext(l.id, s);
                  return (
                    <div key={s.id} className="stack" style={{ gap: 4 }}>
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
                    </div>
                  );
                })}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** The hall's own leaderboard, when its staff linked the venue account its rankings are kept under. */
export function HallRankingsLink({ venueAccountId, name }: { venueAccountId: string | null; name: string }) {
  if (!venueAccountId) return null;
  return (
    <section className="card stack" aria-labelledby="hall-rankings-h">
      <div className="venue-row">
        <h2 className="venues-h2" id="hall-rankings-h">
          Rankings
        </h2>
        <Link className="btn small" href={leaderboardPath(venueAccountId)} aria-label={`${name} leaderboard`}>
          See the leaderboard
        </Link>
      </div>
      <p className="small muted">Ratings from matches played here on Runout, best first.</p>
    </section>
  );
}
