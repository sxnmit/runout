// When a lives tournament starts: one time of day, the hall's own clock, kept as
// "HH:MM" on 24 hours ("19:30"), the way a web time picker writes it. "" means
// the director hasn't set one. It is public: the sign-up link, the live page, the
// board and the phone's event screens show it. Nothing here changes the format,
// the draw or any money.
//
// The time is the hall's wall clock on the event's date, so it is shown as is and
// never moved between time zones: a player in another zone reads the time the
// hall opens its tables.

/** What a start time that can't be kept is told. */
export const START_TIME_SHAPE = "Enter the start time like 7:30 PM.";

/** The field's hint where a time is typed (the phone has no time picker). */
export const START_TIME_HINT = "Like 7:30 PM. Leave it empty if there's no set time.";

/** The label every screen uses. */
export const START_TIME_LABEL = "Start time";

const STORED = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Why a stored start time can't be kept, or null when it can: missing, "" or
 * "HH:MM" from 00:00 to 23:59. The save route asks this (checkSave), so a time in
 * another shape never reaches the public pages.
 */
export function startTimeProblem(x: unknown): string | null {
  if (x === undefined || x === "") return null;
  if (typeof x !== "string" || !STORED.test(x)) return START_TIME_SHAPE;
  return null;
}

export type ReadStartTime = { ok: true; value: string } | { ok: false; problem: string };

/**
 * A start time as typed, read into the stored shape. Takes "7:30 PM", "7:30pm",
 * "7 pm", "7pm", "19:30", "1930" is refused (too easy to misread), "" is no time.
 * Without AM or PM, a time with minutes is read on 24 hours ("7:30" is 7:30 AM),
 * and an hour alone ("7") is refused, since nobody can tell which was meant.
 */
export function readStartTime(text: string): ReadStartTime {
  const s = text.trim().toLowerCase().replace(/\./g, "").replace(/\s+/g, " ");
  if (s === "") return { ok: true, value: "" };
  const m = /^(\d{1,2})(?::(\d{2}))? ?(am|pm|a|p)?$/.exec(s);
  if (!m) return { ok: false, problem: START_TIME_SHAPE };
  const hour = Number(m[1]);
  const minute = m[2] === undefined ? 0 : Number(m[2]);
  const half = m[3]?.[0] as "a" | "p" | undefined;
  if (minute > 59) return { ok: false, problem: START_TIME_SHAPE };
  let h: number;
  if (half) {
    if (hour < 1 || hour > 12) return { ok: false, problem: START_TIME_SHAPE };
    h = hour % 12 + (half === "p" ? 12 : 0);
  } else {
    if (m[2] === undefined || hour > 23) return { ok: false, problem: START_TIME_SHAPE };
    h = hour;
  }
  return { ok: true, value: `${String(h).padStart(2, "0")}:${String(minute).padStart(2, "0")}` };
}

/**
 * A stored start time as people read it on this device's clock ("7:30 PM", or
 * "19:30" where the device's language uses 24 hours). "" for no time or one that
 * can't be read, so a bad stored value is never shown.
 */
export function formatStartTime(stored: string | undefined | null, locale?: string): string {
  if (!stored || startTimeProblem(stored) !== null) return "";
  const [h, m] = stored.split(":").map(Number);
  // Any fixed day works: only the hour and minute are shown, in no time zone.
  const at = new Date(Date.UTC(2000, 0, 1, h, m));
  return at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
}

/** "Starts 7:30 PM", or "" with no time: the one line every event screen shows. */
export function startsLine(stored: string | undefined | null, locale?: string): string {
  const t = formatStartTime(stored, locale);
  return t ? `Starts ${t}` : "";
}
