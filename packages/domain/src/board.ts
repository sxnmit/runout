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

// Calls: a match that has just gone onto a table, shown big on the board so
// the two players and the room see it. Worked out by comparing two copies of
// the event, because the event records where each match is, not when it got
// there.

/** A match the board saw go onto a table. */
export type Call = { matchId: string; table: number; names: string[] };
/** A call and when this screen saw it, by the screen's own clock. */
export type HeardCall = Call & { heardAt: number };

/** How long a call stays in the banner. */
export const CALL_BANNER_MS = 45_000;
/** How long the table's tile keeps its "just called" mark. */
export const CALL_MARK_MS = 3 * 60_000;
/** Calls named in the banner; any more are counted. */
export const CALLS_SHOWN = 3;

const onTable = (t: PublicTournament, matchId: string, table: number) =>
  matchesOnTables(t).some((m) => m.id === matchId && m.table === table);

const finishedIds = (t: PublicTournament) => new Set(t.matches.filter((m) => m.winner).map((m) => m.id));

/**
 * The matches that went onto a table between two copies of the event, lowest
 * table first. Nothing counts on the first copy a screen sees, or when the
 * event isn't running.
 *
 * One change by the director calls at most what one result or one draw
 * calls. When a copy brings several results at once (this screen missed some
 * copies, or the director's phone was offline and sent them together), only
 * the calls of the latest change count, so a burst of old calls never plays:
 * the new round's draw when no result of that round is in yet, or else the
 * one match called last.
 */
export function spotCalls(prev: PublicTournament | null, next: PublicTournament): Call[] {
  if (!prev || next.status !== "running") return [];
  const name = (id: string) => playerById(next, id)?.name ?? "?";
  const before = matchesOnTables(prev);
  let called = matchesOnTables(next).filter((m) => !before.some((b) => b.id === m.id && b.table === m.table));
  const wasFinished = finishedIds(prev);
  const results = next.matches.filter((m) => m.winner && !wasFinished.has(m.id)).length;
  const freshDraw = next.round !== prev.round && !next.matches.some((m) => m.round === next.round && m.winner);
  if (results > 1 && called.length > 1 && !freshDraw) {
    // Tables are filled in queue order, so the match latest in the list was called last.
    const order = (id: string) => next.matches.findIndex((m) => m.id === id);
    called = [called.reduce((a, b) => (order(b.id) > order(a.id) ? b : a))];
  }
  return called.map((m) => ({ matchId: m.id, table: m.table ?? 0, names: [name(m.a), name(m.b)] }));
}

/**
 * The calls a screen keeps after a new copy arrives at `now`. Calls whose match
 * has left that table, or whose mark has run out, are dropped. A copy whose
 * last change is older than the banner's time came in late (the screen was cut
 * off or asleep), so its calls are old news and only become the new baseline.
 */
export function trackCalls(
  heard: HeardCall[],
  prev: PublicTournament | null,
  next: PublicTournament,
  now: number,
): { heard: HeardCall[]; fresh: Call[] } {
  const late = now - next.updatedAt > CALL_BANNER_MS;
  const fresh = late ? [] : spotCalls(prev, next);
  const kept = heard.filter((c) => now - c.heardAt < CALL_MARK_MS && onTable(next, c.matchId, c.table) && !fresh.some((f) => f.matchId === c.matchId));
  return { heard: [...kept, ...fresh.map((c) => ({ ...c, heardAt: now }))], fresh };
}

export type CallView = {
  /** The banner's calls, lowest table first, or null when there is no banner. */
  banner: { shown: Call[]; more: number } | null;
  /** Tables that keep the "just called" mark. */
  marked: number[];
  /** When the banner or a mark next runs out, so the screen knows when to look again. */
  nextChange: number | null;
};

/** What the board shows of the calls it has heard, at `now`. Only a running event has a banner or marks. */
export function callView(heard: HeardCall[], stage: Stage, now: number): CallView {
  if (stage !== "running") return { banner: null, marked: [], nextChange: null };
  const byTable = [...heard].sort((a, b) => a.table - b.table);
  const inBanner = byTable.filter((c) => now - c.heardAt < CALL_BANNER_MS);
  const marked = byTable.filter((c) => now - c.heardAt < CALL_MARK_MS);
  const ends = [...inBanner.map((c) => c.heardAt + CALL_BANNER_MS), ...marked.map((c) => c.heardAt + CALL_MARK_MS)];
  return {
    banner: inBanner.length ? { shown: inBanner.slice(0, CALLS_SHOWN), more: Math.max(0, inBanner.length - CALLS_SHOWN) } : null,
    marked: marked.map((c) => c.table),
    nextChange: ends.length ? Math.min(...ends) : null,
  };
}
