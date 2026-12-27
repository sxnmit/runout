// Signing in, out and up with Supabase Auth, for the account pages. Supabase
// keeps the password hash, the session and the confirm, reset and sign-in
// links; this file only turns each step into plain words with the rules in
// @runout/domain/accounts. The steps take a small AuthApi (the slice of
// supabase-js's auth they use) so tests run them with a stand-in and never
// send a real email.
//
// The session lives in this browser's storage under its own key (runout:auth),
// apart from the director's event copies. Links come back to /account/... on
// this site; supabase-js reads the token from the address and takes it out.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { authErrorMessage, checkEmail, checkPassword, LINK_SENT, memoryResendLog, resendConfirmEmail, SIGNUP_SENT, type ResendLog } from "@runout/domain/accounts";
import { forgetEmailNote } from "./sign-in-email.ts";

type AuthError = { code?: string; status?: number; message?: string } | null;
type Session = { access_token: string; user: { id: string; email?: string } } | null;

/** The part of supabase-js's auth these steps use. */
export interface AuthApi {
  signUp(input: { email: string; password: string; options?: { emailRedirectTo?: string } }): Promise<{ error: AuthError }>;
  signInWithPassword(input: { email: string; password: string }): Promise<{ data: { session: Session }; error: AuthError }>;
  signInWithOtp(input: { email: string; options?: { emailRedirectTo?: string; shouldCreateUser?: boolean } }): Promise<{ error: AuthError }>;
  resetPasswordForEmail(email: string, options?: { redirectTo?: string }): Promise<{ error: AuthError }>;
  updateUser(input: { password: string }): Promise<{ error: AuthError }>;
  signOut(options?: { scope?: "global" | "local" | "others" }): Promise<{ error: AuthError }>;
  getSession(): Promise<{ data: { session: Session } }>;
}

export type Step = { ok: true; message: string } | { ok: false; message: string; field: "email" | "password" | null };

const fail = (message: string, field: "email" | "password" | null = null): Step => ({ ok: false, message, field });

/** Where a link in an email brings the person back to, on this site. */
/**
 * Where a password sign-in goes next: the page in ?next= when it is a plain
 * path on this site (one leading slash, then only letters, digits, -, _ and
 * /), so a link can't send someone to another site; else /account.
 */
export function afterSignIn(next: string | null): string {
  return next && /^\/(?![/\\])[A-Za-z0-9/_-]*$/.test(next) ? next : "/account";
}

export const linkBack = (origin: string, path: "/account" | "/account/reset") => `${origin}${path}`;

/** Make an account: Supabase emails a confirm link. The same words whether or not the email had an account. */
export async function signUp(api: AuthApi, input: { email: string; password: string; origin: string }): Promise<Step> {
  const email = checkEmail(input.email);
  if (!email.ok) return fail(email.message, "email");
  const password = checkPassword(input.password);
  if (!password.ok) return fail(password.message, "password");
  try {
    const { error } = await api.signUp({ email: email.email, password: input.password, options: { emailRedirectTo: linkBack(input.origin, "/account") } });
    if (error && error.code !== "user_already_exists" && error.code !== "email_exists") return fail(authErrorMessage(error), error.code === "weak_password" ? "password" : null);
    return { ok: true, message: SIGNUP_SENT };
  } catch {
    return fail(authErrorMessage(null));
  }
}

/** The part of supabase-js's auth "send the confirm email again" uses (auth.resend). */
export interface ResendApi {
  resend(input: { type: "signup"; email: string; options?: { emailRedirectTo?: string } }): Promise<{ error: AuthError }>;
}

/** This browser's resend times (never the email typed), in its own storage key. */
export const RESEND_LOG_KEY = "runout:confirm-resends";

type TimesStorage = Pick<Storage, "getItem" | "setItem">;

/**
 * The resend times this browser keeps, so the once-a-minute and five-an-hour limits (D-A11) hold
 * across a reload. Only numbers are kept. Without storage (private browsing, server render) the
 * times live in memory for this page.
 */
export function browserResendLog(storage: TimesStorage | null = typeof window === "undefined" ? null : window.localStorage): ResendLog {
  if (!storage) return memoryResendLog();
  return {
    read() {
      try {
        const got: unknown = JSON.parse(storage.getItem(RESEND_LOG_KEY) ?? "[]");
        return Array.isArray(got) ? got.filter((t): t is number => typeof t === "number") : [];
      } catch {
        return [];
      }
    },
    write(times) {
      storage.setItem(RESEND_LOG_KEY, JSON.stringify(times.filter((t) => typeof t === "number")));
    },
  };
}

/**
 * Send the confirm email again, for an account made but not confirmed yet (D-A11). The link comes
 * back to /account like the first one. The same words whether the email has no account, a
 * confirmed one or a waiting one; at most one a minute and five an hour from this browser
 * (@runout/domain/accounts resendConfirmEmail), on top of Supabase Auth's own limits.
 */
export function resendConfirm(api: ResendApi, input: { email: string; origin: string }, log: ResendLog = browserResendLog(), now: number = Date.now()): Promise<Step> {
  return resendConfirmEmail(
    { send: (email) => api.resend({ type: "signup", email, options: { emailRedirectTo: linkBack(input.origin, "/account") } }), log, now },
    input.email,
  );
}

export async function signIn(api: AuthApi, input: { email: string; password: string }): Promise<Step> {
  const email = checkEmail(input.email);
  if (!email.ok) return fail(email.message, "email");
  if (!input.password) return fail("Type your password", "password");
  try {
    const { data, error } = await api.signInWithPassword({ email: email.email, password: input.password });
    if (error || !data.session) return fail(authErrorMessage(error));
    return { ok: true, message: "Signed in." };
  } catch {
    return fail(authErrorMessage(null));
  }
}

/** A one-time sign-in link. Never makes an account (shouldCreateUser false): sign-up is its own step, with consent. */
export async function sendMagicLink(api: AuthApi, input: { email: string; origin: string }): Promise<Step> {
  const email = checkEmail(input.email);
  if (!email.ok) return fail(email.message, "email");
  try {
    const { error } = await api.signInWithOtp({ email: email.email, options: { emailRedirectTo: linkBack(input.origin, "/account"), shouldCreateUser: false } });
    // An email with no account answers like one with: the form must not reveal who has one.
    if (error && error.status !== 422 && error.code !== "otp_disabled" && error.code !== "user_not_found" && error.code !== "signup_disabled") {
      return fail(authErrorMessage(error));
    }
    return { ok: true, message: LINK_SENT };
  } catch {
    return fail(authErrorMessage(null));
  }
}

export async function sendReset(api: AuthApi, input: { email: string; origin: string }): Promise<Step> {
  const email = checkEmail(input.email);
  if (!email.ok) return fail(email.message, "email");
  try {
    const { error } = await api.resetPasswordForEmail(email.email, { redirectTo: linkBack(input.origin, "/account/reset") });
    if (error && error.code !== "user_not_found") return fail(authErrorMessage(error));
    return { ok: true, message: LINK_SENT };
  } catch {
    return fail(authErrorMessage(null));
  }
}

/** A new password, once the reset link has signed the person in. Both boxes must match. */
export async function setNewPassword(api: AuthApi, input: { password: string; again: string }): Promise<Step> {
  const password = checkPassword(input.password);
  if (!password.ok) return fail(password.message, "password");
  if (input.password !== input.again) return fail("The two passwords don't match", "password");
  try {
    const { data } = await api.getSession();
    if (!data.session) return fail("That reset link has expired or was already used. Ask for a new one.");
    const { error } = await api.updateUser({ password: input.password });
    if (error) return fail(authErrorMessage(error), error.code === "weak_password" || error.code === "same_password" ? "password" : null);
    return { ok: true, message: "Your password is changed. You're signed in." };
  } catch {
    return fail(authErrorMessage(null));
  }
}

/**
 * Signs out here, or on every device ("everywhere"), which also ends sessions a lost phone
 * still holds. Once signed out, this browser's sign-in email note goes too (`forget`;
 * account delete signs out through here).
 */
export async function signOut(api: AuthApi, everywhere = false, forget: () => void = forgetEmailNote): Promise<Step> {
  try {
    const { error } = await api.signOut({ scope: everywhere ? "global" : "local" });
    // A session the server already ended still clears here.
    if (error && error.code !== "session_not_found") return fail(authErrorMessage(error));
    forget();
    return { ok: true, message: everywhere ? "Signed out on every device." : "Signed out." };
  } catch {
    return fail(authErrorMessage(null));
  }
}

/** The signed-in session's access token, or null. */
export async function accessToken(api: AuthApi): Promise<string | null> {
  try {
    const { data } = await api.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
let client: SupabaseClient | null = null;

/** Whether this build can sign people in at all (a Supabase project is set). */
export const authEnabled = Boolean(url && anon);

/** The browser's Supabase client for signing in, with a saved session. Null without a project. */
export function authClient(): SupabaseClient | null {
  if (!url || !anon || typeof window === "undefined") return null;
  if (!client) {
    client = createClient(url, anon, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: "runout:auth" },
    });
  }
  return client;
}
