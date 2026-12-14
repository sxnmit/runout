// Who may do what at a venue (logic migration slice 5, ADR 0006): one
// role-by-action table, the last-owner rule, invites, and the checks on a
// venue's settings. Pure: no I/O and no Node APIs, so the server uses it and
// a screen can ask the same questions before it offers a button.
//
// The table is exactly what migration 0005's policies and functions allow
// today, no more:
//   any staff     read the venue, its staff, tables and rates
//   manager       also change the venue's settings, tables and rates
//   owner         also change roles, remove staff, make, read and cancel
//                 invites, and delete the venue
// Anyone signed in may make a venue (they become its owner) and accept an
// invite. Nobody may leave a venue on their own (staff_delete is the owner's).

import { cleanName, hasHiddenCharacter } from "./signup.ts";

export const VENUE_ROLES = ["owner", "manager", "staff"] as const;
export type VenueRole = (typeof VENUE_ROLES)[number];

export const isVenueRole = (x: unknown): x is VenueRole => VENUE_ROLES.includes(x as VenueRole);

/** Everything a member of a venue's staff may be allowed to do there. */
export const VENUE_ACTIONS = [
  "read-venue",
  "change-settings",
  "delete-venue",
  "read-staff",
  "change-role",
  "remove-staff",
  "read-invites",
  "invite",
  "cancel-invite",
  "read-tables",
  "change-tables",
  "read-rates",
  "change-rates",
] as const;
export type VenueAction = (typeof VENUE_ACTIONS)[number];

const EVERYONE: readonly VenueRole[] = ["owner", "manager", "staff"];
const MANAGERS: readonly VenueRole[] = ["owner", "manager"];
const OWNERS: readonly VenueRole[] = ["owner"];

/**
 * The role-by-action table. Each row names the 0005 policy or function it
 * matches, so a change to either side shows up in review.
 */
export const ALLOWED: Readonly<Record<VenueAction, readonly VenueRole[]>> = {
  "read-venue": EVERYONE, // venues_read
  "change-settings": MANAGERS, // venues_change
  "delete-venue": OWNERS, // venues_delete
  "read-staff": EVERYONE, // staff_read
  "change-role": OWNERS, // staff_change
  "remove-staff": OWNERS, // staff_delete
  "read-invites": OWNERS, // invites_read
  invite: OWNERS, // create_invite
  "cancel-invite": OWNERS, // invites_delete
  "read-tables": EVERYONE, // tables_read
  "change-tables": MANAGERS, // tables_add, tables_change, tables_delete
  "read-rates": EVERYONE, // rates_read
  "change-rates": MANAGERS, // rates_add, rates_change, rates_delete
};

/** Whether someone with `role` at a venue may do `action` there. Null (not on its staff) may do nothing. */
export const may = (role: VenueRole | null, action: VenueAction): boolean => role !== null && ALLOWED[action].includes(role);

/** What anyone who is not on a venue's staff hears, whether or not the venue exists, so the answer says nothing about which venues exist. */
export const NOT_STAFF = "You are not on this venue's staff.";

const WHO: Record<string, string> = {
  [MANAGERS.join()]: "an owner or a manager",
  [OWNERS.join()]: "an owner",
};

const DOING: Record<VenueAction, string> = {
  "read-venue": "see it",
  "change-settings": "change its settings",
  "delete-venue": "delete it",
  "read-staff": "see its staff",
  "change-role": "change someone's role",
  "remove-staff": "remove someone from the staff",
  "read-invites": "see its invites",
  invite: "invite people",
  "cancel-invite": "cancel an invite",
  "read-tables": "see its tables",
  "change-tables": "change its tables",
  "read-rates": "see its rates",
  "change-rates": "change its rates",
};

/**
 * Null when `role` may do `action`, otherwise what to tell them: who may
 * ("Only an owner of this venue can invite people."), or NOT_STAFF when they
 * are not on the venue's staff at all.
 */
export function refusal(role: VenueRole | null, action: VenueAction): string | null {
  if (may(role, action)) return null;
  if (role === null) return NOT_STAFF;
  return `Only ${WHO[ALLOWED[action].join()]} of this venue can ${DOING[action]}.`;
}

/** The last-owner rule's words, as the keep_an_owner trigger says them. */
export const LAST_OWNER = "A venue needs at least one owner. Make someone else an owner first.";

/**
 * The last-owner rule, for a change to one member's role (`to` their new
 * role) or their removal (`to` null): refused when they are an owner, would
 * stop being one, and are the only owner. The keep_an_owner trigger in 0005
 * refuses the same, under the same venue lock, as the database's guard.
 */
export function lastOwnerRefusal(member: VenueRole, to: VenueRole | null, owners: number): string | null {
  if (member !== "owner" || to === "owner") return null;
  return owners <= 1 ? LAST_OWNER : null;
}

// ---------------------------------------------------------------------------
// Invites
// ---------------------------------------------------------------------------

/** An invite works for 7 days from when it was made. */
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * A token as an invite link carries it: 32 to 128 letters, digits, - or _.
 * The server makes 43-character tokens (32 random bytes, base64url); the
 * old create_invite made 64 hex digits, which pass too, so an invite made
 * either way can be accepted either way.
 */
export type InviteToken = string & { readonly __brand: "InviteToken" };
const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;

export const parseInviteToken = (x: unknown): InviteToken | null => (typeof x === "string" && TOKEN.test(x) ? (x as InviteToken) : null);

/** accept_invite's words, kept as they were. */
export const INVITE_REFUSALS = {
  "not-valid": "This invite link is not valid. Ask the venue for a new one.",
  used: "This invite has already been used. Ask the venue for a new one.",
  expired: "This invite has expired. Ask the venue for a new one.",
  "already-staff": "You are already on this venue's staff.",
} as const;
export type InviteRefusal = keyof typeof INVITE_REFUSALS;

/** An invite as the server reads it, with its times in milliseconds since 1970. */
export type InviteState = { acceptedAt: number | null; expiresAt: number };

/**
 * Whether an invite may be accepted now by someone, in accept_invite's
 * order: no such invite, then used, then expired, then already on the staff.
 * An invite expires at the moment of expiresAt (as `expires_at <= now()`).
 */
export function inviteRefusal(invite: InviteState | null, alreadyStaff: boolean, now: number): InviteRefusal | null {
  if (!invite) return "not-valid";
  if (invite.acceptedAt !== null) return "used";
  if (invite.expiresAt <= now) return "expired";
  if (alreadyStaff) return "already-staff";
  return null;
}

/** When an invite made at `now` stops working. */
export const inviteExpiry = (now: number) => now + INVITE_TTL_MS;

// ---------------------------------------------------------------------------
// A venue's settings
// ---------------------------------------------------------------------------

/** A venue's settings as the database holds them (0005), in the API's names. */
export type VenueSettings = {
  name: string;
  timezone: string;
  /** Three capital letters, like CAD. */
  currency: string;
  /** Basis points: 1300 is 13%. */
  taxRateBp: number;
  /** The hour a business day ends, in the venue's time zone. */
  dayCutoffHour: number;
  /** ISO weekdays, 1 Monday to 7 Sunday, sorted, each once. */
  peakDays: number[];
  peakStartHour: number | null;
  peakEndHour: number | null;
};

/** What a new venue starts with besides its name and time zone: 0005's column defaults. */
export const VENUE_DEFAULTS: Omit<VenueSettings, "name" | "timezone"> = {
  currency: "CAD",
  taxRateBp: 0,
  dayCutoffHour: 3,
  peakDays: [],
  peakStartHour: null,
  peakEndHour: null,
};

export const MAX_VENUE_NAME = 80;

/** A venue's name as it is stored: cleaned as a player's name is (NFC, runs of space as one, trimmed). */
export const cleanVenueName = (name: string) => cleanName(name);

/**
 * True for a time zone this runtime knows by name (Intl), like
 * America/Toronto. The database's own list (pg_timezone_names, checked by
 * check_venue) stays the last word; the two agree on every IANA name.
 */
export function isTimeZone(tz: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const SETTINGS_MESSAGES = {
  name: `A venue's name is 1 to ${MAX_VENUE_NAME} characters, with no hidden characters.`,
  timezone: "Use a time zone name like America/Toronto.",
  currency: "A currency is a three-letter code like CAD.",
  taxRateBp: "Tax is a whole number of basis points from 0 to 10000 (1300 is 13%).",
  dayCutoffHour: "The business day ends at a whole hour from 0 to 23.",
  peakDays: "Peak days are weekdays from 1 (Monday) to 7 (Sunday).",
  peakHours: "Peak hours are whole hours from 0 to 23.",
  peakBoth: "Set both peak hours, or neither.",
  peakSame: "Peak can't start and end at the same hour.",
} as const;

const wholeIn = (x: number, lo: number, hi: number) => Number.isInteger(x) && x >= lo && x <= hi;

/**
 * Every problem with a venue's settings, as `{ field, message }`, empty when
 * they can be stored. The same limits as 0005's column checks, plus no
 * hidden characters in the name. Peak days may be given in any order and
 * repeat; normalizeSettings sorts them and keeps each once.
 */
export function checkVenueSettings(s: VenueSettings): { field: string; message: string }[] {
  const problems: { field: string; message: string }[] = [];
  const name = cleanVenueName(s.name);
  const length = Array.from(name).length;
  if (length < 1 || length > MAX_VENUE_NAME || hasHiddenCharacter(name)) problems.push({ field: "name", message: SETTINGS_MESSAGES.name });
  if (!isTimeZone(s.timezone)) problems.push({ field: "timezone", message: SETTINGS_MESSAGES.timezone });
  if (!/^[A-Z]{3}$/.test(s.currency)) problems.push({ field: "currency", message: SETTINGS_MESSAGES.currency });
  if (!wholeIn(s.taxRateBp, 0, 10_000)) problems.push({ field: "taxRateBp", message: SETTINGS_MESSAGES.taxRateBp });
  if (!wholeIn(s.dayCutoffHour, 0, 23)) problems.push({ field: "dayCutoffHour", message: SETTINGS_MESSAGES.dayCutoffHour });
  if (!s.peakDays.every((d) => wholeIn(d, 1, 7))) problems.push({ field: "peakDays", message: SETTINGS_MESSAGES.peakDays });
  const hours = [s.peakStartHour, s.peakEndHour];
  if (hours.some((h) => h !== null && !wholeIn(h, 0, 23))) problems.push({ field: "peakStartHour", message: SETTINGS_MESSAGES.peakHours });
  else if ((s.peakStartHour === null) !== (s.peakEndHour === null)) problems.push({ field: "peakStartHour", message: SETTINGS_MESSAGES.peakBoth });
  else if (s.peakStartHour !== null && s.peakStartHour === s.peakEndHour) problems.push({ field: "peakEndHour", message: SETTINGS_MESSAGES.peakSame });
  return problems;
}

/** Settings as they are stored: the name cleaned, peak days sorted and each once. */
export const normalizeSettings = (s: VenueSettings): VenueSettings => ({
  ...s,
  name: cleanVenueName(s.name),
  peakDays: [...new Set(s.peakDays)].sort((a, b) => a - b),
});

/** What check_venue and keep_open_currency say when a currency can't change, kept as they were. */
export const currencyRefusal = (current: string, next: string, hasRates: boolean, hasOpenSessions: boolean): string | null =>
  current === next
    ? null
    : hasRates
    ? `This venue has rates in ${current}. Remove them before changing its currency, then add them again in ${next}.`
    : hasOpenSessions
      ? `This venue has sessions or tabs open in ${current}. End them before changing its currency.`
      : null;
