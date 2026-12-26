// A client for GET /api/v1/events/upcoming (upcoming-contract.ts), for the web's /events page.
// Browser-safe: it imports only the contracts. The phone builds the same address in
// apps/mobile/components/finder/data.ts (upcomingPath); tests check the two agree.
//
// Privacy, the same as the phone's:
// - the read never carries a sign-in token or cookies (the route ignores both anyway), so the
//   answer is the same for everyone and the edge may cache it;
// - a location is rounded to two decimals (about 1 km) before it leaves the browser, and only a
//   browser read takes one: the server render (visitorRequest) takes a city, never a location,
//   so a location is never in a page address, a server log or a shared link;
// - the server render asks the route as the visitor: it passes on only the two headers the
//   route counts a caller by (x-real-ip, x-forwarded-for), never cookies, sign-in or anything else.
//
// Every call answers { ok: true, data } or { ok: false, ... } in plain words and never throws.

import type { ApiReply } from "./contract.ts";
import type { UpcomingReply } from "./upcoming-contract.ts";

/** The date windows offered, in days from now: the phone's Events tab's. */
export const UPCOMING_WINDOWS = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 60, label: "60 days" },
] as const;
export type WindowDays = (typeof UPCOMING_WINDOWS)[number]["days"];
/** The window a search opens on, as on the phone. */
export const DEFAULT_WINDOW_DAYS: WindowDays = 30;

/** The distance choices for Near me, as on the phone and the web hall finder. */
export const UPCOMING_RADIUS_KM = [5, 10, 25, 50, 100] as const;
export const DEFAULT_UPCOMING_RADIUS_KM = 25;

/** Where to look: a city, or near a point (always rounded before it is sent). */
export type UpcomingSearch = { kind: "city"; city: string } | { kind: "near"; latitude: number; longitude: number; radiusKm: number };

export type UpcomingCall =
  | { ok: true; data: UpcomingReply }
  /** code: the server's error code, or "offline" (no answer) or "bad-reply". field: the input the message is about. */
  | { ok: false; code: string; message: string; field: string | null; status: number };

export const UPCOMING_ROUTE = "/api/v1/events/upcoming";
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const OFFLINE = "Couldn't reach Runout. Check your connection and try again.";
const OFF = "Upcoming events aren't switched on here yet.";

/** A window's days, from anything a page address holds: one of UPCOMING_WINDOWS, else the default. */
export function windowDays(raw: unknown): WindowDays {
  const n = typeof raw === "string" && /^\d{1,3}$/.test(raw.trim()) ? Number(raw.trim()) : typeof raw === "number" ? raw : NaN;
  return UPCOMING_WINDOWS.find((w) => w.days === n)?.days ?? DEFAULT_WINDOW_DAYS;
}

/** A Near me distance: one of UPCOMING_RADIUS_KM, else the default. */
export function radiusKm(raw: unknown): number {
  const n = Number(raw);
  return (UPCOMING_RADIUS_KM as readonly number[]).includes(n) ? n : DEFAULT_UPCOMING_RADIUS_KM;
}

/** Two decimals, about 1 km: the phone's roundCoordinate. */
export const roundCoordinate = (x: number) => Math.round(x * 100) / 100;

/**
 * The route's query, as the phone builds it: where (a city, or a rounded point and distance)
 * and `to`, the end of the window rounded up to the hour, so the address (and the edge
 * cache's key) stays the same for an hour. No `from` (the route reads now) and no game
 * (events have no game yet, so the filter is hidden, an open decision).
 */
export function upcomingQuery(search: UpcomingSearch, days: number, now: number): string {
  const p = new URLSearchParams();
  if (search.kind === "city") p.set("city", search.city.trim());
  else {
    p.set("latitude", String(roundCoordinate(search.latitude)));
    p.set("longitude", String(roundCoordinate(search.longitude)));
    p.set("radiusKm", String(search.radiusKm));
  }
  p.set("to", new Date(Math.ceil((now + days * DAY_MS) / HOUR_MS) * HOUR_MS).toISOString());
  return p.toString();
}

/** The route's answer as a call result. Never throws. */
export async function readUpcoming(response: Response): Promise<UpcomingCall> {
  let reply: ApiReply<UpcomingReply> | null = null;
  try {
    reply = (await response.json()) as ApiReply<UpcomingReply>;
  } catch {
    reply = null;
  }
  if (reply && "data" in reply && response.ok) return { ok: true, data: reply.data };
  if (reply && "error" in reply && reply.error && typeof reply.error.message === "string") {
    const message = reply.error.code === "use-legacy" ? OFF : reply.error.message;
    return { ok: false, code: reply.error.code, message, field: reply.error.fields?.[0]?.path ?? null, status: response.status };
  }
  return { ok: false, code: "bad-reply", message: "Something went wrong. Try again in a moment.", field: null, status: response.status };
}

export type UpcomingClientOptions = { origin?: string; fetch?: typeof fetch; timeoutMs?: number };

/** The browser's read: no token, no cookies. */
export async function fetchUpcoming(search: UpcomingSearch, days: number, now: number, opts: UpcomingClientOptions = {}, signal?: AbortSignal): Promise<UpcomingCall> {
  const send = opts.fetch ?? fetch;
  // One signal for the caller's cancel and the time limit (AbortSignal.any is too new for some phones).
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), opts.timeoutMs ?? 10_000);
  const cancel = () => stop.abort();
  if (signal?.aborted) stop.abort();
  else signal?.addEventListener("abort", cancel, { once: true });
  let response: Response;
  try {
    response = await send(`${opts.origin ?? ""}${UPCOMING_ROUTE}?${upcomingQuery(search, days, now)}`, { method: "GET", credentials: "omit", signal: stop.signal });
    return await readUpcoming(response);
  } catch {
    return { ok: false, code: "offline", message: OFFLINE, field: null, status: 0 };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

/** The only headers the server render passes on: the ones the route counts a caller by. */
export const VISITOR_HEADERS = ["x-real-ip", "x-forwarded-for"] as const;

/**
 * The request the /events page's server render hands the route, as the visitor, for a city
 * search. Only the caller's address headers go with it, so the visitor is counted against the
 * same limit as their own browser's reads, and nothing else of theirs (cookies, sign-in) is
 * read. A location never goes through here: there is no near search on the server.
 */
export function visitorRequest(city: string, days: number, now: number, incoming: Headers, origin = "http://runout.internal"): Request {
  const headers = new Headers();
  for (const name of VISITOR_HEADERS) {
    const value = incoming.get(name);
    if (value) headers.set(name, value);
  }
  return new Request(`${origin}${UPCOMING_ROUTE}?${upcomingQuery({ kind: "city", city }, days, now)}`, { method: "GET", headers });
}
