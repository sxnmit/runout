"use client";

// The big-screen board for a bar TV or a hall: every table and the next calls,
// sized to be read from across the room. Nobody touches this screen, so it has
// nothing to tap and never scrolls. A new draw is dealt here first, the same
// way phones show it, and then the tables appear. A match that just got a
// table is called in a banner over the top (components/now-calling.tsx).

import { useParams, useSearchParams } from "next/navigation";
import { useCallback, type CSSProperties } from "react";
import { DrawReveal, latestDraw, useEventWithDraws } from "@/components/draw";
import { Logo, ThemeToggle } from "@runout/ui";
import { Balls, StatusDot, namesList } from "@/components/ui";
import { boardGrid, livesBoard, type Board, type BoardMatch } from "@runout/domain/board";
import { isTeam } from "@/lib/use-public-event";
import { useCalls } from "@/lib/use-calls";
import { CallSound, NowCalling } from "@/components/now-calling";

/** The next calls that fit beside the tables at a size worth reading. The rest are counted. */
const NEXT_SHOWN = 5;

export default function BoardScreen() {
  const { id } = useParams<{ id: string }>();
  const { event, checked, deleted, seenDraw, setSeenDraw } = useEventWithDraws(id);
  const t = event && !isTeam(event) ? event : null;
  const board = t ? livesBoard(t) : null;
  const latest = t ? latestDraw(t) : null;
  const latestKey = latest?.key ?? "";
  // A cancelled event has nothing more to deal.
  const drawing = latest && latestKey !== seenDraw && !t?.cancelled ? latest : null;
  const drawn = useCallback(() => setSeenDraw(latestKey), [latestKey, setSeenDraw]);
  // `t` is the event object itself, so it only changes when a new copy arrives.
  const calls = useCalls(t);
  const sound = useSearchParams().get("sound") === "on";

  return (
    <main className="board">
      <header className="board-top">
        <div className="board-heading">
          <span className="board-event">{event?.name ?? "Runout"}</span>
          <h1 className="board-title">{board?.title ?? (deleted ? "No longer exists" : event?.cancelled ? "Cancelled" : "Board")}</h1>
        </div>
        {board && (
          <div className="board-status">
            <StatusDot status={board.stage} updatedAt={t?.updatedAt} />
            <span className="board-summary">{board.summary}</span>
          </div>
        )}
      </header>
      {drawing ? (
        <DrawReveal key={drawing.key} view={drawing} onDone={drawn} screen />
      ) : board ? (
<<<<<<< HEAD
        <BoardBody board={board} />
      ) : event?.cancelled ? (
        // A team event has no board of its own yet, but a cancellation shows all the same.
        <CalledOff reason={event.cancelled.reason} />
=======
        <BoardBody board={board} called={calls.marked} />
>>>>>>> 74a4e92cf55c7bd1076a4300e7c0bc80e81030cb
      ) : (
        <p className="board-note">
          {deleted
            ? "The host deleted this event."
            : event
              ? "No tables to show. Match play for team events is not on the board yet."
              : checked
                ? "This tournament hasn't been published yet. Check back in a moment."
                : "Loading"}
        </p>
      )}
      {/* Hidden while a draw is dealt, so it never covers the cards. */}
      <NowCalling banner={drawing ? null : calls.banner} />
      <footer className="board-foot">
        <Logo />
        <div className="board-foot-end">
          {sound && <CallSound latestCall={calls.latestCall} />}
          <ThemeToggle />
        </div>
      </footer>
    </main>
  );
}

<<<<<<< HEAD
function CalledOff({ reason }: { reason?: string | null }) {
  return (
    <div className="board-centre">
      <div className="banner called-off board-winner" role="status">
        <span className="label">Cancelled</span>
        <span className="board-winner-name">This event was cancelled</span>
        {reason && <span>{reason}</span>}
      </div>
    </div>
  );
}

function BoardBody({ board }: { board: Board }) {
=======
function BoardBody({ board, called }: { board: Board; called: number[] }) {
>>>>>>> 74a4e92cf55c7bd1076a4300e7c0bc80e81030cb
  if (board.stage === "setup") {
    return (
      <div className="board-centre">
        <p className="board-note">Tables and next calls show here when the first round is drawn.</p>
        <div className="board-entrants">
          {board.entrants.map((name, i) => (
            <span key={i} className="chip">
              {name}
            </span>
          ))}
        </div>
      </div>
    );
  }
  if (board.stage === "cancelled") return <CalledOff reason={board.reason} />;
  if (board.stage === "done" && board.split.length > 0) {
    return (
      <div className="board-centre">
        <div className="banner board-winner" role="status">
          <span className="label">Ended early · Prize split</span>
          <span className="board-winner-name">{namesList(board.split)}</span>
          {board.reason && <span className="muted">{board.reason}</span>}
        </div>
      </div>
    );
  }
  if (board.stage === "done") {
    return (
      <div className="board-centre">
        <div className="banner board-winner">
          <span className="label">Winner</span>
          <span className="board-winner-name">{board.winner}</span>
          {board.runnerUp && <span className="muted">Runner-up: {board.runnerUp}</span>}
        </div>
      </div>
    );
  }

  const { columns, rows } = boardGrid(board.tables.length);
  const waiting = board.next.slice(0, NEXT_SHOWN);
  const more = board.next.length - waiting.length;
  // One column of tables is a bar night: the tiles are huge, so the next calls get more room too.
  const density = columns === 1 ? "roomy" : columns === 2 ? "even" : "dense";
  return (
    <div className="board-body" data-density={density} style={{ "--next": Math.max(1, waiting.length) } as CSSProperties}>
      <section className="board-column" aria-label="Playing now">
        <h2 className="board-zone">Playing now</h2>
        <div className="board-tables" style={{ "--cols": columns, "--rows": rows } as CSSProperties}>
          {board.tables.map(({ number, match }) => (
            <section key={number} className={`card board-table${match ? "" : " idle"}${match && called.includes(number) ? " called" : ""}`} aria-label={`Table ${number}`}>
              <span className="board-number">
                <span className="board-number-word">Table</span>
                {number}
              </span>
              {match ? <Sides match={match} /> : <span className="board-open">Open</span>}
              {match && called.includes(number) && <span className="board-called-word">Just called</span>}
            </section>
          ))}
        </div>
      </section>
      <section className="board-column" aria-label="Up next">
        <h2 className="board-zone">Up next</h2>
        {waiting.length > 0 ? (
          <ol className="board-next">
            {waiting.map((match, i) => (
              <li key={match.id} className={i === 0 ? "first" : undefined}>
                {i === 0 && <span className="board-first">First on a free table</span>}
                <Sides match={match} />
              </li>
            ))}
          </ol>
        ) : (
          <p className="board-quiet">Everyone this round is on a table or done. The next round is drawn when these finish.</p>
        )}
        {more > 0 && <span className="board-more">+{more} more waiting</span>}
        {board.byes.length > 0 && (
          <div className="board-bye">
            <span className="board-bye-word">Bye this round</span>
            <span className="name">{board.byes.join(", ")}</span>
          </div>
        )}
      </section>
    </div>
  );
}

function Sides({ match }: { match: BoardMatch }) {
  return (
    <div className="board-sides">
      {match.sides.map((side, i) => (
        <div key={i} className="board-side">
          <span className="name">{side.name}</span>
          <Balls lives={side.lives} />
        </div>
      ))}
    </div>
  );
}
