// Signing in and out, in plain words, with the same rules as the web app's account pages
// (@runout/domain/accounts). Supabase Auth keeps the password hash and the session; these
// steps take a small AuthApi (the slice of supabase-js's auth they use), so tests run them
// with a stand-in and nothing reaches a real project.

import { authErrorMessage, checkEmail } from "@runout/domain/accounts";

type AuthError = { code?: string; status?: number; message?: string } | null;
type Session = { access_token: string; user: { id: string; email?: string } } | null;

/** The part of supabase-js's auth these steps use. */
export interface AuthApi {
  signInWithPassword(input: { email: string; password: string }): Promise<{ data: { session: Session }; error: AuthError }>;
  signOut(options?: { scope?: "global" | "local" | "others" }): Promise<{ error: AuthError }>;
  getSession(): Promise<{ data: { session: Session } }>;
}

export type Step = { ok: true; message: string } | { ok: false; message: string; field: "email" | "password" | null };

const fail = (message: string, field: "email" | "password" | null = null): Step => ({ ok: false, message, field });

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

/** Signs out on this phone, or on every device ("everywhere"). */
export async function signOut(api: AuthApi, everywhere = false): Promise<Step> {
  try {
    const { error } = await api.signOut({ scope: everywhere ? "global" : "local" });
    // A session the server already ended still clears here.
    if (error && error.code !== "session_not_found") return fail(authErrorMessage(error));
    return { ok: true, message: everywhere ? "Signed out on every device." : "Signed out." };
  } catch {
    return fail(authErrorMessage(null));
  }
}

/** The signed-in session's access token, for @runout/api/client calls, or null. */
export async function accessToken(api: AuthApi): Promise<string | null> {
  try {
    const { data } = await api.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}
