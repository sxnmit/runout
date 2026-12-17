// Events: read the public copy, create, load and save the director's copy, and
// run a lives tournament. Every rule comes from @runout/domain; these actions
// load, apply the rule and save, refusing a save based on an older revision.

import {
  addPlayer as addPlayerRule,
  cancelTournament,
  createTournament,
  endEarly as endEarlyRule,
  reportWinner,
  start,
  toPublic as toPublicTournament,
  upgrade,
  type PublicTournament,
  type Tournament,
} from "@runout/domain/engine";
import { toPublic as toPublicTeamEvent, type PublicTeamEvent, type TeamEvent } from "@runout/domain/teams";
<<<<<<< HEAD
import { cancelEvent as cancelRule, cleanReason, reopenEvent as reopenRule, REASON_MAX } from "@runout/domain/lifecycle";
=======
import { withNote } from "@runout/domain/names";
>>>>>>> b13e9e20f38de5ff0d5c8d62404b6e694dc1cef8
import { addRegistrations as addRegistrationsRule } from "@runout/domain/signup";
import { MAX_ENTRY } from "@runout/domain/money";
import { newKey, secureRandom } from "@runout/domain/random";
import { call, DELETED, fail, ok, refusal, sentence, UNREACHABLE, type Db, type DbReply, type Failure, type Result } from "./db.ts";
import { checkRef, isId, isWhole, isWholeOrNone, type EventRef } from "./check.ts";
import { loadRegistrations } from "./signups.ts";

/** A director's full copy of an event. */
export type DirectorEvent = Tournament | TeamEvent;
/** What anyone with the link may see. */
export type PublicEvent = PublicTournament | PublicTeamEvent;
/** An event together with the database revision it was read at or saved as. */
export type AtRev<T> = { event: T; rev: number };

const STALE = "Another device changed this event first. Nothing was changed. Load it again and retry.";

const UNREADABLE = "This event's saved copy could not be read. Open it on the director's phone and save it again.";

const isTeam = (x: DirectorEvent | PublicEvent): x is TeamEvent | PublicTeamEvent => "kind" in x && x.kind === "team";

/**
 * Runs `read` on stored or given data, which may be malformed: whatever the
 * caller or an older version wrote. A throw comes back as `failure`, not as an
 * exception the caller has to catch.
 */
function readSafely<T>(read: () => T, failure: Failure): Result<T> {
  try {
    return ok(read());
  } catch {
    return failure;
  }
}

/**
 * The public copy of whatever is stored, stripped the same way the web app's
 * live view strips it (apps/events/lib/use-public-event.ts): copies published
 * by older versions carried private fields and are brought up to date first.
 */
function publicView(raw: PublicEvent | DirectorEvent): PublicEvent {
  if (isTeam(raw)) return "public" in raw ? raw : toPublicTeamEvent(raw);
  return raw.v === 3 && !("seed" in raw) ? raw : toPublicTournament(upgrade(raw as Tournament));
}

/** `e` itself, or a throw when it lacks the lists every rule reads. */
function whole(e: DirectorEvent): DirectorEvent {
  const lists = isTeam(e) ? [e.teams] : [e.players, e.matches, e.draws];
  if (!lists.every(Array.isArray)) throw new Error("malformed event");
  return e;
}

/** Whether the event was deleted. False when the database can't say (unreachable, or without 0010). */
async function wasDeleted(db: Db, id: string): Promise<boolean> {
  const gone = await call(db, "event_deleted", { p_id: id });
  return gone.ok && gone.value === true;
}

/** The public copy of an event, as the live view and board show it. No key needed. */
export async function readPublicEvent(db: Db, input: { id: string }): Promise<Result<AtRev<PublicEvent>>> {
  if (!isId(input?.id)) return fail("not-found", "There is no event with that id.");
  let reply: DbReply;
  try {
    reply = await db.publicEvent(input.id);
  } catch {
    return fail("unreachable", UNREACHABLE);
  }
  if (reply.error) return refusal(reply.error);
  const row = reply.data as { state: PublicEvent; rev: number } | null;
  if (!row) {
    // A deleted event is told apart from one not published yet. A database
    // without 0010 cannot say, and the answer stays "not found".
    if (await wasDeleted(db, input.id)) return fail("deleted", DELETED);
    return fail("not-found", "There is no event with that id, or it has not been published yet.");
  }
  const shown = readSafely(() => publicView(row.state), fail("refused", UNREADABLE));
  return shown.ok ? ok({ event: shown.value, rev: row.rev }) : shown;
}

/** The director's copy and the revision it belongs to. Needs the key. */
export async function loadEvent(db: Db, input: EventRef): Promise<Result<AtRev<DirectorEvent>>> {
  const bad = checkRef(input);
  if (bad) return bad;
  const result = await call(db, "load_event", { p_id: input.id, p_key: input.key });
  if (!result.ok) {
    // A deleted event has no key left to match, so the database says "wrong key". Say what happened instead.
    if (result.reason === "not-allowed" && (await wasDeleted(db, input.id))) return fail("deleted", DELETED);
    return result;
  }
  const { private: priv, rev } = result.value as { private: DirectorEvent | null; rev: number };
  // Events saved before private copies existed have only the public copy.
  if (!priv) return fail("refused", "This event was saved by an older version of Runout. Open it once on the director's phone, then try again.");
  const event = readSafely(() => whole(isTeam(priv) ? priv : upgrade(priv as Tournament)), fail("refused", UNREADABLE));
  return event.ok ? ok({ event: event.value, rev }) : event;
}

/** The revision the event was saved as. */
export type SaveOutcome = { rev: number };

const FULL_COPY_ONLY = "Only the director's full copy of an event can be saved.";

/**
 * Saves the director's copy and publishes its public copy beside it.
 * `baseRev` is the revision the copy was based on (0 for a new event). If the
 * database has moved past it, the answer is a "stale" failure and nothing is written.
 */
export async function saveEvent(db: Db, input: EventRef & { event: DirectorEvent; baseRev: number }): Promise<Result<SaveOutcome>> {
  const bad = checkRef(input);
  if (bad) return bad;
  const { event } = input;
  if (!event || typeof event !== "object" || event.id !== input.id) return fail("invalid", "The event does not match its id.");
  if (!isWhole(input.baseRev, 0, Number.MAX_SAFE_INTEGER)) return fail("invalid", "The base revision is a whole number, 0 or more.");
  // A public copy lacks what only the director has: a tournament's seed (saving
  // it would lose every future draw), a team event's contacts and payments.
  if (isTeam(event) ? "public" in event : event.v !== 3 || !("seed" in event)) return fail("invalid", FULL_COPY_ONLY);
  const publicCopy = readSafely<PublicEvent>(
    () => (isTeam(event) ? toPublicTeamEvent(event) : toPublicTournament(event)),
    fail("invalid", "That event is missing parts a saved event needs. Nothing was saved."),
  );
  if (!publicCopy.ok) return publicCopy;
  const result = await call(db, "save_tournament", {
    p_id: input.id,
    p_key: input.key,
    p_state: publicCopy.value,
    p_private: event,
    p_base_rev: input.baseRev,
  });
  if (!result.ok) return result;
  const { status, rev } = result.value as { status: "saved" | "stale"; rev: number };
  return status === "stale" ? fail("stale", STALE) : ok({ rev });
}

/** How a new lives tournament is set up. Money is whole dollars, as in the tournament JSON. */
export type NewEvent = { name?: string; date?: string; entryFee?: number; houseFee?: number; firstPct?: number; tables?: number };

/**
 * Creates a lives tournament and saves it. The answer carries the director
 * key, which is the only way to change the event afterwards: keep it private.
 */
export async function createEvent(db: Db, input: NewEvent = {}): Promise<Result<AtRev<Tournament> & { key: string }>> {
  const { name, date, entryFee, houseFee, firstPct, tables } = input ?? {};
  if (name != null && (typeof name !== "string" || name.trim().length > 60)) return fail("invalid", "An event name is at most 60 characters.");
  if (date != null && (typeof date !== "string" || !/^(\d{4}-\d{2}-\d{2})?$/.test(date))) return fail("invalid", "A date is written as YYYY-MM-DD.");
  if (!isWholeOrNone(entryFee, 0, MAX_ENTRY)) return fail("invalid", `The entry fee is a whole number of dollars from 0 to ${MAX_ENTRY}.`);
  if (!isWholeOrNone(houseFee, 0, MAX_ENTRY)) return fail("invalid", `The house fee is a whole number of dollars from 0 to ${MAX_ENTRY}.`);
  if (!isWholeOrNone(firstPct, 50, 100)) return fail("invalid", "First place takes a whole percentage from 50 to 100.");
  if (!isWholeOrNone(tables, 1, 100)) return fail("invalid", "Tables is a whole number from 1 to 100.");
  // The seed that fixes every round's shuffle comes from a secure random source.
  const event = createTournament({ name, date, entryFee, houseFee, firstPct, tables }, secureRandom);
  const key = newKey();
  const saved = await saveEvent(db, { id: event.id, key, event, baseRev: 0 });
  if (!saved.ok) return saved.reason === "stale" ? fail("stale", "An event with that id already exists. Try again.") : saved;
  return ok({ event, key, rev: saved.value.rev });
}

/** Loads an event of either kind, applies one rule, and saves the result on top of what was loaded. */
async function changeEvent<T extends DirectorEvent>(db: Db, ref: EventRef, rule: (e: DirectorEvent) => T): Promise<Result<AtRev<T>>> {
  const loaded = await loadEvent(db, ref);
  if (!loaded.ok) return loaded;
  const { event, rev } = loaded.value;
  let next: T;
  try {
    next = rule(event);
  } catch (e) {
    return fail("refused", e instanceof Error ? sentence(e.message) : "That change could not be made.");
  }
  const saved = await saveEvent(db, { id: ref.id, key: ref.key, event: next, baseRev: rev });
  if (!saved.ok) return saved;
  return ok({ event: next, rev: saved.value.rev });
}

/** Loads a lives tournament, applies one rule, and saves the result on top of what was loaded. */
function change(db: Db, ref: EventRef, rule: (t: Tournament) => Tournament): Promise<Result<AtRev<Tournament>>> {
  return changeEvent(db, ref, (e) => {
    if (isTeam(e)) throw new Error("This is a team event. Run it from the team director screen.");
    return rule(e);
  });
}

/** Adds a player by hand. Lives follow the rating unless given. */
export async function addPlayer(
  db: Db,
  input: EventRef & { name: string; note?: string; rating?: number | null; lives?: number; paid?: boolean },
): Promise<Result<AtRev<Tournament>>> {
  const bad = checkRef(input);
  if (bad) return bad;
  const { name, note, rating, lives, paid } = input;
  if (typeof name !== "string" || !name.trim() || name.trim().length > 60) return fail("invalid", "Enter the player's name, up to 60 characters.");
  if (note != null && (typeof note !== "string" || withNote(name, note).length > 60)) return fail("invalid", "The name and its note together are at most 60 characters.");
  if (!isWholeOrNone(rating, 100, 999)) return fail("invalid", "A Fargo rating is a number from 100 to 999.");
  if (!isWholeOrNone(lives, 1, 9)) return fail("invalid", "Lives is a number from 1 to 9.");
  if (paid != null && typeof paid !== "boolean") return fail("invalid", "Paid is yes or no.");
  return change(db, input, (t) => addPlayerRule(t, { name, note, rating, lives, paid }, secureRandom));
}

/**
 * Adds every confirmed sign-up that is not in the player list yet. A sign-up
 * whose name is already on the list needs a note in `notes`, by its id, or
 * nothing is added.
 */
export async function addRegistrations(db: Db, input: EventRef & { notes?: Record<string, string> }): Promise<Result<AtRev<Tournament>>> {
  const { notes } = input;
  if (notes != null && (typeof notes !== "object" || Array.isArray(notes) || Object.values(notes).some((n) => typeof n !== "string" || n.length > 40))) {
    return fail("invalid", "Notes are short text, by sign-up id.");
  }
  const signups = await loadRegistrations(db, input);
  if (!signups.ok) return signups;
  return change(db, input, (t) => addRegistrationsRule(t, signups.value.registrations, notes ?? {}));
}

/** Starts the tournament and draws the first round. */
export async function startEvent(db: Db, input: EventRef): Promise<Result<AtRev<Tournament>>> {
  const bad = checkRef(input);
  if (bad) return bad;
  return change(db, input, (t) => start(t, secureRandom));
}

/**
 * Records who won a match on a table. The loser loses a life; when the round
 * is over the next one is drawn, and the last player with a life wins.
 */
export async function reportResult(db: Db, input: EventRef & { matchId: string; winnerId: string }): Promise<Result<AtRev<Tournament>>> {
  const bad = checkRef(input);
  if (bad) return bad;
  if (typeof input.matchId !== "string" || typeof input.winnerId !== "string") return fail("invalid", "Say which match and which player won it.");
  return change(db, input, (t) => reportWinner(t, input.matchId, input.winnerId, secureRandom));
}

const isReason = (reason: unknown) => reason == null || (typeof reason === "string" && reason.trim().length <= REASON_MAX);
const BAD_REASON = `A reason is text of at most ${REASON_MAX} characters.`;

/**
 * Calls an event off, lives or team. Players see that it was cancelled and the
 * reason, and sign-ups are refused. Everything else is kept, so reopenEvent
 * puts it back as it was.
 */
export async function cancelEvent(db: Db, input: EventRef & { reason?: string }): Promise<Result<AtRev<DirectorEvent>>> {
  const bad = checkRef(input);
  if (bad) return bad;
  if (!isReason(input.reason)) return fail("invalid", BAD_REASON);
  const reason = cleanReason(input.reason ?? "");
  return changeEvent(db, input, (e) => (isTeam(e) ? cancelRule(e, reason) : cancelTournament(e, reason)));
}

/** Takes a cancellation back. */
export async function reopenEvent(db: Db, input: EventRef): Promise<Result<AtRev<DirectorEvent>>> {
  const bad = checkRef(input);
  if (bad) return bad;
  return changeEvent(db, input, (e) => reopenRule(e));
}

/**
 * Stops a running lives tournament now. Matches not finished are not played,
 * and everyone still alive shares first place and splits the prize.
 */
export async function endEarly(db: Db, input: EventRef & { reason?: string }): Promise<Result<AtRev<Tournament>>> {
  const bad = checkRef(input);
  if (bad) return bad;
  if (!isReason(input.reason)) return fail("invalid", BAD_REASON);
  const reason = cleanReason(input.reason ?? "");
  return change(db, input, (t) => endEarlyRule(t, reason));
}

/**
 * Deletes an event for good: its public page, its private copy, its sign-ups
 * with their phone numbers, and its saved rows. There is no undo. Asking again
 * for an event already deleted answers the same, so a retry is safe.
 */
export async function deleteEvent(db: Db, input: EventRef): Promise<Result<{ deleted: true }>> {
  const bad = checkRef(input);
  if (bad) return bad;
  const result = await call(db, "delete_event", { p_id: input.id, p_key: input.key });
  if (!result.ok) return result.error === "No such event." ? fail("not-found", "There is no event with that id.") : result;
  return ok({ deleted: true });
}
