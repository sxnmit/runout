// What Me > My sign-ups shows for each sign-up made on this phone. Pure: the screen reads the
// sign-up through its private code (lib/my-signups-remote.ts) and the event's public copy, and
// this decides the row's status, its words, its section and what can be done with it.
//
// With the private code the server says exactly where the player stands (my_signup in
// packages/db/supabase/migrations/0011_signup_codes.sql: confirmed, waitlisted or withdrawn,
// and who withdrew it). The public copy adds the event's name, date and whether it has
// started, finished, been called off or been deleted.

import type { RegistrationStatus } from "@runout/domain/signup";
import type { SignupCode } from "./signup-codes.ts";

/** One sign-up as its code holder sees it (MySignup in packages/api/src/signups.ts). */
export type Mine = { name: string; status: RegistrationStatus; withdrawnBy: "player" | "director" | null };

/** What the public copy says about the event. */
export type EventFacts = {
  name: string;
  /** As the director typed it, usually YYYY-MM-DD. Null when blank. */
  date: string | null;
  /** "running" also stands for a copy with no status (team events): the server refuses a cancel then too. */
  status: "setup" | "running" | "done";
  /** The host called the event off. */
  calledOff: boolean;
};

/** The two reads one check makes. "error": no answer (offline, timeout, a server error). */
export type Reads = {
  mine: { kind: "found"; signup: Mine } | { kind: "no-match" } | { kind: "error" };
  event: { kind: "found"; facts: EventFacts } | { kind: "deleted" } | { kind: "missing" } | { kind: "error" };
};

export type RowStatus =
  /** Has a spot (L2: moved up from the waiting list shows this too). */
  | "confirmed"
  | "waiting"
  /** Under way, with a spot. */
  | "playing"
  /** L4: the event started before a spot opened. */
  | "no-spot"
  /** The player cancelled or left the waiting list (P10). */
  | "cancelled"
  /** The host took the player off the list. */
  | "removed"
  | "called-off"
  | "finished"
  /** The host deleted the event. */
  | "gone"
  /** The code matches no sign-up any more. */
  | "not-found";

/** What this phone last knew about one sign-up. Kept by lib/my-signups-seen.ts; nothing secret. */
export type Seen = {
  eventId: string;
  eventName: string | null;
  date: string | null;
  /** The name the sign-up was made under. */
  playerName: string;
  status: RowStatus;
  /** When the status was last read from the server (ISO 8601), null when never. */
  checkedAt: string | null;
};

/** One row of the list. `code` is null for a sign-up cancelled on this phone (its code is gone). */
export type Row = { eventId: string; code: string | null; playerName: string; savedAt: string | null; seen: Seen | null };

export const MAX_EVENT_NAME = 200;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** The facts in an event's public copy, or null when it isn't one. */
export function eventFacts(state: unknown): EventFacts | null {
  if (!isObject(state)) return null;
  const name = typeof state.name === "string" && state.name.trim() ? state.name.trim().slice(0, MAX_EVENT_NAME) : "Untitled event";
  const date = typeof state.date === "string" && state.date.trim() ? state.date.trim().slice(0, 40) : null;
  const status = state.status === "setup" || state.status === "done" ? state.status : "running";
  return { name, date, status, calledOff: isObject(state.cancelled) };
}

/**
 * The row's status from one check, or null when the reads don't say (offline): the screen
 * then keeps the last status it knew and says when that was checked.
 */
export function rowStatus(reads: Reads, before: RowStatus | null = null): RowStatus | null {
  const { mine, event } = reads;
  if (event.kind === "deleted") return "gone";
  if (event.kind === "missing" && mine.kind === "no-match") return "gone";
  const facts = event.kind === "found" ? event.facts : null;
  if (mine.kind === "found") {
    const s = mine.signup;
    if (s.status === "withdrawn") return s.withdrawnBy === "director" ? "removed" : "cancelled";
    if (facts?.status === "done") return "finished";
    if (facts?.calledOff) return "called-off";
    // Without the public copy, a started event is only known from the last check.
    const started = facts ? facts.status !== "setup" : before === "playing" || before === "no-spot";
    if (s.status === "confirmed") return started ? "playing" : "confirmed";
    return started ? "no-spot" : "waiting";
  }
  if (facts?.status === "done") return "finished";
  if (mine.kind === "no-match" && facts) return "not-found";
  return null;
}

export type Section = "upcoming" | "past";

const UPCOMING: ReadonlySet<RowStatus> = new Set(["confirmed", "waiting", "playing"]);
export const sectionOf = (status: RowStatus | null): Section => (status === null || UPCOMING.has(status) ? "upcoming" : "past");

/** Only a sign-up still before its start can be cancelled by the player (cancel_signup refuses later). */
export const canCancel = (status: RowStatus | null) => status === "confirmed" || status === "waiting";

/** A row that is over can be cleared off this phone. */
export const canClear = (status: RowStatus | null) => status !== null && !UPCOMING.has(status);

/** A row worth asking the server about again. A finished or deleted event can't change. */
export const needsCheck = (row: Row) => row.code !== null && row.seen?.status !== "finished" && row.seen?.status !== "gone";

export type Tone = "good" | "wait" | "muted" | "bad";

export type Words = { label: string; detail: string; tone: Tone };

const WORDS: Record<RowStatus, Words> = {
  confirmed: { label: "You're in", detail: "You have a spot.", tone: "good" },
  waiting: { label: "Waiting list", detail: "You're on the waiting list. If a spot opens, you move up.", tone: "wait" },
  playing: { label: "Under way", detail: "The event has started and you have a spot.", tone: "good" },
  "no-spot": { label: "No spot", detail: "The event started before a spot opened for you.", tone: "muted" },
  cancelled: { label: "Cancelled", detail: "You cancelled this sign-up.", tone: "muted" },
  removed: { label: "Taken off", detail: "The host took you off the list.", tone: "muted" },
  "called-off": { label: "Called off", detail: "The host called this event off.", tone: "bad" },
  finished: { label: "Finished", detail: "This event is over.", tone: "muted" },
  gone: { label: "Removed", detail: "This event was removed.", tone: "bad" },
  "not-found": { label: "Not found", detail: "This sign-up isn't on the list any more. Ask the host.", tone: "bad" },
};

const CHECKING: Words = { label: "Checking", detail: "Checking your sign-up.", tone: "muted" };

/** The status pill and the line under it. Null status: never checked yet. */
export const wordsFor = (status: RowStatus | null): Words => (status ? WORDS[status] : CHECKING);

/** What the cancel button says: leaving the waiting list is its own words (L3). */
export const cancelLabel = (status: RowStatus | null) => (status === "waiting" ? "Leave the waiting list" : "Cancel sign-up");

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "Sat, Dec 27" for a YYYY-MM-DD date; any other text as typed; null when none. */
export function dateWords(date: string | null, now = new Date()): string | null {
  if (!date) return null;
  const m = YMD.exec(date);
  if (!m) return date;
  // Noon UTC, read in UTC: the day the director typed, whatever the phone's zone.
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  if (Number.isNaN(d.getTime())) return date;
  const sameYear = d.getUTCFullYear() === now.getFullYear();
  return d.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

/** "Checked 9:42 PM" today, "Checked Dec 21" before that. Null when never checked. */
export function checkedWords(checkedAt: string | null, now = new Date()): string | null {
  if (!checkedAt) return null;
  const t = new Date(checkedAt);
  if (Number.isNaN(t.getTime())) return null;
  const today = t.toDateString() === now.toDateString();
  const when = today ? t.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : t.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `Checked ${when}`;
}

/**
 * Every sign-up saved on this phone as one row, plus the ones cancelled here (kept without
 * their code so the player sees the cancel happened, "removed" when the host had already). A remembered status whose code is gone
 * for any other reason is left out.
 */
export function buildRows(codes: SignupCode[], seen: Seen[]): Row[] {
  const byId = new Map(seen.map((s) => [s.eventId, s]));
  const rows: Row[] = codes.map((c) => ({ eventId: c.eventId, code: c.code, playerName: c.name, savedAt: c.at, seen: byId.get(c.eventId) ?? null }));
  const withCode = new Set(codes.map((c) => c.eventId));
  for (const s of seen) {
    if (!withCode.has(s.eventId) && (s.status === "cancelled" || s.status === "removed")) rows.push({ eventId: s.eventId, code: null, playerName: s.playerName, savedAt: null, seen: s });
  }
  return rows;
}

const sortKey = (row: Row) => (row.seen?.date && YMD.test(row.seen.date) ? row.seen.date : null);

/** Upcoming soonest first, past latest first; rows with no date by when they were saved. */
export function sections(rows: Row[]): { upcoming: Row[]; past: Row[] } {
  const by = (dir: 1 | -1) => (a: Row, b: Row) => {
    const ka = sortKey(a);
    const kb = sortKey(b);
    if (ka && kb && ka !== kb) return ka < kb ? -dir : dir;
    if (ka && !kb) return -1;
    if (!ka && kb) return 1;
    return (b.savedAt ?? "").localeCompare(a.savedAt ?? "");
  };
  const upcoming = rows.filter((r) => sectionOf(r.seen?.status ?? null) === "upcoming").sort(by(1));
  const past = rows.filter((r) => sectionOf(r.seen?.status ?? null) === "past").sort(by(-1));
  return { upcoming, past };
}
