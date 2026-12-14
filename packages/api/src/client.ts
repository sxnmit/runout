// A typed client for the /api/v1 routes, for the web app now and the mobile
// app and MCP server later. Browser-safe: it imports only the contract.

import {
  SAVE_ID_HEADER,
  type ApiReply,
  type EventRevReply,
  type LoadEventReply,
  type SaveEventReply,
  type SignupBody,
  type SignupReply,
  type SignupSummary,
} from "./contract.ts";

/**
 * How a save through the server ended.
 * - saved: stored as `rev`.
 * - stale: another device saved first; pull the newer copy.
 * - use-legacy: the route is not available here (404, 405, 501, or 503 use-legacy). Only these
 *   definite answers send the client to the old function: anything unclear may have saved.
 * - refused: the server will not take this copy as it is (400, 401, 403, 413, 415, 422). The copy stays
 *   on the device; `message` is for the director. A 422 (save-id-reused) clears with the next change,
 *   which gets a new save id.
 * - error: no clear answer (offline, timeout, 503 unavailable, 5xx). Try again later.
 */
export type ServerSave =
  | { status: "saved"; rev: number }
  | { status: "stale"; rev: number | null }
  | { status: "use-legacy" }
  | { status: "refused"; code: string; message: string }
  | { status: "error" };

export type SaveRequest = { id: string; key: string; event: { id: string }; baseRev: number; saveId: string };

const LEGACY_STATUSES = new Set([404, 405, 501]);

/** PUT /api/v1/events/:id on `origin` ("" for the page's own). Never throws. */
export async function saveEventOnServer(request: SaveRequest, opts: { origin?: string; timeoutMs?: number; fetch?: typeof fetch } = {}): Promise<ServerSave> {
  const send = opts.fetch ?? fetch;
  let response: Response;
  try {
    response = await send(`${opts.origin ?? ""}/api/v1/events/${encodeURIComponent(request.id)}`, {
      method: "PUT",
      headers: { "content-type": "application/json", authorization: `Bearer ${request.key}`, [SAVE_ID_HEADER]: request.saveId },
      body: JSON.stringify({ event: request.event, baseRev: request.baseRev }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 8000),
      cache: "no-store",
    });
  } catch {
    return { status: "error" };
  }
  if (LEGACY_STATUSES.has(response.status)) return { status: "use-legacy" };
  let reply: ApiReply<SaveEventReply> | null = null;
  try {
    reply = (await response.json()) as ApiReply<SaveEventReply>;
  } catch {
    reply = null;
  }
  if (response.ok && reply && "data" in reply && Number.isInteger(reply.data?.rev)) return { status: "saved", rev: reply.data.rev };
  const error = reply && "error" in reply ? reply.error : null;
  if (response.status === 503 && error?.code === "use-legacy") return { status: "use-legacy" };
  if (response.status === 409) return { status: "stale", rev: Number.isInteger(error?.rev) ? (error?.rev as number) : null };
  if ([400, 401, 403, 413, 415, 422].includes(response.status) && error) return { status: "refused", code: error.code, message: error.message };
  return { status: "error" };
}

/**
 * How a load through the server ended.
 * - loaded: the director's copy (null when the server holds none a director can work from) and its revision.
 * - refused: no usable key, a wrong key or an unknown event (400, 401, 403). The old functions would refuse it too.
 * - use-legacy: the route is not available here (404, 405, 501, or 503 use-legacy).
 * - error: no clear answer (offline, timeout, 503 unavailable, 5xx, an answer it cannot read).
 *
 * A load changes nothing, so unlike a save the caller may try the old path
 * after "error" as well as after "use-legacy".
 */
export type ServerLoad =
  | { status: "loaded"; event: Record<string, unknown> | null; rev: number }
  | { status: "refused"; code: string; message: string }
  | { status: "use-legacy" }
  | { status: "error" };

/** How a revision read through the server ended. `rev` is null for an event never saved. */
export type ServerRev = { status: "rev"; rev: number | null } | { status: "use-legacy" } | { status: "error" };

type Options = { origin?: string; timeoutMs?: number; fetch?: typeof fetch };

const isRev = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** Sends a GET and reads the reply. Null when nothing came back. */
async function getJson<T>(path: string, init: RequestInit, opts: Options): Promise<{ response: Response; reply: ApiReply<T> | null } | null> {
  const send = opts.fetch ?? fetch;
  let response: Response;
  try {
    response = await send(`${opts.origin ?? ""}${path}`, { ...init, method: "GET", signal: AbortSignal.timeout(opts.timeoutMs ?? 8000) });
  } catch {
    return null;
  }
  try {
    return { response, reply: (await response.json()) as ApiReply<T> };
  } catch {
    return { response, reply: null };
  }
}

const isUseLegacy = (response: Response, reply: ApiReply<unknown> | null) =>
  LEGACY_STATUSES.has(response.status) || (response.status === 503 && reply !== null && "error" in reply && reply.error?.code === "use-legacy");

/** GET /api/v1/events/:id with the director key in the Authorization header. Never throws. */
export async function loadEventFromServer(request: { id: string; key: string }, opts: Options = {}): Promise<ServerLoad> {
  const got = await getJson<LoadEventReply>(`/api/v1/events/${encodeURIComponent(request.id)}`, {
    headers: { authorization: `Bearer ${request.key}` },
    cache: "no-store",
  }, opts);
  if (!got) return { status: "error" };
  const { response, reply } = got;
  if (isUseLegacy(response, reply)) return { status: "use-legacy" };
  if (response.ok && reply && "data" in reply && reply.data && isRev(reply.data.rev) && (reply.data.event === null || isObject(reply.data.event))) {
    return { status: "loaded", event: reply.data.event, rev: reply.data.rev };
  }
  const error = reply && "error" in reply ? reply.error : null;
  if ([400, 401, 403].includes(response.status) && error) return { status: "refused", code: error.code, message: error.message };
  return { status: "error" };
}

/**
 * GET /api/v1/events/:id/rev. No key: the number is public, and the answer
 * may come from Vercel's edge, up to 2 seconds old. The browser's own cache
 * is left to the answer's Cache-Control (max-age=0, so it always asks again);
 * "no-store" here would add request headers that could make the edge skip
 * its copy. Never throws.
 */
export async function revFromServer(id: string, opts: Options = {}): Promise<ServerRev> {
  const got = await getJson<EventRevReply>(`/api/v1/events/${encodeURIComponent(id)}/rev`, {}, opts);
  if (!got) return { status: "error" };
  const { response, reply } = got;
  if (isUseLegacy(response, reply)) return { status: "use-legacy" };
  if (response.ok && reply && "data" in reply && reply.data && (reply.data.rev === null || isRev(reply.data.rev))) return { status: "rev", rev: reply.data.rev };
  return { status: "error" };
}

/**
 * How a read of the public sign-up summary through the server ended.
 * - summary: what signup_info would answer (null when the event takes no sign-ups).
 * - use-legacy: the route is not available here (404, 405, 501, or 503 use-legacy).
 * - error: no clear answer (offline, timeout, 503 unavailable, 5xx, a refusal, an answer it cannot read).
 *
 * A read changes nothing, so the caller may ask signup_info after "error" as well as after "use-legacy".
 */
export type ServerSignupSummary = { status: "summary"; summary: SignupSummary | null } | { status: "use-legacy" } | { status: "error" };

const isStrings = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === "string");

/** The summary's shape, checked field by field before the page shows it. */
const isSummary = (x: unknown): x is SignupSummary =>
  isObject(x) &&
  typeof x.open === "boolean" &&
  (x.cap === null || Number.isInteger(x.cap)) &&
  typeof x.started === "boolean" &&
  isStrings(x.confirmed) &&
  Number.isInteger(x.waitlisted);

/** GET /api/v1/events/:id/signup. No key. Never throws. */
export async function signupSummaryFromServer(id: string, opts: Options = {}): Promise<ServerSignupSummary> {
  const got = await getJson<SignupSummary | null>(`/api/v1/events/${encodeURIComponent(id)}/signup`, { cache: "no-store" }, opts);
  if (!got) return { status: "error" };
  const { response, reply } = got;
  if (isUseLegacy(response, reply)) return { status: "use-legacy" };
  if (response.ok && reply && "data" in reply && (reply.data === null || isSummary(reply.data))) return { status: "summary", summary: reply.data };
  return { status: "error" };
}

/**
 * How a sign-up through the server ended.
 * - signed-up: the server's answer (confirmed, waitlisted or listed).
 * - refused: the server will not sign this up (400, 413, 415, 422, or 429 too many sign-ups). Nobody
 *   was signed up; `message` is for the player.
 * - use-legacy: the route is not available here (404, 405, 501, or 503 use-legacy). Only these definite
 *   answers send the page to register_player.
 * - error: no clear answer (offline, timeout, 503 unavailable, 5xx). The sign-up may have gone through,
 *   so the old path is not tried: a second try answers "listed" if it did.
 */
export type ServerSignup =
  | { status: "signed-up"; reply: SignupReply }
  | { status: "refused"; code: string; message: string }
  | { status: "use-legacy" }
  | { status: "error" };

const SIGNUP_STATUSES = new Set(["confirmed", "waitlisted", "listed"]);

/** POST /api/v1/events/:id/signups. No key: anyone with the link may sign up. Never throws. */
export async function signUpOnServer(request: { id: string; player: SignupBody }, opts: Options = {}): Promise<ServerSignup> {
  const send = opts.fetch ?? fetch;
  let response: Response;
  try {
    response = await send(`${opts.origin ?? ""}/api/v1/events/${encodeURIComponent(request.id)}/signups`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request.player),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 8000),
      cache: "no-store",
    });
  } catch {
    return { status: "error" };
  }
  if (LEGACY_STATUSES.has(response.status)) return { status: "use-legacy" };
  let reply: ApiReply<SignupReply> | null = null;
  try {
    reply = (await response.json()) as ApiReply<SignupReply>;
  } catch {
    reply = null;
  }
  if (response.ok && reply && "data" in reply && SIGNUP_STATUSES.has(reply.data?.status)) return { status: "signed-up", reply: { status: reply.data.status } };
  const error = reply && "error" in reply ? reply.error : null;
  if (response.status === 503 && error?.code === "use-legacy") return { status: "use-legacy" };
  if ([400, 413, 415, 422, 429].includes(response.status) && error && typeof error.message === "string") return { status: "refused", code: error.code, message: error.message };
  return { status: "error" };
}
