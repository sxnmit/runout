// Venue finder: the public profile of a pool hall (where it is, when it is
// open, what tables it has, photos, how to reach it, what is coming up there)
// and the finder that lists venues by city or by distance. Pure rules only:
// no storage (packages/db, migration 0190) and no HTTP (packages/api).
//
// Who may do what:
//   anyone (signed in or not)  find listed venues, read a listed profile and its upcoming events
//   venue staff (accounts)     list a new venue; they become its owner
//   the venue's owner          edit it, hide or show it, post and remove its events, delete it
//   an admin                   the same on any venue (moderation), without being its owner
// Coordinates are typed in by the venue's staff: no map or geocoding service.
// Distance is the great-circle distance (haversine), the same formula the
// finder's SQL uses, so a list and the number shown beside each venue agree.

import { can, type Role } from "./accounts.ts";

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------

/** Table sizes, the same names as venue.tables (migration 0005). */
export const TABLE_SIZES = ["9ft", "8ft", "7ft", "bar_box"] as const;
export type TableSize = (typeof TABLE_SIZES)[number];
export const TABLE_SIZE_LABELS: Record<TableSize, string> = { "9ft": "9 ft", "8ft": "8 ft", "7ft": "7 ft", bar_box: "Bar box" };

/** Monday first, as ISO weekdays 1 to 7. */
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

/** One day's hours: open and close as "HH:MM" (24-hour). A close earlier than the open runs past midnight. */
export type DayHours = { open: string; close: string } | null;

export type VenueProfileDoc = {
  name: string;
  addressLine: string;
  city: string;
  /** The city in the form the finder matches on (cityKey). */
  cityKey: string;
  region: string;
  postalCode: string;
  /** ISO 3166 alpha-2, upper case. */
  country: string;
  /** Both set or both null. Degrees, at most 6 decimals (about 10 cm). */
  latitude: number | null;
  longitude: number | null;
  /** IANA time zone the hours are in. */
  timezone: string;
  /** Seven entries, Monday first. Null is closed that day. */
  hours: DayHours[];
  tables: Record<TableSize, number>;
  /** https addresses of pictures hosted elsewhere. Runout stores the address only. */
  photos: string[];
  phone: string;
  email: string;
  website: string;
  about: string;
};

export const LIMITS = {
  name: 80,
  addressLine: 120,
  city: 60,
  region: 60,
  postalCode: 12,
  phone: 30,
  email: 254,
  url: 500,
  about: 1000,
  photos: 8,
  tablesPerSize: 200,
} as const;

export const DEFAULT_TIMEZONE = "America/Toronto";
export const DEFAULT_COUNTRY = "CA";

export type Checked<T> = { ok: true; value: T } | { ok: false; field: string; message: string };
const fail = (field: string, message: string): { ok: false; field: string; message: string } => ({ ok: false, field, message });

/** Trims and collapses runs of white space (including line breaks) to one space. */
export const clean = (x: unknown): string => (typeof x === "string" ? x.normalize("NFC").replace(/\s+/g, " ").trim() : "");

/** Lower case, accents and punctuation dropped, one space between words: "  St. Catharines " and "st catharines" match. */
export function cityKey(raw: unknown): string {
  return clean(raw)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

function isTimeZone(tz: string): boolean {
  if (!tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** An https address with a host and no user name or password in it, or null. */
export function httpsUrl(raw: unknown): string | null {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s || s.length > LIMITS.url || /\s/.test(s)) return null;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !u.hostname.includes(".") || u.username || u.password) return null;
  return u.toString();
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^[0-9+()\-. ]+$/;

function text(raw: unknown, field: string, label: string, max: number, required: boolean): Checked<string> {
  if (raw !== undefined && raw !== null && typeof raw !== "string") return fail(field, `${label} must be text.`);
  const value = clean(raw);
  if (required && !value) return fail(field, `Add the ${label.toLowerCase()}.`);
  if (value.length > max) return fail(field, `${label} can be at most ${max} characters.`);
  return { ok: true, value };
}

function coordinate(raw: unknown, field: string, label: string, limit: number): Checked<number | null> {
  if (raw === undefined || raw === null || raw === "") return { ok: true, value: null };
  const n = typeof raw === "string" ? Number(raw.trim()) : raw;
  if (typeof n !== "number" || !Number.isFinite(n) || Math.abs(n) > limit) {
    return fail(field, `${label} must be a number from -${limit} to ${limit}.`);
  }
  return { ok: true, value: Math.round(n * 1e6) / 1e6 };
}

function checkHours(raw: unknown): Checked<DayHours[]> {
  if (raw === undefined || raw === null) return { ok: true, value: Array.from({ length: 7 }, () => null) };
  if (!Array.isArray(raw) || raw.length !== 7) return fail("hours", "Hours need one entry for each day, Monday to Sunday.");
  const out: DayHours[] = [];
  for (let i = 0; i < 7; i++) {
    const d = raw[i] as unknown;
    if (d === null || d === undefined) {
      out.push(null);
      continue;
    }
    const day = d as { open?: unknown; close?: unknown };
    if (typeof d !== "object" || typeof day.open !== "string" || typeof day.close !== "string" || !TIME.test(day.open) || !TIME.test(day.close)) {
      return fail(`hours.${i}`, `${WEEKDAYS[i]}: give the opening and closing times as HH:MM, or mark the day closed.`);
    }
    if (day.open === day.close) return fail(`hours.${i}`, `${WEEKDAYS[i]}: the opening and closing times are the same.`);
    out.push({ open: day.open, close: day.close });
  }
  return { ok: true, value: out };
}

function checkTables(raw: unknown): Checked<Record<TableSize, number>> {
  const out = { "9ft": 0, "8ft": 0, "7ft": 0, bar_box: 0 } as Record<TableSize, number>;
  if (raw === undefined || raw === null) return { ok: true, value: out };
  if (typeof raw !== "object" || Array.isArray(raw)) return fail("tables", "Tables are a count for each size.");
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!TABLE_SIZES.includes(key as TableSize)) return fail("tables", `There is no table size called ${JSON.stringify(key).slice(0, 20)}.`);
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > LIMITS.tablesPerSize) {
      return fail(`tables.${key}`, `${TABLE_SIZE_LABELS[key as TableSize]} tables must be a whole number from 0 to ${LIMITS.tablesPerSize}.`);
    }
    out[key as TableSize] = value;
  }
  return { ok: true, value: out };
}

function checkPhotos(raw: unknown): Checked<string[]> {
  if (raw === undefined || raw === null) return { ok: true, value: [] };
  if (!Array.isArray(raw)) return fail("photos", "Photos are a list of picture addresses.");
  if (raw.length > LIMITS.photos) return fail("photos", `A venue can show at most ${LIMITS.photos} photos.`);
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const url = httpsUrl(raw[i]);
    if (!url) return fail(`photos.${i}`, "Each photo must be a full https:// address of a picture.");
    if (!out.includes(url)) out.push(url);
  }
  return { ok: true, value: out };
}

/** The whole profile from what the client sent, cleaned, or the first field that is wrong. */
export function checkVenueProfile(raw: unknown): Checked<VenueProfileDoc> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fail("", "A venue profile is an object.");
  const r = raw as Record<string, unknown>;
  const name = text(r.name, "name", "Venue name", LIMITS.name, true);
  if (!name.ok) return name;
  const addressLine = text(r.addressLine, "addressLine", "Street address", LIMITS.addressLine, true);
  if (!addressLine.ok) return addressLine;
  const city = text(r.city, "city", "City", LIMITS.city, true);
  if (!city.ok) return city;
  const key = cityKey(city.value);
  if (!key) return fail("city", "Add the city.");
  const region = text(r.region, "region", "Province or state", LIMITS.region, false);
  if (!region.ok) return region;
  const postalCode = text(r.postalCode, "postalCode", "Postal code", LIMITS.postalCode, false);
  if (!postalCode.ok) return postalCode;
  const country = r.country === undefined || r.country === null || r.country === "" ? DEFAULT_COUNTRY : clean(r.country).toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) return fail("country", "Country must be a two-letter code, like CA.");
  const latitude = coordinate(r.latitude, "latitude", "Latitude", 90);
  if (!latitude.ok) return latitude;
  const longitude = coordinate(r.longitude, "longitude", "Longitude", 180);
  if (!longitude.ok) return longitude;
  if ((latitude.value === null) !== (longitude.value === null)) {
    return fail(latitude.value === null ? "latitude" : "longitude", "Give both latitude and longitude, or leave both empty.");
  }
  const timezone = r.timezone === undefined || r.timezone === null || r.timezone === "" ? DEFAULT_TIMEZONE : clean(r.timezone);
  if (!isTimeZone(timezone)) return fail("timezone", "That time zone isn't one we know. Use a name like America/Toronto.");
  const hours = checkHours(r.hours);
  if (!hours.ok) return hours;
  const tables = checkTables(r.tables);
  if (!tables.ok) return tables;
  const photos = checkPhotos(r.photos);
  if (!photos.ok) return photos;
  const phone = text(r.phone, "phone", "Phone", LIMITS.phone, false);
  if (!phone.ok) return phone;
  if (phone.value && (!PHONE.test(phone.value) || phone.value.replace(/\D/g, "").length < 7)) {
    return fail("phone", "Phone can have digits, spaces, +, -, dots and brackets, with at least 7 digits.");
  }
  const email = text(r.email, "email", "Email", LIMITS.email, false);
  if (!email.ok) return email;
  if (email.value && !EMAIL.test(email.value)) return fail("email", "That email address doesn't look right.");
  let website = "";
  if (r.website !== undefined && r.website !== null && r.website !== "") {
    const url = httpsUrl(r.website);
    if (!url) return fail("website", "Website must be a full https:// address.");
    website = url;
  }
  const about = typeof r.about === "string" ? r.about.normalize("NFC").replace(/\r\n?/g, "\n").trim() : "";
  if (r.about !== undefined && r.about !== null && typeof r.about !== "string") return fail("about", "About must be text.");
  if (about.length > LIMITS.about) return fail("about", `About can be at most ${LIMITS.about} characters.`);
  return {
    ok: true,
    value: {
      name: name.value,
      addressLine: addressLine.value,
      city: city.value,
      cityKey: key,
      region: region.value,
      postalCode: postalCode.value.toUpperCase(),
      country,
      latitude: latitude.value,
      longitude: longitude.value,
      timezone,
      hours: hours.value,
      tables: tables.value,
      photos: photos.value,
      phone: phone.value,
      email: email.value.toLowerCase(),
      website,
      about,
    },
  };
}

export const tableCount = (tables: Record<TableSize, number>): number => TABLE_SIZES.reduce((n, size) => n + (tables[size] ?? 0), 0);

// ---------------------------------------------------------------------------
// Hours
// ---------------------------------------------------------------------------

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** The weekday (1 Monday to 7 Sunday) and minute of the day at `at` in `timezone`. */
export function localTime(at: Date, timezone: string): { weekday: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const weekday = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday")) + 1;
  return { weekday, minute: Number(get("hour")) * 60 + Number(get("minute")) };
}

/**
 * Whether the venue is open at `at`, from its weekly hours in its own time
 * zone. A day whose close is before its open runs past midnight, so Friday
 * 18:00 to 02:00 is still open at 01:00 on Saturday.
 */
export function isOpenAt(hours: readonly DayHours[], timezone: string, at: Date): boolean {
  const { weekday, minute } = localTime(at, timezone);
  const today = hours[weekday - 1];
  if (today) {
    const open = minutes(today.open);
    const close = minutes(today.close);
    if (close > open ? minute >= open && minute < close : minute >= open) return true;
  }
  const yesterday = hours[(weekday + 5) % 7];
  if (yesterday) {
    const open = minutes(yesterday.open);
    const close = minutes(yesterday.close);
    if (close < open && minute < close) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Finder
// ---------------------------------------------------------------------------

export const EARTH_RADIUS_KM = 6371.0088;
export const DEFAULT_RADIUS_KM = 25;
export const MAX_RADIUS_KM = 250;
export const MAX_RESULTS = 50;

/** Great-circle distance in km (haversine). The finder's SQL (0190) uses the same formula. */
export function distanceKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type FinderQuery = { mode: "near"; latitude: number; longitude: number; radiusKm: number } | { mode: "city"; cityKey: string; city: string };

/**
 * What to search for. A location (both latitude and longitude) searches by
 * distance; without one, the city is used. The browser's location is only
 * ever sent when the person asks for it, so most searches are by city.
 */
export function checkFinderQuery(raw: { city?: unknown; latitude?: unknown; longitude?: unknown; radiusKm?: unknown }): Checked<FinderQuery> {
  const hasLat = raw.latitude !== undefined && raw.latitude !== null && raw.latitude !== "";
  const hasLng = raw.longitude !== undefined && raw.longitude !== null && raw.longitude !== "";
  if (hasLat || hasLng) {
    const lat = coordinate(raw.latitude, "latitude", "Latitude", 90);
    if (!lat.ok) return lat;
    const lng = coordinate(raw.longitude, "longitude", "Longitude", 180);
    if (!lng.ok) return lng;
    if (lat.value !== null && lng.value !== null) {
      let radiusKm = DEFAULT_RADIUS_KM;
      if (raw.radiusKm !== undefined && raw.radiusKm !== null && raw.radiusKm !== "") {
        const r = typeof raw.radiusKm === "string" ? Number(raw.radiusKm) : raw.radiusKm;
        if (typeof r !== "number" || !Number.isFinite(r) || r < 1 || r > MAX_RADIUS_KM) {
          return fail("radiusKm", `Distance must be from 1 to ${MAX_RADIUS_KM} km.`);
        }
        radiusKm = r;
      }
      return { ok: true, value: { mode: "near", latitude: lat.value, longitude: lng.value, radiusKm } };
    }
  }
  const city = clean(raw.city).slice(0, LIMITS.city);
  const key = cityKey(city);
  if (!key) return fail("city", "Type a city, or share your location to find venues near you.");
  return { ok: true, value: { mode: "city", cityKey: key, city } };
}

/** "350 m", "4.2 km", "18 km". */
export function formatDistance(km: number): string {
  if (km < 1) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`;
  if (km < 10) return `${km.toFixed(1)} km`;
  return `${Math.round(km)} km`;
}

// ---------------------------------------------------------------------------
// Events at a venue
// ---------------------------------------------------------------------------

export type VenueEventDoc = {
  title: string;
  startsAt: string;
  /** Null: the event's end isn't known; it counts as upcoming until 6 hours after the start. */
  endsAt: string | null;
  /** A Runout event's id, when the event runs on Runout (its public page is linked). */
  eventId: string | null;
  note: string;
};

export const EVENT_LIMITS = { title: 80, note: 300, maxDaysAhead: 730, maxHours: 24 * 7 } as const;
/** How long an event with no end counts as upcoming after it starts. */
export const DEFAULT_EVENT_HOURS = 6;
const HOUR = 60 * 60 * 1000;
const RUNOUT_EVENT_ID = /^[a-z0-9]{6,16}$/;

/** A venue event from what staff sent, checked against `now`: not already over, not more than two years out. */
export function checkVenueEvent(raw: unknown, now: number): Checked<VenueEventDoc> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fail("", "An event is an object.");
  const r = raw as Record<string, unknown>;
  const title = text(r.title, "title", "Event name", EVENT_LIMITS.title, true);
  if (!title.ok) return title;
  const start = typeof r.startsAt === "string" ? Date.parse(r.startsAt) : NaN;
  if (!Number.isFinite(start)) return fail("startsAt", "Give the date and time the event starts.");
  let end: number | null = null;
  if (r.endsAt !== undefined && r.endsAt !== null && r.endsAt !== "") {
    end = typeof r.endsAt === "string" ? Date.parse(r.endsAt) : NaN;
    if (!Number.isFinite(end)) return fail("endsAt", "The end must be a date and time.");
    if (end <= start) return fail("endsAt", "The event has to end after it starts.");
    if (end - start > EVENT_LIMITS.maxHours * HOUR) return fail("endsAt", "An event can run for at most 7 days.");
  }
  if ((end ?? start + DEFAULT_EVENT_HOURS * HOUR) < now) return fail("startsAt", "That event is already over. Only upcoming events can be added.");
  if (start > now + EVENT_LIMITS.maxDaysAhead * 24 * HOUR) return fail("startsAt", "Events can be added up to two years ahead.");
  let eventId: string | null = null;
  if (r.eventId !== undefined && r.eventId !== null && r.eventId !== "") {
    if (typeof r.eventId !== "string" || !RUNOUT_EVENT_ID.test(r.eventId.trim().toLowerCase())) {
      return fail("eventId", "That isn't a Runout event code. It's the part after /t/ in the event's link.");
    }
    eventId = r.eventId.trim().toLowerCase();
  }
  const note = text(r.note, "note", "Note", EVENT_LIMITS.note, false);
  if (!note.ok) return note;
  return {
    ok: true,
    value: { title: title.value, startsAt: new Date(start).toISOString(), endsAt: end === null ? null : new Date(end).toISOString(), eventId, note: note.value },
  };
}

/** Whether an event is still upcoming (or running) at `now`. */
export const isUpcoming = (e: { startsAt: string; endsAt: string | null }, now: number): boolean =>
  (e.endsAt ? Date.parse(e.endsAt) : Date.parse(e.startsAt) + DEFAULT_EVENT_HOURS * HOUR) >= now;

/** The most upcoming events one venue may have at once. */
export const MAX_UPCOMING_EVENTS = 50;

// ---------------------------------------------------------------------------
// One upcoming list for a hall: what its staff posted and the Runout events put there
// ---------------------------------------------------------------------------
//
// A hall had two event lists: events its staff post on the hall page (venue_events, 0190)
// and Runout events put at the venue account behind the page (event_venues, 0181 and 0243).
// The hall page, the phone's hall screen and the upcoming events page now show one list:
// every Runout event at the hall appears by itself, and a posted event stays for what Runout
// doesn't run (a league night, a jackpot, a closed day). A post that names a Runout event
// that is also at the hall is folded into that event's row (its note kept), so nothing shows
// twice. Runout events carry a day (and a team event a start time), not an instant: the day
// is read in the hall's own time zone.

/** A Runout event put at a hall, as stored: its public name, day and state. */
export type RunoutAtHall = {
  eventId: string;
  name: string;
  /** The event's day as its director set it (2027-01-08). Anything else counts as no date. */
  date: string | null;
  /** A team event's start time (19:00). Lives events have none. */
  startTime: string | null;
  /** A lives event's state (setup, running, done); null for a team event. */
  status: string | null;
  cancelled: boolean;
};

/** Posted: the hall's staff typed it in. Runout: an event run on Runout at this hall, listed by itself. */
export type HallEventKind = "posted" | "runout";

export type HallEvent = VenueEventDoc & {
  id: string;
  kind: HallEventKind;
  /** Only the day is known (a Runout event with no start time): startsAt is that day's start at the hall. */
  day: string | null;
  /**
   * The hall's own posts in this row, by id: a posted event's own id, or for a Runout event any
   * earlier post of it (its note shows on the row). Staff remove a post by these ids.
   */
  postedIds: string[];
  /** A Runout event still running at the time of the read (set only then): listed past its own day, and the phone says Live now. */
  live?: true;
};

/** A Runout row's id: never a posted event's (those are uuids). */
export const RUNOUT_ROW_PREFIX = "runout-";

const DAY_SHAPE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_SHAPE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DAY_MS = 24 * HOUR;

const knownZones = new Map<string, boolean>();

/**
 * The zone to read a hall's times in: its own, or DEFAULT_TIMEZONE when the stored one isn't a
 * zone this runtime knows. Saves check the zone, but the database only checks its length, so
 * one bad row must not throw (a RangeError) for every hall read with it on the finder or the
 * upcoming page.
 */
export function hallZone(timezone: string): string {
  let known = knownZones.get(timezone);
  if (known === undefined) {
    known = isTimeZone(timezone);
    if (knownZones.size >= 1000) knownZones.clear();
    knownZones.set(timezone, known);
  }
  return known ? timezone : DEFAULT_TIMEZONE;
}

/** The calendar day of a moment in a time zone (DEFAULT_TIMEZONE for one that isn't), as 2026-12-19. */
export function localDay(at: number, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: hallZone(timezone), year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
}

/** Whether a string is a real calendar day written YYYY-MM-DD. */
export function isCalendarDay(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const m = DAY_SHAPE.exec(raw);
  if (!m) return false;
  const [y, mo, d] = m.slice(1).map(Number);
  const at = new Date(Date.UTC(y, mo - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === mo - 1 && at.getUTCDate() === d;
}

/** The day after a YYYY-MM-DD day. */
export function nextDay(day: string): string {
  const [y, mo, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1, d + 1)).toISOString().slice(0, 10);
}

/** A wall-clock time on a day in a time zone (2027-01-08, 19:00, America/Toronto) as an instant; DEFAULT_TIMEZONE for a zone that isn't one. */
export function zonedInstant(day: string, time: string, zone: string): number {
  const timezone = hallZone(zone);
  const [y, mo, d] = day.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  // The zone's offset at that moment, found by reading the guess back in the zone (twice, for a change of offset).
  const offset = (at: number) => {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(at))
      .reduce<Record<string, number>>((acc, p) => (p.type === "literal" ? acc : { ...acc, [p.type]: Number(p.value) }), {});
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) - at;
  };
  const first = guess - offset(guess);
  return guess - offset(first);
}

/**
 * Where a Runout event at a hall sits on the hall's list at `now`: its start (and, with no
 * start time, its day), or why it isn't listed. Listed through the end of its own day at the
 * hall, unless called off or finished; one with no real date can't be placed on a list. A
 * lives night still running (status running) stays listed past the hall's midnight, marked
 * live, until its director finishes it.
 */
export function runoutPlace(r: RunoutAtHall, timezone: string, now: number): { startsAt: string; day: string | null; live?: true } | "undated" | "over" {
  if (r.cancelled || r.status === "done") return "over";
  if (!isCalendarDay(r.date)) return "undated";
  const live = r.status === "running";
  if (!live && r.date < localDay(now, timezone)) return "over";
  const time = r.startTime?.trim() ?? "";
  const at = TIME_SHAPE.test(time)
    ? { startsAt: new Date(zonedInstant(r.date, time, timezone)).toISOString(), day: null }
    : { startsAt: new Date(zonedInstant(r.date, "00:00", timezone)).toISOString(), day: r.date };
  return live ? { ...at, live: true } : at;
}

/**
 * The earliest day the store reads Runout events from: two days before `now` in UTC, early
 * enough for every time zone (UTC-12 to UTC+14). runoutPlace then drops the ones already past
 * at the hall.
 */
export const runoutFromDay = (now: number): string => new Date(now - 2 * DAY_MS).toISOString().slice(0, 10);

/**
 * When a listed event starts and stops counting: a posted event without an end runs 6 hours, a
 * day-only Runout event to the end of its day. A live one (still running at `now`) counts at
 * least until `now`, even past its own day.
 */
export function eventSpan(e: { startsAt: string; endsAt: string | null; day?: string | null; live?: boolean }, timezone: string, now?: number): { start: number; end: number } {
  const start = Date.parse(e.startsAt);
  const until = (end: number) => ({ start, end: e.live && now !== undefined ? Math.max(end, now) : end });
  if (e.endsAt) return until(Date.parse(e.endsAt));
  if (e.day && isCalendarDay(e.day)) return until(zonedInstant(nextDay(e.day), "00:00", timezone) - 1);
  return until(start + DEFAULT_EVENT_HOURS * HOUR);
}

const byStart = (a: HallEvent, b: HallEvent) =>
  Date.parse(a.startsAt) - Date.parse(b.startsAt) ||
  a.title.toLowerCase().localeCompare(b.title.toLowerCase()) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * A hall's one upcoming list: the Runout events at the hall that are still to come (or on
 * today), and the posted events, in start order. A post naming a Runout event that is listed
 * here is folded into that event's row: the row keeps the event's own name and day, takes the
 * post's note, and lists the post's id so staff can still remove it. A post naming a Runout
 * event at the hall that was called off is hidden with it. `undated` counts the Runout events
 * at the hall that can't be listed because they have no date yet. A hall zone that isn't one
 * reads as DEFAULT_TIMEZONE (hallZone).
 */
export function hallEvents(
  posted: readonly (VenueEventDoc & { id: string })[],
  runout: readonly RunoutAtHall[],
  timezone: string,
  now: number,
): { events: HallEvent[]; undated: number } {
  let undated = 0;
  const listed = new Map<string, { r: RunoutAtHall; startsAt: string; day: string | null; live?: true }>();
  const calledOff = new Set(runout.filter((r) => r.cancelled).map((r) => r.eventId));
  for (const r of runout) {
    if (listed.has(r.eventId) || calledOff.has(r.eventId)) continue;
    const place = runoutPlace(r, timezone, now);
    if (place === "undated") undated += 1;
    else if (place !== "over") listed.set(r.eventId, { r, ...place });
  }
  const kept = [...listed.values()].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || (a.r.eventId < b.r.eventId ? -1 : 1)).slice(0, MAX_UPCOMING_EVENTS);
  const runoutIds = new Set(kept.map((k) => k.r.eventId));
  const folded = new Map<string, (VenueEventDoc & { id: string })[]>();
  const events: HallEvent[] = [];
  for (const p of [...posted].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || (a.id < b.id ? -1 : 1))) {
    if (p.eventId && calledOff.has(p.eventId)) continue;
    if (p.eventId && runoutIds.has(p.eventId)) folded.set(p.eventId, [...(folded.get(p.eventId) ?? []), p]);
    else events.push({ ...p, kind: "posted", day: null, postedIds: [p.id] });
  }
  for (const { r, startsAt, day, live } of kept) {
    const posts = folded.get(r.eventId) ?? [];
    events.push({
      id: `${RUNOUT_ROW_PREFIX}${r.eventId}`,
      kind: "runout",
      title: clean(r.name) || "Runout event",
      startsAt,
      endsAt: null,
      eventId: r.eventId,
      note: posts.find((p) => p.note)?.note ?? "",
      day,
      postedIds: posts.map((p) => p.id),
      ...(live ? { live } : {}),
    });
  }
  return { events: events.sort(byStart), undated };
}

// ---------------------------------------------------------------------------
// Who may do what
// ---------------------------------------------------------------------------

export type VenueAction = "create" | "edit" | "hide" | "delete" | "post-event" | "link-account";

/** Whether the caller is an admin: admins moderate every venue. */
export const isAdmin = (roles: readonly Role[]): boolean => roles.includes("admin");

/**
 * Whether someone with `roles` may do `action`, given whether they own the
 * venue. Listing a venue needs the venue staff role. Everything on one venue
 * needs its owner (who also still holds venue staff) or an admin. Someone who
 * loses the venue staff role keeps nothing but read access.
 */
export function mayDo(roles: readonly Role[], action: VenueAction, isOwner: boolean): boolean {
  if (action === "create") return can(roles, "venue-work");
  if (isAdmin(roles)) return true;
  return isOwner && can(roles, "venue-work");
}

/** A listed venue is shown to everyone; a hidden one only to its owner and admins. */
export const mayView = (roles: readonly Role[], hidden: boolean, isOwner: boolean): boolean => !hidden || isOwner || isAdmin(roles);

/**
 * The role on a venue account (venue staff, 0005) that controls its link to a
 * hall page: owner only, the role 0005's keep_an_owner always keeps at least
 * one of. Managers and plain staff can't (decision 0036, D-L02).
 */
export const LINK_ACCOUNT_ROLES = ["owner"] as const;

const ownsAccount = (role: string | null): boolean => (LINK_ACCOUNT_ROLES as readonly string[]).includes(role ?? "");

/** Why a link change is refused: "hall" (may not change the hall page), "account" (doesn't own the new account), "held" (the hall page is linked to an account the caller doesn't own). */
export type LinkRefusal = "hall" | "account" | "held";

/**
 * Whether the caller may set, change or clear a hall page's link to a venue
 * account (#344). The link belongs to the venue account, not to whoever set
 * it:
 *   - linking (`next` set) needs the hall page (`mayChangeHall`: mayDo
 *     "link-account", its owner or an admin) and owner on `next`; if the page
 *     is linked to another account, owner on that one too;
 *   - clearing (`next` null) needs owner on the linked account, so a link
 *     set by someone who later left the account is always its owners' to
 *     undo, on a hall page they don't own; or the hall page itself: its owner
 *     (`ownsHall`, venue staff role or not, since clearing only takes
 *     someone else's plans off their own page) or an admin (`mayChangeHall`).
 *     0193 logs those two clears to the audit log.
 * Null when allowed. The database function asks again under locks.
 */
export function linkRefusal(input: {
  mayChangeHall: boolean;
  /** The caller owns the hall page (with or without the venue staff role). */
  ownsHall: boolean;
  current: string | null;
  currentRole: string | null;
  next: string | null;
  nextRole: string | null;
}): LinkRefusal | null {
  const { mayChangeHall, ownsHall, current, currentRole, next, nextRole } = input;
  if (next === null) {
    if (current === null) return mayChangeHall || ownsHall ? null : "hall";
    return ownsAccount(currentRole) || ownsHall || mayChangeHall ? null : "held";
  }
  if (!mayChangeHall) return "hall";
  if (!ownsAccount(nextRole)) return "account";
  if (current !== null && current !== next && !ownsAccount(currentRole)) return "held";
  return null;
}

/** How many venues one account may own (a guard against spam listings). */
export const MAX_OWNED_VENUES = 10;

/** The typed confirmation for deleting a venue: its own name. */
export const deleteConfirmed = (venueName: string, typed: unknown): boolean => cityKey(typed) !== "" && cityKey(typed) === cityKey(venueName);
