// What a director's save does, decided from what is stored and what was sent.
// The server locks the event's row, reads it, asks decideSave, and writes
// only what the decision says. Every refusal here mirrors one that
// save_tournament (packages/db/supabase/migrations/0001_tournaments.sql) makes
// today, so both paths answer the same while both exist.

import { sameKey } from "./access.ts";
import { toPublic as toPublicTournament, type PublicTournament, type Tournament } from "./engine.ts";
import { toPublic as toPublicTeamEvent, type PublicTeamEvent, type TeamEvent } from "./teams.ts";

/** A director's full copy of an event. */
export type DirectorEvent = Tournament | TeamEvent;
/** What anyone with the link may see. */
export type PublicEvent = PublicTournament | PublicTeamEvent;

/**
 * Largest save the server takes, in bytes of the request body. The old
 * function capped each copy at 400,000 bytes of Postgres's own jsonb size; the
 * body holds the director's copy, which is bigger than the public copy built
 * from it, so the public copy can never be over either.
 */
export const MAX_SAVE_BYTES = 400_000;

/** The event's row as the server read it under lock. Nothing is optional; a missing value is null. */
export type StoredSave = {
  /** SHA-256 of the director key, hex. Null only for an event row with no key row, which nobody may save. */
  keyHash: string | null;
  rev: number;
  /** The Idempotency-Key of the last save the server accepted, or null. */
  lastSaveId: string | null;
};

/** What a save brings. */
export type PresentedSave = {
  keyHash: string;
  /** The revision the director's copy is based on. 0 for an event never saved. */
  baseRev: number;
  /** The client's id for this queued save, or null when it sent none. */
  saveId: string | null;
};

export type SaveDecision =
  /** No row yet: the first save makes the event and its key. */
  | { kind: "create"; rev: 1 }
  /** Write the copy as this revision. */
  | { kind: "update"; rev: number }
  /** This exact save was already accepted and nothing has changed since: answer it again, write nothing. */
  | { kind: "replay"; rev: number }
  /** Someone saved first. Nothing is written; the client pulls this revision. */
  | { kind: "stale"; rev: number }
  /** Not this event's key. */
  | { kind: "wrong-key" };

/**
 * The first save of an id wins and fixes its key. After that a save needs the
 * same key, and is accepted only when it is based on the stored revision.
 *
 * A retry of a save whose reply was lost carries the same save id and base
 * revision. It is a replay only while the stored revision is still the one
 * that save made (base + 1): if anything saved since, through this route or
 * the old function, the retry is stale like any other, so a device never
 * believes it holds a revision it does not.
 *
 * As in save_tournament, a save for an id with no row creates it whatever its
 * base revision says, and a base revision ahead of the stored one is stale.
 */
export function decideSave(stored: StoredSave | null, presented: PresentedSave): SaveDecision {
  if (stored === null) return { kind: "create", rev: 1 };
  if (!sameKey(stored.keyHash, presented.keyHash)) return { kind: "wrong-key" };
  const sameSave = presented.saveId !== null && stored.lastSaveId === presented.saveId;
  if (sameSave && stored.rev === presented.baseRev + 1) return { kind: "replay", rev: stored.rev };
  if (presented.baseRev !== stored.rev) return { kind: "stale", rev: stored.rev };
  return { kind: "update", rev: stored.rev + 1 };
}

export type CheckedSnapshot =
  | { ok: true; event: DirectorEvent; publicCopy: PublicEvent }
  | { ok: false; field: string; message: string };

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

const refuse = (field: string, message: string): CheckedSnapshot => ({ ok: false, field, message });

/**
 * Checks the director's copy sent for event `id` and builds its public copy.
 * Only the checks the app already relies on: it is an object, its id is the
 * event's, it is a full director's copy (a lives tournament on format 3 with
 * its seed, or a team event that is not a public copy), its lists are lists,
 * and the public copy can be built from it. The director is trusted with the
 * rest of their own event.
 */
export function checkSnapshot(id: string, event: unknown): CheckedSnapshot {
  if (!isObject(event)) return refuse("event", "The event is missing. Nothing was saved.");
  // `!==`, never `!=`: a missing id is refused, not treated as equal (`is distinct from` in SQL).
  if (event.id !== id) return refuse("event.id", "The event does not match its id. Nothing was saved.");
  const team = event.kind === "team";
  // A public copy lacks what only the director has: a tournament's seed (saving
  // it would lose every future draw), a team event's contacts and payments.
  if (team ? "public" in event : event.v !== 3 || typeof event.seed !== "string" || event.seed === "") {
    return refuse("event", "Only the director's full copy of an event can be saved.");
  }
  const lists = team ? ["teams"] : ["players", "matches", "draws"];
  const notList = lists.find((name) => !Array.isArray(event[name]));
  if (notList) return refuse(`event.${notList}`, "That event is missing parts a saved event needs. Nothing was saved.");
  try {
    const full = event as unknown as DirectorEvent;
    const publicCopy = team ? toPublicTeamEvent(full as TeamEvent) : toPublicTournament(full as Tournament);
    return { ok: true, event: full, publicCopy };
  } catch {
    return refuse("event", "That event is missing parts a saved event needs. Nothing was saved.");
  }
}
