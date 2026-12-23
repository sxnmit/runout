// The HTTP entry point for the floor routes (POS1: tables, rates, table time
// and tabs; the list is in ../venue-floor-contract.ts), mounted by the venue
// app next to handleVenue. Framework-free, in the same step order as
// venue-handle.ts: route, server path on, sign-in (401, unsigned counted by
// address), per-user floor count (429), body (400/413/415), the caller's role at
// the venue (404 for no role, 403 for staff on tables and rates), then the
// rows (404 with fields) and 0006's rules (409). Answers carry no-store: a
// floor shows money owed. The request log holds the method, the route
// pattern, the status, the time, the request id and the venue id; never a
// token, a user id, a name or a body.

import { randomUUID } from "node:crypto";
import { StoreUnavailable } from "@runout/db/server";
import { ERROR_STATUS, Uuid, type ApiError, type ErrorCode } from "../contract.ts";
import { AddRateBody, AddTableBody, ChangeRateBody, ChangeTableBody, MoveTableTimeBody, StartTableTimeBody, TabBody } from "../venue-floor-contract.ts";
import { codeOf, isJson, issues, readLimited, refuse, Refused, reply, type Failure } from "./http.ts";
import { callerOf, check, floorLimits, overLimit, unsignedStaffLimits, userOf } from "./limits.ts";
import { AuthUnavailable, bearerToken, verifyStaffToken } from "./staff-token.ts";
import type { VenueDeps, VenueErrorReport, VenueRequestLog } from "./venue-handle.ts";
import {
  addRate,
  addTable,
  changeRate,
  changeTable,
  endTableTime,
  moveTableTime,
  openTab,
  readFloor,
  readTab,
  renameTab,
  startTableTime,
  type FloorOutcome,
} from "./venue-floor.ts";

/** The same dependencies as the venue routes: store, limits, sign-in keys, clock, log, report. */
export type VenueFloorDeps = VenueDeps;
/** One line per request: method, route pattern, status, time, request id and venue id; never a token, a user id or a body. */
export type VenueFloorRequestLog = VenueRequestLog;
export type VenueFloorErrorReport = VenueErrorReport;

type FloorRouteName =
  | "GET /api/v1/venues/:venueId/floor"
  | "POST /api/v1/venues/:venueId/tables"
  | "PATCH /api/v1/venues/:venueId/tables/:tableId"
  | "POST /api/v1/venues/:venueId/rates"
  | "PATCH /api/v1/venues/:venueId/rates/:rateId"
  | "POST /api/v1/venues/:venueId/table-time"
  | "POST /api/v1/venues/:venueId/table-time/:tableTimeId/end"
  | "POST /api/v1/venues/:venueId/table-time/:tableTimeId/move"
  | "POST /api/v1/venues/:venueId/tabs"
  | "PATCH /api/v1/venues/:venueId/tabs/:tabId"
  | "GET /api/v1/venues/:venueId/tabs/:tabId";

const FLOOR_PATH = /^\/api\/v1\/venues\/([^/]+)\/(?:(floor)|(tables|rates|tabs)(?:\/([^/]+))?|(table-time)(?:\/([^/]+)\/(end|move))?)$/;

/** True for an address the floor routes serve, so the venue app's catch-all can send it here instead of handleVenue. */
export const isVenueFloorPath = (path: string): boolean => FLOOR_PATH.test(path.replace(/\/+$/, ""));

type Matched = { name: FloorRouteName; itemId?: string };

/** The route for a method and path, with the raw ids from the path (not yet checked). */
function route(method: string, path: string): { venueId: string | undefined; found: Matched | null } {
  const m = FLOOR_PATH.exec(path);
  if (!m) return { venueId: undefined, found: null };
  const [, venueId, floor, kind, itemId, tableTime, tableTimeId, action] = m;
  const at = (name: FloorRouteName, item?: string) => ({ venueId, found: { name, itemId: item } });
  const none = { venueId, found: null };
  if (floor) return method === "GET" ? at("GET /api/v1/venues/:venueId/floor") : none;
  if (tableTime) {
    if (tableTimeId === undefined) return method === "POST" ? at("POST /api/v1/venues/:venueId/table-time") : none;
    if (method !== "POST") return none;
    return at(action === "end" ? "POST /api/v1/venues/:venueId/table-time/:tableTimeId/end" : "POST /api/v1/venues/:venueId/table-time/:tableTimeId/move", tableTimeId);
  }
  if (itemId === undefined) {
    if (method !== "POST") return none;
    return at(kind === "tables" ? "POST /api/v1/venues/:venueId/tables" : kind === "rates" ? "POST /api/v1/venues/:venueId/rates" : "POST /api/v1/venues/:venueId/tabs");
  }
  if (kind === "tabs" && method === "GET") return at("GET /api/v1/venues/:venueId/tabs/:tabId", itemId);
  if (method !== "PATCH") return none;
  return at(
    kind === "tables" ? "PATCH /api/v1/venues/:venueId/tables/:tableId" : kind === "rates" ? "PATCH /api/v1/venues/:venueId/rates/:rateId" : "PATCH /api/v1/venues/:venueId/tabs/:tabId",
    itemId,
  );
}

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  "not-signed-in": "Sign in again to do this.",
  "not-found": "There is no such address in the Runout API.",
  "too-large": "That request is too big. Nothing was changed.",
  "unsupported-media-type": "A change has to be sent as JSON. Nothing was changed.",
  "use-legacy": "The server cannot run the floor here yet.",
  unavailable: "Could not reach the database. Nothing was changed. Try again in a moment.",
  internal: "Something went wrong on the server. Nothing was changed.",
};

/** The most any floor route reads, in bytes of request body. A full table or rate is well under 500. */
const MAX_FLOOR_BYTES = 2_048;

type Schema<T> = { safeParse(x: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } };

/** A small JSON body parsed with `schema`, or a 400 saying what shape it needs. */
async function body<T>(request: Request, schema: Schema<T>, shape: string): Promise<T> {
  if (!isJson(request.headers.get("content-type"))) refuse({ code: "unsupported-media-type" });
  const text = await readLimited(request, MAX_FLOOR_BYTES);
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

/** An id from the path, or null when it is not a UUID. Never refused here: the step answers after the caller's rights. */
const idOf = (raw: string | undefined) => {
  const parsed = Uuid.safeParse(raw);
  return parsed.success ? parsed.data.toLowerCase() : null;
};

/** The reply of an outcome, or the refusal it carries. Null: this store has no floor (use-legacy). */
function settle<T>(outcome: FloorOutcome<T> | null): T {
  if (outcome === null) return refuse({ code: "use-legacy" });
  if (outcome.ok) return outcome.reply;
  return refuse({ code: outcome.code, message: outcome.message, fields: outcome.field ? [{ path: outcome.field, message: outcome.message }] : [] });
}

export async function handleVenueFloor(request: Request, deps: VenueFloorDeps): Promise<Response> {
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

    // Every signed-in request counts, refused or not, in its own short transaction (floorLimits:
    // a counter of its own, so a phone reading the floor every few seconds never uses up the staff count).
    const counted = floorLimits(userOf(userId, limits.secret), now);
    const over = overLimit(counted, (await store.limit(check(now, counted, []))).counts, now);
    if (over) refuse({ code: "rate-limited", message: over.message, retryAfter: over.retryAfter });

    const at = { store, venueId, userId, now };
    const item = idOf(found.itemId);
    switch (found.name) {
      case "GET /api/v1/venues/:venueId/floor":
        data = settle(await readFloor(at));
        break;
      case "GET /api/v1/venues/:venueId/tabs/:tabId":
        data = settle(await readTab({ ...at, tabId: item }));
        break;
      case "POST /api/v1/venues/:venueId/tables": {
        const b = await body(request, AddTableBody, "A table needs a number from 1 to 999, and may have a name, a size and a status, nothing else.");
        data = settle(await addTable({ ...at, body: b }));
        break;
      }
      case "PATCH /api/v1/venues/:venueId/tables/:tableId": {
        const b = await body(request, ChangeTableBody, "A table change names at least one of its number, name, size and status, nothing else.");
        data = settle(await changeTable({ ...at, tableId: item, body: b }));
        break;
      }
      case "POST /api/v1/venues/:venueId/rates": {
        const b = await body(request, AddRateBody, "A rate needs a label and an hourly price in whole cents, and may have a peak price, on or off and an order, nothing else.");
        data = settle(await addRate({ ...at, body: b }));
        break;
      }
      case "PATCH /api/v1/venues/:venueId/rates/:rateId": {
        const b = await body(request, ChangeRateBody, "A rate change names at least one of its label, prices, on or off and order, nothing else.");
        data = settle(await changeRate({ ...at, rateId: item, body: b }));
        break;
      }
      case "POST /api/v1/venues/:venueId/table-time": {
        const b = await body(request, StartTableTimeBody, "Table time needs a table and a rate, and may have a name and an open tab, nothing else.");
        data = settle(await startTableTime({ ...at, body: b }));
        break;
      }
      case "POST /api/v1/venues/:venueId/table-time/:tableTimeId/end":
        data = settle(await endTableTime({ ...at, tableTimeId: item }));
        break;
      case "POST /api/v1/venues/:venueId/table-time/:tableTimeId/move": {
        const b = await body(request, MoveTableTimeBody, "A move needs the new table, and may name a rate, nothing else.");
        data = settle(await moveTableTime({ ...at, tableTimeId: item, body: b }));
        break;
      }
      case "POST /api/v1/venues/:venueId/tabs": {
        const { label } = await body(request, TabBody, "A tab needs a name, nothing else.");
        data = settle(await openTab({ ...at, label }));
        break;
      }
      case "PATCH /api/v1/venues/:venueId/tabs/:tabId": {
        const { label } = await body(request, TabBody, "A tab's new name, nothing else.");
        data = settle(await renameTab({ ...at, tabId: item, label }));
        break;
      }
    }
    status = 200;
  } catch (e) {
    let failure: Failure;
    if (e instanceof Refused) failure = e.failure;
    else {
      // A deadlock (40P01) can only be with an old-path change made at the same moment (the
      // routes all lock in 0006's order); Postgres rolled this transaction back, so trying again is safe.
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
