// Who may change an event. A director proves it with the event's key, sent as
// `Authorization: Bearer <key>`. The database stores only the key's SHA-256
// (hex), so the server hashes what it is given and compares the two hashes.
//
// Issue #156: a null key made the old SQL comparison null, and an `if` on null
// does not refuse, so anyone could overwrite any event. Here a key is either a
// DirectorKey or nothing: code past parseDirectorKey cannot hold a null one,
// and sameKey refuses a missing stored hash instead of comparing it.

/** A director key that has passed parseDirectorKey. */
export type DirectorKey = string & { readonly __brand: "DirectorKey" };

/** Shortest key save_tournament has ever accepted. Keys Runout makes are 36 characters. */
export const MIN_KEY_LENGTH = 16;
/** Ours: save_tournament set no maximum, so a caller could send any amount of text as a key. */
export const MAX_KEY_LENGTH = 200;

// The scheme name is case-insensitive (RFC 9110, section 11.1).
const BEARER = /^bearer /i;

/**
 * The key from an Authorization header, or null when there is no usable one:
 * missing, not a string, not "Bearer <key>" (any case), or a key shorter than 16 or
 * longer than 200 characters. Length counts characters as Postgres's
 * `length()` does (code points), so the limits match the old function's.
 */
export function parseDirectorKey(header: unknown): DirectorKey | null {
  if (typeof header !== "string" || !BEARER.test(header)) return null;
  const key = header.slice("bearer ".length);
  const length = Array.from(key).length;
  if (length < MIN_KEY_LENGTH || length > MAX_KEY_LENGTH) return null;
  return key as DirectorKey;
}

/**
 * True only when both hashes are present and equal. Takes the same time
 * whatever the first differing character, so the answer's timing does not
 * tell a caller how much of a guess was right. A null stored hash (an event
 * row with no key row) never matches anything.
 */
export function sameKey(storedHash: string | null, presentedHash: string): boolean {
  if (typeof storedHash !== "string" || typeof presentedHash !== "string") return false;
  if (storedHash.length === 0 || storedHash.length !== presentedHash.length) return false;
  let diff = 0;
  for (let i = 0; i < storedHash.length; i++) diff |= storedHash.charCodeAt(i) ^ presentedHash.charCodeAt(i);
  return diff === 0;
}

/**
 * A device key: what "Get my events back" gives a new phone or browser for one event, league or
 * team its account owns (migration 0232, docs/decisions/0041-get-my-events-back.md). It works
 * where that thing's own key works. The prefix lets the server look one up only when a key could
 * be one; 32 random bytes follow, base64url.
 */
export const DEVICE_KEY_PREFIX = "rk1_";
const DEVICE_KEY = /^rk1_[A-Za-z0-9_-]{43}$/;
export const isDeviceKey = (key: unknown): key is string => typeof key === "string" && DEVICE_KEY.test(key);
