// STUB (PH7 test-first): reset, new password and opening a link from an account email.
// tests/ph7-contract.md describes it; the Builder replaces the bodies.
import type { AuthApi, Step } from "./auth-steps.ts";
import { LINK_HOST } from "./links.ts";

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

export const LINK_ORIGIN = `https://${LINK_HOST}`;
export const CONFIRM_LINK = `${LINK_ORIGIN}/account`;
export const RESET_LINK = `${LINK_ORIGIN}/account/reset`;

export type AuthLink =
  | { kind: "none" }
  | { kind: "tokens"; accessToken: string; refreshToken: string; type: string | null }
  | { kind: "code"; code: string }
  | { kind: "error"; message: string };

export type LinkStep = { ok: true; message: string; recovery: boolean } | { ok: false; message: string; field: null };

const notBuilt = (): never => {
  throw new Error("PH7 not built yet: lib/account-auth.ts");
};

export function readAuthLink(url: string): AuthLink {
  void url;
  return notBuilt();
}

export async function openAuthLink(auth: AccountAuthApi, url: string): Promise<LinkStep> {
  void auth;
  void url;
  return notBuilt();
}

export async function sendReset(auth: AccountAuthApi, input: { email: string }): Promise<Step> {
  void auth;
  void input;
  return notBuilt();
}

export async function setNewPassword(auth: AccountAuthApi, input: { password: string; again: string }): Promise<Step> {
  void auth;
  void input;
  return notBuilt();
}
