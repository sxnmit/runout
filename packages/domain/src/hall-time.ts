// How Runout writes an event's time: always on the hall's own clock (its IANA time zone), never
// the viewer's device zone or UTC, in the format people in that city read ("7:30 PM" in Toronto,
// "19:30" in Berlin). The one home for this, used by the phone app and the web apps, so a hall's
// 7:30 PM event reads 7:30 PM everywhere. Written from Intl parts by hand, so every engine
// (Hermes, Node, a browser) gives the same characters: no narrow no-break space, no "p.m.".

/** Runout's home zone: used only when a hall's zone is missing or not one Intl knows. */
export const HOME_ZONE = "America/Toronto";

/**
 * Zones whose people read a 12 hour clock ("7:30 PM"): Canada and the US, Australia, New Zealand,
 * the Philippines and India. Everywhere else reads 24 hours ("19:30"). Prefixes end in "/".
 */
const TWELVE_HOUR = ["America/", "US/", "Canada/", "Pacific/Honolulu", "Pacific/Auckland", "Australia/", "Asia/Manila", "Asia/Kolkata", "Asia/Calcutta"];

/** Whether a time zone name is one Intl knows ("America/Toronto"). */
export function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(0);
    return true;
  } catch {
    // An unknown zone name: Intl throws RangeError.
    return false;
  }
}

/** The hall's zone if Intl knows it, else Runout's home zone (never UTC), so a screen never throws. */
export function hallZone(timeZone: string | null | undefined): string {
  return timeZone && isTimeZone(timeZone) ? timeZone : HOME_ZONE;
}

/** Whether people in this zone read a 12 hour clock. */
export const usesTwelveHour = (timeZone: string): boolean => TWELVE_HOUR.some((p) => (p.endsWith("/") ? timeZone.startsWith(p) : timeZone === p));

const toDate = (at: string | number | Date): Date | null => {
  const d = at instanceof Date ? at : new Date(at);
  return Number.isNaN(d.getTime()) ? null : d;
};

const pad = (n: number) => String(n).padStart(2, "0");

/** Hours and minutes written the city's way: "7:30 PM" or "19:30". */
export function clockText(hour: number, minute: number, twelve: boolean): string {
  if (!twelve) return `${pad(hour)}:${pad(minute)}`;
  return `${hour % 12 === 0 ? 12 : hour % 12}:${pad(minute)} ${hour < 12 ? "AM" : "PM"}`;
}

/** The wall clock at the hall: its date and time parts, read in the hall's zone. */
export function hallParts(at: string | number | Date, timeZone: string | null | undefined) {
  const d = toDate(at);
  if (!d) return null;
  const zone = hallZone(timeZone);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? NaN);
  // Some engines write midnight as hour 24 even with h23.
  return { zone, year: get("year"), month: get("month"), day: get("day"), hour: get("hour") % 24, minute: get("minute") };
}

/** "7:30 PM" (Toronto) or "19:30" (Berlin): the time on the hall's clock. Empty for a bad time. */
export function hallTime(at: string | number | Date, timeZone: string | null | undefined): string {
  const p = hallParts(at, timeZone);
  return p ? clockText(p.hour, p.minute, usesTwelveHour(p.zone)) : "";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The hall's calendar day, as 2026-12-27. Empty for a bad time. */
export function hallDayKey(at: string | number | Date, timeZone: string | null | undefined): string {
  const p = hallParts(at, timeZone);
  return p ? `${p.year}-${pad(p.month)}-${pad(p.day)}` : "";
}

/** "Sat, Dec 27": the day on the hall's calendar. Empty for a bad time. */
export function hallDay(at: string | number | Date, timeZone: string | null | undefined): string {
  const p = hallParts(at, timeZone);
  if (!p) return "";
  // Noon UTC on that calendar day names its weekday without any zone moving it.
  const weekday = DAYS[new Date(Date.UTC(p.year, p.month - 1, p.day, 12)).getUTCDay()];
  return `${weekday}, ${MONTHS[p.month - 1]} ${p.day}`;
}

/** "Sat, Dec 27, 7:30 PM": day and time on the hall's clock. Empty for a bad time. */
export function hallWhen(at: string | number | Date, timeZone: string | null | undefined): string {
  const day = hallDay(at, timeZone);
  return day ? `${day}, ${hallTime(at, timeZone)}` : "";
}

/** A posted "HH:MM" wall-clock time ("18:00", 24:00 allowed for midnight), or null when it isn't one. */
function wallParts(hhmm: string): { hour: number; minute: number } | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour > 24 || minute > 59) return null;
  return { hour: hour % 24, minute };
}

/**
 * A "HH:MM" opening time typed for the hall ("18:00") written the city's way ("6:00 PM" or
 * "18:00"). Opening hours are already the hall's own clock, so no zone moves them. Empty when
 * it isn't a time.
 */
export function hallHour(hhmm: string, timeZone: string | null | undefined): string {
  const p = wallParts(hhmm);
  return p ? clockText(p.hour, p.minute, usesTwelveHour(hallZone(timeZone))) : "";
}

/** A posted "HH:MM" time on a 12 hour clock ("18:00" is "6:00 PM"), with no hall to ask. Empty when it isn't a time. */
export function wallClock(hhmm: string): string {
  const p = wallParts(hhmm);
  return p ? clockText(p.hour, p.minute, true) : "";
}
