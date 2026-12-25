// Changing the email a person signs in with (decision 0042), behind GET, POST and DELETE
// /api/v1/account/email. Supabase Auth runs the change: this server sends the person's own
// request to Supabase Auth's user endpoint with their own token, the way supabase-js's
// updateUser does, and Supabase emails the confirm link (to the new address, and to the
// current one too when secure email change is on). Runout never sends the email and never
// stores the address. The server is in the middle so it can count each request per account,
// space them, write them to the audit log (ids only) and answer a taken address exactly as a
// sent one.
//
// No SQL here (packages/db/src/accounts-store.ts, migration 0233) and no HTTP routing
// (account-handle.ts). The Supabase Auth call is a small SignInEmailAuth, so tests pass a
// stand-in and nothing ever reaches a real project.

import type { AccountStore } from "@runout/db/server";
import {
  checkNewEmail,
  EMAIL_CHANGE_BUSY,
  EMAIL_CHANGE_CANT_CANCEL,
  EMAIL_CHANGE_TOO_SOON,
  PENDING_SHOWN_MS,
} from "@runout/domain/email-change";
import type { SignInEmailReply } from "../account-contract.ts";
import { GONE, NO_ACCOUNT, type AccountOutcome } from "./accounts.ts";
import { EMAIL_CHANGE_FLOOR_MS, EMAIL_CHANGE_SPACING_S, HOUR_MS } from "./limit-numbers.ts";
import { waitInWords } from "./limits.ts";
import { AuthUnavailable, issuerOf, SUPABASE_URL_VARIABLE } from "./staff-token.ts";

/** What Supabase Auth did with a request. */
export type EmailChangeSent =
  /** It sent the confirm email(s). */
  | "sent"
  /** Another account has that address: nothing was sent. Answered exactly like "sent". */
  | "taken"
  /** It refused the address's shape. */
  | "invalid"
  /** The project may not send to that address (Supabase's built-in email only reaches the project's team). */
  | "undeliverable"
  /** Its email limits: nothing was sent. */
  | "rate-limited"
  /** It refused the token (signed out since). */
  | "signed-out"
  /** No usable answer: a network failure, a timeout, a 5xx. */
  | "unavailable";

/** The part of Supabase Auth this needs. */
export interface SignInEmailAuth {
  requestChange(input: { token: string; email: string; redirectTo: string }): Promise<EmailChangeSent>;
}

/** The project's publishable key, for Supabase's API gateway. Not a secret (the apps ship it); the server-only name wins. */
export const AUTH_KEY_VARIABLES = ["RUNOUT_SUPABASE_ANON_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY"] as const;
/** How long one request to Supabase Auth may take. */
export const AUTH_TIMEOUT_MS = 8_000;

const TAKEN = new Set(["email_exists", "user_already_exists", "email_conflict_identity_already_exists"]);
const INVALID = new Set(["email_address_invalid", "validation_failed", "bad_json"]);
const LIMITED = new Set(["over_email_send_rate_limit", "over_request_rate_limit"]);
const SIGNED_OUT = new Set(["bad_jwt", "no_authorization", "session_not_found", "session_expired", "user_not_found"]);

/** What Supabase Auth's answer means. Reads error_code (newer Auth) and, for older Auth, the 422 duplicate's words. */
export function readAuthAnswer(status: number, body: unknown): EmailChangeSent {
  if (status >= 200 && status < 300) return "sent";
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const code = typeof b.error_code === "string" ? b.error_code : typeof b.code === "string" ? b.code : "";
  const words = typeof b.msg === "string" ? b.msg : typeof b.message === "string" ? b.message : "";
  if (TAKEN.has(code) || (status === 422 && /already (been )?registered/i.test(words))) return "taken";
  if (code === "email_address_not_authorized") return "undeliverable";
  if (LIMITED.has(code) || status === 429) return "rate-limited";
  if (SIGNED_OUT.has(code) || status === 401 || status === 403) return "signed-out";
  if (INVALID.has(code) || status === 400 || status === 422) return "invalid";
  return "unavailable";
}

/**
 * Supabase Auth's own email change, as supabase-js's updateUser({ email }, { emailRedirectTo })
 * sends it: PUT <project>/auth/v1/user?redirect_to=<page> with the person's token. The token
 * and the address go only to the project; nothing here logs them.
 */
export function supabaseEmailAuth(config: { projectUrl: string; key: string; fetch?: typeof fetch; timeoutMs?: number }): SignInEmailAuth | null {
  const issuer = issuerOf(config.projectUrl);
  const key = config.key.trim();
  if (!issuer || !key) return null;
  const send = config.fetch ?? fetch;
  return {
    async requestChange({ token, email, redirectTo }) {
      let response: Response;
      try {
        response = await send(`${issuer}/user?redirect_to=${encodeURIComponent(redirectTo)}`, {
          method: "PUT",
          headers: { apikey: key, authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ email }),
          signal: AbortSignal.timeout(config.timeoutMs ?? AUTH_TIMEOUT_MS),
          cache: "no-store",
          redirect: "error",
        });
      } catch {
        return "unavailable";
      }
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      return readAuthAnswer(response.status, body);
    },
  };
}

/** The Supabase Auth call from RUNOUT_SUPABASE_URL and the publishable key, or null (the email routes then answer use-legacy). */
export function signInEmailAuthFromEnv(env: Record<string, string | undefined> = process.env): SignInEmailAuth | null {
  const url = env[SUPABASE_URL_VARIABLE];
  const key = AUTH_KEY_VARIABLES.map((name) => env[name]?.trim()).find((v) => v);
  if (!url || !key) return null;
  return supabaseEmailAuth({ projectUrl: url, key });
}

const fresh = (sentAt: string | null, now: number) => {
  const t = sentAt === null ? NaN : Date.parse(sentAt);
  return Number.isFinite(t) && now - t < PENDING_SHOWN_MS;
};

/** The sign-in email and a change still waiting (shown for PENDING_SHOWN_MS from when it was sent). */
export async function readSignInEmail(store: AccountStore, input: { userId: string; now: number }): Promise<AccountOutcome<SignInEmailReply>> {
  const row = await store.signInEmail(input.userId);
  if (!row) return { ok: false, code: "not-signed-in", message: GONE };
  const pending = row.pending && fresh(row.sentAt, input.now) ? { email: row.pending, sentAt: new Date(Date.parse(row.sentAt!)).toISOString() } : null;
  return { ok: true, reply: { email: row.email, pending } };
}

export type EmailChangeInput = {
  userId: string;
  /** The person's own Supabase token, already verified: Supabase Auth acts on it. */
  token: string;
  email: string;
  /** Where the confirm link brings the person back to: this site's account page. */
  redirectTo: string;
  now: number;
  /** Waits; the request answers no sooner than EMAIL_CHANGE_FLOOR_MS after `startedAt`. */
  pause?: (ms: number) => Promise<void>;
  startedAt?: number;
  clock?: () => number;
};

const realPause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Ask Supabase Auth to change the sign-in email. A taken address answers exactly as a sent
 * one: the same status, the same body (the address typed, as waiting), the same audit entry,
 * at no less than the same time.
 */
export async function requestEmailChange(store: AccountStore, auth: SignInEmailAuth, input: EmailChangeInput): Promise<AccountOutcome<SignInEmailReply>> {
  const row = await store.signInEmail(input.userId);
  if (!row) return { ok: false, code: "not-signed-in", message: GONE };
  const checked = checkNewEmail(input.email, row.email);
  if (!checked.ok) return { ok: false, code: "invalid", message: checked.message, field: "email" };

  const begun = await store.beginEmailChange(input.userId, EMAIL_CHANGE_SPACING_S);
  if (begun.status === "no-user") return { ok: false, code: "not-signed-in", message: GONE };
  if (begun.status === "no-account") return { ok: false, code: "not-found", message: NO_ACCOUNT, field: "account" };
  if (begun.status === "too-soon") {
    return { ok: false, code: "rate-limited", message: EMAIL_CHANGE_TOO_SOON(waitInWords(begun.retryAfter)), retryAfter: begun.retryAfter };
  }

  const sent = await auth.requestChange({ token: input.token, email: checked.email, redirectTo: input.redirectTo });
  if (sent === "sent" || sent === "taken") {
    const clock = input.clock ?? Date.now;
    const left = (input.startedAt ?? clock()) + EMAIL_CHANGE_FLOOR_MS - clock();
    if (left > 0) await (input.pause ?? realPause)(left);
    return { ok: true, reply: { email: row.email, pending: { email: checked.email, sentAt: new Date(input.now).toISOString() } } };
  }
  switch (sent) {
    case "invalid":
      return { ok: false, code: "invalid", message: "That doesn't look like an email address", field: "email" };
    case "undeliverable":
      return { ok: false, code: "refused", message: "Sign-in emails can't be sent to that address yet. Nothing was changed.", field: "email" };
    case "rate-limited":
      return { ok: false, code: "rate-limited", message: EMAIL_CHANGE_BUSY, retryAfter: HOUR_MS / 1000 };
    case "signed-out":
      return { ok: false, code: "not-signed-in", message: GONE };
    default:
      throw new AuthUnavailable("EMAIL_CHANGE");
  }
}

/** Cancel a waiting change: its links stop working. The same answer when nothing was waiting. */
export async function cancelEmailChange(store: AccountStore, input: { userId: string; now: number }): Promise<AccountOutcome<SignInEmailReply>> {
  const done = await store.cancelEmailChange(input.userId);
  if (done === "no-user") return { ok: false, code: "not-signed-in", message: GONE };
  if (done === "no-account") return { ok: false, code: "not-found", message: NO_ACCOUNT, field: "account" };
  if (done === "not-allowed") return { ok: false, code: "conflict", message: EMAIL_CHANGE_CANT_CANCEL };
  const read = await readSignInEmail(store, input);
  return read.ok ? { ok: true, reply: { email: read.reply.email, pending: null } } : read;
}

