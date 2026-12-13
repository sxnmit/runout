"use client";

// The database calls behind player sign-up. The rules are in packages/domain/src/signup.ts and
// packages/db/supabase/migrations/0002_signups.sql; this only sends and receives.

import type { SupabaseClient } from "@supabase/supabase-js";
import { signupInfo, type Db, type SignupAdmin, type SignupInfo, type SignupReply } from "@runout/api";
import { cloud } from "./store";
import { trimPhone, type RegistrationStatus, type SignupInput } from "@runout/domain/signup";

export type { SignupAdmin, SignupInfo, SignupReply };

export type Result<T> = { ok: true; value: T } | { ok: false; error: string; scriptMissing?: boolean };

const NOT_CONNECTED = "The database is not connected.";
const NOT_SET_UP = "Sign-ups are not set up on the database yet.";
const UNREACHABLE = "Could not reach the server. Check your connection and try again.";
// PostgREST's code for "no function with these arguments": the database script has not been run.
const NO_SUCH_FUNCTION = "PGRST202";

const sentence = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

async function call<T>(fn: string, args: Record<string, unknown>): Promise<Result<T>> {
  const c = cloud();
  if (!c) return { ok: false, error: NOT_CONNECTED };
  try {
    const { data, error } = await c.rpc(fn, args);
    if (error) {
      if (error.code === NO_SUCH_FUNCTION) return { ok: false, error: NOT_SET_UP, scriptMissing: true };
      return { ok: false, error: error.message === "wrong key" ? "This device is not the director of this event." : sentence(error.message) };
    }
    return { ok: true, value: data as T };
  } catch {
    return { ok: false, error: UNREACHABLE };
  }
}

/** The Supabase client as @runout/api's Db. */
const asDb = (c: SupabaseClient): Db => ({
  rpc: (fn, args) => c.rpc(fn, args),
  publicEvent: (id) => c.from("tournaments").select("state, rev").eq("id", id).maybeSingle(),
});

/** Null value means this event does not take sign-ups. */
export async function fetchSignupInfo(id: string): Promise<Result<SignupInfo | null>> {
  const c = cloud();
  if (!c) return { ok: false, error: NOT_CONNECTED };
  const result = await signupInfo(asDb(c), { id });
  if (result.ok) return result;
  return result.reason === "not-set-up" ? { ok: false, error: NOT_SET_UP, scriptMissing: true } : { ok: false, error: result.error };
}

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
