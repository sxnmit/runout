// Player sign-up rules. Pure functions, no I/O. The database enforces the same
// checks (packages/db/supabase/migrations/0002_signups.sql); these exist so the form can
// say what is wrong before anything is sent.

import { addPlayer, livesForRating, type Tournament } from "./engine.ts";

export type RegistrationStatus = "confirmed" | "waitlisted" | "withdrawn";

/** What a player types on the register page. */
export type SignupInput = {
  name: string;
  /** An email address or a phone number. Private: only the director sees it. */
  contact: string;
  fargoRating: number | null;
  /** League skill level, 1 to 9. */
  skill: number | null;
  /** Fargo's player number. Kept on the player so results can be sent to Fargo later. */
  fargoId: string;
};

/** One player's sign-up for one event, as the director sees it. */
export type Registration = {
  id: string;
  playerId: string;
  name: string;
  contact: string;
  fargoId: string | null;
  fargoRating: number | null;
  skill: number | null;
  status: RegistrationStatus;
  /** When the player signed up, in milliseconds since 1970. */
  at: number;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_CHARS = /^[\d\s()+.-]+$/;
const digitsIn = (s: string) => s.replace(/\D/g, "");

export const isEmail = (s: string) => EMAIL.test(s.trim());
export const isPhone = (s: string) => {
  const t = s.trim();
  const n = digitsIn(t).length;
  return PHONE_CHARS.test(t) && n >= 10 && n <= 15;
};

/** Returns a list of problems in plain language. Empty means the sign-up is valid. */
export function checkSignup(input: SignupInput): string[] {
  const problems: string[] = [];
  const name = input.name.trim();
  if (!name) problems.push("Enter your name");
  else if (name.length > 60) problems.push("That name is too long");
  const contact = input.contact.trim();
  if (!contact) problems.push("Enter a phone number or email so the host can reach you");
  else if (!isEmail(contact) && !isPhone(contact)) problems.push("That does not look like a phone number or email");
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
  return registrations.filter((e) => e.status === "confirmed" && !added.has(e.id));
};

/**
 * Adds the given registrations to the player list, skipping any that are already in
 * it. Players are added unpaid: the director marks them paid at the door.
 * Someone with no Fargo rating starts on the default lives, for the director
 * to adjust after sizing them up.
 */
export function addRegistrations(t0: Tournament, registrations: Registration[]): Tournament {
  return registrationsToAdd(t0, registrations).reduce(
    (t, e) => addPlayer(t, { name: e.name, rating: e.fargoRating, lives: livesForRating(e.fargoRating), paid: false, registrationId: e.id }),
    t0,
  );
}
