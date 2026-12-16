"use client";

// The big-screen board for a bar TV or a hall: every table and the next calls,
// sized to be read from across the room. Nobody touches this screen, so it has
// nothing to tap and never scrolls. A new draw is dealt here first, the same
// way phones show it, and then the tables appear.

import { useParams } from "next/navigation";
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { DrawReveal, latestDraw, useEventWithDraws } from "@/components/draw";
import { Logo, ThemeToggle } from "@runout/ui";
import { Balls, StatusDot } from "@/components/ui";
import { boardGrid, livesBoard, type Board, type BoardMatch } from "@runout/domain/board";
import { isTeam } from "@/lib/use-public-event";
import { fetchSignupInfo } from "@/lib/signup-api";
import { shortLink, signupLink } from "@/lib/share-links";
import { useHydrated } from "@/lib/hydrated";
import { QrImage } from "@/components/qr/qr-code";

/** The next calls that fit beside the tables at a size worth reading. The rest are counted. */
const NEXT_SHOWN = 5;
/** How often the board asks whether sign-ups are still open. */
const SIGNUP_POLL_MS = 10_000;

export default function BoardScreen() {
  const { id } = useParams<{ id: string }>();
  const { event, checked, seenDraw, setSeenDraw } = useEventWithDraws(id);
  const t = event && !isTeam(event) ? event : null;
  const board = t ? livesBoard(t) : null;
  const latest = t ? latestDraw(t) : null;
  const latestKey = latest?.key ?? "";
  const drawing = latest && latestKey !== seenDraw ? latest : null;
  const drawn = useCallback(() => setSeenDraw(latestKey), [latestKey, setSeenDraw]);
  const signupOpen = useSignupOpen(id, t?.status === "setup");
  const qr = signupOpen && t?.status === "setup" && !drawing;

  return (
    <main className="board" data-qr={qr ? "" : undefined}>
      <header className="board-top">
        <div className="board-heading">
          <span className="board-event">{event?.name ?? "Runout"}</span>
          <h1 className="board-title">{board?.title ?? "Board"}</h1>
        </div>
        {board && (
          <div className="board-status">
            <StatusDot status={board.stage} />
            <span className="board-summary">{board.summary}</span>
          </div>
        )}
      </header>
      {drawing ? (
        <DrawReveal key={drawing.key} view={drawing} onDone={drawn} screen />
      ) : board ? (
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
      {qr && <SignupQr id={id} />}
      <footer className="board-foot">
        <Logo />
        <ThemeToggle />
      </footer>
    </main>
  );
}

/**
 * Whether players can sign up right now: asked of the same public sign-up
 * summary the register page reads, while the tournament is still in setup.
 */
function useSignupOpen(id: string, setup: boolean): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!setup) return;
    let stopped = false;
    const pull = async () => {
      if (document.hidden) return;
      const result = await fetchSignupInfo(id);
      if (stopped) return;
      // A blip keeps what is on screen; a clear answer replaces it.
      if (result.ok) setOpen(Boolean(result.value && result.value.open && !result.value.started));
    };
    void pull();
    const timer = setInterval(pull, SIGNUP_POLL_MS);
    document.addEventListener("visibilitychange", pull);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", pull);
    };
  }, [id, setup]);
  return setup && open;
}

/** The corner panel players scan from across the room. Only the public sign-up page is encoded. */
function SignupQr({ id }: { id: string }) {
  // The page's own address is known only in the browser, so the server draws nothing here.
  const hydrated = useHydrated();
  if (!hydrated) return null;
  const link = signupLink(window.location.origin, "lives", id);
  return (
    <aside className="board-qr" aria-label="Scan to sign up">
      <QrImage className="board-qr-code" link={link} label={`QR code for the sign-up page, ${shortLink(link)}`} />
      <span className="board-qr-title">Scan to sign up</span>
      <span className="board-qr-link">{shortLink(link)}</span>
    </aside>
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
  // One column of tables is a bar night: the tiles are huge, so the next calls get more room too.
  const density = columns === 1 ? "roomy" : columns === 2 ? "even" : "dense";
  return (
    <div className="board-body" data-density={density} style={{ "--next": Math.max(1, waiting.length) } as CSSProperties}>
      <section className="board-column" aria-label="Playing now">
        <h2 className="board-zone">Playing now</h2>
        <div className="board-tables" style={{ "--cols": columns, "--rows": rows } as CSSProperties}>
          {board.tables.map(({ number, match }) => (
            <section key={number} className={`card board-table${match ? "" : " idle"}`} aria-label={`Table ${number}`}>
              <span className="board-number">
                <span className="board-number-word">Table</span>
                {number}
              </span>
              {match ? <Sides match={match} /> : <span className="board-open">Open</span>}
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
