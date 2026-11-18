"use client";

// The big-screen board for a bar TV or a hall: every table and the next calls,
// sized to be read from across the room. Nobody touches this screen, so it has
// nothing to tap and never scrolls. It shows the result of a draw, not the
// draw being dealt: the live view on players' phones plays that.

import { useParams } from "next/navigation";
import type { CSSProperties } from "react";
import { Balls, Logo, Pockets, Sights, StatusDot, ThemeToggle } from "@/components/ui";
import { boardGrid, livesBoard, type Board, type BoardMatch } from "@/lib/board";
import { isTeam, usePublicEvent } from "@/lib/use-public-event";

/** The next calls that fit beside the tables at a size worth reading. The rest are counted. */
const NEXT_SHOWN = 5;

export default function BoardScreen() {
  const { id } = useParams<{ id: string }>();
  const { event, checked } = usePublicEvent(id);
  const board = event && !isTeam(event) ? livesBoard(event) : null;

  return (
    <main className="board">
      <header className="board-top">
        <div className="board-heading">
          <span className="board-event">{event?.name ?? "Runout"}</span>
          <h1 className="board-title">{board?.title ?? "Board"}</h1>
        </div>
        <div className="board-status">
          {board && <span className="board-summary">{board.summary}</span>}
          {board && <StatusDot status={board.stage} />}
          <Logo />
          <ThemeToggle />
        </div>
      </header>
      <Sights />
      {board ? (
        <BoardBody board={board} />
      ) : (
        <p className="board-note">
          {event
            ? "No tables to show. Match play for team events is not on the board yet."
            : checked
              ? "This tournament hasn't been published yet. Check back in a moment."
              : "Loading"}
        </p>
      )}
    </main>
  );
}

function BoardBody({ board }: { board: Board }) {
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
  return (
    <div className="board-body">
      <section className="board-column" aria-label="Tables">
        <span className="label muted">Tables</span>
        <div className="board-tables" style={{ "--cols": columns, "--rows": rows } as CSSProperties}>
          {board.tables.map(({ number, match }) => (
            <section key={number} className={`card board-table${match ? "" : " idle"}`} aria-label={`Table ${number}`}>
              <Pockets />
              <span className="board-number">{number}</span>
              {match ? <Sides match={match} /> : <span className="board-open">Open</span>}
            </section>
          ))}
        </div>
      </section>
      <section className="board-column" aria-label="Up next">
        <span className="label muted">Up next</span>
        {waiting.length > 0 ? (
          <ol className="list board-next">
            {waiting.map((match, i) => (
              <li key={match.id}>
                <span className="board-order">{i + 1}</span>
                <Sides match={match} />
              </li>
            ))}
          </ol>
        ) : (
          <p className="board-quiet">Every match of this round has been called. The next round is drawn when these finish.</p>
        )}
        {more > 0 && <span className="board-more muted">+{more} more waiting</span>}
        {board.byes.length > 0 && (
          <div className="board-bye">
            <span className="label muted">Bye this round</span>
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
