// The words for a hall's one upcoming list, shared by the web (the hall page /venues/<id>, its
// editor /venues/manage/<id> and the upcoming events page /events) and the phone (the hall
// screen and the Events tab), so both say the same thing about the same row. Browser-safe and
// pure: the contract's types only.
//
// Each row is one of two kinds (VenueEvent.kind): a Runout event at the hall, listed by
// itself, which opens its sign-up page; or an event the hall's staff posted by hand, for what
// Runout doesn't run. A Runout event without a start time has only a day (VenueEvent.day):
// the day is shown, never a made-up midnight.

import type { VenueEvent } from "./venue-finder-contract.ts";

type Row = Pick<VenueEvent, "kind" | "startsAt" | "day" | "eventId">;

const DAY_ONLY: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" };

/** The hall's zone, or the server's default (America/Toronto) when the stored one isn't a zone this runtime knows, so one bad row can't throw. */
export function shownZone(timezone: string): string {
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: timezone });
    return timezone;
  } catch {
    return "America/Toronto";
  }
}

/** "Sun, Dec 20" for a YYYY-MM-DD day, whatever the reader's zone. */
export function dayText(day: string, locale = "en-CA"): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString(locale, { timeZone: "UTC", ...DAY_ONLY });
}

/** When, in the hall's own time zone: "Sat, Dec 19, 6:00 p.m.", or only "Sun, Dec 20" for a day-only Runout event. */
export function hallEventWhen(e: Pick<Row, "startsAt" | "day">, timezone: string, locale = "en-CA"): string {
  if (e.day) return dayText(e.day, locale);
  return new Date(e.startsAt).toLocaleString(locale, { timeZone: shownZone(timezone), ...DAY_ONLY, hour: "numeric", minute: "2-digit" });
}

/** The words in a list's time column when a Runout event has only a day. */
export const NO_TIME = "Time not set";

/** The time alone, for a row under a day heading: "7:00 p.m.", or NO_TIME for a day-only Runout event. */
export function hallEventTime(e: Pick<Row, "startsAt" | "day">, timezone: string, locale = "en-CA"): string {
  if (e.day) return NO_TIME;
  return new Date(e.startsAt).toLocaleTimeString(locale, { timeZone: shownZone(timezone), hour: "numeric", minute: "2-digit" });
}

/** The row's kind, in words: what every reader sees beside the title. */
export function kindText(e: Pick<Row, "kind">): string {
  return e.kind === "runout" ? "Runout event" : "Posted by the hall";
}

/** The words on a Runout row's button on the phone: Live now while it runs, else Sign up. */
export const runoutAction = (e: Pick<VenueEvent, "live">): string => (e.live ? "Live now" : "Sign up");

/** What the hall's staff are told about a row in their editor. */
export function ownerRowText(e: Pick<VenueEvent, "kind" | "postedIds" | "eventId">): string {
  if (e.kind === "runout") {
    return e.postedIds.length > 0
      ? "Runs here on Runout, so it's listed by itself. Your earlier post of it is folded in (its note shows on the row)."
      : "Runs here on Runout, so it's listed by itself. Its director keeps it up to date.";
  }
  return e.eventId ? "Posted by you, linked to a Runout event at no hall yet." : "Posted by you.";
}

/** The editor's line for Runout events at the hall that aren't listed yet. Null when there are none. */
export function undatedText(n: number): string | null {
  if (n <= 0) return null;
  return `${n === 1 ? "1 Runout event" : `${n} Runout events`} at this hall ${n === 1 ? "has" : "have"} no date yet, so ${n === 1 ? "it isn't" : "they aren't"} listed. ${n === 1 ? "It shows" : "They show"} here once ${n === 1 ? "its director adds one" : "their directors add one"}.`;
}

/** Above the editor's form: what to post by hand, and what not to. */
export const POST_HINT = "Runout events at this hall show on your list by themselves. Post here what Runout doesn't run: a league night, a jackpot, a closed day.";

/** The code field's label in the editor's form. */
export const CODE_LABEL = "Runout event code (optional, only for an event that isn't at a hall yet)";

/** The Remove button's words for a Runout row that has an earlier post folded in. */
export const REMOVE_POST = "Remove your old post";
