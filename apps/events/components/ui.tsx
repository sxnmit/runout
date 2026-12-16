"use client";

import { useState } from "react";
import { stageTitle, type Stage } from "@runout/domain/board";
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
} from "@runout/domain/engine";

export function Balls({ lives }: { lives: number }) {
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
    </span>
  );
}

function Pockets() {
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

/**
 * The top of an event screen: what stage it's at, and the counts. On the director's screens
 * before the start, the event's name is the title, since "Sign-up" read like the Sign-ups tab (D12).
 */
export function RoundHead({ t, director = false }: { t: PublicTournament; director?: boolean }) {
  const left = alive(t).length;
  const pot = t.players.length * t.entryFee;
  const nameAsTitle = director && t.status === "setup";
  const date = t.date ? formatDate(t.date) : null;
  return (
    <div className="round-head">
      <div className="stack" style={{ gap: "var(--sp-1)" }}>
        <span className="eyebrow">
          {nameAsTitle ? [date, "Not started yet"].filter(Boolean).join(" · ") : `${t.name}${date ? ` · ${date}` : ""}`}
        </span>
        <h1 className="title">{nameAsTitle ? t.name : stageTitle(t)}</h1>
      </div>
      <div className="stats">
        <span>
          {t.status === "setup" ? (
            <>
              <strong>{t.players.length}</strong> {t.players.length === 1 ? "player" : "players"}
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
