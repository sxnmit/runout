// The director's results as files and text: a games list and the standings as CSV, and a
// short summary for a group chat. Moved here from apps/events/components/results-export.ts
// (DMS6) so the web director and the phone make the same files from one rule. Pure: made on
// the director's device from the director's own copy; nothing is sent anywhere.
//
// What goes in, by design: names, rounds, tables, winners, lives, ratings, and the Fargo ID a
// player gave on the sign-up form. What never goes in: phone, email, who has paid, money
// amounts, the seed or the director key.

import { standings, type Tournament } from "../engine.ts";
import type { Registration } from "../signup.ts";

export type Cell = string | number | null;

// A spreadsheet runs a cell that starts with one of these as a formula. Tab
// and carriage return are on OWASP's list too, since some spreadsheets skip
// them and read the formula after.
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * One CSV cell. Text that a spreadsheet would run as a formula gets a single
 * quote in front, so it shows as text. A cell with a comma, a double quote or
 * a line break is wrapped in double quotes, with its own double quotes
 * doubled (RFC 4180). Numbers are written as they are.
 */
export function csvCell(value: Cell): string {
  if (value == null) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * A whole CSV file: rows joined with CRLF (RFC 4180), with a UTF-8 byte order
 * mark in front so Excel reads accents as accents rather than guessing the
 * old Windows code page.
 */
export function csvFile(rows: Cell[][]): string {
  return `﻿${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

/**
 * Fargo IDs by registration, from the director's sign-up list. Only the ID is
 * kept: the phone, email and everything else on the sign-up stay behind.
 */
export function fargoIdsFrom(registrations: Pick<Registration, "id" | "fargoId">[]): Map<string, string> {
  const ids = new Map<string, string>();
  for (const r of registrations) {
    const id = r.fargoId?.trim();
    if (id) ids.set(r.id, id);
  }
  return ids;
}

export const GAMES_HEADER = ["Date", "Round", "Table", "Player A", "Player B", "Winner", "Player A Fargo ID", "Player B Fargo ID"];

/**
 * One row per reported match, in the order played: by round, and within a
 * round in the order the matches were called to tables (the order they are
 * stored in). The event does not record when each result came in, so two
 * matches of one round that finished out of order stay in calling order.
 * A player added by hand, or whose sign-up gave no Fargo ID, has a blank ID.
 */
export function gameRows(t: Tournament, fargoIds: Map<string, string> = new Map()): Cell[][] {
  const byId = new Map(t.players.map((p) => [p.id, p]));
  const name = (id: string) => byId.get(id)?.name ?? "";
  const fargo = (id: string) => {
    const registrationId = byId.get(id)?.registrationId;
    return (registrationId && fargoIds.get(registrationId)) || "";
  };
  const played = t.matches
    .map((m, i) => ({ m, i }))
    .filter(({ m }) => m.winner != null && (m.winner === m.a || m.winner === m.b))
    .sort((x, y) => x.m.round - y.m.round || x.i - y.i)
    .map(({ m }) => m);
  return [
    GAMES_HEADER,
    ...played.map((m) => [t.date || "", m.round, m.table, name(m.a), name(m.b), name(m.winner!), fargo(m.a), fargo(m.b)]),
  ];
}

export const STANDINGS_HEADER = ["Place", "Name", "Lives left", "Rating"];

/**
 * The standings Runout already shows, as rows. Players still in have no place
 * yet while the event runs, so their place is blank; the winner is 1st once it
 * is finished.
 */
export function standingRows(t: Tournament): Cell[][] {
  return [STANDINGS_HEADER, ...standings(t).map(({ player, place }) => [place, player.name, player.lives, player.rating])];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-18" as "Dec 18". Anything else is left as it is. */
function shortDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && month ? `${month} ${Number(m[3])}` : iso;
}

const players = (n: number) => `${n} ${n === 1 ? "player" : "players"}`;

/** "A", "A and B", "A, B and C". */
function nameList(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * Plain text for a group chat, from the standings Runout already computes.
 * Finished: "Friday 9-Ball Lives, Dec 18: 1st Alex, 2nd Sam, 18 players."
 * Ended early: "Friday 9-Ball Lives, Dec 18: play stopped early, prize split between Alex, Sam and Kim, 18 players."
 * Running: "Friday 9-Ball Lives, Dec 18: round 3 under way, 6 of 18 players still in."
 * Cancelled: "Friday 9-Ball Lives, Dec 18: cancelled, 18 players."
 * The wording is for Sunny to review, since players read it.
 */
export function summaryText(t: Tournament): string {
  const head = t.date ? `${t.name}, ${shortDate(t.date)}` : t.name;
  const total = t.players.length;
  if (t.cancelled) return `${head}: cancelled, ${players(total)}.`;
  if (t.status === "done") {
    const rows = standings(t);
    const firsts = rows.filter((r) => r.place === 1).map((r) => r.player.name);
    // Ended early: everyone still in shares first place and splits the prize,
    // so naming one of them 1st would be wrong.
    if (t.ended || firsts.length > 1) return `${head}: play stopped early, prize split between ${nameList(firsts)}, ${players(total)}.`;
    const second = rows.find((r) => r.place === 2)?.player.name;
    const places = [firsts[0] && `1st ${firsts[0]}`, second && `2nd ${second}`].filter(Boolean).join(", ");
    return `${head}: ${places ? `${places}, ` : ""}${players(total)}.`;
  }
  if (t.status === "running") {
    const still = t.players.filter((p) => p.lives > 0).length;
    return `${head}: round ${t.round} under way, ${still} of ${players(total)} still in.`;
  }
  return `${head}: ${players(total)}, not started yet.`;
}

/**
 * A file name that says the event and the date, like
 * friday-9-ball-lives-2026-12-18-games.csv. Accents are dropped and anything
 * that is not a letter or digit becomes a dash, so it is safe on every system.
 */
export function exportFileName(t: Pick<Tournament, "name" | "date">, kind: "games" | "standings"): string {
  const slug =
    t.name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/, "") || "runout";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(t.date) ? `-${t.date}` : "";
  return `${slug}${date}-${kind}.csv`;
}
