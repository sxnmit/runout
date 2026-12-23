// The director's results as files and text: a games list and the standings as CSV, and a
// short summary for a group chat. Moved here from apps/events/components/results-export.ts
// (DMS6) so the web director and the phone make the same files from one rule. Pure: made on
// the director's device from the director's own copy; nothing is sent anywhere.
//
// What goes in, by design: names, rounds, tables, winners, lives, ratings, and the Fargo ID a
// player gave on the sign-up form. What never goes in: phone, email, who has paid, money
// amounts, the seed or the director key.
// Contract: apps/mobile/tests/dms6-contract.md, "packages/domain/src/director/results-export.ts".
// DMS6 test-first stub: the Builder moves the web file's functions here, unchanged.

import type { Tournament } from "../engine.ts";
import type { Registration } from "../signup.ts";

const notBuilt = (name: string): never => {
  throw new Error(`DMS6: ${name} is not built yet`);
};

export type Cell = string | number | null;

/** One CSV cell: formula starts (= + - @ tab CR) get a ' in front; commas, quotes and line breaks are quoted (RFC 4180). */
export function csvCell(value: Cell): string {
  void value;
  return notBuilt("csvCell");
}

/** Rows joined with CRLF, a UTF-8 byte order mark in front, a CRLF at the end. */
export function csvFile(rows: Cell[][]): string {
  void rows;
  return notBuilt("csvFile");
}

/** Fargo IDs by registration id, from the director's sign-up list. Only the ID is kept. */
export function fargoIdsFrom(registrations: Pick<Registration, "id" | "fargoId">[]): Map<string, string> {
  void registrations;
  return notBuilt("fargoIdsFrom");
}

/** The web's games header (the Builder copies it). */
export const GAMES_HEADER: string[] = [];

/** One row per reported match, by round, then in calling order. */
export function gameRows(t: Tournament, fargoIds: Map<string, string> = new Map()): Cell[][] {
  void t;
  void fargoIds;
  return notBuilt("gameRows");
}

/** The web's standings header (the Builder copies it). */
export const STANDINGS_HEADER: string[] = [];

/** The standings Runout already shows, as rows. */
export function standingRows(t: Tournament): Cell[][] {
  void t;
  return notBuilt("standingRows");
}

/** Plain text for a group chat (finished, ended early, running, cancelled, not started). */
export function summaryText(t: Tournament): string {
  void t;
  return notBuilt("summaryText");
}

/** friday-9-ball-lives-2026-12-18-games.csv: accents dropped, other characters to dashes. */
export function exportFileName(t: Pick<Tournament, "name" | "date">, kind: "games" | "standings"): string {
  void t;
  void kind;
  return notBuilt("exportFileName");
}
