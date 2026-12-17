// Player sign-up. The rules are in packages/domain/src/signup.ts and in
// packages/db/supabase/migrations/0002_signups.sql and 0011_signup_codes.sql,
// which check everything again; these actions check first so a mistake comes
// back in plain words.

import {
  CAP_MESSAGE,
  checkSignup,
  isCap,
  isRegistrationStatus,
  isSignupCode,
  NO_SUCH_SIGNUP,
  OPEN_MESSAGE,
  problemsMessage,
  STATUS_MESSAGE,
  trimPhone,
  type Registration,
  type RegistrationStatus,
  type SignupInput,
} from "@runout/domain/signup";
import { call, fail, ok, type Db, type Result } from "./db.ts";
import { checkRef, isId, type EventRef } from "./check.ts";
import { RegistrationId, type SignupSummary } from "./contract.ts";

/** What anyone with the register link may see. Names only. The server's sign-up summary route answers the same shape. */
export type SignupInfo = SignupSummary;

/** The director's view of sign-ups for one event. */
export type SignupAdmin = { open: boolean; cap: number | null; registrations: Registration[] };

/**
 * The answer to a sign-up. "listed" means the phone was already on the list for
 * this event; it never says whether that person has a spot, because whoever
 * typed the phone may not be its owner, and it carries no code.
 * A new place on the list carries the sign-up's private code, which sees and
 * cancels this one sign-up. It is missing on a database without
 * 0011_signup_codes.sql. The server's sign-up route (slice 3B) answers the
 * same, its code issued through 0018_server_signup_codes.sql. "listed"
 * carries privateLinks: true when sign-ups here get codes (sign_up answered,
 * not register_player), and nothing else.
 */
export type SignupReply = { status: "confirmed" | "waitlisted"; code?: string } | { status: "listed"; privateLinks?: true };

/** One sign-up, as its code holder sees it. withdrawnBy says who took it off the list. */
export type MySignup = { name: string; status: RegistrationStatus; withdrawnBy: "player" | "director" | null };

/** Codes go in a link's fragment, so a mistyped or cut-off link is the usual cause. */
export const BAD_CODE = "This sign-up link does not work. Ask the host.";


/** The public summary of sign-ups. Null when the event does not take sign-ups. No key needed. */
export async function signupInfo(db: Db, input: { id: string }): Promise<Result<SignupInfo | null>> {
  // An id that cannot exist has no sign-ups, the same answer the database gives.
  if (!isId(input?.id)) return ok(null);
  return (await call(db, "signup_info", { p_event_id: input.id })) as Result<SignupInfo | null>;
}

/** Signs a player up. Open to anyone with the link, so it never needs the key. */
export async function registerPlayer(db: Db, input: { id: string; player: SignupInput }): Promise<Result<SignupReply>> {
  if (!isId(input?.id)) return fail("not-found", "There is no event with that id.");
  const p = input.player;
  const shaped =
    p &&
    typeof p.name === "string" &&
    typeof p.phone === "string" &&
    typeof p.email === "string" &&
    typeof p.fargoId === "string" &&
    (p.fargoRating === null || typeof p.fargoRating === "number") &&
    (p.skill === null || typeof p.skill === "number");
  if (!shaped) return fail("invalid", "A sign-up needs a name, phone, email, Fargo ID, Fargo rating and skill level (blank or null when not given).");
  const problems = checkSignup(p);
  if (problems.length) return fail("invalid", problemsMessage(problems));
  const args = {
    p_event_id: input.id,
    p_name: p.name,
    p_phone: trimPhone(p.phone),
    p_email: p.email.trim() || null,
    p_fargo_rating: p.fargoRating,
    p_skill: p.skill,
    p_fargo_id: p.fargoId.trim() || null,
  };
  const withCode = (await call(db, "sign_up", args)) as Result<SignupReply>;
  // A database that has not had 0011 yet still takes sign-ups, without a code.
  if (!withCode.ok && withCode.reason === "not-set-up") return (await call(db, "register_player", args)) as Result<SignupReply>;
  // sign_up answered, so sign-ups here get private links: a phone already on
  // the list is told so (its own sign-up's link, never a new one).
  if (withCode.ok && withCode.value?.status === "listed") return ok({ status: "listed", privateLinks: true });
  return withCode;
}

/** The sign-up a private code belongs to. Null when the code matches no sign-up for this event. No key needed. */
export async function mySignup(db: Db, input: { id: string; code: string }): Promise<Result<MySignup | null>> {
  if (!isId(input?.id) || !isSignupCode(input.code)) return ok(null);
  return (await call(db, "my_signup", { p_event_id: input.id, p_code: input.code })) as Result<MySignup | null>;
}

/**
 * Takes the code holder's sign-up off the list and brings in the next person
 * waiting, as the director's Remove does. Refused once the tournament has
 * started. Cancelling again changes nothing.
 */
export async function cancelSignup(db: Db, input: { id: string; code: string }): Promise<Result<MySignup>> {
  if (!isId(input?.id) || !isSignupCode(input.code)) return fail("not-found", BAD_CODE);
  const result = (await call(db, "cancel_signup", { p_event_id: input.id, p_code: input.code })) as Result<MySignup | null>;
  if (!result.ok) return result.error === BAD_CODE ? fail("not-found", BAD_CODE) : result;
  // The database answers the sign-up it cancelled. Nothing means the code
  // matched nothing by the time it was read: the same as a dead link.
  return result.value ? ok(result.value) : fail("not-found", BAD_CODE);
}

/** Opens or closes sign-ups and sets the number of spots (null for no limit). */
export async function setSignup(db: Db, input: EventRef & { open: boolean; cap: number | null }): Promise<Result<SignupInfo>> {
  const bad = checkRef(input);
  if (bad) return bad;
  if (typeof input.open !== "boolean") return fail("invalid", OPEN_MESSAGE);
  if (!isCap(input.cap ?? null)) return fail("invalid", CAP_MESSAGE);
  return (await call(db, "set_signup", { p_id: input.id, p_key: input.key, p_open: input.open, p_cap: input.cap ?? null })) as Result<SignupInfo>;
}

/** Every sign-up for the event, with phone, email and Fargo ID. Needs the key. */
export async function loadRegistrations(db: Db, input: EventRef): Promise<Result<SignupAdmin>> {
  const bad = checkRef(input);
  if (bad) return bad;
  return (await call(db, "load_registrations", { p_id: input.id, p_key: input.key })) as Result<SignupAdmin>;
}

/** Confirms, waitlists or withdraws one sign-up. Withdrawing brings in the next person waiting. */
export async function setRegistrationStatus(
  db: Db,
  input: EventRef & { registrationId: string; status: RegistrationStatus },
): Promise<Result<null>> {
  const bad = checkRef(input);
  if (bad) return bad;
  if (!isRegistrationStatus(input.status)) return fail("invalid", STATUS_MESSAGE);
  if (!RegistrationId.safeParse(input.registrationId).success) return fail("not-found", NO_SUCH_SIGNUP);
  const result = await call(db, "set_registration_status", {
    p_id: input.id,
    p_key: input.key,
    p_registration_id: input.registrationId,
    p_status: input.status,
  });
  if (!result.ok && result.error === "No such registration.") return fail("not-found", NO_SUCH_SIGNUP);
  return result.ok ? ok(null) : result;
}
