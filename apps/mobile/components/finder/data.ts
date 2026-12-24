// The Events tab's and the hall finder's calls, through lib/api.ts only. Pure: the Api is
// passed in, so tests drive these with a fetch stand-in. Public reads go without the sign-in
// token (auth "none") so the edge may cache them; the hall page sends it when someone is
// signed in, so a hall's owner sees their hidden hall as on the web.

import type { SignupSummary } from "@runout/api/contract";
import type { FinderReply, VenueDetailReply } from "@runout/api/venue-finder-contract";
import type { UpcomingReply } from "@runout/api/upcoming-contract";
import { route, type Api, type ApiCall } from "../../lib/api.ts";
import { roundCoordinate, type Spots } from "./format.ts";

/** Where to look: a city, or near a point (always rounded before it is sent). */
export type Search = { kind: "city"; city: string } | { kind: "near"; latitude: number; longitude: number; radiusKm: number };

/** The distance choices, as on the web finder. */
export const RADIUS_CHOICES = [5, 10, 25, 50, 100] as const;

/** The date windows the Events tab offers, in days from now. */
export const WINDOWS = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 60, label: "60 days" },
] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

function whereParams(search: Search): URLSearchParams {
  const p = new URLSearchParams();
  if (search.kind === "city") p.set("city", search.city.trim());
  else {
    p.set("latitude", String(roundCoordinate(search.latitude)));
    p.set("longitude", String(roundCoordinate(search.longitude)));
    p.set("radiusKm", String(search.radiusKm));
  }
  return p;
}

/**
 * The upcoming route's path. `to` is the end of the window, rounded up to the hour, so the
 * address (and the edge cache's key) stays the same for an hour. No game: events have no game
 * yet, so the filter is hidden (an open decision).
 */
export function upcomingPath(search: Search, days: number, now: number): string {
  const p = whereParams(search);
  const hour = 60 * 60 * 1000;
  p.set("to", new Date(Math.ceil((now + days * DAY_MS) / hour) * hour).toISOString());
  return `/events/upcoming?${p.toString()}`;
}

export const finderPath = (search: Search) => `/finder?${whereParams(search).toString()}`;

export const fetchUpcoming = (api: Api, search: Search, days: number, now = Date.now(), signal?: AbortSignal): Promise<ApiCall<UpcomingReply>> =>
  api.get<UpcomingReply>(upcomingPath(search, days, now), { auth: "none", signal });

export const fetchHalls = (api: Api, search: Search, signal?: AbortSignal): Promise<ApiCall<FinderReply>> =>
  api.get<FinderReply>(finderPath(search), { auth: "none", signal });

export const fetchHall = (api: Api, id: string, signal?: AbortSignal): Promise<ApiCall<VenueDetailReply>> =>
  api.get<VenueDetailReply>(route`/venue-profiles/${id}`, { signal });

/**
 * One Runout event's spots, read fresh from /signup (the event page's own read) for a row on
 * screen. Null when the event takes no sign-ups, or the read failed: the row keeps what the
 * list said.
 */
export async function fetchSpots(api: Api, eventId: string, signal?: AbortSignal): Promise<Spots | null> {
  const r = await api.get<SignupSummary | null>(route`/events/${eventId}/signup`, { auth: "none", signal });
  if (!r.ok || !r.data) return null;
  return { open: r.data.open, started: r.data.started, cap: r.data.cap, confirmed: r.data.confirmed.length, waitlisted: r.data.waitlisted };
}

/** What a failed read says on screen: the server's words, or the finder's own for a switched-off server. */
export function problemOf(r: Extract<ApiCall<unknown>, { ok: false }>, what: "events" | "halls"): string {
  if (r.code === "use-legacy") return what === "events" ? "Upcoming events aren't switched on here yet." : "The hall finder isn't switched on here yet.";
  return r.message;
}

/**
 * Remembers the spots read for rows on screen for a short while, so scrolling back and forth
 * doesn't read the same event again and again. `wanted` gives the ids worth reading now.
 */
export function spotsCache(ttlMs = 30_000) {
  const seen = new Map<string, number>();
  return {
    wanted(ids: string[], now: number): string[] {
      const out = [...new Set(ids)].filter((id) => (seen.get(id) ?? -Infinity) + ttlMs <= now);
      for (const id of out) seen.set(id, now);
      return out;
    },
    forget: () => seen.clear(),
  };
}
