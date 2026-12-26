// The request limits of the /api/v1 routes (logic migration slice 3A, ADR
// 0006): who the caller is, which counters a request adds to, and when a count
// means "refuse". The numbers are in limit-numbers.ts; the counting itself is
// one statement on api_limits (packages/db/src/store.ts). Every function here
// takes the time as a number, so tests pass their own clock.

import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import type { Counter, LimitCheck } from "@runout/db/server";
import {
  CLAIM_CODES_PER_MINUTE,
  CLAIMS_PER_DAY,
  CLAIMS_PER_HOUR,
  CORRECTIONS_PER_MINUTE,
  CREATES_PER_DAY,
  CREATES_PER_HOUR,
  DAY_MS,
  EMAIL_CHANGES_PER_DAY,
  EMAIL_CHANGES_PER_HOUR,
  HOUR_MS,
  MEMBER_EXPORTS_PER_DAY,
  MEMBER_EXPORTS_PER_HOUR,
  MIN_SECRET_LENGTH,
  MINUTE_MS,
  SAVES_PER_MINUTE,
  SIGNUP_WINDOW_MS,
  SIGNUPS_PER_EVENT,
  SIGNUPS_PER_HOUR,
  STAFF_ACTIONS_PER_MINUTE,
  SWEEP_AFTER_MS,
  UNSIGNED_STAFF_PER_MINUTE,
  SWEEP_BATCH,
  WRONG_KEY_BLOCK_MS,
  WRONG_KEYS_PER_MINUTE,
} from "./limit-numbers.ts";

/** The server's secret for hashing callers' addresses. Server-only: never NEXT_PUBLIC_, never in the repo. */
export const LIMITS_SECRET_VARIABLE = "RUNOUT_LIMITS_SECRET";

/** What the limits need from the environment. Without it the routes answer use-legacy. */
export type LimitsConfig = { secret: string };

/** A refusal for too many requests: a message for a person and the seconds to wait (Retry-After). */
export type RateLimited = { message: string; retryAfter: number };

/** A counter with the most it may reach in its window, and what to say when it passes that. */
export type Limit = Counter & { max: number; message: (wait: string) => string };

let warned = false;

/**
 * The limits' settings from RUNOUT_LIMITS_SECRET, trimmed, or null when it is
 * missing or shorter than MIN_SECRET_LENGTH once spaces and line breaks at
 * either end are left out (a pasted blank value does not count). Null means every route answers
 * use-legacy, as without the database login: the server path is never open
 * without its limits, and the app keeps saving and loading the old way. The
 * reason is logged once, as a fixed sentence, never the value. Never throws.
 */
export function limitsFromEnv(env: Record<string, string | undefined> = process.env): LimitsConfig | null {
  const secret = env[LIMITS_SECRET_VARIABLE]?.trim();
  if (secret && secret.length >= MIN_SECRET_LENGTH) return { secret };
  if (!warned) {
    const problem = secret ? `is shorter than ${MIN_SECRET_LENGTH} characters` : "is not set";
    console.warn(`${LIMITS_SECRET_VARIABLE} ${problem}: the /api/v1 routes answer use-legacy and reach no database.`);
  }
  warned = true;
  return null;
}

/**
 * The client's address as Vercel reports it: `x-real-ip`, or else the first
 * entry of `x-forwarded-for`. Vercel sets both itself and does not pass on a
 * value the client sent. Null when neither holds an IP address.
 */
export function clientAddress(headers: Headers): string | null {
  for (const value of [headers.get("x-real-ip"), headers.get("x-forwarded-for")?.split(",")[0]]) {
    const address = value?.trim().split("%")[0];
    if (address && isIP(address)) return address;
  }
  return null;
}

/** The eight 16-bit groups of a valid IPv6 address (`isIP` already said 6), with a dotted IPv4 tail read as two groups. */
function groupsOf(v6: string): number[] {
  let text = v6.toLowerCase();
  const tail: number[] = [];
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number);
    tail.push(a * 256 + b, c * 256 + d);
    text = text.slice(0, -dotted[0].length);
    if (text.endsWith(":") && !text.endsWith("::")) text = text.slice(0, -1);
  }
  const parse = (part: string) => (part === "" ? [] : part.split(":").map((g) => parseInt(g, 16)));
  const [head, rest] = text.split("::");
  const front = parse(head);
  const back = rest === undefined ? [] : parse(rest);
  const zeros = 8 - front.length - back.length - tail.length;
  return [...front, ...new Array<number>(Math.max(zeros, 0)).fill(0), ...back, ...tail];
}

/**
 * What one caller is, before hashing: an IPv4 address as it is, an IPv6
 * address by its /64 network (one home or phone gets a whole /64, and can
 * change the rest at will), an IPv4 address written as IPv6 (::ffff:a.b.c.d)
 * as the IPv4 address, and "unknown" when there is no address. All callers
 * without an address share one set of counters.
 */
export function callerKey(address: string | null): string {
  if (!address) return "unknown";
  if (isIP(address) === 4) return address;
  const g = groupsOf(address);
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255].join(".");
  return `${g.slice(0, 4).map((x) => x.toString(16)).join(":")}::/64`;
}

/**
 * The caller as stored and counted: an HMAC-SHA-256 of callerKey with the
 * server's secret. The address itself is never written, logged or kept; the
 * hash cannot be turned back into it without the secret.
 */
export function callerOf(headers: Headers, secret: string): string {
  return createHmac("sha256", secret).update(callerKey(clientAddress(headers)), "utf8").digest("base64url");
}

/** The fixed window of `ms` that `now` falls in, aligned to the epoch (so to UTC). */
export function windowAt(now: number, ms: number): { windowStart: Date; windowEnd: Date } {
  const start = Math.floor(now / ms) * ms;
  return { windowStart: new Date(start), windowEnd: new Date(start + ms) };
}

/** Whole seconds from `now` to `end`, at least 1: the Retry-After value. */
export const secondsUntil = (end: number, now: number) => Math.max(1, Math.ceil((end - now) / 1000));

/** A wait, in words, for a message: "in a minute", "in 4 minutes", "in 3 hours". */
export function waitInWords(seconds: number): string {
  if (seconds <= 60) return "in a minute";
  const minutes = Math.ceil(seconds / 60);
  return minutes < 120 ? `in ${minutes} minutes` : `in ${Math.ceil(minutes / 60)} hours`;
}

const CREATE_MESSAGE = (wait: string) => `Too many new events were made from this connection. Nothing was saved. Try again ${wait}.`;
const SAVE_MESSAGE = (wait: string) => `This event is being saved too often. Nothing was saved. Try again ${wait}.`;

/**
 * The counters a save with the right key adds to: the event's saves this
 * minute, and, when the save makes the event, the caller's new events this
 * hour and this day. Counted inside the save's transaction (save-event.ts).
 */
export function saveLimits(id: string, caller: string, now: number, creating: boolean): Limit[] {
  const limits: Limit[] = [{ bucket: `save:${id}`, ...windowAt(now, MINUTE_MS), max: SAVES_PER_MINUTE, message: SAVE_MESSAGE }];
  if (creating) {
    limits.push(
      { bucket: `create-hour:${caller}`, ...windowAt(now, HOUR_MS), max: CREATES_PER_HOUR, message: CREATE_MESSAGE },
      { bucket: `create-day:${caller}`, ...windowAt(now, DAY_MS), max: CREATES_PER_DAY, message: CREATE_MESSAGE },
    );
  }
  return limits;
}

const CORRECTION_MESSAGE = (wait: string) => `This event's sign-ups are being corrected too often. Nothing was changed. Try again ${wait}.`;

/**
 * The counter every sign-up or team request correction with the right key
 * adds to: the event's corrections this minute, whoever sends them, as a
 * save's count is the event's. Counted inside the correction's transaction,
 * before it locks the event (signup-admin.ts).
 */
export function correctionLimits(id: string, now: number): Limit[] {
  return [{ bucket: `correct:${id}`, ...windowAt(now, MINUTE_MS), max: CORRECTIONS_PER_MINUTE, message: CORRECTION_MESSAGE }];
}

// A venue's wifi is one caller, so the player who sees this may have sent
// nothing wrong: the words say what happened to the network, not to them.
const SIGNUP_MESSAGE = (wait: string) =>
  `Lots of sign-ups just came from this network, so it's paused for a few minutes. Nobody was signed up. Try again ${wait}.`;

/**
 * The counters every sign-up adds to: this caller's sign-ups for this event
 * in the 10 minutes, and across all events in the hour. Counted inside the
 * sign-up's transaction, before the event is locked (signup.ts).
 */
export function signupLimits(id: string, caller: string, now: number): Limit[] {
  return [
    { bucket: `signup:${id}:${caller}`, ...windowAt(now, SIGNUP_WINDOW_MS), max: SIGNUPS_PER_EVENT, message: SIGNUP_MESSAGE },
    { bucket: `signup-hour:${caller}`, ...windowAt(now, HOUR_MS), max: SIGNUPS_PER_HOUR, message: SIGNUP_MESSAGE },
  ];
}

/**
 * A signed-in user as stored and counted (slice 5): an HMAC-SHA-256 of their
 * user id with the server's secret, as for addresses, so api_limits holds no
 * user id. Prefixed so a user can never share a counter with an address.
 */
export function userOf(userId: string, secret: string): string {
  return createHmac("sha256", secret).update(`user:${userId}`, "utf8").digest("base64url");
}

const STAFF_MESSAGE = (wait: string) => `Too many changes from this account in a minute. Nothing was changed. Try again ${wait}.`;

/** The one counter every venue route adds to: this user's actions this minute, across every venue. */
export function staffLimits(user: string, now: number): Limit[] {
  return [{ bucket: `staff:${user}`, ...windowAt(now, MINUTE_MS), max: STAFF_ACTIONS_PER_MINUTE, message: STAFF_MESSAGE }];
}

const EMAIL_MESSAGE = (wait: string) => `Too many email changes were asked for from this account. Nothing was changed. Try again ${wait}.`;

/** The counters a sign-in email change request adds to (decision 0042): this account's requests this hour and this day. */
export function emailChangeLimits(user: string, now: number): Limit[] {
  return [
    { bucket: `email-change-hour:${user}`, ...windowAt(now, HOUR_MS), max: EMAIL_CHANGES_PER_HOUR, message: EMAIL_MESSAGE },
    { bucket: `email-change-day:${user}`, ...windowAt(now, DAY_MS), max: EMAIL_CHANGES_PER_DAY, message: EMAIL_MESSAGE },
  ];
}

const CLAIM_MESSAGE = (wait: string) => `Too many claim codes were tried from this account. Nothing was linked. Try again ${wait}.`;

/** The counters a claim with a director's code adds to (decision 0046): this account's tries this hour and this day. */
export function claimLimits(user: string, now: number): Limit[] {
  return [
    { bucket: `claim-hour:${user}`, ...windowAt(now, HOUR_MS), max: CLAIMS_PER_HOUR, message: CLAIM_MESSAGE },
    { bucket: `claim-day:${user}`, ...windowAt(now, DAY_MS), max: CLAIMS_PER_DAY, message: CLAIM_MESSAGE },
  ];
}

const MEMBER_EXPORT_MESSAGE = (wait: string) => `Too many member list downloads from this account. Nothing was downloaded. Try again ${wait}.`;

/** The counters a hall member list download adds to: this account's downloads this hour and this day. */
export function memberExportLimits(user: string, now: number): Limit[] {
  return [
    { bucket: `member-export-hour:${user}`, ...windowAt(now, HOUR_MS), max: MEMBER_EXPORTS_PER_HOUR, message: MEMBER_EXPORT_MESSAGE },
    { bucket: `member-export-day:${user}`, ...windowAt(now, DAY_MS), max: MEMBER_EXPORTS_PER_DAY, message: MEMBER_EXPORT_MESSAGE },
  ];
}

const CLAIM_CODE_MESSAGE = (wait: string) => `Too many claim codes were made for this event just now. Nothing was changed. Try again ${wait}.`;

/** The counter making a claim code or removing a link with the right key adds to: the event's, this minute (decision 0046). */
export function claimCodeLimits(id: string, now: number): Limit[] {
  return [{ bucket: `claim-code:${id}`, ...windowAt(now, MINUTE_MS), max: CLAIM_CODES_PER_MINUTE, message: CLAIM_CODE_MESSAGE }];
}

const UNSIGNED_MESSAGE = (wait: string) => `Too many requests without a valid sign-in came from this connection. Nothing was changed. Sign in again, then try ${wait}.`;

/**
 * The counter a venue request without a valid sign-in adds to: this caller
 * address's (callerOf, hashed) unsigned requests this minute. Never the same
 * bucket as a signed-in user's, so it never holds back a valid sign-in.
 */
export function unsignedStaffLimits(caller: string, now: number): Limit[] {
  return [{ bucket: `staff-unsigned:${caller}`, ...windowAt(now, MINUTE_MS), max: UNSIGNED_STAFF_PER_MINUTE, message: UNSIGNED_MESSAGE }];
}

/**
 * Thrown inside a transaction to roll it back when a count passes its limit,
 * so the counts of a refused request are rolled back with it and nothing it
 * would have written is written.
 */
export class OverLimit extends Error {
  readonly refused: RateLimited;
  constructor(refused: RateLimited) {
    super("over a request limit");
    this.refused = refused;
  }
}

/**
 * Null when every count is within its limit. Otherwise the refusal of the
 * limit that frees up last, so its Retry-After is the wait for every one of
 * them.
 */
export function overLimit(limits: Limit[], counts: number[], now: number): RateLimited | null {
  const over = limits.filter((limit, i) => counts[i] > limit.max);
  if (over.length === 0) return null;
  const last = over.reduce((a, b) => (b.windowEnd > a.windowEnd ? b : a));
  const retryAfter = secondsUntil(last.windowEnd.getTime(), now);
  return { message: last.message(waitInWords(retryAfter)), retryAfter };
}

/** The bucket of the block that follows too many wrong keys from one caller for one event. */
export const keyBlockBucket = (id: string, caller: string) => `key-block:${id}:${caller}`;

/** One wrong key from `caller` for event `id`, counted per minute. */
export const wrongKeyCounter = (id: string, caller: string, now: number): Counter => ({ bucket: `wrong-key:${id}:${caller}`, ...windowAt(now, MINUTE_MS) });

/**
 * True for the wrong key whose count reaches the limit (the 10th): it is
 * still answered 403, and it writes the block that answers this caller's
 * later wrong keys 429. Counts come from one row, so exactly one request a
 * minute gets this count, and one block row is written.
 */
export const startsBlock = (wrongKeys: number) => wrongKeys === WRONG_KEYS_PER_MINUTE;

/**
 * True when a wrong key's own count is past the limit (the 11th on). Those
 * are answered 429 even if the block was not there yet when the request
 * started, so a burst of wrong keys in flight at once gets 10 answers of 403,
 * not one per request it can keep going (handle.ts, wrongKeyAnswer).
 */
export const pastWrongKeyLimit = (wrongKeys: number) => wrongKeys > WRONG_KEYS_PER_MINUTE;

/** The block itself: a row from now until WRONG_KEY_BLOCK_MS later. */
export const keyBlock = (id: string, caller: string, now: number): Counter => ({
  bucket: keyBlockBucket(id, caller),
  windowStart: new Date(now),
  windowEnd: new Date(now + WRONG_KEY_BLOCK_MS),
});

/** The answer to a wrong key while a block runs (the right key still goes through). */
export function blockedRefusal(until: Date, now: number, saving: boolean): RateLimited {
  const retryAfter = secondsUntil(until.getTime(), now);
  const nothing = saving ? " Nothing was saved." : "";
  return { message: `Too many wrong director keys were tried for this event from this connection.${nothing} Try again ${waitInWords(retryAfter)}.`, retryAfter };
}

/** A limit check with the clean-up every check carries: rows an hour past their window go, a few at a time. */
export function check(now: number, counters: Counter[], blocks: string[]): LimitCheck {
  return { counters, blocks, now: new Date(now), sweepBefore: new Date(now - SWEEP_AFTER_MS), sweepBatch: SWEEP_BATCH };
}
