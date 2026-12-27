// GET /api/v1/events/upcoming: upcoming events across listed pool halls, for the phone app's
// Events tab (journey H2). Anyone, signed in or not; any Authorization header is ignored, so
// the answer can sit in the edge cache. Errors use contract.ts's codes and shape.
//
//   GET /api/v1/events/upcoming?latitude=&longitude=&radiusKm=&from=&to=&game=
//   GET /api/v1/events/upcoming?city=&from=&to=&game=
//
// Which halls: the venue finder's own search (checkFinderQuery): near a point when both
// latitude and longitude are given (radiusKm 1 to 250, default 25), otherwise in a city. At
// most 50 halls, as the finder. Hidden halls never appear.
// Which events: each hall's one upcoming list, as its page shows it (the posted events still
// upcoming or running, and the Runout events put at the hall, dated today or later at the
// hall), ending at or after `from` and starting at or before `to`. A Runout event with only a
// day runs to the end of that day. `from` and `to` are ISO
// dates (2027-01-08, read as UTC midnight) or ISO date-times. `from` defaults to now and is
// never earlier than now; `to` defaults to 60 days after `from` and may be at most 366 days
// after it. In start order, then by hall, at most MAX_UPCOMING; `truncated` says more matched.
// `game`: one of GAME_TYPES (@runout/domain/rating), or left out. Posted events carry no game
// yet, so a known game is accepted and not applied (`gameApplied: false`); an unknown one is
// refused. Whether events get a game is an open decision.
// Runout events: a posted event with an eventId carries the tournament's public sign-up
// summary (the same read as GET /api/v1/events/:id/signup), without the confirmed names, or
// null when that event takes no sign-ups.

import type { SignupSummary } from "./contract.ts";

/** The most events one answer lists. */
export const MAX_UPCOMING = 100;
/** `to`'s default distance after `from`. */
export const DEFAULT_UPCOMING_DAYS = 60;
/** The widest window one call may ask for. */
export const MAX_UPCOMING_DAYS = 366;

/**
 * A short shared cache, like /rev's: halls' posted events change rarely and spots left are
 * read again from /signup for the rows on screen. Errors are never cached (no-store).
 */
export const UPCOMING_CACHE_CONTROL = "public, max-age=0, s-maxage=15";

/** The hall an event is at: what a list row needs, not the whole profile. */
export type UpcomingHall = {
  id: string;
  name: string;
  addressLine: string;
  city: string;
  region: string;
  timezone: string;
  /** Km from the searched point; null when searching by city. */
  distanceKm: number | null;
};

/** A Runout event's public sign-up summary, without the confirmed players' names. */
export type UpcomingRunout = Omit<SignupSummary, "confirmed"> & {
  confirmed: number;
  /** Null: no limit on spots. */
  spotsLeft: number | null;
};

export type UpcomingEvent = {
  /** The hall's posted event's id, or runout-<eventId> for a Runout event at the hall. */
  id: string;
  title: string;
  startsAt: string;
  endsAt: string | null;
  note: string;
  /** The Runout event's id, when the hall linked one: the app opens /event/<eventId>. */
  eventId: string | null;
  hall: UpcomingHall;
  /** Null without an eventId, or when that event takes no sign-ups. */
  runout: UpcomingRunout | null;
  /** The hall page's own kind for the row (VenueEvent's): posted by the hall, or a Runout event at the hall. */
  kind: "posted" | "runout";
  /** Only the day is known (2027-01-08): show the day, no time. Null otherwise. */
  day: string | null;
};

export type UpcomingReply = {
  mode: "near" | "city";
  /** The city as searched (mode city), else null. */
  city: string | null;
  from: string;
  to: string;
  /** The game asked for, or null. */
  game: string | null;
  /** Always false for now: events have no game field yet. */
  gameApplied: false;
  /** How many halls were searched. */
  halls: number;
  events: UpcomingEvent[];
  /** More events matched than MAX_UPCOMING. */
  truncated: boolean;
};
