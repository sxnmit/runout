// The venue editor's form state and its conversions, kept out of React so
// they can be tested: a profile from the server becomes text fields, and the
// fields become the body the server checks (the domain's checkVenueProfile
// says what is wrong, by field). Also how hours and events are shown.

import { TABLE_SIZES, type DayHours, type TableSize } from "@runout/domain/venue-finder";

// The form and its conversions live in @runout/api/venue-form, shared with the phone's editor.
export { blankForm, bodyOf, formOf, type DayForm, type VenueForm } from "@runout/api/venue-form";

/** "6:00 PM to 2:00 AM", or "Closed". */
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

/** An event's date and time in the venue's own time zone, as people there read it. */
export function eventWhen(startsAt: string, timezone: string, locale = "en-CA"): string {
  return new Date(startsAt).toLocaleString(locale, { timeZone: timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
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
