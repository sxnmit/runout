// The HTTP entry point for the cash checkout and receipt routes (POS4: take
// cash for a tab and close it, read a receipt; the list is in
// ../venue-pos-contract.ts), mounted by the venue app and the events app next
// to handleVenueMenu. Framework-free, in the same step order as
// venue-menu-handle.ts: route, server path on, sign-in (401, unsigned counted
// by address), the floor's per-user count (429, floor:<user>), body
// (400/413/415), the caller's role at the venue (404 for no role), then the
// rows (404 with fields) and the rules (409). Answers carry no-store. The
// request log holds the method, the route pattern, the status, the time, the
// request id and the venue id; never a token, a user id, a tab or payment id,
// a key, an amount or a body. POS5's card routes are added here later.

import { randomUUID } from "node:crypto";
import { StoreUnavailable } from "@runout/db/server";
import { ERROR_STATUS, Uuid, type ApiError, type ErrorCode } from "../contract.ts";
import { CheckoutBody } from "../venue-pos-contract.ts";
import { codeOf, isJson, issues, readLimited, refuse, Refused, reply, type Failure } from "./http.ts";
import { callerOf, check, floorLimits, overLimit, unsignedStaffLimits, userOf } from "./limits.ts";
import { AuthUnavailable, bearerToken, verifyStaffToken } from "./staff-token.ts";
import type { VenueDeps, VenueErrorReport, VenueRequestLog } from "./venue-handle.ts";
import { checkoutTab, readReceipt, type PosOutcome } from "./venue-pos.ts";

/** The same dependencies as the venue, floor and menu routes: store, limits, sign-in keys, clock, log, report. */
export type VenuePosDeps = VenueDeps;
/** One line per request: method, route pattern, status, time, request id and venue id; never a token, a user id, a key, an amount or a body. */
export type VenuePosRequestLog = VenueRequestLog;
export type VenuePosErrorReport = VenueErrorReport;

type PosRouteName = "POST /api/v1/venues/:venueId/tabs/:tabId/checkout" | "GET /api/v1/venues/:venueId/payments/:paymentId";

const POS_PATH = /^\/api\/v1\/venues\/([^/]+)\/(?:tabs\/([^/]+)\/checkout|payments\/([^/]+))$/;

/**
 * True for an address the checkout and receipt routes serve
 * (/tabs/:tabId/checkout and /payments/:paymentId under
 * /api/v1/venues/:venueId), so the apps' catch-alls can send it here.
 * isVenueFloorPath and isVenueMenuPath claim none of them.
 */
export const isVenuePosPath = (path: string): boolean => POS_PATH.test(path.replace(/\/+$/, ""));

type Matched = { name: PosRouteName; tabId?: string; paymentId?: string };

/** The route for a method and path, with the raw ids from the path (not yet checked). */
function route(method: string, path: string): { venueId: string | undefined; found: Matched | null } {
  const m = POS_PATH.exec(path);
  if (!m) return { venueId: undefined, found: null };
  const [, venueId, tabId, paymentId] = m;
  if (tabId !== undefined) return { venueId, found: method === "POST" ? { name: "POST /api/v1/venues/:venueId/tabs/:tabId/checkout", tabId } : null };
  return { venueId, found: method === "GET" ? { name: "GET /api/v1/venues/:venueId/payments/:paymentId", paymentId } : null };
}

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  "not-signed-in": "Sign in again to do this.",
  "not-found": "There is no such address in the Runout API.",
  "too-large": "That request is too big. Nothing was paid.",
  "unsupported-media-type": "A checkout has to be sent as JSON. Nothing was paid.",
  "use-legacy": "The server cannot take payments here yet.",
  unavailable: "Could not reach the database. Nothing was paid. Try again in a moment with the same checkout.",
  internal: "Something went wrong on the server. Nothing was paid.",
};

/** The most a checkout reads, in bytes of request body. A full one is well under 200. */
const MAX_POS_BYTES = 2_048;

/** The checkout body, or a 400 saying what shape it needs. */
async function checkoutBody(request: Request): Promise<CheckoutBody> {
  if (!isJson(request.headers.get("content-type"))) refuse({ code: "unsupported-media-type" });
  const text = await readLimited(request, MAX_POS_BYTES);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    refuse({ code: "invalid", message: "The request is not valid JSON. Nothing was paid.", fields: [{ path: "", message: "not JSON" }] });
  }
  const parsed = CheckoutBody.safeParse(json);
  if (!parsed.success) {
    refuse({
      code: "invalid",
      message:
        "A cash checkout needs the method (cash), a tip and the total shown in whole cents, the cash handed over (at least the total) and the screen's payment key, nothing else.",
      fields: issues(parsed.error),
    });
  }
  return parsed.data;
}

/** An id from the path, or null when it is not a UUID. Never refused here: the step answers after the caller's rights. */
const idOf = (raw: string | undefined) => {
  const parsed = Uuid.safeParse(raw);
  return parsed.success ? parsed.data.toLowerCase() : null;
};

/** The reply of an outcome, or the refusal it carries. Null: this store has no checkout part (use-legacy). */
function settle<T>(outcome: PosOutcome<T> | null): T {
  if (outcome === null) return refuse({ code: "use-legacy" });
  if (outcome.ok) return outcome.reply;
  return refuse({ code: outcome.code, message: outcome.message, fields: outcome.field ? [{ path: outcome.field, message: outcome.message }] : [] });
}

export async function handleVenuePos(request: Request, deps: VenuePosDeps): Promise<Response> {
  const started = Date.now();
  const requestId = deps.requestId?.() ?? `req_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  const { venueId: rawVenue, found } = route(request.method, path);
  const routeName = found?.name ?? `${request.method} unknown`;
  const venueId = idOf(rawVenue);

  let status: number;
  let data: unknown;
  let retryAfter: number | undefined;
  try {
    if (!found) refuse({ code: "not-found" });
    if (!deps.store || !deps.limits || !deps.auth) refuse({ code: "use-legacy" });
    const { store, limits, auth } = deps;
    const now = (deps.now ?? Date.now)();

    // Who is calling. Nothing else is read before this passes.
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

    // Every signed-in request counts, refused or not, in the floor's own counter: the same phone
    // reads the floor, puts drinks on tabs and takes payment, so all share one per-user count.
    const counted = floorLimits(userOf(userId, limits.secret), now);
    const over = overLimit(counted, (await store.limit(check(now, counted, []))).counts, now);
    if (over) refuse({ code: "rate-limited", message: over.message, retryAfter: over.retryAfter });

    const at = { store, venueId, userId, now };
    switch (found.name) {
      case "POST /api/v1/venues/:venueId/tabs/:tabId/checkout": {
        const body = await checkoutBody(request);
        data = settle(await checkoutTab({ ...at, tabId: idOf(found.tabId), body }));
        break;
      }
      case "GET /api/v1/venues/:venueId/payments/:paymentId":
        data = settle(await readReceipt({ ...at, paymentId: idOf(found.paymentId) }));
        break;
    }
    status = 200;
  } catch (e) {
    let failure: Failure;
    if (e instanceof Refused) failure = e.failure;
    else {
      // A deadlock (40P01) can only be with an old-path change made at the same moment (the
      // routes all lock in the contract's order); Postgres rolled this transaction back, nothing
      // was paid, so the same checkout (same key) can be sent again.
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
