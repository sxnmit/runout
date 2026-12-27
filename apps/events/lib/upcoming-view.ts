// Words, grouping and links for the web's upcoming events page (/events), from the route's
// answer (@runout/api/upcoming-contract). Pure, so tests run it without a browser. The words
// are the phone Events tab's (apps/mobile/components/finder/format.ts); apps/mobile's
// finder test checks the two agree on the same values.
//
// One difference from the phone: days are grouped in each hall's own time zone, not the
// reader's, because the page is drawn on the server first, where the reader's zone isn't
// known; a city search's halls share one zone, so the headings are the same in practice.

import { formatDistance } from "@runout/domain/venue-finder";
import type { UpcomingEvent, UpcomingRunout } from "@runout/api/upcoming-contract";
import { DEFAULT_WINDOW_DAYS, windowDays, type WindowDays } from "@runout/api/upcoming-client";
import { hallEventTime } from "@runout/api/hall-events-view";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The calendar day of a moment in a time zone, as 2026-12-19. */
export function dayKey(at: string | number, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
}

/** "Today", "Tomorrow", or "Sat, Dec 20", for a day in `timezone`. */
export function dayHeading(key: string, now: number, timezone: string, locale = "en-CA"): string {
  if (key === dayKey(now, timezone)) return "Today";
  if (key === dayKey(now + DAY_MS, timezone)) return "Tomorrow";
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString(locale, { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
}

export type DaySection = { key: string; title: string; events: UpcomingEvent[] };

/**
 * Events (already in start order) under day headings, each in its hall's time zone. A running
 * event that started before now sits under today, as on the phone.
 */
export function byDay(events: readonly UpcomingEvent[], now: number): DaySection[] {
  const sections: DaySection[] = [];
  for (const e of events) {
    const zone = e.hall.timezone;
    const key = dayKey(Math.max(Date.parse(e.startsAt), now), zone);
    const last = sections.at(-1);
    if (last && last.key === key) last.events.push(e);
    else sections.push({ key, title: dayHeading(key, now, zone), events: [e] });
  }
  return sections;
}

/** "7:00 p.m." in the hall's time zone. */
export function eventTime(startsAt: string, timezone: string, locale = "en-CA"): string {
  return new Date(startsAt).toLocaleTimeString(locale, { timeZone: timezone, hour: "numeric", minute: "2-digit" });
}

/** A row's time column: eventTime, or "Time not set" for a Runout event with only a day (the phone's, from @runout/api/hall-events-view). */
export const rowTime = (e: Pick<UpcomingEvent, "startsAt" | "day" | "hall">): string => hallEventTime(e, e.hall.timezone);

/** "$25 entry", "Free entry" (the phone's feeText). */
export function feeText(fee: number): string {
  if (!Number.isFinite(fee) || fee <= 0) return "Free entry";
  return `$${Number.isInteger(fee) ? fee : fee.toFixed(2)} entry`;
}

export type Spots = Pick<UpcomingRunout, "open" | "started" | "cap" | "confirmed" | "waitlisted">;

/** "13 spots left", "Full, 2 waiting", "No limit on spots", "Sign-ups closed", "Started" (the phone's spotsText). */
export function spotsText(s: Spots): { text: string; tone: "ok" | "caution" | "muted" } {
  if (s.started) return { text: "Started", tone: "muted" };
  if (!s.open) return { text: "Sign-ups closed", tone: "muted" };
  if (s.cap === null) return { text: "No limit on spots", tone: "ok" };
  const left = Math.max(0, s.cap - s.confirmed);
  if (left === 0) return { text: s.waitlisted > 0 ? `Full, ${s.waitlisted} waiting` : "Full, waiting list open", tone: "caution" };
  return { text: left === 1 ? "1 spot left" : `${left} spots left`, tone: left <= 3 ? "caution" : "ok" };
}

/** "Shy Lounge · 2.4 km away", or "Shy Lounge · Toronto" for a city search. */
export function whereLine(e: Pick<UpcomingEvent, "hall">): string {
  return [e.hall.name, e.hall.distanceKm !== null ? `${formatDistance(e.hall.distanceKm)} away` : e.hall.city].join(" · ");
}

/**
 * Where a row opens. A Runout event: its live view once it has started, else its sign-up page
 * (which handles every other state itself); never the director view (/t/<id>), which
 * dead-ends for players (#346). A hall's own posted event: the hall's page.
 */
export function rowHref(e: Pick<UpcomingEvent, "eventId" | "hall" | "runout">): string {
  if (!e.eventId) return `/venues/${encodeURIComponent(e.hall.id)}`;
  const id = encodeURIComponent(e.eventId);
  return e.runout?.started ? `/live/${id}` : `/join/${id}`;
}

/** What a row says out loud: what, when, where, fee, spots. */
export function rowLabel(e: UpcomingEvent): string {
  const spot = e.runout ? spotsText(e.runout).text : null;
  return [e.title, rowTime(e), whereLine(e), e.runout ? feeText(e.runout.entryFee) : null, spot].filter(Boolean).join(", ");
}

/** "in Toronto", "within 25 km of you". */
export function whereText(reply: { mode: "near" | "city"; city: string | null }, radiusKm: number | null): string {
  return reply.mode === "city" ? `in ${reply.city}` : `within ${radiusKm ?? 25} km of you`;
}

/** The count line: "3 events in Toronto", with ", the soonest shown" when the route cut the list. */
export function countText(reply: { mode: "near" | "city"; city: string | null; events: readonly unknown[]; truncated: boolean }, radiusKm: number | null): string {
  const n = reply.events.length;
  return `${n === 1 ? "1 event" : `${n} events`} ${whereText(reply, radiusKm)}${reply.truncated ? ", the soonest shown" : ""}`;
}

/** The no-results hint: distance only applies to Near me, so a city search never suggests it (the phone's). */
export function noEventsHint(kind: "city" | "near" | null): string {
  return kind === "near"
    ? "Try a wider distance or a longer window, or look at the halls themselves."
    : "Try a longer window or a nearby city, or look at the halls themselves.";
}

// ---------------------------------------------------------------------------
// Near me: what the page says when the browser gives no location (the phone's words, for a browser).
// ---------------------------------------------------------------------------

export const NO_LOCATION = "This browser couldn't read your location. Search by city instead.";
export const LOCATION_REFUSED = "Your location wasn't shared, so nothing was searched. Type a city instead.";
export const LOCATION_SLOW = "Finding you took too long. Try again, or type a city.";

/** The words for a GeolocationPositionError's code: 1 refused, 3 timed out, anything else unavailable. */
export function nearMeProblem(code: number): string {
  return code === 1 ? LOCATION_REFUSED : code === 3 ? LOCATION_SLOW : NO_LOCATION;
}

// ---------------------------------------------------------------------------
// The page's address: /events?city=Toronto&days=30. A city only, never a location.
// ---------------------------------------------------------------------------

export type PageQuery = { city: string | null; days: WindowDays };
type Raw = Record<string, string | string[] | undefined>;

/** The longest city kept from an address, the finder's own limit. */
export const MAX_CITY = 60;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : Array.isArray(v) ? v[0] : undefined);

/** A page address's city and window. Anything else in it (a latitude someone typed) is ignored. */
export function pageQuery(raw: Raw): PageQuery {
  const city = (one(raw.city) ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_CITY);
  return { city: city === "" ? null : city, days: windowDays(one(raw.days)) };
}

/** The address of a city search: shareable, and drawn on the server. */
export function pagePath(city: string | null, days: WindowDays): string {
  const p = new URLSearchParams();
  const clean = city?.replace(/\s+/g, " ").trim().slice(0, MAX_CITY) ?? "";
  if (clean) p.set("city", clean);
  if (days !== DEFAULT_WINDOW_DAYS) p.set("days", String(days));
  const q = p.toString();
  return q ? `/events?${q}` : "/events";
}

/** The page's title: "Pool events in Toronto · Runout". */
export const pageTitle = (city: string | null) => (city ? `Pool events in ${city} · Runout` : "Upcoming pool events · Runout");

// ---------------------------------------------------------------------------
// The last city typed, so a bare /events opens on it, as the phone's Events tab does. Only a
// city the person typed is kept, on this browser; a Near me location never is.
// ---------------------------------------------------------------------------

export const LAST_CITY_KEY = "runout:events-city";
type KeyStorage = Pick<Storage, "getItem" | "setItem">;

export function lastCity(storage: KeyStorage | null): string | null {
  try {
    const city = (storage?.getItem(LAST_CITY_KEY) ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_CITY);
    return city || null;
  } catch {
    // Storage that can't be read (private browsing) just means no remembered city.
    return null;
  }
}

export function rememberCity(storage: KeyStorage | null, city: string): void {
  const clean = city.replace(/\s+/g, " ").trim().slice(0, MAX_CITY);
  try {
    if (clean) storage?.setItem(LAST_CITY_KEY, clean);
  } catch {
    // Not remembering a city is harmless: the search itself already ran.
  }
}

export { DEFAULT_WINDOW_DAYS };
