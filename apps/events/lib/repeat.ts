// "Run again": makes next week's event from one on this device, and remembers
// on this device which event it came from, so the new event's Players tab can
// offer last time's players. Nothing here goes to the database: the link
// between the two events stays in this browser's storage, and the new event
// is published by the director screen the way any new event is.

import { upgrade, type Tournament } from "@runout/domain/engine";
import { secureRandom } from "@runout/domain/random";
import { lastTime, runAgain, type Regular } from "@runout/domain/repeat";
import { loadLocal, newKey, saveLocal } from "./store.ts";

const link = (id: string) => `runout:again:${id}`;

/** Today's date on this device, as the date field stores it (YYYY-MM-DD). */
export function localToday(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** The director's own copy of a lives tournament on this device, brought up to date, or null. */
function localLives(id: string): Tournament | null {
  const saved = loadLocal<Tournament>(id);
  if (!saved?.t || (saved.t as { kind?: string }).kind === "team") return null;
  return upgrade(saved.t);
}

export type RunAgainResult = { ok: true; id: string } | { ok: false; error: string };

/**
 * Makes next week's event from the lives tournament `oldId` on this device:
 * its settings, a new id, seed and director key, and no players. Stores it on
 * this device as unsent, like any new event, and notes where it came from.
 */
export function startRunAgain(oldId: string, today: string = localToday()): RunAgainResult {
  const old = localLives(oldId);
  if (!old) return { ok: false, error: "That event is no longer on this device, so it can't be run again from here." };
  const t = runAgain(old, today, secureRandom);
  if (!saveLocal({ t, key: newKey(), undo: [], rev: 0, unsent: true })) {
    return { ok: false, error: "This phone could not save the event. Free up storage or leave private browsing, then try again." };
  }
  try {
    localStorage.setItem(link(t.id), oldId);
  } catch {
    // The new event is saved. Only the quick-add list is lost, and players can still be added by hand.
  }
  return { ok: true, id: t.id };
}

/**
 * Last time's players for the event `id`, when it was made with Run again and
 * the old event is still on this device. Null otherwise.
 */
export function lastTimeFor(id: string): Regular[] | null {
  let oldId: string | null = null;
  try {
    oldId = localStorage.getItem(link(id));
  } catch {
    return null;
  }
  if (!oldId || oldId === id) return null;
  const old = localLives(oldId);
  return old ? lastTime(old) : null;
}
