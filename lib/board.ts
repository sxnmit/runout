// The big-screen board: what a hall needs to read from across the room.
// Like the draw, it is a plain shape any format can produce, so the screen
// itself knows nothing about lives, brackets or teams. Built only from the
// public copy of an event.

import { alive, currentDraw, matchesOnTables, matchesWaiting, playerById, standings, type Match, type PublicTournament } from "./engine.ts";

export type BoardSide = { name: string; lives: number };
export type BoardMatch = { id: string; sides: BoardSide[] };

export type Stage = "setup" | "running" | "done";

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
};

export const stageTitle = (t: Pick<PublicTournament, "status" | "round">): string =>
  t.status === "setup" ? "Sign-up" : t.status === "done" ? "Final" : `Round ${t.round}`;

export function livesBoard(t: PublicTournament): Board {
  const side = (id: string): BoardSide => {
    const p = playerById(t, id);
    return { name: p?.name ?? "?", lives: p?.lives ?? 0 };
  };
  const match = (m: Match): BoardMatch => ({ id: m.id, sides: [side(m.a), side(m.b)] });
  const running = t.status === "running";
  const onTables = running ? matchesOnTables(t) : [];
  const bye = running ? currentDraw(t)?.bye : null;
  const places = t.status === "done" ? standings(t) : [];
  const count = t.players.length;
  return {
    name: t.name,
    stage: t.status,
    title: stageTitle(t),
    summary: t.status === "setup" ? `${count} signed up` : running ? `${alive(t).length} of ${count} left` : `${count} played`,
    tables: Array.from({ length: running ? t.tables : 0 }, (_, i) => {
      const m = onTables.find((x) => x.table === i + 1);
      return { number: i + 1, match: m ? match(m) : null };
    }),
    next: running ? matchesWaiting(t).map(match) : [],
    byes: bye ? [side(bye).name] : [],
    entrants: t.players.map((p) => p.name),
    winner: places[0]?.player.name ?? null,
    runnerUp: places[1]?.player.name ?? null,
  };
}

// The tables share about this much of a 16:9 screen (width over height), and
// a tile holding a table number and two names is about this much wider than tall.
const AREA_SHAPE = 1.6;
const TILE_SHAPE = 4;

/**
 * The grid of tables for a landscape screen. The type in a tile is sized by
 * whichever of its width or height runs out first, so the best grid is the
 * one that leaves the largest type.
 */
export function boardGrid(tables: number): { columns: number; rows: number } {
  let best = { columns: 1, rows: Math.max(1, tables) };
  let bestSize = 0;
  for (let columns = 1; columns <= tables; columns++) {
    const rows = Math.ceil(tables / columns);
    const size = Math.min(AREA_SHAPE / columns / TILE_SHAPE, 1 / rows);
    if (size > bestSize) {
      best = { columns, rows };
      bestSize = size;
    }
  }
  return best;
}
