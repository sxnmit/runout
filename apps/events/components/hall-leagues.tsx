"use client";

// "Leagues listed at your hall" on the hall's edit page (/venues/manage/[id]),
// below Memberships: each league that names this hall, and a Remove step that
// says what happens and asks before it sends (0228's clear, the hall owner's
// DELETE). Drawn only for the hall page's owners: anyone else gets the
// server's 404 and sees nothing. The logic is lib/leagues/hall-leagues.ts.

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { hallCall } from "@/lib/leagues/hall";
import { hallLeagues, initialHallLeagues, leagueTag, mayConfirm, removeWarning, type HallLeaguesState } from "@/lib/leagues/hall-leagues";

export function HallLeagues({ hallId, token }: { hallId: string; token: string }) {
  const [state, setState] = useState<HallLeaguesState>(initialHallLeagues);
  // One controller per hall and sign-in; it hands every new state to setState.
  const card = useMemo(() => hallLeagues(hallCall, hallId, token, setState), [hallId, token]);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void card.load();
  }, [card]);

  // The confirm step takes focus when it opens, so a keyboard user lands on it.
  useEffect(() => {
    if (state.asking) confirmRef.current?.focus();
  }, [state.asking]);

  if (state.loading || state.hidden) return null;

  return (
    <section className="card stack" aria-labelledby="f-leagues">
      <h2 className="venues-h2" id="f-leagues">
        Leagues listed at your hall
      </h2>
      <p className="small muted">
        These leagues name your hall, so players find them here in Leagues near you. If one doesn&apos;t play here, remove it.
      </p>
      {state.leagues.length === 0 ? (
        <p className="small">No league names your hall right now.</p>
      ) : (
        <ul className="venue-rows" aria-label="Leagues at your hall">
          {state.leagues.map((l) => (
            <li key={l.id} className="stack venue-league">
              <div className="venue-row">
                <span className="stack" style={{ gap: 2 }}>
                  <Link href={`/leagues/${l.id}`}>
                    <strong>{l.name}</strong>
                  </Link>
                  <span className="small muted">{leagueTag(l)}</span>
                </span>
                {state.asking !== l.id && (
                  <button className="btn small" type="button" disabled={state.sending !== null} onClick={() => card.ask(l.id)}>
                    Remove
                  </button>
                )}
              </div>
              {state.asking === l.id && (
                <div className="venue-league-confirm stack" role="group" aria-label={`Remove ${l.name}`}>
                  <p className="small">{removeWarning(l.name)}</p>
                  <div className="btn-row">
                    <button
                      ref={confirmRef}
                      className="btn danger"
                      type="button"
                      disabled={!mayConfirm(state, l.id)}
                      onClick={() => void card.confirm(l.id)}
                    >
                      {state.sending === l.id ? "Removing" : "Yes, remove it"}
                    </button>
                    <button className="btn" type="button" disabled={state.sending !== null} onClick={() => card.cancel()}>
                      Keep it
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="venues-sr" role="status" aria-live="polite">
        {state.said}
      </p>
      {state.said && <p className="banner">{state.said}</p>}
      {state.problem && (
        <p className="field-error" role="alert">
          {state.problem}
        </p>
      )}
    </section>
  );
}
