// What the web home page (app/page.tsx, v1 look) shows from the public reads the phone app
// uses: GET /api/v1/events/upcoming (tonight's events and any live one), the venue finder (halls
// near you) and the leaderboard. Pure rules here so they can be tested; the page only draws them.
// Every time is the hall's own clock (@runout/domain/hall-time).

import type { ApiReply } from "@runout/api/contract";
import type { UpcomingEvent, UpcomingReply, UpcomingRunout } from "@runout/api/upcoming-contract";
import type { FinderResult } from "@runout/api/venue-finder-contract";
import { hallDay, hallDayKey, hallTime } from "@runout/domain/hall-time";

/** The city the home page shows until someone picks another on the venue finder (the demo build's city). */
export const HOME_CITY = "Toronto";

/** How far ahead the home page looks for events: tonight, or the next ones when tonight is empty. */
export const HOME_DAYS = 14;

/** A Runout event that has started and hasn't ended: the one the home page leads with. */
export function isLive(e: UpcomingEvent, now: number): boolean {
  if (!e.runout?.started) return false;
  if (Date.parse(e.startsAt) > now) return false;
  return e.endsAt === null || Date.parse(e.endsAt) > now;
}

/** Whether an event starts on today's date at its own hall (the hall's clock, not the device's). */
export const isTonight = (e: UpcomingEvent, now: number): boolean => hallDayKey(e.startsAt, e.hall.timezone) === hallDayKey(now, e.hall.timezone);

export type HomeEvents = { live: UpcomingEvent[]; tonight: UpcomingEvent[]; later: UpcomingEvent[] };

/** The events split the way the page shows them, each in start order (the route's order). */
export function splitEvents(events: readonly UpcomingEvent[], now: number): HomeEvents {
  const out: HomeEvents = { live: [], tonight: [], later: [] };
  for (const e of events) {
    if (isLive(e, now)) out.live.push(e);
    else if (Date.parse(e.startsAt) >= now - 60 * 60 * 1000 && isTonight(e, now)) out.tonight.push(e);
    else if (Date.parse(e.startsAt) > now) out.later.push(e);
  }
  return out;
}

/** Where an event's row goes: the live view once it runs, the sign-up page before, the hall page for a night with no Runout event. */
export function eventHref(e: UpcomingEvent, now: number): string {
  if (!e.eventId) return `/venues/${encodeURIComponent(e.hall.id)}`;
  const id = encodeURIComponent(e.eventId);
  return isLive(e, now) ? `/live/${id}` : `/join/${id}`;
}

/** "7:30 PM" on the hall's clock. */
export const eventTime = (e: UpcomingEvent): string => hallTime(e.startsAt, e.hall.timezone);

/** "Sat, Dec 27" on the hall's clock. */
export const eventDay = (e: UpcomingEvent): string => hallDay(e.startsAt, e.hall.timezone);

/** The short state of a Runout event's sign-ups for a row: "6 spots left", "Full", or how many are in. Null with nothing to say. */
export function spotsText(r: UpcomingRunout | null): string | null {
  if (!r) return null;
  if (r.started) return r.confirmed === 1 ? "1 player" : `${r.confirmed} players`;
  if (r.spotsLeft === 0) return r.waitlisted > 0 ? "Full · waiting list" : "Full";
  if (r.spotsLeft !== null) return r.spotsLeft === 1 ? "1 spot left" : `${r.spotsLeft} spots left`;
  if (r.confirmed > 0) return `${r.confirmed} signed up`;
  return r.open ? "Sign-ups open" : null;
}

/** "$20 entry", or "Free". Null without a Runout event. */
export function entryText(r: UpcomingRunout | null): string | null {
  if (!r) return null;
  return r.entryFee > 0 ? `$${r.entryFee} entry` : "Free";
}

/** The halls to show: open ones first, then those with events coming up, at most `n`. */
export function hallsToShow(results: readonly FinderResult[], n = 3): FinderResult[] {
  return [...results]
    .map((h, i) => ({ h, i }))
    .sort((a, b) => Number(b.h.openNow) - Number(a.h.openNow) || b.h.upcomingEvents - a.h.upcomingEvents || a.i - b.i)
    .slice(0, n)
    .map((x) => x.h);
}

/** The upcoming route's path for a city, `days` ahead, with `to` rounded up to the hour so the edge cache's key holds for an hour (as the phone does). */
export function upcomingPath(city: string, days: number, now: number): string {
  const hour = 60 * 60 * 1000;
  const p = new URLSearchParams({ city, to: new Date(Math.ceil((now + days * 24 * hour) / hour) * hour).toISOString() });
  return `/api/v1/events/upcoming?${p.toString()}`;
}

export type Loaded<T> = { status: "loading" } | { status: "ready"; data: T } | { status: "failed" };

/** Reads the upcoming events. Never throws: a failure, an outage or the route not switched on all read as failed. */
export async function fetchUpcoming(city: string, now: number, opts: { fetch?: typeof fetch; signal?: AbortSignal } = {}): Promise<Loaded<UpcomingReply>> {
  try {
    const res = await (opts.fetch ?? fetch)(upcomingPath(city, HOME_DAYS, now), { signal: opts.signal });
    const body = (await res.json()) as ApiReply<UpcomingReply>;
    return res.ok && "data" in body ? { status: "ready", data: body.data } : { status: "failed" };
  } catch {
    return { status: "failed" };
  }
}

/**
 * A hall's mark on its felt tile: the first letters of its first two words ("The Break Room" is
 * "BR", "Shy Lounge" is "SL"), so the tile never reads like a table number (review 2). "The" and
 * "A" are skipped; a one-word name gives one letter.
 */
export function hallInitials(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  const kept = words.length > 1 ? words.filter((w) => !/^(the|a)$/i.test(w)) : words;
  return (kept.length > 0 ? kept : words)
    .slice(0, 2)
    .map((w) => [...w][0]!.toUpperCase())
    .join("");
}
