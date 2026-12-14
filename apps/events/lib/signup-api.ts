"use client";

// The calls behind player sign-up. The rules are in packages/domain/src/signup.ts; this only sends
// and receives. The public page's two calls (the summary and the sign-up) go through the server's
// routes (logic migration slice 3B, docs/decisions/0006-logic-in-repo.md) and fall back to the
// database functions signup_info and register_player only when the server says its routes are off
// here. The director's calls still go to the database functions until slice 4.

import type { SupabaseClient } from "@supabase/supabase-js";
import { isId, registerPlayer, signupInfo, type Db, type Result as ApiResult, type SignupAdmin, type SignupInfo, type SignupReply } from "@runout/api";
import { signUpOnServer, signupSummaryFromServer } from "@runout/api/client";
import { cloud, pauseServer, serverOn } from "./store";
import type { RegistrationStatus, SignupInput } from "@runout/domain/signup";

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

/** Runs a @runout/api action on the Supabase client and words its refusal for this app. */
async function viaApi<T>(action: (db: Db) => Promise<ApiResult<T>>): Promise<Result<T>> {
  const c = cloud();
  if (!c) return { ok: false, error: NOT_CONNECTED };
  const result = await action(asDb(c));
  if (result.ok) return result;
  return result.reason === "not-set-up" ? { ok: false, error: NOT_SET_UP, scriptMissing: true } : { ok: false, error: result.error };
}

const SERVER_TIMEOUT_MS = 8000;

/**
 * Null value means this event does not take sign-ups.
 *
 * Asked of the server (GET /api/v1/events/:id/signup, no key). A read changes
 * nothing, so when the server says its route is off here or gives no clear
 * answer, signup_info is asked directly as before.
 */
export async function fetchSignupInfo(id: string): Promise<Result<SignupInfo | null>> {
  if (!cloud()) return { ok: false, error: NOT_CONNECTED };
  if (isId(id) && serverOn()) {
    const result = await signupSummaryFromServer(id, { timeoutMs: SERVER_TIMEOUT_MS });
    if (result.status === "summary") return { ok: true, value: result.summary };
    if (result.status === "use-legacy") pauseServer();
  }
  return viaApi((db) => signupInfo(db, { id }));
}

/**
 * Signs a player up through the server (POST /api/v1/events/:id/signups). Only
 * when the server answers that its route is not available here does it call
 * register_player directly, as before; never on a timeout or an unclear
 * failure, because that sign-up may have gone through (signing up again with
 * the same phone then answers "listed").
 */
export async function register(id: string, player: SignupInput): Promise<Result<SignupReply>> {
  if (!cloud()) return { ok: false, error: NOT_CONNECTED };
  if (isId(id) && serverOn()) {
    const result = await signUpOnServer({ id, player }, { timeoutMs: SERVER_TIMEOUT_MS });
    if (result.status === "signed-up") return { ok: true, value: result.reply };
    if (result.status === "refused") return { ok: false, error: result.message };
    if (result.status === "error") return { ok: false, error: UNREACHABLE };
    pauseServer();
  }
  return viaApi<SignupReply>((db) => registerPlayer(db, { id, player }));
}

export const fetchRegistrations = (id: string, key: string) => call<SignupAdmin>("load_registrations", { p_id: id, p_key: key });

export const saveSignup = (id: string, key: string, open: boolean, cap: number | null) =>
  call<SignupInfo>("set_signup", { p_id: id, p_key: key, p_open: open, p_cap: cap });

export const setRegistrationStatus = (id: string, key: string, registrationId: string, status: RegistrationStatus) =>
  call<null>("set_registration_status", { p_id: id, p_key: key, p_registration_id: registrationId, p_status: status });
