// "Run it again next week": a new lives tournament with an old one's
// settings, and the old one's players offered for a one-tap add. Pure: the
// app reads the old event from the director's own device and stores the new
// one. Nothing here changes a pool rule or how payouts are worked out: the
// money settings are copied as they are stored, and players are added with
// the engine's own addPlayer.

import { addPlayer, createTournament, livesForRating, updateSettings, type Rng, type Tournament } from "./engine.ts";
import { findSameName, nameKey, tidyName } from "./names.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Milliseconds for a YYYY-MM-DD date at midnight UTC, or null if it is not one. */
function dayOf(date: string): number | null {
  const m = ISO_DATE.exec(date);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // Rejects dates like 2026-02-31, which Date.UTC would roll into March.
  return new Date(ms).toISOString().slice(0, 10) === date ? ms : null;
}

/**
 * The new event's date: seven days after the old one, or `today` if that is
 * later. An old event with no date (or one that isn't a date) gives `today`.
 * Both are YYYY-MM-DD, as the date field stores them.
 */
export function nextWeek(oldDate: string, today: string): string {
  const old = dayOf(oldDate);
  if (old == null) return today;
  const next = new Date(old + 7 * DAY_MS).toISOString().slice(0, 10);
  return next > today ? next : today;
}

/**
 * A new tournament in setup with the old one's name, tables, entry fee, house
 * cut, 1st-place split and deposit note. Everything else is new: its own id
 * and seed from `rng` (the caller gives it a new director key too), no players,
 * matches or draws. The old tournament is not changed.
 */
export function runAgain(old: Tournament, today: string, rng: Rng): Tournament {
  const t = createTournament(
    {
      name: old.name,
      date: nextWeek(old.date, today),
      entryFee: old.entryFee,
      houseFee: old.houseFee,
      firstPct: old.firstPct,
      tables: old.tables,
    },
    rng,
  );
  return old.depositToHold === true ? updateSettings(t, { depositToHold: true }) : t;
}

/** One of last time's players, as the quick-add list offers them. Name, rating and lives only. */
export type Regular = { name: string; rating: number | null; lives: number };

/**
 * Two names count as the same player by the one same-name rule every add uses
 * (names.ts, #166): case, spaces, hidden characters, full-width and look-alike
 * letters. Quick-add skips a name the player list already has by that rule,
 * so it can never hit addPlayer's same-name refusal with no note field to
 * answer it. A different person with the same name is added on the Players
 * tab, with a note.
 */
export { nameKey };

/**
 * Last time's players, by name, each name once. Only the name, the rating and
 * lives are kept: nothing about money, results, sign-ups or registrations.
 * Every player gets lives from today's chart for their rating (`livesForRating`,
 * which gives an unrated player 3), never last time's lives.
 */
export function lastTime(old: Pick<Tournament, "players">): Regular[] {
  const seen = new Set<string>();
  const out: Regular[] = [];
  for (const p of old.players) {
    const name = tidyName(p.name);
    const key = nameKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const rating = p.rating ?? null;
    out.push({ name, rating, lives: livesForRating(rating) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** True when the tournament already has a player with this name. */
export const hasName = (t: Pick<Tournament, "players">, name: string): boolean => findSameName(t.players, name) !== undefined;

/** The regulars not in the tournament yet. */
export const regularsToAdd = (t: Pick<Tournament, "players">, regulars: Regular[]): Regular[] =>
  regulars.filter((r) => !hasName(t, r.name));

/**
 * Adds the given regulars before the start, skipping any whose name is
 * already in the player list (so a double tap or "Add all" twice adds nobody
 * twice). They start unpaid: last time's payment is not this time's.
 */
export function addRegulars(t0: Tournament, regulars: Regular[], rng: Rng = Math.random): Tournament {
  if (t0.status !== "setup") throw new Error("Last time's players can only be added before the start");
  let t = t0;
  for (const r of regulars) {
    if (hasName(t, r.name)) continue;
    t = addPlayer(t, { name: r.name, rating: r.rating, lives: r.lives, paid: false }, rng);
  }
  return t;
}
