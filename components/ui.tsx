"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { database } from "@/lib/store";
import { stageTitle, type Stage } from "@/lib/board";
import {
  alive,
  currentDraw,
  currentMatches,
  matchesOnTables,
  matchesWaiting,
  playerById,
  standings,
  type Match,
  type PublicTournament,
} from "@/lib/engine";

export function Logo() {
  return (
    <Link href="/" className="logo" aria-label="Runout home">
      <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
        <circle cx="13" cy="13" r="12" fill="var(--ink)" />
        <circle cx="17" cy="9" r="4" fill="var(--accent)" />
      </svg>
      runout
    </Link>
  );
}

/** On a build that is not the live site, says which database it is using, or why it is using none. */
export function EnvironmentNotice() {
  if (database.status === "test") {
    return <aside className="env-notice">Test database. Nothing here reaches the live site.</aside>;
  }
  if (database.status === "blocked") return <aside className="env-notice warn">{database.message}</aside>;
  return null;
}

type Theme = "auto" | "light" | "dark";
const THEME_KEY = "runout:theme";
const themeListeners = new Set<() => void>();

function readTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === "light" || saved === "dark" ? saved : "auto";
  } catch {
    return "auto";
  }
}

function paintTheme(theme: Theme): void {
  if (theme === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

function writeTheme(theme: Theme): void {
  try {
    if (theme === "auto") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Private mode or blocked storage: the choice still applies for this visit.
  }
  paintTheme(theme);
  themeListeners.forEach((l) => l());
}

function subscribeTheme(listener: () => void): () => void {
  themeListeners.add(listener);
  return () => themeListeners.delete(listener);
}

/** Applies a saved light/dark choice on every page. Mounted once in the layout. */
export function ThemeInit() {
  useEffect(() => paintTheme(readTheme()), []);
  return null;
}

export function ThemeToggle() {
  const theme = useSyncExternalStore<Theme>(subscribeTheme, readTheme, () => "auto");
  const next: Theme = theme === "auto" ? "dark" : theme === "dark" ? "light" : "auto";
  return (
    <button className="icon-btn" onClick={() => writeTheme(next)} aria-label={`Theme: ${theme}. Tap to change`}>
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <circle cx="9" cy="9" r="7.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M9 1.5a7.5 7.5 0 0 1 0 15z" fill="currentColor" />
      </svg>
      {theme === "auto" ? "Auto" : theme === "dark" ? "Dark" : "Light"}
    </button>
  );
}

export function Balls({ lives, lost = 0 }: { lives: number; lost?: number }) {
  const label = `${lives} ${lives === 1 ? "life" : "lives"}`;
  if (lives > 6) {
    return (
      <span className="balls" role="img" aria-label={label}>
        <span className="ball b1" />×{lives}
      </span>
    );
  }
  return (
    <span className="balls" role="img" aria-label={label}>
      {Array.from({ length: lives }, (_, i) => (
        <span key={i} className={`ball b${(i % 5) + 1}`} />
      ))}
      {Array.from({ length: lost }, (_, i) => (
        <span key={`g${i}`} className="ball gone" />
      ))}
    </span>
  );
}

export function Pockets() {
  return (
    <>
      {["tl", "tr", "bl", "br", "tm", "bm"].map((p) => (
        <span key={p} className={`pocket ${p}`} aria-hidden="true" />
      ))}
    </>
  );
}

export function Sights() {
  return (
    <div className="sights" aria-hidden="true">
      {Array.from({ length: 7 }, (_, i) => (
        <span key={i} />
      ))}
    </div>
  );
}

function TableCard({
  t,
  m,
  picked,
  onPick,
  onConfirm,
  onCancel,
}: {
  t: PublicTournament;
  m: Match;
  picked: string | null;
  onPick?: (playerId: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const sides = [playerById(t, m.a)!, playerById(t, m.b)!];
  return (
    <section className="card" aria-label={`Table ${m.table}`}>
      <Pockets />
      <div className="card-head">
        <span className="label">Table {m.table}</span>
        {onPick && <span className="small muted">{picked ? "Confirm below" : "Tap the winner"}</span>}
      </div>
      {sides.map((p) => {
        const isPick = picked === p.id;
        const cls = `player${isPick ? " picked" : ""}${picked && !isPick ? " dim" : ""}`;
        const inner = (
          <>
            <span className="name">{p.name}</span>
            <span className="meta">
              {isPick && <span className="tag win">Winner</span>}
              {!picked && p.lives === 1 && <span className="tag warn">Last life</span>}
              <Balls lives={p.lives} />
            </span>
          </>
        );
        return onPick ? (
          <button key={p.id} className={cls} onClick={() => onPick(p.id)} aria-pressed={isPick}>
            {inner}
          </button>
        ) : (
          <div key={p.id} className={cls}>
            {inner}
          </div>
        );
      })}
      {picked && (
        <div className="confirm">
          <button className="btn primary" onClick={onConfirm}>
            Confirm {playerById(t, picked)?.name} wins
          </button>
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
        </div>
      )}
    </section>
  );
}

/** The current round: tables in play, the queue, results so far and the bye. Read-only unless onReport is given. */
export function RoundBoard({
  t,
  onReport,
}: {
  t: PublicTournament;
  onReport?: (matchId: string, winnerId: string) => void;
}) {
  const [pick, setPick] = useState<{ matchId: string; winnerId: string } | null>(null);
  const playing = matchesOnTables(t);
  const queued = matchesWaiting(t);
  const played = currentMatches(t).filter((m) => m.winner);
  const name = (id: string | null) => (id ? playerById(t, id)?.name : undefined);
  const bye = name(currentDraw(t)?.bye ?? null);

  return (
    <div className="stack">
      {playing.map((m) => (
        <TableCard
          key={m.id}
          t={t}
          m={m}
          picked={pick?.matchId === m.id ? pick.winnerId : null}
          onPick={onReport ? (winnerId) => setPick({ matchId: m.id, winnerId }) : undefined}
          onCancel={() => setPick(null)}
          onConfirm={() => {
            if (pick && onReport) onReport(pick.matchId, pick.winnerId);
            setPick(null);
          }}
        />
      ))}
      {t.status === "running" && (
        <div className="stack" style={{ gap: 6 }}>
          <span className="label muted">Up next</span>
          <div className="list">
            {queued.map((m, i) => (
              <div key={m.id} className="list-row">
                <span>
                  <strong>{name(m.a)}</strong> vs <strong>{name(m.b)}</strong>
                </span>
                <span className="small muted">{i + 1}</span>
              </div>
            ))}
            {queued.length === 0 && (
              <div className="list-row muted">
                Everyone in round {t.round} has been called. Round {t.round + 1} is drawn when these matches finish.
              </div>
            )}
          </div>
          {bye && <span className="small muted">Bye this round: {bye}</span>}
        </div>
      )}
      {played.length > 0 && t.status === "running" && (
        <div className="stack" style={{ gap: 6 }}>
          <span className="label muted">Played this round</span>
          <div className="list">
            {played.map((m) => (
              <div key={m.id} className="list-row">
                <span>
                  <strong>{name(m.winner)}</strong> beat {name(m.winner === m.a ? m.b : m.a)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function StandingsList({ t }: { t: PublicTournament }) {
  const rows = standings(t);
  if (rows.length === 0) return null;
  return (
    <div className="list">
      {rows.map(({ player, place }) => (
        <div key={player.id} className={`list-row${player.lives === 0 ? " out" : ""}`}>
          <strong>{player.name}</strong>
          {player.lives > 0 ? (
            <span className="player" style={{ border: 0, padding: 0, width: "auto", minHeight: 0, background: "none" }}>
              {place === 1 && <span className="tag ok">Winner</span>}
              <Balls lives={player.lives} />
            </span>
          ) : (
            <span className="small">{place === 2 && t.status === "done" ? "2nd" : "Out"}</span>
          )}
        </div>
      ))}
    </div>
  );
}

export function RoundHead({ t }: { t: PublicTournament }) {
  const left = alive(t).length;
  const pot = t.players.length * t.entryFee;
  return (
    <div className="round-head">
      <div className="stack" style={{ gap: 2 }}>
        <span className="eyebrow">
          {t.name}
          {t.date ? ` · ${formatDate(t.date)}` : ""}
        </span>
        <h1 className="title">{stageTitle(t)}</h1>
      </div>
      <div className="stats">
        <span>
          {t.status === "setup" ? (
            <>
              <strong>{t.players.length}</strong> signed up
            </>
          ) : (
            <>
              <strong>{left}</strong> of {t.players.length} left
            </>
          )}
        </span>
        <span>
          <strong>${pot}</strong> pot
        </span>
      </div>
    </div>
  );
}

/** Whether play is under way, in the header of every public screen. */
export function StatusDot({ status }: { status: Stage }) {
  return (
    <span className={`live-dot${status === "running" ? "" : " off"}`}>
      {status === "running" ? "Live" : status === "done" ? "Finished" : "Starting soon"}
    </span>
  );
}

export function WinnerBanner({ t }: { t: PublicTournament }) {
  if (t.status !== "done") return null;
  const rows = standings(t);
  return (
    <div className="banner stack" style={{ gap: 4 }}>
      <span className="label">Winner</span>
      <span className="title">{rows[0]?.player.name}</span>
      {rows[1] && <span className="muted">Runner-up: {rows[1].player.name}</span>}
    </div>
  );
}

export function formatDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}
