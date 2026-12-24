// How Runout writes a time of day and a day, for every screen (web and phone): always in the
// pool hall's own time zone, never the server's or the device's, and always the same way:
// "7:30 PM" (not "7:30 p.m." or "19:30") and "Sat, Dec 27". A tournament seeded at 7:30 PM
// Toronto time reads 7:30 PM on a phone in Vancouver and on a server in UTC.
// Pure: Intl only, no locale of the device (the words are English, like the rest of the app).

type When = string | number | Date;

const formatters = new Map<string, Intl.DateTimeFormat>();

/** One cached formatter per zone and kind (Intl formatters are slow to build). */
function formatter(timezone: string, kind: "clock" | "day" | "key"): Intl.DateTimeFormat {
  const id = `${kind}|${timezone}`;
  let f = formatters.get(id);
  if (!f) {
    const options: Intl.DateTimeFormatOptions =
      kind === "clock"
        ? { timeZone: timezone, hour: "numeric", minute: "2-digit", hourCycle: "h12" }
        : kind === "day"
          ? { timeZone: timezone, weekday: "short", month: "short", day: "numeric" }
          : { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" };
    f = new Intl.DateTimeFormat("en-US", options);
    formatters.set(id, f);
  }
  return f;
}

const instant = (at: When): Date => (at instanceof Date ? at : new Date(at));

/** Whether a time zone name is one Intl knows ("America/Toronto"). */
export function isTimeZone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

/** An unknown or empty zone falls back to UTC rather than throwing on a screen. */
const zone = (timezone: string) => (timezone && isTimeZone(timezone) ? timezone : "UTC");

/** "7:30 PM": the clock time of a moment in the hall's time zone. Empty for a time that isn't one. */
export function clockTime(at: When, timezone: string): string {
  const d = instant(at);
  if (Number.isNaN(d.getTime())) return "";
  const p = Object.fromEntries(formatter(zone(timezone), "clock").formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.hour}:${p.minute} ${String(p.dayPeriod ?? "").toUpperCase()}`.trim();
}

/** "Sat, Dec 27": the day of a moment in the hall's time zone. Empty for a time that isn't one. */
export function dayLabel(at: When, timezone: string): string {
  const d = instant(at);
  if (Number.isNaN(d.getTime())) return "";
  const p = Object.fromEntries(formatter(zone(timezone), "day").formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.weekday}, ${p.month} ${p.day}`;
}

/** "Sat, Dec 27, 7:30 PM". */
export function dayAndTime(at: When, timezone: string): string {
  const day = dayLabel(at, timezone);
  return day ? `${day}, ${clockTime(at, timezone)}` : "";
}

/** "2026-12-27": the calendar day of a moment in the hall's time zone, for comparing days. */
export function localDay(at: When, timezone: string): string {
  const d = instant(at);
  if (Number.isNaN(d.getTime())) return "";
  const p = Object.fromEntries(formatter(zone(timezone), "key").formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** "6:00 PM": a wall-clock time as a hall posts its hours ("18:00", 24-hour, no zone). Empty when it isn't one. */
export function wallClock(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return "";
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59) return "";
  const h24 = h % 24;
  const period = h24 < 12 ? "AM" : "PM";
  return `${h24 % 12 === 0 ? 12 : h24 % 12}:${m[2]} ${period}`;
}
