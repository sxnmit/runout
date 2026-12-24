// The venue editor's form state and its conversions, kept out of React so
// they can be tested: a profile from the server becomes text fields, and the
// fields become the body the server checks (the domain's checkVenueProfile
// says what is wrong, by field). Also how hours and events are shown.

import { hallDay, hallDayKey, hallHour, hallTime, hallWhen } from "@runout/domain/hall-time";
import { TABLE_SIZES, WEEKDAYS, type DayHours, type TableSize } from "@runout/domain/venue-finder";
import type { VenueEvent, VenueProfile, VenueProfileBody } from "@runout/api/venue-finder-contract";

export type DayForm = { open: boolean; from: string; to: string };

export type VenueForm = {
  name: string;
  addressLine: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
  latitude: string;
  longitude: string;
  timezone: string;
  days: DayForm[];
  tables: Record<TableSize, string>;
  /** One https address per line. */
  photos: string;
  phone: string;
  email: string;
  website: string;
  about: string;
};

export const blankForm = (timezone = "America/Toronto"): VenueForm => ({
  name: "",
  addressLine: "",
  city: "",
  region: "",
  postalCode: "",
  country: "CA",
  latitude: "",
  longitude: "",
  timezone,
  days: WEEKDAYS.map(() => ({ open: false, from: "12:00", to: "23:00" })),
  tables: { "9ft": "0", "8ft": "0", "7ft": "0", bar_box: "0" },
  photos: "",
  phone: "",
  email: "",
  website: "",
  about: "",
});

export function formOf(v: VenueProfile): VenueForm {
  return {
    name: v.name,
    addressLine: v.addressLine,
    city: v.city,
    region: v.region,
    postalCode: v.postalCode,
    country: v.country,
    latitude: v.latitude === null ? "" : String(v.latitude),
    longitude: v.longitude === null ? "" : String(v.longitude),
    timezone: v.timezone,
    days: WEEKDAYS.map((_, i) => {
      const d = v.hours[i];
      return d ? { open: true, from: d.open, to: d.close } : { open: false, from: "12:00", to: "23:00" };
    }),
    tables: Object.fromEntries(TABLE_SIZES.map((s) => [s, String(v.tables[s] ?? 0)])) as Record<TableSize, string>,
    photos: v.photos.join("\n"),
    phone: v.phone,
    email: v.email,
    website: v.website,
    about: v.about,
  };
}

/** A whole number from a box, or the text itself so the server names the field. */
const count = (raw: string): number | string => (/^\s*\d+\s*$/.test(raw) ? Number(raw) : raw);

export function bodyOf(f: VenueForm): VenueProfileBody {
  return {
    name: f.name,
    addressLine: f.addressLine,
    city: f.city,
    region: f.region,
    postalCode: f.postalCode,
    country: f.country,
    latitude: f.latitude.trim() === "" ? null : f.latitude.trim(),
    longitude: f.longitude.trim() === "" ? null : f.longitude.trim(),
    timezone: f.timezone,
    hours: f.days.map((d): DayHours => (d.open ? { open: d.from, close: d.to } : null)),
    tables: Object.fromEntries(TABLE_SIZES.map((s) => [s, count(f.tables[s])])),
    photos: f.photos
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean),
    phone: f.phone,
    email: f.email,
    website: f.website.trim(),
    about: f.about,
  };
}

/** "6:00 PM to 2:00 AM", or "Closed", written the way the venue's city reads a clock. */
export function hoursText(d: DayHours, timezone?: string | null): string {
  if (!d) return "Closed";
  return `${hallHour(d.open, timezone)} to ${hallHour(d.close, timezone)}`;
}

/** An event's date and time in the venue's own time zone, as people there read it: "Sat, Dec 27, 7:30 PM". */
export function eventWhen(startsAt: string, timezone: string): string {
  return hallWhen(startsAt, timezone);
}

/**
 * The same moment split for a row that leads with the time (the hall page, v1 look): the day
 * ("Sat, Dec 27") and the clock time ("7:30 PM"), both in the venue's time zone.
 */
export function eventWhenParts(startsAt: string, timezone: string): { day: string; time: string } {
  return { day: hallDay(startsAt, timezone), time: hallTime(startsAt, timezone) };
}

/** Which of WEEKDAYS (Monday first, 0 to 6) it is now at the venue. */
export function weekdayIndexIn(timezone: string, now: Date = new Date()): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short" }).format(now);
  return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(name);
}

/**
 * A datetime-local box's value ("2026-12-18T19:00", the venue's own clock)
 * as an instant, in the venue's time zone. Null when the box is empty or
 * not a time.
 */
export function instantIn(local: string, timezone: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  // The zone's offset at that moment, found by reading the guess back in the zone (twice, for a change of offset).
  const offset = (at: number) => {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(at))
      .reduce<Record<string, number>>((acc, p) => (p.type === "literal" ? acc : { ...acc, [p.type]: Number(p.value) }), {});
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) - at;
  };
  let at = guess - offset(guess);
  at = guess - offset(at);
  return new Date(at).toISOString();
}

/** Total tables, for a finder card. */
export const tablesText = (tables: Record<TableSize, number>): string => {
  const n = TABLE_SIZES.reduce((sum, s) => sum + (tables[s] ?? 0), 0);
  return n === 0 ? "" : n === 1 ? "1 table" : `${n} tables`;
};

/**
 * What the venue page says when the venue can't be shown: only a 404 means
 * there is no such venue. A server error or no connection is a failed read,
 * so the page says so and offers to try again.
 */
export function venueErrorView(status: number): { title: string; retry: boolean } {
  return status === 404 ? { title: "Venue not found", retry: false } : { title: "Couldn't load this venue", retry: true };
}

/**
 * The hall page's one yellow button, as on the phone: tonight's Runout event at the hall (the
 * hall's own day), else directions to its address, else nothing.
 */
export function hallMainAction(
  v: Pick<VenueProfile, "name" | "addressLine" | "city" | "region" | "postalCode" | "timezone">,
  events: readonly VenueEvent[],
  now: number,
): { kind: "tonight"; eventId: string; title: string } | { kind: "directions"; href: string } | null {
  const today = hallDayKey(now, v.timezone);
  const tonight = events.find((e) => e.eventId && hallDayKey(e.startsAt, v.timezone) === today);
  if (tonight?.eventId) return { kind: "tonight", eventId: tonight.eventId, title: tonight.title };
  const address = [v.addressLine, v.city, v.region, v.postalCode].filter(Boolean).join(", ");
  if (!address) return null;
  return { kind: "directions", href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${v.name}, ${address}`)}` };
}
