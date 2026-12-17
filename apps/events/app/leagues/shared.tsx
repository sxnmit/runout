"use client";

// Pieces every league screen shares (docs/specs/leagues.md, L7 and L8): the
// page frame, standings tables, the schedule by league night and the playoff
// bracket. Only names, scores and dates: never a phone, email, code or key.

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Logo } from "@runout/ui";
import { leagueCall, seasonPath, type LeagueResult } from "@/lib/leagues/api";
import type { Fixture, PlayoffsView, ScheduleView, StandingsView } from "@/lib/leagues/types";
import { FIXTURE_WORDS, RESULT_WORDS, dayLabel, nights, scoreLabel } from "@/lib/leagues/view";
import "./leagues.css";

export function LeagueFrame({ eyebrow, title, children }: { eyebrow: string; title: string; children: ReactNode }) {
  return (
    <main className="app wide">
      <header className="top">
        <Link href="/" aria-label="Runout home">
          <Logo />
        </Link>
        <div className="top-actions">
          <Link href="/leagues" className="icon-btn">
            Leagues
          </Link>
        </div>
      </header>
      <div className="content stack">
        <div className="stack" style={{ gap: 2 }}>
          <span className="eyebrow">{eyebrow}</span>
          <h1 className="title lg-title">{title}</h1>
        </div>
        {children}
      </div>
    </main>
  );
}

/** One public read, with reload. `undefined` while loading. */
export function useLeagueRead<T>(path: string | null): { result: LeagueResult<T> | undefined; reload: () => Promise<void> } {
  const [result, setResult] = useState<LeagueResult<T> | undefined>(undefined);
  const reload = useCallback(async () => {
    if (!path) return;
    setResult(await leagueCall<T>("GET", path));
  }, [path]);
  useEffect(() => {
    // The first read of a league screen is its sync with the server.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);
  return { result, reload };
}

/** The season's three public reads together: standings, schedule and playoffs. */
export function useSeasonViews(leagueId: string, seasonId: string | null) {
  const base = seasonId ? seasonPath(leagueId, seasonId) : null;
  const standings = useLeagueRead<StandingsView>(base && `${base}/standings`);
  const schedule = useLeagueRead<ScheduleView>(base && `${base}/schedule`);
  const playoffs = useLeagueRead<PlayoffsView>(base && `${base}/playoffs`);
  const reload = useCallback(async () => {
    await Promise.all([standings.reload(), schedule.reload(), playoffs.reload()]);
  }, [standings, schedule, playoffs]);
  return { standings: standings.result, schedule: schedule.result, playoffs: playoffs.result, reload };
}

export function Problem({ text }: { text: string | null | undefined }) {
  return (
    <p className="field-error" role="alert">
      {text ?? ""}
    </p>
  );
}

export function StandingsTables({ view, highlight }: { view: StandingsView; highlight?: string | null }) {
  return (
    <div className="stack">
      {view.divisions.map((d) => (
        <section key={d.id} className="card stack" aria-label={`Standings, ${d.name}`}>
          <h3 className="lg-sub">{d.name}</h3>
          {d.rows.length === 0 ? (
            <p className="empty">No teams yet.</p>
          ) : (
            <div className="lg-scroll">
              <table className="lg-table">
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">Team</th>
                    <th scope="col" title="Played">
                      P
                    </th>
                    <th scope="col" title="Won">
                      W
                    </th>
                    <th scope="col" title="Tied">
                      T
                    </th>
                    <th scope="col" title="Lost">
                      L
                    </th>
                    <th scope="col" title="Games won and lost">
                      Games
                    </th>
                    <th scope="col">Pts</th>
                  </tr>
                </thead>
                <tbody>
                  {d.rows.map((r) => (
                    <tr key={r.teamId} className={r.teamId === highlight ? "lg-mine" : r.withdrawn ? "lg-out" : undefined}>
                      <td>{r.withdrawn ? "" : r.rank}</td>
                      <th scope="row">
                        {r.name}
                        {r.withdrawn && <span className="small muted"> (withdrawn)</span>}
                      </th>
                      <td>{r.played}</td>
                      <td>{r.won}</td>
                      <td>{r.tied}</td>
                      <td>{r.lost}</td>
                      <td>
                        {r.gamesWon}-{r.gamesLost}
                      </td>
                      <td className="lg-pts">{r.points}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}
      {view.pending.length > 0 && <p className="small muted">{view.pending.length === 1 ? "1 result is" : `${view.pending.length} results are`} waiting for a captain to confirm and don&apos;t count yet.</p>}
    </div>
  );
}

/** A fixture's line: teams, score and state. */
export function FixtureLine({ f }: { f: Fixture }) {
  if (!f.away) return <span className="muted">{f.home.name} has a bye</span>;
  const words = f.result ? (f.status === "forfeit" ? FIXTURE_WORDS.forfeit : RESULT_WORDS[f.result.state]) : FIXTURE_WORDS[f.status];
  return (
    <span className="lg-fixture">
      <span className="lg-teams">
        {f.home.name} <span className="muted">v</span> {f.away.name}
      </span>
      {f.result && <strong className="lg-score">{scoreLabel(f)}</strong>}
      {words && <span className={`lg-tag ${f.result?.state === "disputed" ? "warn" : f.result?.state === "confirmed" ? "ok" : ""}`}>{words}</span>}
    </span>
  );
}

/** The schedule by league night. `actions` adds buttons under a fixture (operator, captain). */
export function ScheduleList({
  fixtures,
  divisions,
  only,
  actions,
  nightActions,
}: {
  fixtures: Fixture[];
  divisions: { id: string; name: string }[];
  only?: "regular" | "playoff";
  actions?: (f: Fixture) => ReactNode;
  nightActions?: (date: string) => ReactNode;
}) {
  const list = nights(only ? fixtures.filter((f) => f.stage === only) : fixtures);
  const divisionName = new Map(divisions.map((d) => [d.id, d.name]));
  if (list.length === 0) return <p className="empty">No matches scheduled yet.</p>;
  return (
    <ol className="list lg-nights">
      {list.map((n) => (
        <li key={`${n.stage}:${n.week}`} className="card stack">
          <div className="lg-night-head">
            <h3 className="lg-sub">
              {n.stage === "playoff" ? "Playoffs" : `Week ${n.week}`} · {dayLabel(n.playDate)}
            </h3>
            {nightActions?.(n.playDate)}
          </div>
          <ul className="lg-fixtures">
            {n.fixtures.map((f) => (
              <li key={f.id} className="stack lg-fixture-row">
                <FixtureLine f={f} />
                <span className="small muted">
                  {divisions.length > 1 ? `${divisionName.get(f.divisionId) ?? ""} · ` : ""}
                  {f.playDate !== n.playDate ? `Moved to ${dayLabel(f.playDate)}` : f.status === "postponed" ? "New date to come" : ""}
                </span>
                {actions?.(f)}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}

export function Bracket({ view }: { view: PlayoffsView }) {
  const shown = view.divisions.filter((d) => d.rounds.length > 0);
  if (shown.length === 0) return <p className="empty">Playoffs haven&apos;t started.</p>;
  return (
    <div className="stack">
      {shown.map((d) => (
        <section key={d.id} className="card stack" aria-label={`Playoffs, ${d.name}`}>
          <h3 className="lg-sub">{d.name}</h3>
          {d.champion && <p className="lg-champ">Champion: {d.champion.name}</p>}
          <ol className="lg-rounds">
            {d.rounds.map((r, i) => (
              <li key={r.week} className="stack">
                <span className="small muted">
                  Round {i + 1} · {dayLabel(r.matches[0]?.playDate ?? "")}
                </span>
                <ul className="lg-fixtures">
                  {r.matches.map((m) => (
                    <li key={m.id}>
                      <span className={m.winner?.id === m.home?.id ? "lg-win" : undefined}>{m.home?.name ?? "To come"}</span> <span className="muted">v</span>{" "}
                      <span className={m.winner && m.winner.id === m.away?.id ? "lg-win" : undefined}>{m.away?.name ?? "To come"}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

/** Copy text with a note that says it worked. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn small"
      onClick={() =>
        navigator.clipboard
          ?.writeText(text)
          .then(() => setDone(true))
          .catch(() => setDone(false))
      }
    >
      {done ? "Copied" : label}
    </button>
  );
}
