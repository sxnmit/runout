// The HTTP entry point for the venue routes under /api/v1 (logic migration
// slice 5, ADR 0006), mounted by the venue app. Framework-free, like
// handle.ts, which serves the events routes: it takes a web Request and
// answers a web Response.
//
// Every request goes through the same steps, in this order, so a caller
// without a valid sign-in or without rights learns nothing from the shape of
// an id and cannot dodge the request limit:
//   1. the route (404 for no such address);
//   2. the server path is on (use-legacy without the database, the limits'
//      secret or the sign-in keys);
//   3. the caller's Supabase token is verified (401 not-signed-in); a request
//      without a valid one is counted by the caller's address, 30 a minute
//      (then 429), so forged or expired tokens can't be sent without limit;
//   4. the caller's request is counted: 120 a minute per user (429);
//   5. the body's shape (400, 413, 415);
//   6. the caller's role at the venue, from the role-by-action table (403,
//      the same for "not on its staff" and "no such venue", malformed venue
//      ids included);
//   7. the member's or invite's id (404 with `fields`, only after 6).
// Answers carry no-store. The request log holds the method, the route
// pattern, the status, the time, the request id and the venue id; never a
// token, an invite token, a user id or a body.

import { randomUUID } from "node:crypto";
import { parseInviteToken } from "@runout/domain/venue-access";
import { StoreUnavailable, type Store } from "@runout/db/server";
import {
  AcceptInviteBody,
  CreateVenueBody,
  DeleteVenueBody,
  ERROR_STATUS,
  InviteBody,
  PeekInviteBody,
  StaffRoleBody,
  Uuid,
  VenueSettingsBody,
  type ApiError,
  type ErrorCode,
} from "../contract.ts";
import { codeOf, isJson, issues, readLimited, refuse, Refused, reply, type Failure } from "./http.ts";
import { callerOf, check, overLimit, staffLimits, unsignedStaffLimits, userOf, type LimitsConfig } from "./limits.ts";
import { AuthUnavailable, bearerToken, verifyStaffToken, type StaffAuthConfig } from "./staff-token.ts";
import {
  acceptInvite,
  cancelInvite,
  changeMember,
  changeSettings,
  createVenue,
  deleteVenueAccount,
  invite,
  myVenues,
  peekInvite,
  staffList,
  type VenueOutcome,
} from "./venue-access.ts";

/** One line per request: never a token, a user id, an invite id or a body. */
export type VenueRequestLog = { method: string; route: string; status: number; ms: number; requestId: string; venueId: string | null };

/** A failure that is not a refusal: a fixed kind and the error's code only. */
export type VenueErrorReport = { requestId: string; route: string; kind: "unavailable" | "internal"; code: string };

export type VenueDeps = {
  /** Null when the server has no database here (RUNOUT_DATABASE_URL unset): every route answers use-legacy. */
  store: Store | null;
  /** Null without RUNOUT_LIMITS_SECRET: every route answers use-legacy. */
  limits: LimitsConfig | null;
  /** Null without RUNOUT_SUPABASE_URL (staffAuthFromEnv): every route answers use-legacy, never "let everyone in". */
  auth: StaffAuthConfig | null;
  /** The clock, in milliseconds since the epoch. Tests pass their own. */
  now?: () => number;
  log?: (line: VenueRequestLog) => void;
  report?: (error: VenueErrorReport) => void;
  requestId?: () => string;
};

type VenueRouteName =
  | "GET /api/v1/venues"
  | "GET /api/v1/venues/:venueId/staff"
  | "POST /api/v1/invites/peek"
  | "POST /api/v1/venues"
  | "PATCH /api/v1/venues/:venueId"
  | "DELETE /api/v1/venues/:venueId"
  | "POST /api/v1/venues/:venueId/invites"
  | "DELETE /api/v1/venues/:venueId/invites/:inviteId"
  | "POST /api/v1/invites/accept"
  | "PATCH /api/v1/venues/:venueId/staff/:userId"
  | "DELETE /api/v1/venues/:venueId/staff/:userId";

const VENUE_PATH = /^\/api\/v1\/venues(?:\/([^/]+)(?:\/(invites|staff)(?:\/([^/]+))?)?)?$/;
const ACCEPT_PATH = /^\/api\/v1\/invites\/accept$/;
const PEEK_PATH = /^\/api\/v1\/invites\/peek$/;

/** True for an address the venue routes serve, so an app that mounts other routes too can send these here. */
export const isVenuePath = (path: string) => {
  const p = path.replace(/\/+$/, "");
  return VENUE_PATH.test(p) || ACCEPT_PATH.test(p) || PEEK_PATH.test(p);
};

type Matched = { name: VenueRouteName; venueId?: string; itemId?: string };

/** The route for a method and path, with the raw ids from the path (not yet checked). */
function route(method: string, path: string): Matched | null {
  if (ACCEPT_PATH.test(path)) return method === "POST" ? { name: "POST /api/v1/invites/accept" } : null;
  if (PEEK_PATH.test(path)) return method === "POST" ? { name: "POST /api/v1/invites/peek" } : null;
  const m = VENUE_PATH.exec(path);
  if (!m) return null;
  const [, venueId, kind, itemId] = m;
  if (venueId === undefined) return method === "POST" ? { name: "POST /api/v1/venues" } : method === "GET" ? { name: "GET /api/v1/venues" } : null;
  if (kind === undefined) {
    if (method === "PATCH") return { name: "PATCH /api/v1/venues/:venueId", venueId };
    if (method === "DELETE") return { name: "DELETE /api/v1/venues/:venueId", venueId };
    return null;
  }
  if (kind === "invites" && itemId === undefined) return method === "POST" ? { name: "POST /api/v1/venues/:venueId/invites", venueId } : null;
  if (kind === "invites") return method === "DELETE" ? { name: "DELETE /api/v1/venues/:venueId/invites/:inviteId", venueId, itemId } : null;
  if (kind === "staff" && itemId === undefined) return method === "GET" ? { name: "GET /api/v1/venues/:venueId/staff", venueId } : null;
  if (kind === "staff" && itemId !== undefined) {
    if (method === "PATCH") return { name: "PATCH /api/v1/venues/:venueId/staff/:userId", venueId, itemId };
    if (method === "DELETE") return { name: "DELETE /api/v1/venues/:venueId/staff/:userId", venueId, itemId };
  }
  return null;
}

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  "not-signed-in": "Sign in again to do this.",
  "not-found": "There is no such address in the Runout API.",
  "too-large": "That request is too big. Nothing was changed.",
  "unsupported-media-type": "A change has to be sent as JSON. Nothing was changed.",
  "use-legacy": "The server cannot change venues here yet.",
  unavailable: "Could not reach the database. Nothing was changed. Try again in a moment.",
  internal: "Something went wrong on the server. Nothing was changed.",
};

/** The most any venue route reads, in bytes of request body. A full settings change is well under 500. */
const MAX_VENUE_BYTES = 2_048;

type Schema<T> = { safeParse(x: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } };

/** A small JSON body parsed with `schema`, or a 400 saying what shape it needs. */
async function body<T>(request: Request, schema: Schema<T>, shape: string): Promise<T> {
  if (!isJson(request.headers.get("content-type"))) refuse({ code: "unsupported-media-type" });
  const text = await readLimited(request, MAX_VENUE_BYTES);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    refuse({ code: "invalid", message: "The request is not valid JSON. Nothing was changed.", fields: [{ path: "", message: "not JSON" }] });
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) refuse({ code: "invalid", message: shape, fields: issues(parsed.error) });
  return parsed.data;
}

/** An id from the path, or null when it is not a UUID. Never refused here: the use case answers after the caller's rights. */
const idOf = (raw: string | undefined) => {
  const parsed = Uuid.safeParse(raw);
  return parsed.success ? parsed.data.toLowerCase() : null;
};

/** The reply of an outcome, or the refusal it carries. Null: this database has no 0102 reads yet (use-legacy). */
function settle<T>(outcome: VenueOutcome<T> | null): T {
  if (outcome === null) return refuse({ code: "use-legacy" });
  if (outcome.ok) return outcome.reply;
  return refuse({ code: outcome.code, message: outcome.message, fields: outcome.field ? [{ path: outcome.field, message: outcome.message }] : [] });
}

export async function handleVenue(request: Request, deps: VenueDeps): Promise<Response> {
  const started = Date.now();
  const requestId = deps.requestId?.() ?? `req_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  const found = route(request.method, path);
  const routeName = found?.name ?? `${request.method} unknown`;
  const venueId = idOf(found?.venueId);

  let status: number;
  let data: unknown;
  let retryAfter: number | undefined;
  try {
    if (!found) refuse({ code: "not-found" });
    if (!deps.store || !deps.limits || !deps.auth) refuse({ code: "use-legacy" });
    const { store, limits, auth } = deps;
    const now = (deps.now ?? Date.now)();

    // 3. Who is calling. Nothing else is read before this passes.
    const token = bearerToken(request.headers.get("authorization"));
    const caller = token ? await verifyStaffToken(auth, token, now) : null;
    if (!caller) {
      // Counted by address (hashed), in its own short transaction: nothing else is read.
      const unsigned = unsignedStaffLimits(callerOf(request.headers, limits.secret), now);
      const tooMany = overLimit(unsigned, (await store.limit(check(now, unsigned, []))).counts, now);
      if (tooMany) refuse({ code: "rate-limited", message: tooMany.message, retryAfter: tooMany.retryAfter });
      refuse({ code: "not-signed-in" });
    }
    const { userId } = caller;

    // 4. Every signed-in request counts, refused or not, in its own short transaction.
    const counted = staffLimits(userOf(userId, limits.secret), now);
    const over = overLimit(counted, (await store.limit(check(now, counted, []))).counts, now);
    if (over) refuse({ code: "rate-limited", message: over.message, retryAfter: over.retryAfter });

    switch (found.name) {
      case "GET /api/v1/venues":
        data = settle(await myVenues(store, { userId }));
        break;
      case "GET /api/v1/venues/:venueId/staff":
        data = settle(await staffList(store, { venueId, userId, now }));
        break;
      case "POST /api/v1/invites/peek": {
        const { token: link } = await body(request, PeekInviteBody, "Reading an invite needs the invite's token, nothing else.");
        data = settle(await peekInvite(store, { userId, token: parseInviteToken(link), now }));
        break;
      }
      case "POST /api/v1/venues": {
        const { name, timezone } = await body(request, CreateVenueBody, "A new venue needs a name and a time zone, nothing else.");
        data = settle(await createVenue(store, { userId, name, timezone }));
        break;
      }
      case "PATCH /api/v1/venues/:venueId": {
        const patch = await body(request, VenueSettingsBody, "A settings change names at least one of the venue's settings, nothing else.");
        data = settle(await changeSettings(store, { venueId, userId, patch }));
        break;
      }
      case "DELETE /api/v1/venues/:venueId": {
        const { confirm } = await body(request, DeleteVenueBody, 'Deleting a venue account needs { "confirm": "<the venue\'s name>" }.');
        data = settle(await deleteVenueAccount(store, { venueId, userId, confirm }));
        break;
      }
      case "POST /api/v1/venues/:venueId/invites": {
        const { role, email } = await body(request, InviteBody, "An invite is for an owner, a manager or staff, and may name an email address.");
        data = settle(await invite(store, { venueId, userId, role, now, email }));
        break;
      }
      case "DELETE /api/v1/venues/:venueId/invites/:inviteId":
        data = settle(await cancelInvite(store, { venueId, userId, inviteId: idOf(found.itemId) }));
        break;
      case "POST /api/v1/invites/accept": {
        const { token: link } = await body(request, AcceptInviteBody, "Accepting an invite needs the invite's token, nothing else.");
        data = settle(await acceptInvite(store, { userId, token: parseInviteToken(link), now }));
        break;
      }
      case "PATCH /api/v1/venues/:venueId/staff/:userId": {
        const { role } = await body(request, StaffRoleBody, "A role is owner, manager or staff.");
        data = settle(await changeMember(store, { venueId, userId, memberId: idOf(found.itemId), role }));
        break;
      }
      case "DELETE /api/v1/venues/:venueId/staff/:userId":
        data = settle(await changeMember(store, { venueId, userId, memberId: idOf(found.itemId), role: null }));
        break;
    }
    status = 200;
  } catch (e) {
    let failure: Failure;
    if (e instanceof Refused) failure = e.failure;
    else {
      // A deadlock (40P01) can only be with an old-path change made at the same moment (the
      // routes all lock in one order); Postgres rolled this transaction back, so trying again is safe.
      const unavailable = e instanceof StoreUnavailable || e instanceof AuthUnavailable || codeOf(e) === "40P01";
      failure = { code: unavailable ? "unavailable" : "internal" };
      deps.report?.({ requestId, route: routeName, kind: unavailable ? "unavailable" : "internal", code: codeOf(e) });
    }
    status = ERROR_STATUS[failure.code];
    retryAfter = failure.retryAfter;
    const error: ApiError = {
      code: failure.code,
      message: failure.message ?? MESSAGES[failure.code] ?? "That was refused.",
      requestId,
      fields: failure.fields ?? [],
    };
    deps.log?.({ method: request.method, route: routeName, status, ms: Date.now() - started, requestId, venueId });
    return reply(status, { error }, requestId, "no-store", retryAfter);
  }
  deps.log?.({ method: request.method, route: routeName, status, ms: Date.now() - started, requestId, venueId });
  return reply(status, { data }, requestId);
}
