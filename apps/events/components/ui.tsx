"use client";

import { useState } from "react";
import { Pill, SectionTitle } from "@/components/kit";
import "@/app/round-view.css";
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

/**
 * One table in play: one box, the two players split by a divider, never a box inside the
 * box (D3). The pocket dots only show on wider screens, where they read as a table and not
 * as resize handles. Tapping a player picks them; the winner is only saved on Confirm.
 */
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
    <section className="card table-card" aria-label={`Table ${m.table}`}>
      <Pockets />
      <div className="card-head">
        <h2 className="table-name">Table {m.table}</h2>
        {onPick && <span className="small muted">{picked ? "Confirm below" : "Tap the winner"}</span>}
      </div>
      <div className="match">
        {sides.map((p, i) => {
          const other = sides[1 - i];
          const isPick = picked === p.id;
          // "Last life" only when it sets this player apart from the other side, and in
          // quiet grey: in round 1 most players are on their last life (D8).
          const lastLife = !picked && p.lives === 1 && (other?.lives ?? 0) > 1;
          const cls = `player${isPick ? " picked" : ""}${picked && !isPick ? " dim" : ""}`;
          const inner = (
            <>
              <span className="name">{p.name}</span>
              <span className="meta">
                {isPick && <Pill tone="accent">Winner</Pill>}
                {lastLife && <span className="last-life">Last life</span>}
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
      </div>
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

/**
 * The current round: the tables in play, then who is called next and the bye. Read-only
 * unless onReport is given. Results so far are PlayedThisRound, so a screen can put the
 * standings between the two (D7).
 */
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
  const name = (id: string | null) => (id ? playerById(t, id)?.name : undefined);
  const bye = name(currentDraw(t)?.bye ?? null);

  return (
    <div className="stack round-board">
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
        <section className="section" aria-labelledby="up-next">
          <SectionTitle id="up-next" count={queued.length > 0 ? queued.length : undefined}>
            Up next
          </SectionTitle>
          {queued.length > 0 ? (
            <ol className="list plain-list">
              {queued.map((m, i) => (
                <li key={m.id} className="list-row">
                  <span>
                    <strong>{name(m.a)}</strong> vs <strong>{name(m.b)}</strong>
                  </span>
                  <span className="small muted" aria-hidden="true">
                    {i + 1}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="small muted">
              Everyone in round {t.round} has been called. Round {t.round + 1} is drawn when these matches finish.
            </p>
          )}
          {bye && <p className="small muted">Bye this round: {bye}</p>}
        </section>
      )}
    </div>
  );
}

/** Results so far in the current round, as a plain list. Nothing once the event is over. */
export function PlayedThisRound({ t }: { t: PublicTournament }) {
  const played = currentMatches(t).filter((m) => m.winner);
  if (played.length === 0 || t.status !== "running") return null;
  const name = (id: string | null) => (id ? playerById(t, id)?.name : undefined);
  return (
    <section className="section" aria-labelledby="played-this-round">
      <SectionTitle id="played-this-round">Played this round</SectionTitle>
      <ul className="list plain-list">
        {played.map((m) => (
          <li key={m.id} className="list-row">
            <span>
              <strong>{name(m.winner)}</strong> beat {name(m.winner === m.a ? m.b : m.a)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Everyone, still in first, with their lives as balls and as a number (D20). The winner
 * reads "1st", not a second "Winner" under the winner box (D12).
 */
export function StandingsList({ t }: { t: PublicTournament }) {
  const rows = standings(t);
  if (rows.length === 0) return null;
  return (
    <ol className="list plain-list standings">
      {rows.map(({ player, place }) => (
        <li key={player.id} className={`list-row${player.lives === 0 ? " out" : ""}`}>
          <strong>{player.name}</strong>
          {player.lives > 0 ? (
            <span className="standing-lives">
              {place === 1 && <span className="place">1st</span>}
              <Balls lives={player.lives} />
              <span className="lives-count" aria-hidden="true">
                {player.lives} {player.lives === 1 ? "life" : "lives"}
              </span>
            </span>
          ) : (
            <span className="small">{place === 2 && t.status === "done" ? "2nd" : "Out"}</span>
          )}
        </li>
      ))}
    </ol>
  );
}

/** The standings under their heading. In setup it is the player list, so it says Players (D25). */
export function Standings({ t }: { t: PublicTournament }) {
  if (t.players.length === 0) return null;
  const setup = t.status === "setup";
  return (
    <section className="section" aria-labelledby="standings">
      <SectionTitle id="standings" count={setup ? t.players.length : undefined}>
        {setup ? "Players" : "Standings"}
      </SectionTitle>
      <StandingsList t={t} />
    </section>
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

/** The final result: the winner's name is the biggest thing on the screen. */
export function WinnerBanner({ t }: { t: PublicTournament }) {
  if (t.status !== "done") return null;
  const rows = standings(t);
  return (
    <section className="banner winner-banner" aria-labelledby="winner-name">
      <span className="eyebrow">Winner</span>
      <h2 className="title" id="winner-name">
        {rows[0]?.player.name}
      </h2>
      {rows[1] && <span className="muted">Runner-up: {rows[1].player.name}</span>}
    </section>
  );
}

export function formatDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}
