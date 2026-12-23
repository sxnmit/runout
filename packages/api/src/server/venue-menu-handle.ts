// The HTTP entry point for the menu and order routes (POS3: the venue's menu,
// and the lines on a tab; the list is in ../venue-menu-contract.ts), mounted
// by the venue app and the events app next to handleVenueFloor. Framework-free,
// in the same step order as venue-floor-handle.ts: route, server path on,
// sign-in (401, unsigned counted by address), the floor's per-user count
// (429, floor:<user>), body (400/413/415), the caller's role at the venue (404
// for no role, 403 for staff changing the menu), then the rows (404 with
// fields) and the rules (409). Answers carry no-store. The request log holds
// the method, the route pattern, the status, the time, the request id and the
// venue id; never a token, a user id, an item name or a body.

import { randomUUID } from "node:crypto";
import { StoreUnavailable } from "@runout/db/server";
import { ERROR_STATUS, Uuid, type ApiError, type ErrorCode } from "../contract.ts";
import { AddLineBody, AddMenuItemBody, ChangeLineBody, ChangeMenuItemBody, VoidLineBody } from "../venue-menu-contract.ts";
import { codeOf, isJson, issues, readLimited, refuse, Refused, reply, type Failure } from "./http.ts";
import { callerOf, check, floorLimits, overLimit, unsignedStaffLimits, userOf } from "./limits.ts";
import { AuthUnavailable, bearerToken, verifyStaffToken } from "./staff-token.ts";
import type { VenueDeps, VenueErrorReport, VenueRequestLog } from "./venue-handle.ts";
import { addMenuItem, addTabLine, changeMenuItem, changeTabLine, readMenu, removeTabLine, type MenuOutcome } from "./venue-menu.ts";

/** The same dependencies as the venue and floor routes: store, limits, sign-in keys, clock, log, report. */
export type VenueMenuDeps = VenueDeps;
/** One line per request: method, route pattern, status, time, request id and venue id; never a token, a user id or a body. */
export type VenueMenuRequestLog = VenueRequestLog;
export type VenueMenuErrorReport = VenueErrorReport;

type MenuRouteName =
  | "GET /api/v1/venues/:venueId/menu"
  | "POST /api/v1/venues/:venueId/menu"
  | "PATCH /api/v1/venues/:venueId/menu/:itemId"
  | "POST /api/v1/venues/:venueId/tabs/:tabId/lines"
  | "PATCH /api/v1/venues/:venueId/tabs/:tabId/lines/:lineId"
  | "DELETE /api/v1/venues/:venueId/tabs/:tabId/lines/:lineId";

const MENU_PATH = /^\/api\/v1\/venues\/([^/]+)\/(?:(menu)(?:\/([^/]+))?|tabs\/([^/]+)\/(lines)(?:\/([^/]+))?)$/;

/**
 * True for an address the menu and order routes serve (/menu, /menu/:itemId,
 * /tabs/:tabId/lines, /tabs/:tabId/lines/:lineId under /api/v1/venues/:venueId),
 * so the apps' catch-alls can send it here. isVenueFloorPath claims none of them.
 */
export const isVenueMenuPath = (path: string): boolean => MENU_PATH.test(path.replace(/\/+$/, ""));

type Matched = { name: MenuRouteName; itemId?: string; tabId?: string; lineId?: string };

/** The route for a method and path, with the raw ids from the path (not yet checked). */
function route(method: string, path: string): { venueId: string | undefined; found: Matched | null } {
  const m = MENU_PATH.exec(path);
  if (!m) return { venueId: undefined, found: null };
  const [, venueId, menu, itemId, tabId, , lineId] = m;
  const at = (found: Matched) => ({ venueId, found });
  const none = { venueId, found: null };
  if (menu) {
    if (itemId === undefined) {
      if (method === "GET") return at({ name: "GET /api/v1/venues/:venueId/menu" });
      if (method === "POST") return at({ name: "POST /api/v1/venues/:venueId/menu" });
      return none;
    }
    return method === "PATCH" ? at({ name: "PATCH /api/v1/venues/:venueId/menu/:itemId", itemId }) : none;
  }
  if (lineId === undefined) return method === "POST" ? at({ name: "POST /api/v1/venues/:venueId/tabs/:tabId/lines", tabId }) : none;
  if (method === "PATCH") return at({ name: "PATCH /api/v1/venues/:venueId/tabs/:tabId/lines/:lineId", tabId, lineId });
  return method === "DELETE" ? at({ name: "DELETE /api/v1/venues/:venueId/tabs/:tabId/lines/:lineId", tabId, lineId }) : none;
}

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  "not-signed-in": "Sign in again to do this.",
  "not-found": "There is no such address in the Runout API.",
  "too-large": "That request is too big. Nothing was changed.",
  "unsupported-media-type": "A change has to be sent as JSON. Nothing was changed.",
  "use-legacy": "The server cannot run the menu here yet.",
  unavailable: "Could not reach the database. Nothing was changed. Try again in a moment.",
  internal: "Something went wrong on the server. Nothing was changed.",
};

/** The most any menu route reads, in bytes of request body. A full menu item is well under 500. */
const MAX_MENU_BYTES = 2_048;

type Schema<T> = { safeParse(x: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } };

/** A small JSON body parsed with `schema`, or a 400 saying what shape it needs. */
async function body<T>(request: Request, schema: Schema<T>, shape: string): Promise<T> {
  if (!isJson(request.headers.get("content-type"))) refuse({ code: "unsupported-media-type" });
  const text = await readLimited(request, MAX_MENU_BYTES);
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

/** The reply of an outcome, or the refusal it carries. Null: this store has no menu part (use-legacy). */
function settle<T>(outcome: MenuOutcome<T> | null): T {
  if (outcome === null) return refuse({ code: "use-legacy" });
  if (outcome.ok) return outcome.reply;
  return refuse({ code: outcome.code, message: outcome.message, fields: outcome.field ? [{ path: outcome.field, message: outcome.message }] : [] });
}

export async function handleVenueMenu(request: Request, deps: VenueMenuDeps): Promise<Response> {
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

    // Every signed-in request counts, refused or not, in the floor's own counter: the same counter
    // phone reads the floor and puts drinks on tabs, so both share one per-user count.
    const counted = floorLimits(userOf(userId, limits.secret), now);
    const over = overLimit(counted, (await store.limit(check(now, counted, []))).counts, now);
    if (over) refuse({ code: "rate-limited", message: over.message, retryAfter: over.retryAfter });

    const at = { store, venueId, userId, now };
    switch (found.name) {
      case "GET /api/v1/venues/:venueId/menu":
        data = settle(await readMenu(at));
        break;
      case "POST /api/v1/venues/:venueId/menu": {
        const b = await body(
          request,
          AddMenuItemBody,
          "A menu item needs a name and a price in whole cents, and may have a category, shown or hidden, a stock count and an order, nothing else.",
        );
        data = settle(await addMenuItem({ ...at, body: b }));
        break;
      }
      case "PATCH /api/v1/venues/:venueId/menu/:itemId": {
        const b = await body(request, ChangeMenuItemBody, "A menu change names at least one of its name, price, category, shown or hidden, stock count and order, nothing else.");
        data = settle(await changeMenuItem({ ...at, itemId: idOf(found.itemId), body: b }));
        break;
      }
      case "POST /api/v1/venues/:venueId/tabs/:tabId/lines": {
        const b = await body(request, AddLineBody, "A line needs a menu item, and may have a quantity from 1 to 99, nothing else.");
        data = settle(await addTabLine({ ...at, tabId: idOf(found.tabId), body: b }));
        break;
      }
      case "PATCH /api/v1/venues/:venueId/tabs/:tabId/lines/:lineId": {
        const b = await body(request, ChangeLineBody, "A line change names its new quantity, from 1 to 99, nothing else. To take a line off, void it.");
        data = settle(await changeTabLine({ ...at, tabId: idOf(found.tabId), lineId: idOf(found.lineId), body: b }));
        break;
      }
      case "DELETE /api/v1/venues/:venueId/tabs/:tabId/lines/:lineId": {
        // A void needs a reason (decisions.md, Dec 23 POS3), sent as JSON like every change.
        const b = await body(request, VoidLineBody, "A void needs a reason, nothing else.");
        data = settle(await removeTabLine({ ...at, tabId: idOf(found.tabId), lineId: idOf(found.lineId), body: b }));
        break;
      }
    }
    status = 200;
  } catch (e) {
    let failure: Failure;
    if (e instanceof Refused) failure = e.failure;
    else {
      // A deadlock (40P01) can only be with an old-path change made at the same moment (the
      // routes all lock in the contract's order); Postgres rolled this transaction back, so trying again is safe.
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
