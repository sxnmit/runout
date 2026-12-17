// The big-screen board: what a hall needs to read from across the room.
// Like the draw, it is a plain shape any format can produce, so the screen
// itself knows nothing about lives, brackets or teams. Built only from the
// public copy of an event.

import { alive, currentDraw, matchesOnTables, matchesWaiting, playerById, standings, type Match, type PublicTournament } from "./engine.ts";

type BoardSide = { name: string; lives: number };
export type BoardMatch = { id: string; sides: BoardSide[] };

/** Where an event stands. A cancelled event is cancelled whatever stage it had reached. */
export type Stage = "setup" | "running" | "done" | "cancelled";

export type Board = {
  name: string;
  stage: Stage;
  /** The headline: "Sign-up", "Round 3" or "Final". */
  title: string;
  /** One short line on where the field stands. */
  summary: string;
  /** Every table in the room, in order. A table with no match is open. */
  tables: { number: number; match: BoardMatch | null }[];
  /** Matches waiting for a table, first to be called first. */
  next: BoardMatch[];
  /** Whoever has no match this round. */
  byes: string[];
  /** Everyone entered, for the screen before play starts. */
  entrants: string[];
  winner: string | null;
  runnerUp: string | null;
  /** When play was stopped early: everyone who shares first place. Empty otherwise. */
  split: string[];
  /** Why the director cancelled or stopped early, or their note on a finish, "" when they gave none. */
  reason: string;
};

export const stageOf = (t: Pick<PublicTournament, "status" | "cancelled">): Stage => (t.cancelled ? "cancelled" : t.status);

export const stageTitle = (t: Pick<PublicTournament, "status" | "round" | "cancelled" | "ended">): string =>
  t.cancelled ? "Cancelled" : t.status === "setup" ? "Sign-up" : t.status === "done" ? (t.ended ? "Ended early" : "Final") : `Round ${t.round}`;

export function livesBoard(t: PublicTournament): Board {
  const side = (id: string): BoardSide => {
    const p = playerById(t, id);
    return { name: p?.name ?? "?", lives: p?.lives ?? 0 };
  };
  const match = (m: Match): BoardMatch => ({ id: m.id, sides: [side(m.a), side(m.b)] });
  const stage = stageOf(t);
  const running = stage === "running";
  const onTables = running ? matchesOnTables(t) : [];
  const bye = running ? currentDraw(t)?.bye : null;
  const places = stage === "done" ? standings(t) : [];
  const split = t.ended ? places.filter((s) => s.place === 1).map((s) => s.player.name) : [];
  const count = t.players.length;
  return {
    name: t.name,
    stage,
    title: stageTitle(t),
    summary:
      stage === "cancelled"
        ? "Called off"
        : stage === "setup"
          ? `${count} signed up`
          : running
            ? `${alive(t).length} of ${count} left`
            : `${count} played`,
    tables: Array.from({ length: running ? t.tables : 0 }, (_, i) => {
      const m = onTables.find((x) => x.table === i + 1);
      return { number: i + 1, match: m ? match(m) : null };
    }),
    next: running ? matchesWaiting(t).map(match) : [],
    byes: bye ? [side(bye).name] : [],
    entrants: t.players.map((p) => p.name),
    winner: split.length ? null : (places.find((s) => s.place === 1)?.player.name ?? null),
    runnerUp: split.length ? null : (places.find((s) => s.place === 2)?.player.name ?? null),
    split,
    reason: t.cancelled?.reason ?? t.ended?.reason ?? t.finished?.note ?? "",
  };
}

/**
 * The grid that leaves the largest type for a number of equal tiles on a
 * landscape screen. The type in a tile is sized by whichever of its width or
 * height runs out first. Shapes are width over height: of the space the tiles
 * share, and of one tile.
 */
function fitGrid(count: number, areaShape: number, tileShape: number): { columns: number; rows: number } {
  let best = { columns: 1, rows: Math.max(1, count) };
  let bestSize = 0;
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns);
    const size = Math.min(areaShape / columns / tileShape, 1 / rows);
    if (size > bestSize) {
      best = { columns, rows };
      bestSize = size;
    }
  }
  return best;
}

/** Tables: a table number and two names, beside the next calls. */
export const boardGrid = (tables: number) => fitGrid(tables, 1.6, 4);

// A draw has the whole width of the screen to itself.
const DRAW_AREA_SHAPE = 3.1;

/** The deck laid out face up before a draw: one name per card. */
export const deckGrid = (cards: number) => fitGrid(cards, DRAW_AREA_SHAPE, 2.85);

/** The slots a draw is dealt into: a label and two cards side by side. */
export const slotGrid = (slots: number) => fitGrid(slots, DRAW_AREA_SHAPE, 6.5);
