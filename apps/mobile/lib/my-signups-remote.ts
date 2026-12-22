// The server calls behind Me > My sign-ups: read and cancel one sign-up with its private code,
// and read the event's public copy (lib/public-event.ts).
//
// There is no /api/v1 route for a player's own sign-up yet (slice 8 of the logic migration),
// so these call the same database functions the web app's My sign-ups calls (my_signup and
// cancel_signup, packages/db/supabase/migrations/0011_signup_codes.sql) the way
// lib/public-event.ts reads the public copy: plain REST with the publishable key, no Supabase
// client. When the server route lands, only this file changes.
// The code is sent only to Runout, in the body of a call about its own sign-up.
// Pure: the request function is passed in, so tests run it without a phone.

import { EventId } from "@runout/api/contract";
import { isRegistrationStatus, isSignupCode } from "@runout/domain/signup";
import type { Mine, Reads } from "./my-signups.ts";
import { eventFacts } from "./my-signups.ts";
import { fetchPublicEvent, type Config } from "./public-event.ts";

export type Options = { request?: typeof fetch; signal?: AbortSignal };

const REQUEST_TIMEOUT_MS = 8000;

type RpcReply = { kind: "ok"; data: unknown } | { kind: "refused"; message: string } | { kind: "error" };

async function rpc(config: Config, fn: string, args: Record<string, unknown>, { request = fetch, signal }: Options): Promise<RpcReply> {
  // Venue wifi stalls more often than it fails. Give up instead of hanging.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
  const cancel = () => abort.abort();
  if (signal?.aborted) cancel();
  signal?.addEventListener("abort", cancel);
  try {
    const res = await request(`${config.url}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { apikey: config.key, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(args),
      signal: abort.signal,
      cache: "no-store",
    });
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      // Not JSON: a proxy page or a crash. Read as no answer below.
      body = undefined;
    }
    if (res.ok) return body === undefined ? { kind: "error" } : { kind: "ok", data: body };
    // A raise in the function comes back as 400 with its message (PostgREST P0001).
    const message = typeof body === "object" && body !== null && typeof (body as { message?: unknown }).message === "string" ? (body as { message: string }).message : null;
    return res.status === 400 && message ? { kind: "refused", message } : { kind: "error" };
  } catch {
    return { kind: "error" };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

const readMineReply = (x: unknown): Mine | null => {
  if (typeof x !== "object" || x === null) return null;
  const r = x as Record<string, unknown>;
  if (typeof r.name !== "string" || !isRegistrationStatus(r.status)) return null;
  const by = r.withdrawnBy === "player" || r.withdrawnBy === "director" ? r.withdrawnBy : null;
  return { name: r.name, status: r.status, withdrawnBy: by };
};

const wellFormed = (eventId: string, code: string) => EventId.safeParse(eventId).success && isSignupCode(code);

/** The sign-up this code belongs to. "no-match" for a code that matches none (the server says the same for a wrong event). */
export async function readMine(config: Config, eventId: string, code: string, options: Options = {}): Promise<Reads["mine"]> {
  if (!wellFormed(eventId, code)) return { kind: "no-match" };
  const reply = await rpc(config, "my_signup", { p_event_id: eventId, p_code: code }, options);
  if (reply.kind !== "ok") return { kind: "error" };
  if (reply.data === null) return { kind: "no-match" };
  const signup = readMineReply(reply.data);
  return signup ? { kind: "found", signup } : { kind: "error" };
}

/** The event's public copy, as the facts My sign-ups needs. */
export async function readEvent(config: Config, eventId: string, options: Options = {}): Promise<Reads["event"]> {
  if (!EventId.safeParse(eventId).success) return { kind: "missing" };
  const fetched = await fetchPublicEvent(eventId, config, options);
  if (fetched.status === "deleted") return { kind: "deleted" };
  if (fetched.status === "missing") return { kind: "missing" };
  if (fetched.status === "error") return { kind: "error" };
  const facts = eventFacts(fetched.state);
  return facts ? { kind: "found", facts } : { kind: "error" };
}

/** One check of one row: both reads at once. */
export async function checkRow(config: Config, entry: { eventId: string; code: string }, options: Options = {}): Promise<Reads> {
  const [mine, event] = await Promise.all([readMine(config, entry.eventId, entry.code, options), readEvent(config, entry.eventId, options)]);
  return { mine, event };
}

export type CancelOutcome =
  | { ok: true; signup: Mine }
  | { ok: false; kind: "started" | "no-match" | "offline" | "refused"; message: string };

export const CANCEL_MESSAGES = {
  started: "The event has started, so this sign-up can't be cancelled here. Ask the host.",
  "no-match": "This sign-up isn't on the list any more. Ask the host.",
  offline: "Couldn't reach Runout. Nothing was cancelled. Check your connection and try again.",
} as const;

/**
 * Takes the code holder's sign-up off the list; the next person waiting moves up. Asking twice
 * changes nothing (the server answers the same), so a retry after no answer is safe.
 */
export async function cancelMine(config: Config, eventId: string, code: string, options: Options = {}): Promise<CancelOutcome> {
  if (!wellFormed(eventId, code)) return { ok: false, kind: "no-match", message: CANCEL_MESSAGES["no-match"] };
  const reply = await rpc(config, "cancel_signup", { p_event_id: eventId, p_code: code }, options);
  if (reply.kind === "error") return { ok: false, kind: "offline", message: CANCEL_MESSAGES.offline };
  if (reply.kind === "refused") {
    if (/has started/i.test(reply.message)) return { ok: false, kind: "started", message: CANCEL_MESSAGES.started };
    if (/does not work/i.test(reply.message)) return { ok: false, kind: "no-match", message: CANCEL_MESSAGES["no-match"] };
    const words = reply.message.trim();
    return { ok: false, kind: "refused", message: words ? words.charAt(0).toUpperCase() + words.slice(1) : CANCEL_MESSAGES.offline };
  }
  const signup = readMineReply(reply.data);
  return signup ? { ok: true, signup } : { ok: false, kind: "no-match", message: CANCEL_MESSAGES["no-match"] };
}
