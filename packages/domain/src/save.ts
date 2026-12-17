// What a director's save does, decided from what is stored and what was sent.
// The server locks the event's row, reads it, asks decideSave, and writes
// only what the decision says. Every refusal here mirrors one that
// save_tournament (packages/db/supabase/migrations/0001_tournaments.sql) makes
// today, so both paths answer the same while both exist.

import { sameKey } from "./access.ts";
import { newSameNames } from "./names.ts";
import { toPublic as toPublicTournament, type PublicTournament, type Tournament } from "./engine.ts";
import { toPublic as toPublicTeamEvent, type PublicTeamEvent, type TeamEvent } from "./teams.ts";

/** A director's full copy of an event. */
export type DirectorEvent = Tournament | TeamEvent;
/** What anyone with the link may see. */
export type PublicEvent = PublicTournament | PublicTeamEvent;

/**
 * Largest save the server takes, in bytes of the request body. The old
 * function caps each copy at 400,000 bytes of Postgres's own jsonb size, and
 * jsonb is about 1.45 times the JSON text for a tournament (measured on 32 to
 * 512 players). 265,000 bytes of body is about 384,000 of jsonb, so any save
 * the route takes could also go through save_tournament if the route is
 * turned off, with about 4% to spare for a tournament whose ratio runs a
 * little higher than the ones measured. The body holds the director's copy,
 * which is bigger than the public copy built from it, so the public copy is
 * never over either.
 */
export const MAX_SAVE_BYTES = 265_000;

/** The event's row as the server read it under lock. Nothing is optional; a missing value is null. */
export type StoredSave = {
  /** SHA-256 of the director key, hex. Null only for an event row with no key row, which nobody may save. */
  keyHash: string | null;
  rev: number;
  /** The Idempotency-Key of the last save the server accepted, or null. */
  lastSaveId: string | null;
  /** SHA-256 of that save's request body, hex, or null. */
  lastSaveHash: string | null;
};

/** What a save brings. */
export type PresentedSave = {
  keyHash: string;
  /** The revision the director's copy is based on. 0 for an event never saved. */
  baseRev: number;
  /** The client's id for this queued save, or null when it sent none. */
  saveId: string | null;
  /** SHA-256 of this save's request body, hex. */
  bodyHash: string;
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
  /** The save id of the last accepted save, sent again with a different body. Nothing is written. */
  | { kind: "save-id-reused"; rev: number }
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
 * A replay must also carry the same body as the save it repeats. The same
 * save id with a different body is refused, never answered as saved: the
 * device would believe a copy was stored that never was.
 *
 * As in save_tournament, a save for an id with no row creates it whatever its
 * base revision says, and a base revision ahead of the stored one is stale.
 */
export function decideSave(stored: StoredSave | null, presented: PresentedSave): SaveDecision {
  if (stored === null) return { kind: "create", rev: 1 };
  const early = refuseBeforeLock(stored, presented);
  if (early) return early;
  const sameSave = presented.saveId !== null && stored.lastSaveId === presented.saveId;
  if (sameSave && stored.rev === presented.baseRev + 1) {
    return stored.lastSaveHash === presented.bodyHash ? { kind: "replay", rev: stored.rev } : { kind: "save-id-reused", rev: stored.rev };
  }
  if (presented.baseRev !== stored.rev) return { kind: "stale", rev: stored.rev };
  return { kind: "update", rev: stored.rev + 1 };
}

/**
 * What can be refused from an unlocked read, before the event's row is locked:
 * a key that is not the stored one. The key never changes once an event
 * exists, so this answer cannot be wrong, and a caller without the key never
 * waits on (or holds up) the director's lock. Null means go on and lock.
 * decideSave asks the same question again under the lock.
 */
export function refuseBeforeLock(stored: Pick<StoredSave, "keyHash"> | null, presented: Pick<PresentedSave, "keyHash">): { kind: "wrong-key" } | null {
  if (stored === null) return null;
  return sameKey(stored.keyHash, presented.keyHash) ? null : { kind: "wrong-key" };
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

/** A player in the stored director's copy, as the save reads it under the lock: only what the same-name rule needs. */
export type StoredPlayer = { id: string | null; name: string | null };

/** The stored director's copy, as the save reads it under the lock: its status as stored (null when it has none) and its players. */
export type StoredCopy = { status: string | null; players: readonly StoredPlayer[] };

/** What a save is told when it would put two players with the same name on the list. */
export const sameNameSaveMessage = (name: string) =>
  `Two players are named ${name}. Give one of them a note to tell them apart, or remove one. Nothing was saved.`;

/** Stored statuses where the event has started, so its player list can no longer lose a player. */
const STARTED = new Set(["running", "done"]);

/**
 * The same-name rule (#166, names.ts) on the copy a save sends: refused when
 * two of its players' names look the same and at least one of them is new or
 * renamed since `stored`, the copy stored before (null when the save makes
 * the event). Names that were already shared in the stored copy are left
 * alone, so an event saved before the rule can still be saved and run. A team
 * event's players are checked by validateTeam, not here.
 *
 * Judged by the stored copy's status, never the sent one's: a save that makes
 * the event, or whose stored copy is in setup or has any status other than
 * "running" or "done", is checked, whatever status it sends. So a refused
 * setup copy can't get in by being started in the same save, and a made-up
 * status ("Setup", "paused", none) can't skip the check.
 *
 * Skipped only when the stored copy has started (running or done). Then a
 * player can't be removed, so a refusal would hold every later save from that
 * device (each copy still has the player), results included, until a reload
 * threw them away. That can happen when a tab still running an older app adds
 * a late player with a name already on the list. So such a copy is saved; the
 * app's own addPlayer already refuses the clash, and once stored the pair is
 * left alone like any name already shared. Before the start the director can
 * remove one and add them back with a note. Decision 0023.
 */
export function refuseSameNames(stored: StoredCopy | null, event: DirectorEvent): { field: string; message: string } | null {
  if ((event as { kind?: unknown }).kind === "team") return null;
  if (stored && stored.status !== null && STARTED.has(stored.status)) return null;
  const shared = newSameNames(stored?.players ?? null, (event as Tournament).players);
  return shared.length > 0 ? { field: "event.players", message: sameNameSaveMessage(shared[0]) } : null;
}
