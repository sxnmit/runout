// A typed client for the /api/v1 routes, for the web app now and the mobile
// app and MCP server later. Browser-safe: it imports only the contract and the domain's types and rules.

import { isSignupCode, type Registration, type RegistrationStatus } from "@runout/domain/signup";
import {
  SAVE_ID_HEADER,
  type ApiReply,
  type EventRevReply,
  type LoadEventReply,
  type SaveEventReply,
  type SignupAdminReply,
  type SignupDetailsReply,
  type ClaimCodeReply,
  type ClaimUndoReply,
  type TeamRequestDetailsBody,
  type TeamRequestDetailsReply,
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
  /** 410: the event was deleted. Nothing was saved; the copy should not be sent again. */
  | { status: "deleted" }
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
  if (response.status === 410 && error?.code === "deleted") return { status: "deleted" };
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
 * - signed-up: the server's answer (confirmed, waitlisted or listed), with the sign-up's private code for a
 *   new place on the list when the server gave a well-formed one. The code is the player's secret.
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

/** Only the fields a sign-up's answer may have: the status, a code only for a new place on the list, and for "listed" whether sign-ups here get private links. */
function signupReplyOf(data: SignupReply): SignupReply {
  if (data.status === "listed") return (data as { privateLinks?: unknown }).privateLinks === true ? { status: "listed", privateLinks: true } : { status: "listed" };
  const code = (data as { code?: unknown }).code;
  return isSignupCode(code) ? { status: data.status, code } : { status: data.status };
}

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
  if (response.ok && reply && "data" in reply && SIGNUP_STATUSES.has(reply.data?.status)) return { status: "signed-up", reply: signupReplyOf(reply.data) };
  const error = reply && "error" in reply ? reply.error : null;
  if (response.status === 503 && error?.code === "use-legacy") return { status: "use-legacy" };
  if ([400, 413, 415, 422, 429].includes(response.status) && error && typeof error.message === "string") return { status: "refused", code: error.code, message: error.message };
  return { status: "error" };
}

// ---------------------------------------------------------------------------
// The director's side of sign-ups (slice 4). Every call carries the director
// key and is never cached.
// ---------------------------------------------------------------------------

/**
 * How a read of the director's sign-up list through the server ended.
 * - list: what load_registrations would answer, contact details included.
 * - refused: no usable key, a wrong key or an unknown event, or too many wrong keys (400, 401, 403, 429).
 *   The old function would refuse the key too; `message` is for the director.
 * - use-legacy: the route is not available here (404, 405, 501, or 503 use-legacy).
 * - error: no clear answer (offline, timeout, 503 unavailable, 5xx, an answer it cannot read).
 *
 * A read changes nothing, so the caller may ask load_registrations after "error" as well as after "use-legacy".
 */
export type ServerSignupList =
  | { status: "list"; list: SignupAdminReply }
  | { status: "refused"; code: string; message: string }
  | { status: "use-legacy" }
  | { status: "error" };

/**
 * How a director's change to sign-ups (the settings, or one sign-up's status) through the server ended.
 * - changed: done; `value` is the server's answer (the public summary for settings, null for a status).
 * - refused: nothing was changed (400, 401, 403, 413, 415, 422, 429, or 404 naming the sign-up when it
 *   is not one of this event's); `message` is for the director.
 * - use-legacy: the route is not available here (404, 405, 501, or 503 use-legacy). Only these definite
 *   answers send the app to the old function.
 * - error: no clear answer (offline, timeout, 503 unavailable, 5xx). The change may have gone through, so
 *   the old path is not tried; reading the list again shows where things stand.
 */
export type ServerSignupChange<T> =
  | { status: "changed"; value: T }
  | { status: "refused"; code: string; message: string }
  | { status: "use-legacy" }
  | { status: "error" };

const STATUSES = new Set<unknown>(["confirmed", "waitlisted", "withdrawn"]);
const isText = (x: unknown) => typeof x === "string";
const isTextOrNull = (x: unknown) => x === null || typeof x === "string";
const isWholeOrNull = (x: unknown) => x === null || Number.isInteger(x);

/** One sign-up in the director's list, checked field by field before the app shows it. */
const isRegistration = (x: unknown): x is Registration =>
  isObject(x) &&
  isText(x.id) &&
  isText(x.playerId) &&
  isText(x.name) &&
  isText(x.phone) &&
  isTextOrNull(x.email) &&
  isTextOrNull(x.fargoId) &&
  isWholeOrNull(x.fargoRating) &&
  isWholeOrNull(x.skill) &&
  STATUSES.has(x.status) &&
  Number.isFinite(x.at) &&
  (x.cancelledAt == null || Number.isFinite(x.cancelledAt));

const isSignupList = (x: unknown): x is SignupAdminReply =>
  isObject(x) && typeof x.open === "boolean" && isWholeOrNull(x.cap) && Array.isArray(x.registrations) && x.registrations.every(isRegistration);

/** GET /api/v1/events/:id/signups with the director key. Never throws. */
export async function signupsFromServer(request: { id: string; key: string }, opts: Options = {}): Promise<ServerSignupList> {
  const got = await getJson<SignupAdminReply>(`/api/v1/events/${encodeURIComponent(request.id)}/signups`, {
    headers: { authorization: `Bearer ${request.key}` },
    cache: "no-store",
  }, opts);
  if (!got) return { status: "error" };
  const { response, reply } = got;
  if (isUseLegacy(response, reply)) return { status: "use-legacy" };
  if (response.ok && reply && "data" in reply && isSignupList(reply.data)) return { status: "list", list: reply.data };
  const error = reply && "error" in reply ? reply.error : null;
  if ([400, 401, 403, 429].includes(response.status) && error && typeof error.message === "string") return { status: "refused", code: error.code, message: error.message };
  return { status: "error" };
}

/** Sends a director's change as JSON and sorts the answer. `valid` checks the data of a 200. */
async function change<T>(
  method: "PUT" | "PATCH" | "POST" | "DELETE",
  path: string,
  key: string,
  body: unknown,
  valid: (x: unknown) => x is T,
  opts: Options,
): Promise<ServerSignupChange<T>> {
  const send = opts.fetch ?? fetch;
  let response: Response;
  try {
    response = await send(`${opts.origin ?? ""}${path}`, {
      method,
      headers: body === undefined ? { authorization: `Bearer ${key}` } : { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 8000),
      cache: "no-store",
    });
  } catch {
    return { status: "error" };
  }
  let reply: ApiReply<T> | null = null;
  try {
    reply = (await response.json()) as ApiReply<T>;
  } catch {
    reply = null;
  }
  const error = reply && "error" in reply ? reply.error : null;
  // A 404 that names the sign-up (or team request) is this route's own answer (no such one here), not a missing route.
  if (
    response.status === 404 &&
    error?.code === "not-found" &&
    Array.isArray(error.fields) &&
    error.fields.some((f) => f?.path === "registrationId" || f?.path === "requestId" || f?.path === "entryId")
  ) {
    return { status: "refused", code: error.code, message: error.message };
  }
  if (isUseLegacy(response, reply)) return { status: "use-legacy" };
  if (response.ok && reply && "data" in reply && valid(reply.data)) return { status: "changed", value: reply.data };
  if ([400, 401, 403, 413, 415, 422, 429].includes(response.status) && error && typeof error.message === "string") return { status: "refused", code: error.code, message: error.message };
  return { status: "error" };
}

/** PUT /api/v1/events/:id/signup-settings with the director key: opens or closes sign-ups and sets the cap. Never throws. */
export function signupSettingsOnServer(request: { id: string; key: string; open: boolean; cap: number | null }, opts: Options = {}): Promise<ServerSignupChange<SignupSummary>> {
  return change("PUT", `/api/v1/events/${encodeURIComponent(request.id)}/signup-settings`, request.key, { open: request.open, cap: request.cap }, isSummary, opts);
}

const isNull = (x: unknown): x is null => x === null;

/** PATCH /api/v1/events/:id/signups/:registrationId with the director key: confirm, waitlist or remove one sign-up. Never throws. */
export function registrationStatusOnServer(
  request: { id: string; key: string; registrationId: string; status: RegistrationStatus },
  opts: Options = {},
): Promise<ServerSignupChange<null>> {
  const path = `/api/v1/events/${encodeURIComponent(request.id)}/signups/${encodeURIComponent(request.registrationId)}`;
  return change("PATCH", path, request.key, { status: request.status }, isNull, opts);
}

const DETAIL_FIELDS = new Set(["name", "phone", "email"]);
const isDetailsReply = (x: unknown): x is SignupDetailsReply =>
  isObject(x) && Array.isArray(x.fields) && x.fields.every((f) => typeof f === "string" && DETAIL_FIELDS.has(f));

/**
 * PUT /api/v1/events/:id/signups/:registrationId/details with the director
 * key: corrects one sign-up's name, phone and email. The details go only in
 * the body. Never throws.
 */
export async function signupDetailsOnServer(
  request: { id: string; key: string; registrationId: string; name: string; phone: string; email: string },
  opts: Options = {},
): Promise<ServerSignupChange<SignupDetailsReply>> {
  const path = `/api/v1/events/${encodeURIComponent(request.id)}/signups/${encodeURIComponent(request.registrationId)}/details`;
  const answer = await change("PUT", path, request.key, { name: request.name, phone: request.phone, email: request.email }, isDetailsReply, opts);
  // Only the fields are kept: anything else a server sends is dropped.
  return answer.status === "changed" ? { status: "changed", value: { fields: answer.value.fields } } : answer;
}

const isClaimCodeReply = (x: unknown): x is ClaimCodeReply =>
  isObject(x) && typeof x.code === "string" && typeof x.name === "string" && typeof x.expiresAt === "string" && !Number.isNaN(Date.parse(x.expiresAt));
const isClaimUndoReply = (x: unknown): x is ClaimUndoReply => isObject(x) && x.removed === true;

/**
 * POST /api/v1/events/:id/players/:entryId/claim-code with the director key:
 * a one-time code that hands one typed-in walk-in's results to the player who
 * types it on their account (decision 0046). Never throws. Only the code, the
 * name and when it stops are kept from the answer.
 */
export async function claimCodeOnServer(request: { id: string; key: string; entryId: string }, opts: Options = {}): Promise<ServerSignupChange<ClaimCodeReply>> {
  const path = `/api/v1/events/${encodeURIComponent(request.id)}/players/${encodeURIComponent(request.entryId)}/claim-code`;
  const answer = await change("POST", path, request.key, undefined, isClaimCodeReply, opts);
  return answer.status === "changed" ? { status: "changed", value: { code: answer.value.code, name: answer.value.name, expiresAt: answer.value.expiresAt } } : answer;
}

/** DELETE /api/v1/events/:id/players/:entryId/account with the director key: removes any account link from one walk-in. Never throws. */
export function claimUndoOnServer(request: { id: string; key: string; entryId: string }, opts: Options = {}): Promise<ServerSignupChange<ClaimUndoReply>> {
  const path = `/api/v1/events/${encodeURIComponent(request.id)}/players/${encodeURIComponent(request.entryId)}/account`;
  return change("DELETE", path, request.key, undefined, isClaimUndoReply, opts);
}

const TEAM_DETAIL_FIELDS = new Set(["teamName", "captainName", "phone", "email", "players"]);
const isTeamDetailsReply = (x: unknown): x is TeamRequestDetailsReply =>
  isObject(x) && Array.isArray(x.fields) && x.fields.every((f) => typeof f === "string" && TEAM_DETAIL_FIELDS.has(f));

/**
 * PUT /api/v1/events/:id/team-requests/:requestId/details with the director
 * key: corrects one team request's team name, captain's contact and players'
 * names. The details go only in the body. Never throws.
 */
export function teamRequestDetailsOnServer(
  request: { id: string; key: string; requestId: string; team: TeamRequestDetailsBody },
  opts: Options = {},
): Promise<ServerSignupChange<TeamRequestDetailsReply>> {
  const path = `/api/v1/events/${encodeURIComponent(request.id)}/team-requests/${encodeURIComponent(request.requestId)}/details`;
  const { teamName, captainName, captainPhone, email, players } = request.team;
  const body = { teamName, captainName, captainPhone, email, players: players.map((p) => ({ name: p.name, sl: p.sl })) };
  return change("PUT", path, request.key, body, isTeamDetailsReply, opts);
}
