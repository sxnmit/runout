"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { stageTitle, type Stage } from "@runout/domain/board";
import { leftRunning, type Cancelled } from "@runout/domain/lifecycle";
import { SCREEN_HEADING, STATE_BANNER } from "@/lib/focus-change";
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
<<<<<<< HEAD
import { publicPot } from "@/lib/pot";
=======
import { LongMatches, TableClockTag } from "@/components/match-clock";
>>>>>>> d37fad055d848265b29967c594c3b58c420f6540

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
        <span className="card-head-start">
          <span className="label">Table {m.table}</span>
          {/* Only on the director's own board (#255): the times are this device's. */}
          {onPick && <TableClockTag eventId={t.id} matchId={m.id} />}
        </span>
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
  // Once play has stopped (finished, ended early or called off) nobody is on a table.
  const live = t.status === "running" && !t.cancelled;
  const playing = live ? matchesOnTables(t) : [];
  const queued = matchesWaiting(t);
  const played = currentMatches(t).filter((m) => m.winner);
  const name = (id: string | null) => (id ? playerById(t, id)?.name : undefined);
  const bye = name(currentDraw(t)?.bye ?? null);

  return (
    <div className="stack">
      {onReport && <LongMatches eventId={t.id} />}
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
      {live && (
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
      {played.length > 0 && live && (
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
              {place === 1 && <span className="tag ok">{t.ended ? "Split" : "Winner"}</span>}
              {place === 2 && <span className="tag">2nd</span>}
              <Balls lives={player.lives} />
            </span>
          ) : (
            <span className="small">{place === 2 && t.status === "done" && !t.ended ? "2nd" : "Out"}</span>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * The event's name, stage and counts. `pot` is the figure to show: the
 * director's screen passes `directorPot` so it matches Payouts; public screens
 * leave it out and get `publicPot`.
 */
export function RoundHead({ t, pot = publicPot(t) }: { t: PublicTournament; pot?: number }) {
  const left = alive(t).length;
  return (
    <div className="round-head">
      <div className="stack" style={{ gap: 2 }}>
        <span className="eyebrow">
          {t.name}
          {t.date ? ` · ${formatDate(t.date)}` : ""}
        </span>
        <h1 className="title" tabIndex={-1} data-focus={SCREEN_HEADING}>
          {stageTitle(t)}
        </h1>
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

const STAGE_LABEL: Record<Stage, string> = { setup: "Starting soon", running: "Live", done: "Finished", cancelled: "Cancelled" };

/** The clock, read again every `everyMs`, for what depends on how long ago something happened. */
export function useNow(everyMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

/**
 * Whether play is under way, in the header of every public screen. A running
 * event with no change for 12 hours (`updatedAt`) says when it last changed
 * instead of "Live", so one left running doesn't pass for live (#197).
 */
export function StatusDot({ status, updatedAt }: { status: Stage; updatedAt?: number }) {
  const now = useNow();
  if (status === "running" && updatedAt != null && leftRunning({ status, updatedAt }, now)) {
    return <span className="live-dot off">Last updated {formatWhen(updatedAt)}</span>;
  }
  return (
    <span className={`live-dot${status === "running" ? "" : status === "cancelled" ? " warn" : " off"}`}>{STAGE_LABEL[status]}</span>
  );
}

/** "Ann", "Ann and Bo", "Ann, Bo and Cy". */
export const namesList = (names: string[]) =>
  names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

export function WinnerBanner({ t }: { t: PublicTournament }) {
  if (t.status !== "done" || t.cancelled) return null;
  const rows = standings(t);
  if (t.ended) {
    const split = rows.filter((r) => r.place === 1).map((r) => r.player.name);
    return (
      <div className="banner stack" style={{ gap: 4 }} role="status" tabIndex={-1} data-focus={STATE_BANNER}>
        <span className="label">Ended early</span>
        <span className="title">{namesList(split)}</span>
        <span className="muted">Play stopped with {split.length} players still in. They split the prize.</span>
        {t.ended.reason && <span>{t.ended.reason}</span>}
      </div>
    );
  }
  const winner = rows.find((r) => r.place === 1);
  const runnerUp = rows.find((r) => r.place === 2);
  return (
    <div className="banner stack" style={{ gap: 4 }} role="status" aria-label="Result" tabIndex={-1} data-focus={STATE_BANNER}>
      <span className="label">Winner</span>
      <span className="title">{winner?.player.name}</span>
      {runnerUp && <span className="muted">Runner-up: {runnerUp.player.name}</span>}
      {t.finished?.note && <span>{t.finished.note}</span>}
    </div>
  );
}

/** What anyone with a public link sees once the director has called the event off. */
export function CancelledNotice({ cancelled }: { cancelled: Cancelled }) {
  return (
    <div className="banner called-off stack" style={{ gap: 4 }} role="status">
      <span className="label">Cancelled</span>
      <span className="title">This event was cancelled</span>
      {cancelled.reason && <span>{cancelled.reason}</span>}
      <span className="muted">Sign-ups are closed. If you paid an entry fee, check with the host.</span>
    </div>
  );
}

/** What the sign-up link shows once a tournament is over, however it ended (#197, wording with #170). */
export function FinishedNotice({ id }: { id: string }) {
  return (
    <div className="banner stack" style={{ gap: 4 }} role="status">
      <span className="label">Finished</span>
      <span className="title">This event is over</span>
      <span className="muted">Sign-ups are closed.</span>
      <Link className="link-btn" href={`/live/${id}`}>
        See the results
      </Link>
    </div>
  );
}

/** What a public link shows once the director has deleted the event. */
export function GoneNotice() {
  return (
    <div className="stack" style={{ gap: 4 }} role="status">
      <h1 className="title">This event no longer exists</h1>
      <p className="muted">The host deleted it. If you were expecting to play, check with them.</p>
    </div>
  );
}

export function formatDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

/** A moment as "8:05 PM", with the day in front when it was not today: "Dec 9, 8:05 PM". */
export function formatWhen(ms: number): string {
  const d = new Date(ms);
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === new Date().toDateString()) return time;
  return `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${time}`;
}
