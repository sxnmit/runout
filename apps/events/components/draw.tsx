"use client";

// The draw, shown as a deck of cards: every name face up, turned over,
// shuffled, then dealt into its slots. One screen for every format, because
// every draw is the same thing underneath: a random order dealt into slots.
// Only the slots differ (pairs for a lives round, bracket lines, groups).
//
// The animation never decides anything. It plays back a draw the rules engine
// has already made and recorded.

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { deckGrid, slotGrid } from "@runout/domain/board";
import { playerById, type Draw, type PublicTournament } from "@runout/domain/engine";
import { isTeam, usePublicEvent, type PublicEvent } from "@/lib/use-public-event";
import { SectionTitle } from "@/components/kit";

type DealSlot = { label: string; names: string[] };

/** A finished draw in a form any format can produce. */
export type DrawView = {
  /** Identifies this exact draw, so a viewer is never shown the same one twice. */
  key: string;
  title: string;
  at: number;
  /** Everyone in the deck, in a neutral order. */
  entrants: string[];
  /** Where the cards go, in the order they are dealt. */
  slots: DealSlot[];
  /** One or two plain sentences on how cards become slots. */
  rule: string;
};

export function livesDrawView(t: PublicTournament, draw: Draw): DrawView {
  const name = (id: string) => playerById(t, id)?.name ?? "?";
  const slots: DealSlot[] = [];
  // The engine picks the bye before it shuffles, so that is the order shown.
  if (draw.bye) slots.push({ label: "Bye", names: [name(draw.bye)] });
  for (let i = 0; i < draw.order.length; i += 2) {
    slots.push({ label: `Match ${i / 2 + 1}`, names: [name(draw.order[i]), name(draw.order[i + 1])] });
  }
  const byeRule = draw.bye
    ? draw.round === 1
      ? "With an odd number, one card is drawn first for the bye. "
      : "With an odd number, one card is drawn first for the bye, from players who have had the fewest byes. "
    : "";
  return {
    key: `${draw.round}:${draw.bye ?? ""}:${draw.order.join(",")}`,
    title: `Round ${draw.round} draw`,
    at: draw.at,
    entrants: [...draw.order, ...(draw.bye ? [draw.bye] : [])].map(name).sort((a, b) => a.localeCompare(b)),
    slots,
    rule: `${byeRule}Then the top two cards play each other, then the next two, until the deck is empty.`,
  };
}

/** A draw this recent is played as it arrives. An older one waits in the history. */
const FRESH_DRAW_MS = 2 * 60 * 1000;

export const latestDraw = (t: PublicTournament): DrawView | null => {
  const latest = t.draws.at(-1);
  return latest ? livesDrawView(t, latest) : null;
};

/**
 * The public event, plus the last draw this viewer has watched or skipped.
 * Every screen that plays draws uses this, so they agree on when one is new:
 * a screen opened mid-tournament only plays the latest draw if it has just happened.
 */
export function useEventWithDraws(id: string) {
  const [seenDraw, setSeenDraw] = useState("");
  const skipOldDraw = useCallback((first: PublicEvent) => {
    if (isTeam(first)) return;
    const latest = latestDraw(first);
    const fresh = latest && first.status === "running" && Date.now() - latest.at < FRESH_DRAW_MS;
    if (latest && !fresh) setSeenDraw(latest.key);
  }, []);
  return { ...usePublicEvent(id, skipOldDraw), seenDraw, setSeenDraw };
}

const SHOW_MS = 2400;
const FLIP_MS = 1100;
const SHUFFLE_MS = 2200;
const DEAL_STEP_MS = 450;
/** On a big screen the whole deal takes at most this long, so a full hall is not kept waiting. */
const SCREEN_DEAL_MS = 12_000;
const HOLD_MS = 3500;

const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

function Card({ name, down = false, dealt = false, delayMs = 0 }: { name: string; down?: boolean; dealt?: boolean; delayMs?: number }) {
  return (
    <span className={`pcard${down ? " down" : ""}${dealt ? " dealt" : ""}`}>
      <span className="pcard-inner" style={delayMs ? { transitionDelay: `${delayMs}ms` } : undefined}>
        <span className="pcard-face">{name}</span>
        <span className="pcard-back" aria-hidden="true" />
      </span>
    </span>
  );
}

/** The slots with the first `dealt` cards face up in them. Cards not yet dealt are empty outlines. */
function Slots({ slots, dealt, animate }: { slots: DealSlot[]; dealt: number; animate: boolean }) {
  let index = 0;
  return (
    <div className="list">
      {slots.map((slot) => (
        <div key={slot.label} className="slot-row">
          <div className="slot-cards">
            {slot.names.map((name) => {
              const mine = index++;
              return mine < dealt ? (
                <Card key={mine} name={name} dealt={animate} />
              ) : (
                <span key={mine} className="pcard empty" data-next={mine === dealt ? "true" : undefined} aria-hidden="true" />
              );
            })}
          </div>
          <span className="small muted">{slot.label}</span>
        </div>
      ))}
    </div>
  );
}

/** A finished draw, laid out as it was dealt. */
function DrawResult({ view }: { view: DrawView }) {
  const total = view.slots.reduce((n, s) => n + s.names.length, 0);
  return (
    <div className="stack" style={{ gap: 8 }}>
      <p className="small muted">
        {view.entrants.length} players shuffled by the app at {clock(view.at)}. {view.rule}
      </p>
      <Slots slots={view.slots} dealt={total} animate={false} />
    </div>
  );
}

type Phase = "show" | "flip" | "shuffle" | "deal" | "done";

/**
 * Plays a draw from the first card to the last, then calls onDone. Anyone can
 * skip it, except on a big screen: nobody can reach that one, so it has nothing
 * to tap, fills the screen, and deals a large field faster.
 */
export function DrawReveal({ view, onDone, screen = false }: { view: DrawView; onDone: () => void; screen?: boolean }) {
  const total = view.slots.reduce((n, s) => n + s.names.length, 0);
  const step = screen ? Math.min(DEAL_STEP_MS, SCREEN_DEAL_MS / total) : DEAL_STEP_MS;
  const [phase, setPhase] = useState<Phase>("show");
  const [dealt, setDealt] = useState(0);
  const box = useRef<HTMLElement>(null);

  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const at = (ms: number, run: () => void) => timers.push(setTimeout(run, ms));
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      // No motion wanted: show the finished draw and give time to read it.
      at(0, () => {
        setPhase("done");
        setDealt(total);
      });
      at(HOLD_MS, onDone);
    } else {
      const dealing = SHOW_MS + FLIP_MS + SHUFFLE_MS;
      at(SHOW_MS, () => setPhase("flip"));
      at(SHOW_MS + FLIP_MS, () => setPhase("shuffle"));
      at(dealing, () => setPhase("deal"));
      for (let i = 1; i <= total; i++) at(dealing + i * step, () => setDealt(i));
      at(dealing + total * step + 400, () => setPhase("done"));
      at(dealing + total * step + HOLD_MS, onDone);
    }
    return () => timers.forEach(clearTimeout);
  }, [total, step, onDone]);

  // Keep the card being dealt on screen when the list is longer than the phone.
  useEffect(() => {
    box.current?.querySelector('[data-next="true"]')?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [dealt]);

  const caption: Record<Phase, string> = {
    show: `${view.entrants.length} players in the deck. Check your name is here.`,
    flip: "Cards turned face down.",
    shuffle: "Shuffling.",
    deal: `Dealing. ${view.rule}`,
    done: `${view.entrants.length} players shuffled by the app at ${clock(view.at)}. ${view.rule}`,
  };
  const dealing = phase === "deal" || phase === "done";
  const deck = deckGrid(view.entrants.length);
  const slots = slotGrid(view.slots.length);
  const grids = { "--deck-cols": deck.columns, "--deck-rows": deck.rows, "--slot-cols": slots.columns, "--slot-rows": slots.rows } as CSSProperties;

  return (
    <section ref={box} className={screen ? "board-draw" : "card draw-card"} style={screen ? grids : undefined} aria-label={view.title}>
      <div className="card-head">
        <span className={screen ? "board-zone" : "label"}>{view.title}</span>
        {!screen && (
          <button className="btn small" onClick={onDone}>
            Skip
          </button>
        )}
      </div>
      <p className="small muted draw-caption" aria-live="polite">
        {caption[phase]}
      </p>
      {(phase === "show" || phase === "flip") && (
        <div className="cards-grid" aria-hidden={phase === "flip"}>
          {view.entrants.map((name, i) => (
            <Card key={i} name={name} down={phase === "flip"} delayMs={i * 35} />
          ))}
        </div>
      )}
      {phase === "shuffle" && (
        <div className="deck riffle" aria-hidden="true">
          {Array.from({ length: Math.min(6, view.entrants.length) }, (_, i) => (
            <span key={i} className="pcard-back" />
          ))}
        </div>
      )}
      {dealing && (
        <>
          {dealt < total && (
            <div className="deck" aria-hidden="true">
              {Array.from({ length: Math.min(4, total - dealt) }, (_, i) => (
                <span key={i} className="pcard-back" />
              ))}
              <span className="deck-count small muted">{total - dealt} left</span>
            </div>
          )}
          <Slots slots={view.slots} dealt={dealt} animate />
        </>
      )}
    </section>
  );
}

/** Every draw so far, newest first, for anyone who missed it live. */
export function DrawHistory({ views, onReplay }: { views: DrawView[]; onReplay?: (view: DrawView) => void }) {
  if (views.length === 0) return null;
  // One plain list, a row per round that opens to show its draw (D3).
  return (
    <section className="section" aria-labelledby="draw-history">
      <SectionTitle id="draw-history">How each round was drawn</SectionTitle>
      <div className="list draw-list">
        {[...views].reverse().map((view) => (
          <details key={view.key} className="draw-history">
            <summary>
              <strong>{view.title}</strong>
              <span className="small muted">{clock(view.at)}</span>
            </summary>
            <div className="draw-history-body">
              <DrawResult view={view} />
              {onReplay && (
                <button className="btn small" onClick={() => onReplay(view)}>
                  Watch it again
                </button>
              )}
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}
