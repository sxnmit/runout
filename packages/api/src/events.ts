// Events: read the public copy, create, load and save the director's copy, and
// run a lives tournament. Every rule comes from @runout/domain; these actions
// load, apply the rule and save, refusing a save based on an older revision.

import {
  addPlayer as addPlayerRule,
  createTournament,
  reportWinner,
  start,
  toPublic as toPublicTournament,
  upgrade,
  type PublicTournament,
  type Tournament,
} from "@runout/domain/engine";
import { toPublic as toPublicTeamEvent, type PublicTeamEvent, type TeamEvent } from "@runout/domain/teams";
import { addRegistrations as addRegistrationsRule } from "@runout/domain/signup";
import { secureRandom } from "@runout/domain/random";
import { call, fail, ok, refusal, UNREACHABLE, type Db, type DbReply, type Result } from "./db.ts";
import { checkRef, isId, isWhole, isWholeOrNone, type EventRef } from "./check.ts";
import { loadRegistrations } from "./signups.ts";

/** A director's full copy of an event. */
export type DirectorEvent = Tournament | TeamEvent;
/** What anyone with the link may see. */
export type PublicEvent = PublicTournament | PublicTeamEvent;
/** An event together with the database revision it was read at or saved as. */
export type AtRev<T> = { event: T; rev: number };

const STALE = "Another device changed this event first. Nothing was changed. Load it again and retry.";

const isTeam = (x: DirectorEvent | PublicEvent): x is TeamEvent | PublicTeamEvent => "kind" in x && x.kind === "team";

/**
 * The public copy of whatever is stored, stripped the same way the web app's
 * live view strips it (apps/events/lib/use-public-event.ts): copies published
 * by older versions carried private fields and are brought up to date first.
 */
function publicView(raw: PublicEvent | DirectorEvent): PublicEvent {
  if (isTeam(raw)) return "public" in raw ? raw : toPublicTeamEvent(raw);
  return raw.v === 3 && !("seed" in raw) ? raw : toPublicTournament(upgrade(raw as Tournament));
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
  if (!row) return fail("not-found", "There is no event with that id, or it has not been published yet.");
  return ok({ event: publicView(row.state), rev: row.rev });
}

/** The director's copy and the revision it belongs to. Needs the key. */
export async function loadEvent(db: Db, input: EventRef): Promise<Result<AtRev<DirectorEvent>>> {
  const bad = checkRef(input);
  if (bad) return bad;
  const result = await call(db, "load_event", { p_id: input.id, p_key: input.key });
  if (!result.ok) return result;
  const { private: priv, rev } = result.value as { private: DirectorEvent | null; rev: number };
  // Events saved before private copies existed have only the public copy.
  if (!priv) return fail("refused", "This event was saved by an older version of Runout. Open it once on the director's phone, then try again.");
  return ok({ event: isTeam(priv) ? priv : upgrade(priv as Tournament), rev });
}

export type SaveOutcome = { status: "saved" | "stale"; rev: number };

/**
 * Saves the director's copy and publishes its public copy beside it.
 * `baseRev` is the revision the copy was based on (0 for a new event). If the
 * database has moved past it, the outcome is "stale" and nothing is written.
 */
export async function saveEvent(db: Db, input: EventRef & { event: DirectorEvent; baseRev: number }): Promise<Result<SaveOutcome>> {
  const bad = checkRef(input);
  if (bad) return bad;
  const { event } = input;
  if (!event || typeof event !== "object" || event.id !== input.id) return fail("invalid", "The event does not match its id.");
  if (!isWhole(input.baseRev, 0, Number.MAX_SAFE_INTEGER)) return fail("invalid", "The base revision is a whole number, 0 or more.");
  let publicCopy: PublicEvent;
  if (isTeam(event)) publicCopy = toPublicTeamEvent(event);
  else if (event.v === 3 && "seed" in event) publicCopy = toPublicTournament(event);
  // A public copy has no seed: saving it as the private copy would lose every future draw.
  else return fail("invalid", "Only the director's full copy of an event can be saved.");
  const result = await call(db, "save_tournament", {
    p_id: input.id,
    p_key: input.key,
    p_state: publicCopy,
    p_private: event,
    p_base_rev: input.baseRev,
  });
  if (!result.ok) return result;
  return ok(result.value as SaveOutcome);
}

/** How a new lives tournament is set up. Money is whole dollars, as in the tournament JSON. */
export type NewEvent = { name?: string; date?: string; entryFee?: number; houseFee?: number; firstPct?: number; tables?: number };

// 36 characters from 18 random bytes, as the web app's director keys are made.
function newKey(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("");
}

/**
 * Creates a lives tournament and saves it. The answer carries the director
 * key, which is the only way to change the event afterwards: keep it private.
 */
export async function createEvent(db: Db, input: NewEvent = {}): Promise<Result<AtRev<Tournament> & { key: string }>> {
  const { name, date, entryFee, houseFee, firstPct, tables } = input ?? {};
  if (name != null && (typeof name !== "string" || name.trim().length > 60)) return fail("invalid", "An event name is at most 60 characters.");
  if (date != null && (typeof date !== "string" || !/^(\d{4}-\d{2}-\d{2})?$/.test(date))) return fail("invalid", "A date is written as YYYY-MM-DD.");
  if (!isWholeOrNone(entryFee, 0, 10000)) return fail("invalid", "The entry fee is a whole number of dollars from 0 to 10000.");
  if (!isWholeOrNone(houseFee, 0, 10000)) return fail("invalid", "The house fee is a whole number of dollars from 0 to 10000.");
  if (!isWholeOrNone(firstPct, 50, 100)) return fail("invalid", "First place takes a whole percentage from 50 to 100.");
  if (!isWholeOrNone(tables, 1, 100)) return fail("invalid", "Tables is a whole number from 1 to 100.");
  // The seed that fixes every round's shuffle comes from a secure random source.
  const event = createTournament({ name, date, entryFee, houseFee, firstPct, tables }, secureRandom);
  const key = newKey();
  const saved = await saveEvent(db, { id: event.id, key, event, baseRev: 0 });
  if (!saved.ok) return saved;
  if (saved.value.status === "stale") return fail("stale", "An event with that id already exists. Try again.");
  return ok({ event, key, rev: saved.value.rev });
}

/** Loads a lives tournament, applies one rule, and saves the result on top of what was loaded. */
async function change(db: Db, ref: EventRef, rule: (t: Tournament) => Tournament): Promise<Result<AtRev<Tournament>>> {
  const loaded = await loadEvent(db, ref);
  if (!loaded.ok) return loaded;
  const { event, rev } = loaded.value;
  if (isTeam(event)) return fail("refused", "This is a team event. Run it from the team director screen.");
  let next: Tournament;
  try {
    next = rule(event);
  } catch (e) {
    return fail("refused", e instanceof Error ? e.message : "That change could not be made.");
  }
  const saved = await saveEvent(db, { id: ref.id, key: ref.key, event: next, baseRev: rev });
  if (!saved.ok) return saved;
  if (saved.value.status === "stale") return fail("stale", STALE);
  return ok({ event: next, rev: saved.value.rev });
}

/** Adds a player by hand. Lives follow the rating unless given. */
export async function addPlayer(
  db: Db,
  input: EventRef & { name: string; rating?: number | null; lives?: number; paid?: boolean },
): Promise<Result<AtRev<Tournament>>> {
  const bad = checkRef(input);
  if (bad) return bad;
  const { name, rating, lives, paid } = input;
  if (typeof name !== "string" || !name.trim() || name.trim().length > 60) return fail("invalid", "Enter the player's name, up to 60 characters.");
  if (!isWholeOrNone(rating, 100, 999)) return fail("invalid", "A Fargo rating is a number from 100 to 999.");
  if (!isWholeOrNone(lives, 1, 9)) return fail("invalid", "Lives is a number from 1 to 9.");
  if (paid != null && typeof paid !== "boolean") return fail("invalid", "Paid is yes or no.");
  return change(db, input, (t) => addPlayerRule(t, { name, rating, lives, paid }, secureRandom));
}

/** Adds every confirmed sign-up that is not in the player list yet. */
export async function addRegistrations(db: Db, input: EventRef): Promise<Result<AtRev<Tournament>>> {
  const signups = await loadRegistrations(db, input);
  if (!signups.ok) return signups;
  return change(db, input, (t) => addRegistrationsRule(t, signups.value.registrations));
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
