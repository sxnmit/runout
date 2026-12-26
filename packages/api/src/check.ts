// Input checks shared by the actions. Callers like the MCP server pass whatever
// they were given, so every action checks its input at run time, not only by type.

import { fail, WRONG_KEY, type Failure } from "./db.ts";

/** A director's reference to an event: its id and the director key. */
export type EventRef = { id: string; key: string };

// save_tournament takes ids of this shape and keys of at least 16 characters.
// It sets no maximum key length; 200 is ours, so a caller cannot send any
// amount of text as a key. Keys Runout makes are 36 characters.
const ID = /^[a-z0-9]{6,16}$/;
const MIN_KEY = 16;
const MAX_KEY = 200;

export const isId = (id: unknown): id is string => typeof id === "string" && ID.test(id);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** True for a row id the database makes (gen_random_uuid), such as a sign-up's or a team request's. */
export const isUuid = (id: unknown): id is string => typeof id === "string" && UUID.test(id);

/** A failure when `ref` cannot name an event a director may change, otherwise null. */
export function checkRef(ref: Partial<EventRef> | null | undefined): Failure | null {
  if (!isId(ref?.id)) return fail("not-found", "There is no event with that id.");
  if (typeof ref.key !== "string" || ref.key.length < MIN_KEY || ref.key.length > MAX_KEY) return fail("not-allowed", WRONG_KEY);
  return null;
}

export const isWhole = (n: unknown, min: number, max: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;

/** True when `n` is left out, null, or a whole number from `min` to `max`. */
export const isWholeOrNone = (n: unknown, min: number, max: number) => n == null || isWhole(n, min, max);
