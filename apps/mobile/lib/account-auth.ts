// Reset password, a new password, and opening a link from an account email, on the phone.
// Same rules and words as the web app's account pages (apps/events/lib/auth.ts) through
// @runout/domain/accounts. Supabase Auth sends the emails and keeps the sessions; these steps
// take a small AccountAuthApi so tests run them with a stand-in and never send a real email.
// No message here ever holds a token or a password: errors become authErrorMessage's words,
// never the server's own text.
import { authErrorMessage, checkEmail, checkPassword, LINK_SENT } from "@runout/domain/accounts";
import type { AuthApi, Step } from "./auth-steps.ts";
import { LINK_HOST, WEB_ORIGIN } from "./links.ts";

type AuthError = { code?: string; status?: number; message?: string } | null;
type Session = { access_token: string; user: { id: string; email?: string } } | null;

/** The part of supabase-js's auth the account screens use, on top of lib/auth-steps.ts's. */
export interface AccountAuthApi extends AuthApi {
  signUp(input: { email: string; password: string; options?: { emailRedirectTo?: string } }): Promise<{ data: { session: Session }; error: AuthError }>;
  resetPasswordForEmail(email: string, options?: { redirectTo?: string }): Promise<{ error: AuthError }>;
  updateUser(input: { password: string }): Promise<{ error: AuthError }>;
  setSession(input: { access_token: string; refresh_token: string }): Promise<{ data: { session: Session }; error: AuthError }>;
  exchangeCodeForSession(code: string): Promise<{ data: { session: Session }; error: AuthError }>;
}

export const LINK_ORIGIN = WEB_ORIGIN;
/** The sign-up confirm email comes back to the web account page (the app doesn't claim /account). */
export const CONFIRM_LINK = `${LINK_ORIGIN}/account`;
/** The reset email comes back here: the app's Reset screen when installed, else the web reset page. */
export const RESET_LINK = `${LINK_ORIGIN}/account/reset`;

export type AuthLink =
  | { kind: "none" }
  | { kind: "tokens"; accessToken: string; refreshToken: string; type: string | null }
  | { kind: "code"; code: string }
  | { kind: "error"; message: string };

export type LinkStep = { ok: true; message: string; recovery: boolean } | { ok: false; message: string; field: null };

const fail = (message: string, field: "email" | "password" | null = null): Step => ({ ok: false, message, field });
const linkFail = (message: string): LinkStep => ({ ok: false, message, field: null });

/** What can't open a link says. */
export const LINK_UNUSABLE = "This link can't sign you in. Ask for a new one.";

/**
 * What a link from an account email carries. Only https links on LINK_HOST and runout://
 * links count, so a look-alike site's link never signs the phone in. Reads the #fragment
 * (implicit flow) and the ?query (errors, PKCE codes); an error in either wins.
 */
export function readAuthLink(url: string): AuthLink {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return { kind: "none" };
  }
  const ours = (parsed.protocol === "https:" && parsed.host === LINK_HOST && !parsed.username && !parsed.password) || parsed.protocol === "runout:";
  if (!ours) return { kind: "none" };
  const params = new URLSearchParams(parsed.search);
  for (const [k, v] of new URLSearchParams(parsed.hash.replace(/^#/, ""))) params.set(k, v);
  const error = params.get("error_code") || params.get("error");
  if (error) return { kind: "error", message: authErrorMessage({ code: error }) };
  const accessToken = params.get("access_token");
  const refreshToken = params.get("refresh_token");
  if (accessToken && refreshToken) return { kind: "tokens", accessToken, refreshToken, type: params.get("type") || null };
  const code = params.get("code");
  if (code) return { kind: "code", code };
  return { kind: "none" };
}

/** Signs the phone in from an email's link: a reset link, or a sign-in link. Never throws. */
export async function openAuthLink(auth: AccountAuthApi, url: string): Promise<LinkStep> {
  const link = readAuthLink(url);
  if (link.kind === "error") return linkFail(link.message);
  if (link.kind === "none") return linkFail(LINK_UNUSABLE);
  try {
    const { data, error } =
      link.kind === "tokens"
        ? await auth.setSession({ access_token: link.accessToken, refresh_token: link.refreshToken })
        : await auth.exchangeCodeForSession(link.code);
    if (error || !data.session) return linkFail(error ? authErrorMessage(error) : LINK_UNUSABLE);
    const recovery = link.kind === "tokens" && link.type === "recovery";
    return { ok: true, message: recovery ? "Choose a new password." : "Signed in.", recovery };
  } catch {
    return linkFail(authErrorMessage(null));
  }
}

/** Forgot password: Supabase emails a reset link back to RESET_LINK. The same words whether or not the email has an account. */
export async function sendReset(auth: AccountAuthApi, input: { email: string }): Promise<Step> {
  const email = checkEmail(input.email);
  if (!email.ok) return fail(email.message, "email");
  try {
    const { error } = await auth.resetPasswordForEmail(email.email, { redirectTo: RESET_LINK });
    if (error && error.code !== "user_not_found") return fail(authErrorMessage(error));
    return { ok: true, message: LINK_SENT };
  } catch {
    return fail(authErrorMessage(null));
  }
}

/** A new password, once the reset link has signed the phone in. Both boxes must match. */
export async function setNewPassword(auth: AccountAuthApi, input: { password: string; again: string }): Promise<Step> {
  const password = checkPassword(input.password);
  if (!password.ok) return fail(password.message, "password");
  if (input.password !== input.again) return fail("The two passwords don't match", "password");
  try {
    const { data } = await auth.getSession();
    if (!data.session) return fail("That reset link has expired or was already used. Ask for a new one.");
    const { error } = await auth.updateUser({ password: input.password });
    if (error) return fail(authErrorMessage(error), error.code === "weak_password" || error.code === "same_password" ? "password" : null);
    return { ok: true, message: "Your password is changed. You're signed in." };
  } catch {
    return fail(authErrorMessage(null));
  }
}
