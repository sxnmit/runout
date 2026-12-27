// GET /api/v1/events/upcoming (upcoming-contract.ts): upcoming events across listed pool halls.
// Framework-free, like venue-finder-handle.ts, whose steps it follows:
//   1. the route (404 for any other method);
//   2. the server path is on (use-legacy without the database or the limits' secret);
//   3. the caller's address is counted, with the finder's numbers (429);
//   4. the query (400): the finder's own check for where to look, then the dates and game;
//   5. reads: the finder's search (at most 50 halls), the posted events of the halls that
//      have any (one statement), the Runout events put at the halls linked to a venue account
//      (one statement, only when a hall is linked), and the sign-up summaries of the Runout
//      events listed (one round trip). Each hall's list is built as its own page builds it
//      (@runout/domain/venue-finder hallEvents). At most four round trips, whatever the number
//      of halls.
// A 200 is cached briefly at the edge (UPCOMING_CACHE_CONTROL); errors are no-store. Any
// Authorization header is ignored. The request log holds the method, the route pattern, the
// status, the time and the request id; never the query, which can hold a location.

import { randomUUID } from "node:crypto";
import { StoreUnavailable, type SignupSummaryRow, type Store, type VenueEventRow, type VenueFoundRow } from "@runout/db/server";
import { checkFinderQuery, eventSpan, hallEvents, hallZone, MAX_RESULTS, runoutFromDay, type RunoutAtHall } from "@runout/domain/venue-finder";
import { isGameType } from "@runout/domain/rating";
import { spotsLeft } from "@runout/domain/signup";
import { ERROR_STATUS, type ApiError } from "../contract.ts";
import {
  DEFAULT_UPCOMING_DAYS,
  MAX_UPCOMING,
  MAX_UPCOMING_DAYS,
  UPCOMING_CACHE_CONTROL,
  type UpcomingEvent,
  type UpcomingReply,
  type UpcomingRunout,
} from "../upcoming-contract.ts";
import { codeOf, refuse, Refused, reply, type Failure } from "./http.ts";
import { callerOf, check, overLimit, windowAt, type Limit, type LimitsConfig } from "./limits.ts";
import { summaryOf } from "./signup.ts";
import { PUBLIC_READS_PER_MINUTE } from "./venue-finder-handle.ts";

export type UpcomingRequestLog = { method: string; route: string; status: number; ms: number; requestId: string };
export type UpcomingErrorReport = { requestId: string; route: string; kind: "unavailable" | "internal"; code: string };

export type UpcomingDeps = {
  /** Null without RUNOUT_DATABASE_URL: the route answers use-legacy. */
  store: Store | null;
  /** Null without RUNOUT_LIMITS_SECRET: the route answers use-legacy. */
  limits: LimitsConfig | null;
  now?: () => number;
  log?: (line: UpcomingRequestLog) => void;
  report?: (error: UpcomingErrorReport) => void;
  requestId?: () => string;
};

export const UPCOMING_PATH = "/api/v1/events/upcoming";
const ROUTE = "GET /api/v1/events/upcoming";

/** Whether a path is this route. The app's catch-all asks before the events routes, which would read "upcoming" as an event id. */
export const isUpcomingPath = (path: string): boolean => path.replace(/\/+$/, "") === UPCOMING_PATH;

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2}))?$/;

const MESSAGES: Partial<Record<Failure["code"], string>> = {
  "not-found": "There is no such address in the Runout API.",
  "use-legacy": "Upcoming events aren't switched on here yet.",
  unavailable: "Could not reach the database. Try again in a moment.",
  internal: "Something went wrong on the server.",
};

const limitsFor = (caller: string, now: number): Limit[] => [
  {
    bucket: `upcoming:${caller}`,
    ...windowAt(now, 60_000),
    max: PUBLIC_READS_PER_MINUTE,
    message: (wait) => `Too many event searches from this connection. Try again ${wait}.`,
  },
];

/** An ISO date or date-time as a time, or null when the value is empty. Refuses anything else. */
function instant(raw: string | null, field: "from" | "to"): number | null {
  if (raw === null || raw.trim() === "") return null;
  const value = raw.trim();
  const at = ISO.test(value) ? Date.parse(value) : NaN;
  if (!Number.isFinite(at)) {
    const message = `${field === "from" ? "From" : "To"} must be a date like 2027-01-08 or a date and time with its zone.`;
    refuse({ code: "invalid", message, fields: [{ path: field, message }] });
  }
  return at;
}

export type UpcomingQuery = { from: number; to: number; game: string | null };

/** The dates and game of a query, checked at `now`. Throws a refusal (400) with the field. */
export function checkUpcomingDates(q: { from: string | null; to: string | null; game: string | null }, now: number): UpcomingQuery {
  const askedFrom = instant(q.from, "from");
  const from = Math.max(now, askedFrom ?? now);
  const to = instant(q.to, "to") ?? from + DEFAULT_UPCOMING_DAYS * DAY_MS;
  if (to < from) {
    const message = "To has to be after From, and From can't be in the past.";
    refuse({ code: "invalid", message, fields: [{ path: "to", message }] });
  }
  if (to - from > MAX_UPCOMING_DAYS * DAY_MS) {
    const message = `Ask for at most ${MAX_UPCOMING_DAYS} days at a time.`;
    refuse({ code: "invalid", message, fields: [{ path: "to", message }] });
  }
  const rawGame = q.game?.trim() ?? "";
  if (rawGame !== "" && !isGameType(rawGame)) {
    const message = "That isn't a game Runout knows.";
    refuse({ code: "invalid", message, fields: [{ path: "game", message }] });
  }
  return { from, to, game: rawGame === "" ? null : rawGame };
}

/**
 * Whether a hall's event overlaps [from, to]: a posted event with no end runs
 * DEFAULT_EVENT_HOURS, a day-only Runout event to the end of its day in the hall's zone, and
 * a live one (still running at `now`) at least until now.
 */
export function inWindow(
  e: Pick<VenueEventRow, "startsAt" | "endsAt"> & { day?: string | null; live?: boolean },
  from: number,
  to: number,
  timezone = "UTC",
  now?: number,
): boolean {
  const { start, end } = eventSpan(e, timezone, now);
  return end >= from && start <= to;
}

function runoutOf(row: SignupSummaryRow | null): UpcomingRunout | null {
  if (!row) return null;
  const { confirmed, ...rest } = summaryOf(row);
  return { ...rest, confirmed: confirmed.length, spotsLeft: spotsLeft(rest.cap, confirmed.length) };
}

async function summaries(store: Store, ids: string[]): Promise<Map<string, SignupSummaryRow | null>> {
  const rows = store.readSignupSummaries ? await store.readSignupSummaries(ids) : await Promise.all(ids.map((id) => store.readSignupSummary(id)));
  return new Map(ids.map((id, i) => [id, rows[i] ?? null]));
}

/** The use case, after the route and the limits: halls, their events, then the Runout summaries. */
export async function upcomingEvents(store: Store, params: URLSearchParams, now: number): Promise<UpcomingReply> {
  const venues = store.venues;
  if (!venues) refuse({ code: "use-legacy" });
  const where = checkFinderQuery({ city: params.get("city"), latitude: params.get("latitude"), longitude: params.get("longitude"), radiusKm: params.get("radiusKm") });
  if (!where.ok) refuse({ code: "invalid", message: where.message, fields: where.field ? [{ path: where.field, message: where.message }] : [] });
  const { from, to, game } = checkUpcomingDates({ from: params.get("from"), to: params.get("to"), game: params.get("game") }, now);

  const at = new Date(now);
  const q = where.value;
  const halls: VenueFoundRow[] =
    q.mode === "near" ? await venues.findNear(q.latitude, q.longitude, q.radiusKm, at, MAX_RESULTS) : await venues.findInCity(q.cityKey, at, MAX_RESULTS);
  const listed = halls.filter((h) => !h.hidden);
  const withEvents = listed.filter((h) => h.upcomingEvents > 0);
  const byHall = await venues.upcomingEvents(
    withEvents.map((h) => h.id),
    at,
  );
  const accounts = [...new Set(listed.map((h) => h.venueId).filter((id): id is string => id !== null))];
  const runoutBy: Map<string, RunoutAtHall[]> = accounts.length > 0 ? await venues.runoutAt(accounts, runoutFromDay(now)) : new Map();

  const rows: Omit<UpcomingEvent, "runout">[] = [];
  for (const h of listed) {
    const posted = h.upcomingEvents > 0 ? byHall.get(h.id) : [];
    // No entry: the hall was hidden or deleted between the two reads.
    if (!posted) continue;
    const runout = h.venueId ? (runoutBy.get(h.venueId) ?? []) : [];
    if (posted.length === 0 && runout.length === 0) continue;
    // A stored zone that isn't one reads as the default, here and on the screens that format
    // the row's times with it, so one bad hall can't break the whole list.
    const zone = hallZone(h.timezone);
    const hall = { id: h.id, name: h.name, addressLine: h.addressLine, city: h.city, region: h.region, timezone: zone, distanceKm: h.distanceKm };
    for (const e of hallEvents(posted, runout, zone, now).events) {
      if (inWindow(e, from, to, zone, now)) {
        rows.push({ id: e.id, title: e.title, startsAt: e.startsAt, endsAt: e.endsAt, note: e.note, eventId: e.eventId, hall, kind: e.kind, day: e.day });
      }
    }
  }
  rows.sort(
    (a, b) =>
      Date.parse(a.startsAt) - Date.parse(b.startsAt) ||
      a.hall.name.toLowerCase().localeCompare(b.hall.name.toLowerCase()) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const kept = rows.slice(0, MAX_UPCOMING);
  const ids = [...new Set(kept.map((r) => r.eventId).filter((id): id is string => id !== null))];
  const found = await summaries(store, ids);
  return {
    mode: q.mode,
    city: q.mode === "city" ? q.city : null,
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    game,
    gameApplied: false,
    halls: halls.length,
    events: kept.map((r) => ({ ...r, runout: r.eventId ? runoutOf(found.get(r.eventId) ?? null) : null })),
    truncated: rows.length > kept.length,
  };
}

export async function handleUpcoming(request: Request, deps: UpcomingDeps): Promise<Response> {
  const started = Date.now();
  const requestId = deps.requestId?.() ?? `req_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const url = new URL(request.url);
  const found = request.method === "GET" && isUpcomingPath(url.pathname);
  const route = found ? ROUTE : `${request.method} unknown`;
  let status = 200;
  let data: unknown;
  try {
    if (!found) refuse({ code: "not-found" });
    if (!deps.store?.venues || !deps.limits) refuse({ code: "use-legacy" });
    const { store, limits } = deps;
    const now = (deps.now ?? Date.now)();
    const counted = limitsFor(callerOf(request.headers, limits.secret), now);
    const over = overLimit(counted, (await store.limit(check(now, counted, []))).counts, now);
    if (over) refuse({ code: "rate-limited", message: over.message, retryAfter: over.retryAfter });
    data = await upcomingEvents(store, url.searchParams, now);
  } catch (e) {
    let failure: Failure;
    if (e instanceof Refused) failure = e.failure;
    else {
      const unavailable = e instanceof StoreUnavailable || codeOf(e) === "40P01";
      failure = { code: unavailable ? "unavailable" : "internal" };
      deps.report?.({ requestId, route, kind: unavailable ? "unavailable" : "internal", code: codeOf(e) });
    }
    status = ERROR_STATUS[failure.code];
    const error: ApiError = { code: failure.code, message: failure.message ?? MESSAGES[failure.code] ?? "That was refused.", requestId, fields: failure.fields ?? [] };
    deps.log?.({ method: request.method, route, status, ms: Date.now() - started, requestId });
    return reply(status, { error }, requestId, "no-store", failure.retryAfter);
  }
  deps.log?.({ method: request.method, route, status, ms: Date.now() - started, requestId });
  return reply(status, { data }, requestId, UPCOMING_CACHE_CONTROL);
}
