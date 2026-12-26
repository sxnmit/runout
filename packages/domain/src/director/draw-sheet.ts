// The draw sheet: an event's current draw as plain text, for the director to
// share, post by the counter or print (the phone's share sheet; on an iPhone
// that sheet has Print). Built only from the public copy (toPublic), through
// the same board shape the hall's TV shows (board.ts), so it holds exactly what
// anyone with the live link already sees: names and lives. Never a phone,
// email, rating, who has paid, money, the seed or the director key.
//
// What it says, by stage:
//   setup      who is signed up, numbered
//   running    each table's match, the matches waiting for a table in the
//              order they will be called, the bye, who won this round's
//              matches so far, then everyone with lives left (most first)
//              and who is out
//   done       the winner and runner-up (or the shared first place when play
//              was stopped early), then the final places
//   cancelled  that it was called off, and the director's reason if given

import { livesBoard, type BoardMatch } from "../board.ts";
import { currentMatches, playerById, standings, toPublic, type PublicTournament, type Tournament } from "../engine.ts";

const lives = (n: number) => (n === 1 ? "1 life" : `${n} lives`);
const side = (s: BoardMatch["sides"][number]) => `${s.name} (${lives(s.lives)})`;
const matchLine = (m: BoardMatch) => m.sides.map(side).join(" vs ");

/** "Sat, Dec 26, 2026" for an event day like 2026-12-26; the text as it is when it isn't one. */
export function sheetDay(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  const at = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(at.getTime())) return date;
  return at.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" });
}

/** The sheet's lines, from the public copy only. */
export function drawSheetLines(t: PublicTournament): string[] {
  const board = livesBoard(t);
  const day = t.date ? sheetDay(t.date) : "";
  const out: string[] = [board.name || "Event", [day, board.title, board.summary].filter(Boolean).join(" · "), ""];

  if (board.stage === "cancelled") {
    out.push("This event was called off.");
    if (board.reason) out.push(`Director's note: ${board.reason}`);
    return out;
  }

  if (board.stage === "setup") {
    out.push(board.entrants.length ? `Signed up (${board.entrants.length})` : "Nobody has signed up yet.");
    board.entrants.forEach((name, i) => out.push(`${i + 1}. ${name}`));
    return out;
  }

  if (board.stage === "done") {
    if (board.split.length) out.push(`Shared first place: ${board.split.join(", ")}`);
    else {
      if (board.winner) out.push(`Winner: ${board.winner}`);
      if (board.runnerUp) out.push(`Runner-up: ${board.runnerUp}`);
    }
    if (board.reason) out.push(`Director's note: ${board.reason}`);
    out.push("", "Final places");
    for (const s of standings(t)) out.push(`${s.place ?? "-"}. ${s.player.name}`);
    return out;
  }

  out.push("On the tables");
  if (board.tables.length === 0) out.push("No tables set.");
  for (const table of board.tables) out.push(`Table ${table.number}: ${table.match ? matchLine(table.match) : "open"}`);
  if (board.next.length) {
    out.push("", "Waiting for a table, in order");
    board.next.forEach((m, i) => out.push(`${i + 1}. ${matchLine(m)}`));
  }
  if (board.byes.length) out.push("", `Bye this round: ${board.byes.join(", ")}`);
  const played = currentMatches(t).filter((m) => m.winner);
  if (played.length) {
    const name = (id: string) => playerById(t, id)?.name ?? "?";
    out.push("", "Played this round");
    for (const m of played) out.push(`${name(m.winner as string)} beat ${name(m.winner === m.a ? m.b : m.a)}`);
  }
  const places = standings(t);
  const left = places.filter((s) => s.player.lives > 0);
  const gone = places.filter((s) => s.player.lives === 0);
  out.push("", "Lives left");
  for (const s of left) out.push(`${s.player.name}: ${lives(s.player.lives)}`);
  if (gone.length) out.push("", `Out: ${gone.map((s) => s.player.name).join(", ")}`);
  return out;
}

/** The whole sheet as text, from the director's own copy, cut down to the public copy first. */
export function drawSheetText(t: Tournament): string {
  return `${drawSheetLines(toPublic(t)).join("\n").trimEnd()}\n`;
}

/** The share sheet's title for the event: "Friday 9-Ball Lives: draw sheet". */
export const drawSheetTitle = (t: Pick<Tournament, "name">): string => `${t.name || "Event"}: draw sheet`;
