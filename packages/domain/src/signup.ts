// Player sign-up rules. Pure functions, no I/O. The database enforces the same
// checks (packages/db/supabase/migrations/0002_signups.sql); these exist so the
// form can say what is wrong before anything is sent.

import { addPlayer, livesForRating, type Tournament } from "./engine.ts";

export type RegistrationStatus = "confirmed" | "waitlisted" | "withdrawn";

/** What a player types on the sign-up page. */
export type SignupInput = {
  name: string;
  /** Required. Private: only the director sees it. A returning player is found by it. */
  phone: string;
  /** Optional, "" when not given. Private like the phone. */
  email: string;
  fargoRating: number | null;
  /** League skill level, 1 to 9. */
  skill: number | null;
  /** Fargo's player number, as typed. Kept on this registration only; the director sees it. */
  fargoId: string;
};

/** One player's sign-up for one event, as the director sees it. */
export type Registration = {
  id: string;
  playerId: string;
  name: string;
  /** The phone and email as typed for this event. */
  phone: string;
  email: string | null;
  fargoId: string | null;
  fargoRating: number | null;
  skill: number | null;
  status: RegistrationStatus;
  /** When the player signed up, in milliseconds since 1970. */
  at: number;
  /**
   * When the player cancelled this sign-up themselves, in milliseconds since
   * 1970. Null when they did not (still on the list, or the director removed
   * them). Missing from a database without 0011_signup_codes.sql.
   */
  cancelledAt?: number | null;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Exactly what register_player accepts: digits, plain spaces and ( ) + . -
const PHONE_CHARS = /^[0-9 ()+.-]+$/;
const digitsIn = (s: string) => s.replace(/\D/g, "");

/**
 * The phone with plain spaces taken off both ends, as the database's btrim
 * does. Other whitespace, like a non-breaking space or a newline, is left in,
 * so the form refuses it just as the database would.
 */
export const trimPhone = (s: string) => s.replace(/^ +| +$/g, "");

export const isEmail = (s: string) => {
  const t = s.trim();
  return EMAIL.test(t) && t.length <= 120;
};
export const isPhone = (s: string) => {
  const t = trimPhone(s);
  const n = digitsIn(t).length;
  return PHONE_CHARS.test(t) && t.length <= 30 && n >= 10 && n <= 15;
};

/**
 * One form of a phone number however it is typed, so "(416) 555-0102" and
 * "+1 416 555 0102" find the same player. A leading 1 on an 11-digit number is
 * the North American country code and is dropped. The database's
 * public.phone_key does the same.
 */
export const phoneKey = (phone: string): string => {
  const d = digitsIn(phone);
  return d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
};

/** Returns a list of problems in plain language. Empty means the sign-up is valid. */
export function checkSignup(input: SignupInput): string[] {
  const problems: string[] = [];
  const name = input.name.trim();
  if (!name) problems.push("Enter your name");
  else if (name.length > 60) problems.push("That name is too long");
  const phone = trimPhone(input.phone);
  if (!phone) problems.push("Enter your phone number so the host can reach you");
  else if (!isPhone(phone)) problems.push("That does not look like a phone number");
  const email = input.email.trim();
  if (email && !isEmail(email)) problems.push("That does not look like an email address");
  if (input.fargoRating != null && !(Number.isInteger(input.fargoRating) && input.fargoRating >= 100 && input.fargoRating <= 999)) {
    problems.push("A Fargo rating is a number from 100 to 999");
  }
  if (input.skill != null && !(Number.isInteger(input.skill) && input.skill >= 1 && input.skill <= 9)) {
    problems.push("A league skill level is a number from 1 to 9");
  }
  const fargoId = input.fargoId.trim();
  if (fargoId && !/^\d{1,12}$/.test(fargoId)) problems.push("A Fargo ID is made of digits only");
  return problems;
}

/** Spots left for a cap, or null when there is no limit. */
export const spotsLeft = (cap: number | null, confirmed: number): number | null => (cap == null ? null : Math.max(0, cap - confirmed));

/** The confirmed registrations that are not in the tournament's player list yet. */
export const registrationsToAdd = (t: Pick<Tournament, "players">, registrations: Registration[]): Registration[] => {
  const added = new Set(t.players.flatMap((p) => (p.registrationId ? [p.registrationId] : [])));
  return registrations.filter((r) => r.status === "confirmed" && !added.has(r.id));
};

/**
 * Adds the given registrations to the player list, skipping any that are already
 * in it. Players are added unpaid: the director marks them paid at the door.
 * Someone with no Fargo rating starts on the default lives, for the director
 * to adjust after sizing them up. The phone and email stay in the database and
 * are never copied into the tournament.
 */
export function addRegistrations(t0: Tournament, registrations: Registration[]): Tournament {
  // Sign-ups close at the start, as the director's Sign-ups tab shows. A player who
  // turns up after that is added by name as a late player (addPlayer), not from here.
  if (t0.status !== "setup") throw new Error("The player list is locked once the tournament starts");
  return registrationsToAdd(t0, registrations).reduce(
    (t, r) => addPlayer(t, { name: r.name, rating: r.fargoRating, lives: livesForRating(r.fargoRating), paid: false, registrationId: r.id }),
    t0,
  );
}

/**
 * A sign-up's private code: 32 lower-case hex characters, made by the
 * database when the sign-up is made. Whoever holds it can see and cancel that
 * one sign-up, so it travels only in a link's fragment (`#c=`), which browsers
 * never send to a server.
 */
export const isSignupCode = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{32}$/.test(s);

/** The code in a private sign-up link's fragment ("#c=<code>"), or null. */
export function signupCodeIn(hash: string): string | null {
  const code = new URLSearchParams(hash.replace(/^#/, "")).get("c");
  return isSignupCode(code) ? code : null;
}

/** The private link to one sign-up. */
export const signupLink = (origin: string, eventId: string, code: string) => `${origin}/join/${eventId}#c=${code}`;

/**
 * A player may cancel their own sign-up while it is on the list (confirmed or
 * waiting) and the tournament has not started. After the start only the
 * director changes the player list.
 */
export const canCancelSignup = (status: RegistrationStatus, started: boolean) => status !== "withdrawn" && !started;

/** Sign-ups the players cancelled themselves, most recent first. */
export const cancelledByPlayers = (registrations: Registration[]): Registration[] =>
  registrations
    .filter((r) => r.status === "withdrawn" && r.cancelledAt != null)
    .sort((a, b) => (b.cancelledAt ?? 0) - (a.cancelledAt ?? 0));

/**
 * Players in the list whose sign-up was cancelled by the player after the
 * director added them, by player id. The cancel never edits the event (the
 * director's device is the source of truth), so the director sees these
 * flagged and removes them with a tap.
 */
export function cancelledInList(t: Pick<Tournament, "players">, registrations: Registration[]): Map<string, Registration> {
  const cancelled = new Map(cancelledByPlayers(registrations).map((r) => [r.id, r]));
  const flagged = new Map<string, Registration>();
  for (const p of t.players) {
    const r = p.registrationId ? cancelled.get(p.registrationId) : undefined;
    if (r) flagged.set(p.id, r);
  }
  return flagged;
}
