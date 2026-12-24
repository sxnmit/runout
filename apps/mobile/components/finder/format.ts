// Words and addresses for the Events tab and the hall finder. Pure, so tests run it without a
// phone. The hall page's words are the web venue page's (apps/events/lib/venue-form.ts:
// hoursText, eventWhen, tablesText, venueErrorView), copied here because the phone app can't
// import the web app; tests/finder.test.ts checks the two agree on the same values.

import { TABLE_SIZES, type DayHours, type TableSize } from "@runout/domain/venue-finder";
import type { UpcomingEvent, UpcomingRunout } from "@runout/api/upcoming-contract";

/** "6:00 PM to 2:00 AM", or "Closed" (the web venue page's hoursText). */
export function hoursText(d: DayHours, locale = "en-CA"): string {
  if (!d) return "Closed";
  const t = (hhmm: string) =>
    new Date(Date.UTC(2000, 0, 1, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5)))).toLocaleTimeString(locale, {
      hour: "numeric",
      minute: "2-digit",
      timeZone: "UTC",
    });
  return `${t(d.open)} to ${t(d.close)}`;
}

/** An event's date and time in the hall's own time zone (the web venue page's eventWhen). */
export function eventWhen(startsAt: string, timezone: string, locale = "en-CA"): string {
  return new Date(startsAt).toLocaleString(locale, { timeZone: timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** "7:00 p.m." in the hall's time zone, for a row under a day heading. */
export function eventTime(startsAt: string, timezone: string, locale = "en-CA"): string {
  return new Date(startsAt).toLocaleTimeString(locale, { timeZone: timezone, hour: "numeric", minute: "2-digit" });
}

/** "Sat, Dec 27" in the hall's time zone: the day above the time on the hall page (the web's eventWhenParts). */
export function eventDay(startsAt: string, timezone: string, locale = "en-CA"): string {
  return new Date(startsAt).toLocaleDateString(locale, { timeZone: timezone, weekday: "short", month: "short", day: "numeric" });
}

/** Which weekday (Monday first, 0 to 6) it is now at the hall (the web's weekdayIndexIn). */
export function weekdayIndexIn(timezone: string, now: Date = new Date()): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short" }).format(now);
  return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(name);
}

/** Total tables, for a finder card (the web's tablesText). */
export const tablesText = (tables: Record<TableSize, number>): string => {
  const n = TABLE_SIZES.reduce((sum, s) => sum + (tables[s] ?? 0), 0);
  return n === 0 ? "" : n === 1 ? "1 table" : `${n} tables`;
};

/** What the hall page says when it can't be shown: only a 404 means there is no such hall (the web's venueErrorView). */
export function venueErrorView(status: number): { title: string; retry: boolean } {
  return status === 404 ? { title: "Hall not found", retry: false } : { title: "Couldn't load this hall", retry: true };
}

/** The calendar day of a moment in a time zone, as 2026-12-19. */
export function dayKey(at: string | number, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
  return parts;
}

/**
 * A day heading for the events list: "Today", "Tomorrow", or "Sat, Dec 20". `timezone` is the
 * phone's, so the headings follow the person's calendar; each row's time is the hall's.
 */
export function dayHeading(key: string, now: number, timezone: string, locale = "en-CA"): string {
  const today = dayKey(now, timezone);
  const tomorrow = dayKey(now + 24 * 60 * 60 * 1000, timezone);
  if (key === today) return "Today";
  if (key === tomorrow) return "Tomorrow";
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString(locale, { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
}

export type DaySection = { key: string; title: string; data: UpcomingEvent[] };

/** Events (already in start order) grouped under day headings, in the phone's time zone. */
export function byDay(events: UpcomingEvent[], now: number, timezone: string): DaySection[] {
  const sections: DaySection[] = [];
  for (const e of events) {
    const key = dayKey(Math.max(Date.parse(e.startsAt), now), timezone);
    const last = sections.at(-1);
    if (last && last.key === key) last.data.push(e);
    else sections.push({ key, title: dayHeading(key, now, timezone), data: [e] });
  }
  return sections;
}

/** "$25 entry", "Free entry". Entry fees are whole dollars in the tournament. */
export function feeText(fee: number): string {
  if (!Number.isFinite(fee) || fee <= 0) return "Free entry";
  return `$${Number.isInteger(fee) ? fee : fee.toFixed(2)} entry`;
}

export type Spots = Pick<UpcomingRunout, "open" | "started" | "cap" | "confirmed" | "waitlisted">;

/**
 * What a row says about spots: "13 spots left", "Full, 2 waiting", "No limit on spots",
 * "Sign-ups closed", "Started". `tone` picks the badge's colour.
 */
export function spotsText(s: Spots): { text: string; tone: "ok" | "caution" | "muted" } {
  if (s.started) return { text: "Started", tone: "muted" };
  if (!s.open) return { text: "Sign-ups closed", tone: "muted" };
  if (s.cap === null) return { text: "No limit on spots", tone: "ok" };
  const left = Math.max(0, s.cap - s.confirmed);
  if (left === 0) return { text: s.waitlisted > 0 ? `Full, ${s.waitlisted} waiting` : "Full, waiting list open", tone: "caution" };
  return { text: left === 1 ? "1 spot left" : `${left} spots left`, tone: left <= 3 ? "caution" : "ok" };
}

/** Where tapping a row goes: the Runout event when the hall linked one, else the hall's page. */
export function rowTarget(e: Pick<UpcomingEvent, "eventId" | "hall">): string {
  return e.eventId ? `/event/${encodeURIComponent(e.eventId)}` : `/venues/${encodeURIComponent(e.hall.id)}`;
}

/** "2.4 km away" from the domain's formatDistance. */
export const awayText = (formatted: string) => `${formatted} away`;

/**
 * A location rounded to two decimals (about 1 km), so the query that leaves the phone and the
 * edge cache's key never hold the exact spot, and nearby people share one cached answer.
 */
export const roundCoordinate = (x: number) => Math.round(x * 100) / 100;

/** A phone number as the dialler takes it (the web's tel: link). */
export const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;

/** Only an https web address opens from a hall page (staff typed it; the domain checked it is https). */
export function safeWebsite(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    // Not an address: show no link.
    return null;
  }
}

/**
 * The Events tab list's content padding, as a style. NativeWind maps className props only on
 * the components it wraps (ScrollView, FlatList, VirtualizedList), not on SectionList, so a
 * contentContainerClassName there is dropped and the list touches the screen's edges (QA
 * PH6-1). The same 16 px edge, 8 px gap and 32 px bottom as components/screen.tsx's px-4.
 */
export const LIST_EDGE = 16;
export function listContentStyle(topInset: number) {
  return { paddingTop: topInset + LIST_EDGE, paddingHorizontal: LIST_EDGE, paddingBottom: 32, gap: 8 };
}

/** The no-results hint: distance only applies to Near me, so a city search never suggests it. */
export function noEventsHint(kind: "city" | "near" | null): string {
  return kind === "near"
    ? "Try a wider distance or a longer window, or look at the halls themselves."
    : "Try a longer window or a nearby city, or look at the halls themselves.";
}
