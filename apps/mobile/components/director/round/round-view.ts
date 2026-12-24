// DMS4 Round tab, without React: what the tables grid, the waiting list, the draw record and
// the standings show, and the engine steps the tab applies through useOpenDirectorEvent().apply.
// Pure and plain .ts so Node tests load it. Every rule comes from @runout/domain/engine; this
// file only reads the copy and names the engine call, it never decides a draw or a table.
// Contract: apps/mobile/tests/dms4-contract.md, "components/director/round/round-view.ts".

import { currentDraw, currentMatches, matchesOnTables, matchesWaiting, playerById, reportWinner, standings, start, type Match, type Tournament } from "@runout/domain/engine";

/** One side of a match on the grid. `lives` is what the player has now. */
export type Side = { id: string; name: string; lives: number };

/** A match of the current round, with names. */
export type MatchRow = { id: string; a: Side; b: Side };

/** One table of the grid, 1 to t.tables. `match` is null while the table is free. */
export type TableCell = { table: number; match: MatchRow | null };

/** A result of the current round, in words: "<winner> beat <loser>". */
export type PlayedRow = { id: string; winner: string; loser: string };

/** The current round's draw as it was made: pairs in order, then who sat out. Names, not ids. */
export type DrawRecord = { round: number; pairs: [string, string][]; bye: string | null };

/** One standings line, in the engine's order (standings()). */
export type StandingRow = { id: string; name: string; lives: number; place: number | null };

export type RoundView = {
  /** "cancelled" wins over the status, as the web shows a called-off event. */
  phase: "setup" | "running" | "done" | "cancelled";
  round: number;
  /** True only while running and not cancelled: a tap on a match may enter a winner. */
  canReport: boolean;
  /** Always t.tables cells, table 1 first. All free unless play is running and not cancelled. */
  tables: TableCell[];
  /** Matches waiting for a table, in the order they will be called (matchesWaiting). */
  waiting: MatchRow[];
  /** While running with nobody waiting: the web's "Everyone in round N has been called..." line. Else null. */
  waitingNote: string | null;
  /** Results of the current round, oldest first. */
  played: PlayedRow[];
  /** The name of who has the bye this round, or null. */
  bye: string | null;
  draw: DrawRecord | null;
  standings: StandingRow[];
};

/** A player's side of a match, as the copy holds it now. */
function sideOf(t: Tournament, id: string): Side {
  const p = playerById(t, id);
  return { id, name: p?.name ?? "?", lives: p?.lives ?? 0 };
}

const nameOf = (t: Tournament, id: string | null): string | null => (id ? (playerById(t, id)?.name ?? "?") : null);

const rowOf = (t: Tournament, m: Match): MatchRow => ({ id: m.id, a: sideOf(t, m.a), b: sideOf(t, m.b) });

/** Reads the director's copy into what the Round tab shows. */
export function roundView(t: Tournament): RoundView {
  const cancelled = t.cancelled != null;
  const phase: RoundView["phase"] = cancelled ? "cancelled" : t.status;
  // Play is on only while running and not called off; otherwise nobody is shown on a table.
  const inPlay = t.status === "running" && !cancelled;
  const playing = inPlay ? matchesOnTables(t) : [];
  const tables: TableCell[] = [];
  for (let table = 1; table <= t.tables; table++) {
    const m = playing.find((x) => x.table === table);
    tables.push({ table, match: m ? rowOf(t, m) : null });
  }
  const waiting = inPlay ? matchesWaiting(t).map((m) => rowOf(t, m)) : [];
  const waitingNote =
    inPlay && waiting.length === 0 ? `Everyone in round ${t.round} has been called. Round ${t.round + 1} is drawn when these matches finish.` : null;
  const played: PlayedRow[] = currentMatches(t)
    .filter((m) => m.winner)
    .map((m) => ({ id: m.id, winner: nameOf(t, m.winner) ?? "?", loser: nameOf(t, m.winner === m.a ? m.b : m.a) ?? "?" }));
  const d = currentDraw(t);
  const bye = nameOf(t, d?.bye ?? null);
  const draw: DrawRecord | null = d
    ? {
        round: d.round,
        pairs: Array.from({ length: Math.floor(d.order.length / 2) }, (_, i) => [nameOf(t, d.order[2 * i]) ?? "?", nameOf(t, d.order[2 * i + 1]) ?? "?"]),
        bye,
      }
    : null;
  return {
    phase,
    round: t.round,
    canReport: inPlay,
    tables,
    waiting,
    waitingNote,
    played,
    bye,
    draw,
    standings: standings(t).map(({ player, place }) => ({ id: player.id, name: player.name, lives: player.lives, place })),
  };
}

/** The engine call for Start (engine `start`), for apply(). */
export function startStep(t: Tournament): Tournament {
  return start(t);
}

/** The question shown before Start: "Start with N players? The draw is made now and can't be re-rolled." */
export function startQuestion(t: Tournament): string {
  return `Start with ${t.players.length} players? The draw is made now and can't be re-rolled.`;
}

/** Whether the Round tab opens with the Start question showing: the Players tab's Start sends `ask=start` (QA F14). */
export const asksOnOpen = (ask: string | string[] | undefined) => (Array.isArray(ask) ? ask.includes("start") : ask === "start");

/** The engine call for "<winner> wins" on a match (engine `reportWinner`), for apply(). */
export function winnerStep(matchId: string, winnerId: string): (t: Tournament) => Tournament {
  return (t) => reportWinner(t, matchId, winnerId);
}

/** The confirm button's words after picking a winner, as the web: "Confirm <name> wins". */
export function confirmWinnerLabel(t: Tournament, winnerId: string): string {
  return `Confirm ${nameOf(t, winnerId) ?? "?"} wins`;
}

/** Smallest tap target, in points (Apple and Android guidance: 44 pt). */
export const MIN_TAP = 44;
/** Space at each side of the grid and between cells, in points. */
export const GRID_PADDING = 16;
export const GRID_GAP = 8;
/** Narrowest table cell, in points: two names of about 12 characters at body size. */
export const MIN_CELL_WIDTH = 150;

/**
 * How the tables grid is laid out on a screen `width` points wide: as many columns as fit
 * MIN_CELL_WIDTH (at least 1), but never more columns than tables, so 2 tables on a wide phone
 * fill the row instead of leaving an empty third column and cutting the names short (QA F12).
 */
export function tableGrid(width: number, tables: number): { columns: number; cellWidth: number; rows: number } {
  const inner = Math.max(0, width - 2 * GRID_PADDING);
  const fit = Math.max(1, Math.floor((inner + GRID_GAP) / (MIN_CELL_WIDTH + GRID_GAP)));
  const columns = tables >= 1 ? Math.min(fit, Math.floor(tables)) : fit;
  const cellWidth = Math.max(0, (inner - (columns - 1) * GRID_GAP) / columns);
  return { columns, cellWidth, rows: Math.ceil(Math.max(0, tables) / columns) };
}
