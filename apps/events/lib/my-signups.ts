// The events a player signed up for on this device, for the "My sign-ups"
// page. Kept only in this browser's storage, under one key. It holds only what
// the player already has: the event's id (also its link: /join/<id>,
// /live/<id>), the event's public name and date as the sign-up page showed
// them, the name they typed, when they signed up, the answer they got, and the
// last state this device saw. Never a phone, an email or anyone else's data.
// Nothing here talks to the network; use-my-signups.ts does that.

import { EventId } from "@runout/api/contract";
import { sameName, type MyState, type SignupReplyStatus } from "@runout/domain/my-signups";

export const MY_SIGNUPS_KEY = "runout:me:signups";

/** The most events kept. The oldest sign-ups go first. */
export const MAX_ENTRIES = 50;

export type MySignupEntry = {
  /** The event's public id, which is also its address. */
  eventId: string;
  /** The event's public name and date, as the sign-up page showed them. Shown when the event can't be read. */
  eventName: string;
  eventDate: string;
  /** The name the player typed. */
  name: string;
  /** When they signed up, in milliseconds since 1970. */
  signedUpAt: number;
  reply: SignupReplyStatus;
  /** The last state this device saw, and when it checked. */
  last?: { state: MyState; checkedAt: number };
  /**
   * TODO(#137): the sign-up's private cancel code, once PR #137 lands. Today
   * #137 keeps it under `runout:signup:<eventId>`; this field lets the list
   * keep it too, so it can show "You cancelled" and the exact waiting state.
   * Nothing writes it yet. Whoever holds it can cancel the sign-up, so it never
   * leaves this device (#146).
   */
  cancelCode?: string;
};

/** The part of Storage this uses, so tests can pass a stand-in. */
export type KeyValue = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const REPLIES = new Set<string>(["confirmed", "waitlisted", "listed"]);
const KINDS = new Set<string>(["gone", "finished", "in", "maybe", "waiting", "off", "listed"]);
const PHASES = new Set<string>(["open", "closed", "started"]);
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;
const isId = (x: unknown): x is string => EventId.safeParse(x).success;
const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.length <= max;

function readState(x: unknown): MyState | null {
  if (!isObject(x) || typeof x.kind !== "string" || !KINDS.has(x.kind)) return null;
  if (x.kind === "gone" || x.kind === "finished") return { kind: x.kind };
  if (typeof x.phase !== "string" || !PHASES.has(x.phase)) return null;
  const phase = x.phase as "open" | "closed" | "started";
  if (x.kind === "in" || x.kind === "maybe" || x.kind === "off") return { kind: x.kind, phase };
  const waiting = Number.isInteger(x.waiting) && (x.waiting as number) >= 0 ? (x.waiting as number) : 0;
  return { kind: x.kind as "waiting" | "listed", phase, waiting };
}

/** One stored entry, checked field by field, or null if it can't be used. Unknown fields are dropped. */
function readEntry(x: unknown): MySignupEntry | null {
  if (!isObject(x)) return null;
  const { eventId, eventName, eventDate, name, signedUpAt, reply, last, cancelCode } = x;
  if (!isId(eventId) || !isText(name, 200) || !isTime(signedUpAt) || typeof reply !== "string" || !REPLIES.has(reply)) return null;
  const entry: MySignupEntry = {
    eventId,
    eventName: isText(eventName, 200) ? eventName : "",
    eventDate: isText(eventDate, 40) ? eventDate : "",
    name,
    signedUpAt,
    reply: reply as SignupReplyStatus,
  };
  if (isObject(last) && isTime(last.checkedAt)) {
    const state = readState(last.state);
    if (state) entry.last = { state, checkedAt: last.checkedAt };
  }
  if (typeof cancelCode === "string" && /^[0-9a-f]{32}$/.test(cancelCode)) entry.cancelCode = cancelCode;
  return entry;
}

/** Newest sign-up first. */
const newestFirst = (entries: MySignupEntry[]) => [...entries].sort((a, b) => b.signedUpAt - a.signedUpAt);

/** The entries in stored text, newest first. Anything unreadable is left out rather than breaking the page. */
export function parseMySignups(raw: string | null): MySignupEntry[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!isObject(data) || data.v !== 1 || !Array.isArray(data.entries)) return [];
  const seen = new Set<string>();
  const entries: MySignupEntry[] = [];
  for (const x of newestFirst(data.entries.map(readEntry).filter((e): e is MySignupEntry => e !== null))) {
    if (seen.has(x.eventId)) continue;
    seen.add(x.eventId);
    entries.push(x);
  }
  return entries.slice(0, MAX_ENTRIES);
}

export const serializeMySignups = (entries: MySignupEntry[]) => JSON.stringify({ v: 1, entries: newestFirst(entries).slice(0, MAX_ENTRIES) });

/**
 * The list after a sign-up. One entry per event: a new sign-up replaces the
 * earlier one (the phone signed up someone else, or signed up again after
 * being taken off). "Already on the list" for the same name keeps what this
 * device knew, since it says nothing new about the spot.
 */
export function withSignup(entries: MySignupEntry[], signup: Omit<MySignupEntry, "cancelCode">): MySignupEntry[] {
  const earlier = entries.find((e) => e.eventId === signup.eventId);
  const rest = entries.filter((e) => e.eventId !== signup.eventId);
  if (earlier && sameName(earlier.name, signup.name) && signup.reply === "listed") return newestFirst([{ ...earlier, eventName: signup.eventName, eventDate: signup.eventDate }, ...rest]);
  return newestFirst([signup, ...rest]).slice(0, MAX_ENTRIES);
}

export const withoutEvent = (entries: MySignupEntry[], eventId: string) => entries.filter((e) => e.eventId !== eventId);

/** The list with what this device just saw for one event. */
export function withState(entries: MySignupEntry[], eventId: string, state: MyState, checkedAt: number): MySignupEntry[] {
  return entries.map((e) => (e.eventId === eventId ? { ...e, last: { state, checkedAt } } : e));
}

const browserStorage = (): KeyValue | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    // Storage is blocked (some private browsing modes): there is no list.
    return null;
  }
};

export function readMySignups(store: KeyValue | null = browserStorage()): MySignupEntry[] {
  try {
    return parseMySignups(store?.getItem(MY_SIGNUPS_KEY) ?? null);
  } catch {
    return [];
  }
}

/** Returns false when the browser refused to store it (full or blocked). */
export function writeMySignups(entries: MySignupEntry[], store: KeyValue | null = browserStorage()): boolean {
  if (!store) return false;
  try {
    if (entries.length === 0) store.removeItem(MY_SIGNUPS_KEY);
    else store.setItem(MY_SIGNUPS_KEY, serializeMySignups(entries));
    return true;
  } catch {
    return false;
  }
}

/** Reads, changes and writes the list in one go, so a change made in another tab since the page loaded is kept. */
export function updateMySignups(change: (entries: MySignupEntry[]) => MySignupEntry[], store: KeyValue | null = browserStorage()): MySignupEntry[] {
  const next = change(readMySignups(store));
  writeMySignups(next, store);
  return next;
}
