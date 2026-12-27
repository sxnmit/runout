// Reset password, a new password, and opening a link from an account email, on the phone.
// Same rules and words as the web app's account pages (apps/events/lib/auth.ts) through
// @runout/domain/accounts. Supabase Auth sends the emails and keeps the sessions; these steps
// take a small AccountAuthApi so tests run them with a stand-in and never send a real email.
// No message here ever holds a token or a password: errors become authErrorMessage's words,
// never the server's own text.
import { authErrorMessage, checkEmail, checkPassword, LINK_SENT, memoryResendLog, resendConfirmEmail, type ResendLog } from "@runout/domain/accounts";
import type { AuthApi, Step } from "./auth-steps.ts";
import { LINK_HOST, WEB_ORIGIN, webUrl } from "./links.ts";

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

/** Runout's web site (lib/links.ts WEB_ORIGIN), where the pages the app doesn't draw live. */
export const LINK_ORIGIN = WEB_ORIGIN;

/** The web pages the account screens open: the web account page, the terms, the privacy notice. */
export type AccountPage = "account" | "terms" | "privacy";
/** A page on Runout's web site (the set web address, else this build's own site). `origin` is there for tests. */
export const accountPageUrl = (page: AccountPage, origin: string = LINK_ORIGIN): string => webUrl(`/${page}`, origin);

/** The sign-up confirm email comes back to the web account page (the app doesn't claim /account). */
export const CONFIRM_LINK = accountPageUrl("account");
/**
 * The reset email comes back here: the app's Reset screen when installed, else the web reset
 * page. Always on the claimed link host, never the web site setting: only LINK_HOST is in
 * app.json and apple-app-site-association, and readAuthLink reads only LINK_HOST links, so a
 * reset link on any other host (a set EXPO_PUBLIC_RUNOUT_WEB_URL, a dev build's Metro address)
 * would never open the app.
 */
export const RESET_LINK = `https://${LINK_HOST}/account/reset`;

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

/** The part of supabase-js's auth "send the confirm email again" uses (auth.resend). */
export interface ResendApi {
  resend(input: { type: "signup"; email: string; options?: { emailRedirectTo?: string } }): Promise<{ error: AuthError }>;
}

/** This phone's resend times while the app runs (never the email typed): the once-a-minute and five-an-hour limits (D-A11). */
const phoneResends: ResendLog = memoryResendLog();

/**
 * Send the confirm email again, for an account made but not confirmed yet (D-A11). The link comes
 * back to CONFIRM_LINK like the first one. The same words whether the email has no account, a
 * confirmed one or a waiting one, with the web's rules and limits (@runout/domain/accounts
 * resendConfirmEmail), on top of Supabase Auth's own limits.
 */
export function resendConfirm(auth: ResendApi, input: { email: string }, log: ResendLog = phoneResends, now: number = Date.now()): Promise<Step> {
  return resendConfirmEmail({ send: (email) => auth.resend({ type: "signup", email, options: { emailRedirectTo: CONFIRM_LINK } }), log, now }, input.email);
}
