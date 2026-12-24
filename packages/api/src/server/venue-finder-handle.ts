// The HTTP entry point for the venue finder routes (/api/v1/finder and
// /api/v1/venue-profiles; venue-finder-contract.ts lists them). Framework-free,
// like account-handle.ts, whose steps it follows in the same order:
//   1. the route (404 for no such address);
//   2. the server path is on (use-legacy without the database or the limits'
//      secret; the signed-in routes also need the sign-in keys);
//   3. public reads: a sign-in is optional (it only shows the owner a hidden
//      venue and the Edit button) and the caller's address is counted (429).
//      Everything else needs a verified Supabase token (401), and a request
//      without one is counted by address (then 429);
//   4. a signed-in caller's request is counted per user (429);
//   5. the body's shape (400, 413, 415);
//   6. the use case (venue-finder.ts): the domain's rules, then the database.
// Answers carry no-store. The request log holds the method, the route
// pattern, the status, the time and the request id; never a token, a user
// id, a location or a body. A finder search by location sends the browser's
// coordinates in the query string, so the log keeps the pattern only.

import { randomUUID } from "node:crypto";
import { StoreUnavailable, type Store } from "@runout/db/server";
import { DeleteVenueBody, HiddenBody, VenueAccountBody, VenueEventBody, VenueProfileBody } from "../venue-finder-contract.ts";
import { ERROR_STATUS, Uuid, type ApiError, type ErrorCode } from "../contract.ts";
import { codeOf, isJson, issues, readLimited, refuse, Refused, reply, type Failure } from "./http.ts";
import { callerOf, check, overLimit, staffLimits, unsignedStaffLimits, userOf, windowAt, type Limit, type LimitsConfig } from "./limits.ts";
import { AuthUnavailable, bearerToken, verifyStaffToken, type StaffAuthConfig } from "./staff-token.ts";
import {
  addVenueEvent,
  createVenue,
  deleteVenue,
  deleteVenueEvent,
  findVenues,
  linkVenueAccount,
  myVenues,
  setVenueHidden,
  updateVenue,
  venueDetail,
  type VenueOutcome,
} from "./venue-finder.ts";

export type VenueFinderRequestLog = { method: string; route: string; status: number; ms: number; requestId: string };
export type VenueFinderErrorReport = { requestId: string; route: string; kind: "unavailable" | "internal"; code: string };

export type VenueFinderDeps = {
  /** Null without RUNOUT_DATABASE_URL: every route answers use-legacy. */
  store: Store | null;
  /** Null without RUNOUT_LIMITS_SECRET: every route answers use-legacy. */
  limits: LimitsConfig | null;
  /** Null without RUNOUT_SUPABASE_URL: signed-in routes answer use-legacy; public reads still work, for nobody signed in. */
  auth: StaffAuthConfig | null;
  now?: () => number;
  log?: (line: VenueFinderRequestLog) => void;
  report?: (error: VenueFinderErrorReport) => void;
  requestId?: () => string;
};

export type VenueFinderRouteName =
  | "GET /api/v1/finder"
  | "GET /api/v1/venue-profiles/mine"
  | "GET /api/v1/venue-profiles/:id"
  | "POST /api/v1/venue-profiles"
  | "PUT /api/v1/venue-profiles/:id"
  | "PUT /api/v1/venue-profiles/:id/hidden"
  | "PUT /api/v1/venue-profiles/:id/account"
  | "DELETE /api/v1/venue-profiles/:id"
  | "POST /api/v1/venue-profiles/:id/events"
  | "DELETE /api/v1/venue-profiles/:id/events/:eventId";

type Matched = { name: VenueFinderRouteName; a?: string; b?: string; open: boolean };

const PROFILE_PATH = /^\/api\/v1\/venue-profiles(?:\/([^/]+)(?:\/(hidden|account|events)(?:\/([^/]+))?)?)?$/;

/** Whether a path belongs to these routes (the app's catch-all sends those here). */
export const isVenueFinderPath = (path: string): boolean => /^\/api\/v1\/(finder|venue-profiles)(\/|$)/.test(path.replace(/\/+$/, ""));

function route(method: string, path: string): Matched | null {
  if (path === "/api/v1/finder") return method === "GET" ? { name: "GET /api/v1/finder", open: true } : null;
  const m = PROFILE_PATH.exec(path);
  if (!m) return null;
  const [, id, kind, item] = m;
  if (id === undefined) return method === "POST" ? { name: "POST /api/v1/venue-profiles", open: false } : null;
  if (id === "mine") return kind === undefined && method === "GET" ? { name: "GET /api/v1/venue-profiles/mine", open: false } : null;
  if (kind === undefined) {
    if (method === "GET") return { name: "GET /api/v1/venue-profiles/:id", a: id, open: true };
    if (method === "PUT") return { name: "PUT /api/v1/venue-profiles/:id", a: id, open: false };
    if (method === "DELETE") return { name: "DELETE /api/v1/venue-profiles/:id", a: id, open: false };
    return null;
  }
  if (kind === "hidden") return item === undefined && method === "PUT" ? { name: "PUT /api/v1/venue-profiles/:id/hidden", a: id, open: false } : null;
  if (kind === "account") return item === undefined && method === "PUT" ? { name: "PUT /api/v1/venue-profiles/:id/account", a: id, open: false } : null;
  if (item === undefined) return method === "POST" ? { name: "POST /api/v1/venue-profiles/:id/events", a: id, open: false } : null;
  return method === "DELETE" ? { name: "DELETE /api/v1/venue-profiles/:id/events/:eventId", a: id, b: item, open: false } : null;
}

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  "not-signed-in": "Sign in again to do this.",
  "not-found": "There is no such address in the Runout API.",
  "too-large": "That request is too big. Nothing was changed.",
  "unsupported-media-type": "A change has to be sent as JSON. Nothing was changed.",
  "use-legacy": "The venue finder isn't switched on here yet.",
  unavailable: "Could not reach the database. Nothing was changed. Try again in a moment.",
  internal: "Something went wrong on the server. Nothing was changed.",
};

/** The most any venue route reads, in bytes of request body (a full profile with 8 photo addresses fits well inside). */
const MAX_VENUE_BYTES = 16_384;
/** Public reads per caller address per minute: a person browsing never comes near it; a scraper does. */
export const PUBLIC_READS_PER_MINUTE = 120;

const publicLimits = (caller: string, now: number): Limit[] => [
  {
    bucket: `finder:${caller}`,
    ...windowAt(now, 60_000),
    max: PUBLIC_READS_PER_MINUTE,
    message: (wait) => `Too many venue searches from this connection. Try again ${wait}.`,
  },
];

type Schema<T> = { safeParse(x: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } };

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

const idOf = (raw: string | undefined) => {
  const parsed = Uuid.safeParse(raw);
  return parsed.success ? parsed.data.toLowerCase() : null;
};

function settle<T>(outcome: VenueOutcome<T>): T {
  if (outcome.ok) return outcome.reply;
  return refuse({ code: outcome.code, message: outcome.message, fields: outcome.field ? [{ path: outcome.field, message: outcome.message }] : [] });
}

export async function handleVenueFinder(request: Request, deps: VenueFinderDeps): Promise<Response> {
  const started = Date.now();
  const requestId = deps.requestId?.() ?? `req_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const found = route(request.method, path);
  const routeName = found?.name ?? `${request.method} unknown`;

  let status: number;
  let data: unknown;
  let retryAfter: number | undefined;
  try {
    if (!found) refuse({ code: "not-found" });
    if (!deps.store?.venues || !deps.limits) refuse({ code: "use-legacy" });
    if (!found.open && !deps.auth) refuse({ code: "use-legacy" });
    const { limits } = deps;
    const store = deps.store;
    const venues = store.venues!;
    const accounts = store.accounts;
    const now = (deps.now ?? Date.now)();

    const token = bearerToken(request.headers.get("authorization"));
    const caller = token && deps.auth ? await verifyStaffToken(deps.auth, token, now) : null;
    if (found.open) {
      const counted = publicLimits(callerOf(request.headers, limits.secret), now);
      const over = overLimit(counted, (await store.limit(check(now, counted, []))).counts, now);
      if (over) refuse({ code: "rate-limited", message: over.message, retryAfter: over.retryAfter });
    } else if (!caller) {
      const unsigned = unsignedStaffLimits(callerOf(request.headers, limits.secret), now);
      const tooMany = overLimit(unsigned, (await store.limit(check(now, unsigned, []))).counts, now);
      if (tooMany) refuse({ code: "rate-limited", message: tooMany.message, retryAfter: tooMany.retryAfter });
      refuse({ code: "not-signed-in" });
    } else {
      const counted = staffLimits(userOf(caller.userId, limits.secret), now);
      const over = overLimit(counted, (await store.limit(check(now, counted, []))).counts, now);
      if (over) refuse({ code: "rate-limited", message: over.message, retryAfter: over.retryAfter });
    }
    const userId = caller?.userId ?? null;

    switch (found.name) {
      case "GET /api/v1/finder": {
        const q = (name: string) => url.searchParams.get(name);
        data = settle(await findVenues(venues, { city: q("city"), latitude: q("latitude"), longitude: q("longitude"), radiusKm: q("radiusKm") }, now));
        break;
      }
      case "GET /api/v1/venue-profiles/:id":
        data = settle(await venueDetail(venues, accounts, { venueId: idOf(found.a), userId, now }));
        break;
      case "GET /api/v1/venue-profiles/mine":
        data = settle(await myVenues(venues, accounts, userId!));
        break;
      case "POST /api/v1/venue-profiles": {
        const parsed = await body(request, VenueProfileBody, "A venue profile has name, address, city, location, hours, tables, photos and contact fields, nothing else.");
        data = settle(await createVenue(venues, accounts, { userId: userId!, body: parsed }));
        break;
      }
      case "PUT /api/v1/venue-profiles/:id": {
        const parsed = await body(request, VenueProfileBody, "A venue profile has name, address, city, location, hours, tables, photos and contact fields, nothing else.");
        data = settle(await updateVenue(venues, accounts, { userId: userId!, venueId: idOf(found.a), body: parsed, now }));
        break;
      }
      case "PUT /api/v1/venue-profiles/:id/hidden": {
        const { hidden } = await body(request, HiddenBody, "Hiding a venue is { hidden: true } or { hidden: false }.");
        data = settle(await setVenueHidden(venues, accounts, { userId: userId!, venueId: idOf(found.a), hidden, now }));
        break;
      }
      case "PUT /api/v1/venue-profiles/:id/account": {
        const { venueAccountId } = await body(request, VenueAccountBody, "Linking a venue account is { venueAccountId: <its id> }, or { venueAccountId: null } to unlink.");
        data = settle(await linkVenueAccount(venues, accounts, { userId: userId!, venueId: idOf(found.a), venueAccountId, now }));
        break;
      }
      case "DELETE /api/v1/venue-profiles/:id": {
        const { confirm } = await body(request, DeleteVenueBody, "Deleting a venue needs { confirm: <the venue's name> }.");
        data = settle(await deleteVenue(venues, accounts, { userId: userId!, venueId: idOf(found.a), confirm, now }));
        break;
      }
      case "POST /api/v1/venue-profiles/:id/events": {
        const parsed = await body(request, VenueEventBody, "An event has a title, a start, and optionally an end, a Runout event code and a note.");
        data = settle(await addVenueEvent(venues, accounts, { userId: userId!, venueId: idOf(found.a), body: parsed, now }));
        break;
      }
      case "DELETE /api/v1/venue-profiles/:id/events/:eventId":
        data = settle(await deleteVenueEvent(venues, accounts, { userId: userId!, venueId: idOf(found.a), eventId: idOf(found.b), now }));
        break;
    }
    status = 200;
  } catch (e) {
    let failure: Failure;
    if (e instanceof Refused) failure = e.failure;
    else {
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
    deps.log?.({ method: request.method, route: routeName, status, ms: Date.now() - started, requestId });
    return reply(status, { error }, requestId, "no-store", retryAfter);
  }
  deps.log?.({ method: request.method, route: routeName, status, ms: Date.now() - started, requestId });
  return reply(status, { data }, requestId);
}
