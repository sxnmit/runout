// Checking a member at a hall's counter (audit Dec 27, item 6), shared by the web and the phone
// so both say the same thing:
//   - staff find a member by name in the member list they already have (searchMembers); the
//     search runs over the rows the list already holds, so it shows staff nothing new;
//   - the member opens a pass on their own phone (memberPass): the hall, their name as the staff
//     list shows it, the plan and the same status line the staff list shows. Staff compare the
//     two. A live clock and "checked with Runout" time on the pass make an old screenshot easy
//     to spot. The pass holds no id, code, email or phone.
// Pure: callers pass in the clock.

import { cancelsNow, isMember, type Membership, type MembershipStatus } from "./membership.ts";

/** The staff list's words for each status (web components/memberships.tsx, phone lib/hall-tools/plans.ts). */
export const STAFF_STATUS_WORDS: Record<MembershipStatus, string> = {
  pending: "Waiting for payment",
  active: "Active",
  cancelling: "Ends at the end of the paid period",
  past_due: "Payment failed, Stripe is retrying",
  cancelled: "Ended",
};

/** The longest search kept; anything longer is cut, so a pasted page never reaches the matcher. */
export const MAX_SEARCH = 60;

/** A name or a search the way they're compared: no accents, any case, single spaces. */
export function nameKey(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}' -]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The search as typed, cut to MAX_SEARCH. */
export const cleanSearch = (text: string) => text.slice(0, MAX_SEARCH);

/**
 * Whether a member's name fits the search: every word typed starts a word of the name ("ann l"
 * finds "Ann Lee", "lee" finds "Ann Lee", "nn" does not). An empty search fits everyone. A member
 * with no name ("A player" on the list) fits only an empty search.
 */
export function nameFits(name: string | null, search: string): boolean {
  const words = nameKey(cleanSearch(search)).split(/[ '-]/).filter(Boolean);
  if (words.length === 0) return true;
  if (name === null) return false;
  const parts = nameKey(name).split(/[ '-]/).filter(Boolean);
  return words.every((w) => parts.some((p) => p.startsWith(w)));
}

/** The rows whose name fits, in the list's own order. Never adds or changes a row. */
export function searchMembers<T extends { name: string | null }>(rows: readonly T[], search: string): T[] {
  return rows.filter((r) => nameFits(r.name, search));
}

/** One line under the search: how many fit, or what to do when nobody does. Null with no search. */
export function searchLine(shown: number, total: number, search: string): string | null {
  const typed = cleanSearch(search).trim();
  if (nameKey(typed) === "") return null;
  if (shown === 0) return `Nobody on this list is called "${typed}". Check the spelling or the Show filter, or ask to see their member pass.`;
  return `${shown} of ${total} ${total === 1 ? "member" : "members"} fit "${typed}".`;
}

/** The big word on a member pass and the pill on the staff list: the same rule (member prices apply now). */
export const COUNTER_WORDS = { member: "Member", not: "Not a member right now" } as const;

/** Whether this membership counts at the counter now, and the word both sides show. */
export function counterWord(m: Pick<Membership, "status" | "periodEnd">, now: number): { member: boolean; word: string } {
  const member = isMember(m, now);
  return { member, word: member ? COUNTER_WORDS.member : COUNTER_WORDS.not };
}

/** A date as both lists show it: "Jan 24, 2027". */
export const passDay = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" });

/** The staff list's status line for a membership: "Active, paid through Jan 24, 2027". */
export function staffLine(status: MembershipStatus, periodEnd: number | null): string {
  return `${STAFF_STATUS_WORDS[status]}${periodEnd !== null ? `, paid through ${passDay(periodEnd)}` : ""}`;
}

export type PassMembership = Membership & { planName: string; venueName: string };

export type MemberPass = {
  /** The hall's name. */
  venue: string;
  /** The member's name as the hall's member list shows it; "A player" when the account has none. */
  holder: string;
  plan: string;
  /** Big word on the pass; the staff list's pill says the same (counterWord). */
  headline: (typeof COUNTER_WORDS)[keyof typeof COUNTER_WORDS];
  /** Member prices apply now (the same rule the server uses). */
  member: boolean;
  /** Exactly the line the staff list shows for this membership, so the two can be compared. */
  line: string;
  /** Paid through, as the staff list shows it; null while unpaid. */
  paidThrough: string | null;
  /** What to tell staff (or the member) under the pass. */
  note: string;
};

/**
 * The member pass for one of the member's own memberships, as the server last said it. holder is
 * the account's display name, the same name the staff list reads (0180 server_memberships_names).
 */
export function memberPass(m: PassMembership, holder: string | null, now: number): MemberPass {
  const { member } = counterWord(m, now);
  const overdue = cancelsNow(m, now);
  return {
    venue: m.venueName || "Venue",
    holder: holder && holder.trim() ? holder.trim() : "A player",
    plan: m.planName || "Membership",
    headline: member ? COUNTER_WORDS.member : COUNTER_WORDS.not,
    member,
    line: staffLine(m.status, m.periodEnd),
    paidThrough: m.periodEnd !== null ? passDay(m.periodEnd) : null,
    note: member
      ? m.status === "cancelling"
        ? "Cancelled: member prices apply until the paid period ends."
        : m.status === "past_due"
          ? "The renewal payment failed. Member prices apply until the date above."
          : "Show this at the counter. Staff can find you by name in the hall's member list."
      : overdue
        ? "The paid time is over and the renewal payment failed, so member prices don't apply."
        : m.status === "pending"
          ? "The first payment wasn't finished, so this membership hasn't started."
          : "This membership has ended, so member prices don't apply.",
  };
}

/** Whether a membership gets a pass button: only while it runs (a pass is for showing staff). */
export const showsPass = (m: Membership, now: number) => isMember(m, now);

/** After this long without a fresh check, the pass asks to check again and stops looking current. */
export const PASS_FRESH_MS = 5 * 60_000;

export type PassCheck = { fresh: boolean; words: string };

/**
 * How current the pass is: when Runout was last asked. checkedAt null: never answered (offline
 * on open). Words use the phone's clock; tests compare with the same helper.
 */
export function passCheck(checkedAt: number | null, now: number, clock: (ms: number) => string = clockText): PassCheck {
  if (checkedAt === null) return { fresh: false, words: "Couldn't check with Runout. Ask staff to look you up by name." };
  const age = Math.max(0, now - checkedAt);
  if (age >= PASS_FRESH_MS) return { fresh: false, words: `Last checked at ${clock(checkedAt)}. Check again before you show it.` };
  return { fresh: true, words: age < 60_000 ? `Checked with Runout just now (${clock(checkedAt)})` : `Checked with Runout at ${clock(checkedAt)}` };
}

/** The live clock on the pass, to the second, on the device's own clock and 12/24 hour setting. */
export const clockText = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" });

/** The day under the live clock: "Sun, Dec 27". */
export const clockDay = (ms: number) => new Date(ms).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
