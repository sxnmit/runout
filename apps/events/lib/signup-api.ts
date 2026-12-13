"use client";

// The database calls behind player sign-up. The rules are in packages/domain/src/signup.ts and
// packages/db/supabase/migrations/0002_signups.sql; this only sends and receives.

import { cloud } from "./store";
import { trimPhone, type Registration, type RegistrationStatus, type SignupInput } from "@runout/domain/signup";

export type Result<T> = { ok: true; value: T } | { ok: false; error: string; scriptMissing?: boolean };

/** What anyone with the register link may see. Names only. */
export type SignupInfo = {
  open: boolean;
  cap: number | null;
  name: string;
  date: string;
  entryFee: number;
  started: boolean;
  confirmed: string[];
  waitlisted: number;
};

/** The director's view of sign-ups for one event. */
export type SignupAdmin = { open: boolean; cap: number | null; registrations: Registration[] };

const UNREACHABLE = "Could not reach the server. Check your connection and try again.";
// PostgREST's code for "no function with these arguments": the database script has not been run.
const NO_SUCH_FUNCTION = "PGRST202";

const sentence = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

async function call<T>(fn: string, args: Record<string, unknown>): Promise<Result<T>> {
  const c = cloud();
  if (!c) return { ok: false, error: "The database is not connected." };
  try {
    const { data, error } = await c.rpc(fn, args);
    if (error) {
      if (error.code === NO_SUCH_FUNCTION) return { ok: false, error: "Sign-ups are not set up on the database yet.", scriptMissing: true };
      return { ok: false, error: error.message === "wrong key" ? "This device is not the director of this event." : sentence(error.message) };
    }
    return { ok: true, value: data as T };
  } catch {
    return { ok: false, error: UNREACHABLE };
  }
}

/** Null value means this event does not take sign-ups. */
export const fetchSignupInfo = (id: string) => call<SignupInfo | null>("signup_info", { p_event_id: id });

/**
 * The answer to a sign-up. "listed" means the phone was already on the list for
 * this event; it never says whether that person has a spot, because whoever
 * typed the phone may not be its owner.
 */
export type SignupReply = { status: "confirmed" | "waitlisted" | "listed" };

export const register = (id: string, input: SignupInput) =>
  call<SignupReply>("register_player", {
    p_event_id: id,
    p_name: input.name,
    p_phone: trimPhone(input.phone),
    p_email: input.email.trim() || null,
    p_fargo_rating: input.fargoRating,
    p_skill: input.skill,
    p_fargo_id: input.fargoId || null,
  });

export const fetchRegistrations = (id: string, key: string) => call<SignupAdmin>("load_registrations", { p_id: id, p_key: key });

export const saveSignup = (id: string, key: string, open: boolean, cap: number | null) =>
  call<SignupInfo>("set_signup", { p_id: id, p_key: key, p_open: open, p_cap: cap });

export const setRegistrationStatus = (id: string, key: string, registrationId: string, status: RegistrationStatus) =>
  call<null>("set_registration_status", { p_id: id, p_key: key, p_registration_id: registrationId, p_status: status });
