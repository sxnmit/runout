// What each Home card shows, worked out from the server's replies and what the phone keeps.
// Pure, with the clock passed in, so tests check every card's choice without a phone.
// The cards (cards.tsx) only draw these.

import type { SignupSummary } from "@runout/api/contract";
import type { FinderResult, VenueDetailReply } from "@runout/api/venue-finder-contract";
import { hallDay, hallDayKey, hallParts, hallTime, HOME_ZONE } from "@runout/domain/hall-time";
import { isUpcoming } from "@runout/domain/venue-finder";
import type { ApiCall } from "../../lib/api.ts";
import type { RecentEvent } from "../../lib/recent-events.ts";
import type { SignupCode } from "../../lib/signup-codes.ts";

// ---- Days and times -------------------------------------------------------------------

/** A date's day on this phone's clock, as YYYY-MM-DD. */
export function localDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** A YYYY-MM-DD day as midnight on this phone's clock, or null when it isn't one. */
function dayStart(day: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return localDay(d) === day ? d : null;
}

/** Whole days from `today` to `day` (both YYYY-MM-DD), or null. */
export function daysUntil(day: string, today: string): number | null {
  const a = dayStart(today);
  const b = dayStart(day);
  if (!a || !b) return null;
  // Round: a day across a clock change is 23 or 25 hours long.
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

/**
 * "Today", "Tomorrow", the weekday for the rest of this week, else a short date, in the phone's
 * own language. `locale` is for tests; the app leaves it out.
 */
export function dayLabel(day: string, today: string, locale?: string): string | null {
  const n = daysUntil(day, today);
  const d = dayStart(day);
  if (n === null || !d) return null;
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n > 1 && n < 7) return new Intl.DateTimeFormat(locale, { weekday: "long" }).format(d);
  const sameYear = day.slice(0, 4) === today.slice(0, 4);
  return new Intl.DateTimeFormat(locale, { weekday: "short", month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) }).format(d);
}

/** A start time as "Today, 7:00 PM" or "Fri, Jan 9, 19:00", in the phone's 12 or 24 hour clock. */
export function whenLabel(iso: string, now: Date, locale?: string): string | null {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const at = new Date(t);
  const day = dayLabel(localDay(at), localDay(now), locale);
  const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(at);
  return day ? `${day}, ${time}` : time;
}

/**
 * A start time split for a list's time column: the clock time big, the day small under it
 * ("Today", "Fri"). Given the hall's time zone (always, for an event at a hall), both are read
 * on the hall's clock and written the hall's city's way ("7:30 PM"), never the phone's zone.
 * Without one, the phone's own clock and 12 or 24 hours. Null when the time isn't one.
 */
export function timeParts(iso: string, now: Date, locale?: string, timeZone?: string | null): { time: string; day: string | null } | null {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const at = new Date(t);
  if (timeZone) {
    const n = daysUntil(hallDayKey(at, timeZone), hallDayKey(now, timeZone));
    const label = hallDay(at, timeZone); // "Sat, Dec 27"
    const day = n === 0 ? "Today" : n === 1 ? "Tomorrow" : n !== null && n > 1 && n < 7 ? label.slice(0, 3) : label.slice(5);
    return { time: hallTime(at, timeZone), day };
  }
  const n = daysUntil(localDay(at), localDay(now));
  const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(at);
  const day =
    n === 0
      ? "Today"
      : n === 1
        ? "Tomorrow"
        : n !== null && n > 1 && n < 7
          ? new Intl.DateTimeFormat(locale, { weekday: "short" }).format(at)
          : new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(at);
  return { time, day };
}

/** "Tonight, 7:30 PM", "Sat, 7:30 PM": when an event at a hall starts, on the hall's clock. */
export function hallStartLabel(iso: string, now: Date, timeZone: string | null | undefined): string | null {
  const p = timeParts(iso, now, undefined, timeZone ?? HOME_ZONE);
  if (!p) return null;
  const evening = (hallParts(iso, timeZone)?.hour ?? 0) >= 17;
  const day = p.day === "Today" && evening ? "Tonight" : p.day;
  return day ? `${day}, ${p.time}` : p.time;
}

// ---- Welcome --------------------------------------------------------------------------

/** The welcome card shows only to someone signed out with nothing on this phone yet. */
export function showWelcome(x: { signedIn: boolean; codes: number; recent: number }): boolean {
  return !x.signedIn && x.codes === 0 && x.recent === 0;
}

// ---- Next up --------------------------------------------------------------------------

/** Where an event's sign-ups stand, from its public summary. */
export type EventState = "open" | "closed" | "started" | "unknown";

export type NextUpItem = {
  eventId: string;
  /** The event's name, or null when the server couldn't be asked. */
  name: string | null;
  date: string | null;
  /** The name the sign-up was made under, as typed. */
  signedUpAs: string;
  state: EventState;
};

export const NEXT_UP_MAX = 3;

export function eventState(s: SignupSummary): EventState {
  if (s.started) return "started";
  return s.open ? "open" : "closed";
}

/**
 * The phone's sign-ups for events still to come, soonest first. An event the server says is
 * gone (deleted, or no longer taking sign-ups) is left out: My sign-ups explains those. One
 * the server couldn't be asked about stays, as "unknown", so a dropped request hides nothing.
 */
export function nextUp(codes: SignupCode[], summaries: Map<string, ApiCall<SignupSummary | null>>, today: string): NextUpItem[] {
  const items: (NextUpItem & { savedAt: string })[] = [];
  for (const c of codes) {
    const reply = summaries.get(c.eventId);
    const base = { eventId: c.eventId, signedUpAs: c.name, savedAt: c.at };
    if (!reply || !reply.ok) {
      if (reply && !reply.ok && reply.code === "not-found") continue;
      items.push({ ...base, name: null, date: null, state: "unknown" });
      continue;
    }
    const s = reply.data;
    if (!s) continue;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(s.date) ? s.date : null;
    // An event whose day has passed is over for Home (My sign-ups keeps it under Past).
    if (date && date < today) continue;
    items.push({ ...base, name: s.name.trim() || null, date, state: eventState(s) });
  }
  // Soonest day first; an event with no day after the dated ones; then the newest sign-up.
  items.sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999") || b.savedAt.localeCompare(a.savedAt));
  return items.slice(0, NEXT_UP_MAX).map((i) => ({ eventId: i.eventId, name: i.name, date: i.date, signedUpAs: i.signedUpAs, state: i.state }));
}

/** Whether Next up failed as a whole: every lookup got no answer, so the card shows its error. */
export function nextUpFailed(codes: SignupCode[], summaries: Map<string, ApiCall<SignupSummary | null>>): boolean {
  if (codes.length === 0) return false;
  return codes.every((c) => {
    const r = summaries.get(c.eventId);
    return !r || (!r.ok && (r.code === "offline" || r.code === "timeout" || r.code === "bad-reply" || r.code === "no-server"));
  });
}

export const STATE_WORDS: Record<EventState, string> = {
  open: "Sign-ups open",
  closed: "Sign-ups closed",
  started: "Under way",
  unknown: "Couldn't check just now",
};

// ---- Recent ---------------------------------------------------------------------------

export const RECENT_SHOWN = 5;

/** The recent events Home lists: newest first, at most RECENT_SHOWN. */
export const recentShown = (list: RecentEvent[]): RecentEvent[] => list.slice(0, RECENT_SHOWN);

/** A recent event's title: its name, else its id. */
export const recentTitle = (e: { eventId: string; name: string | null }): string => e.name ?? `Event ${e.eventId}`;

// ---- Near you -------------------------------------------------------------------------

export type NearYouItem = {
  key: string;
  title: string;
  startsAt: string;
  venueId: string;
  venueName: string;
  city: string;
  distanceKm: number | null;
  /** The hall's time zone: every time on Home is read on the hall's clock. */
  timezone: string;
  /** The Runout event it is, when the venue linked one: the app opens /event/<id>. */
  eventId: string | null;
};

/**
 * Where Near you looks when the person has saved no city and shared no position: Runout's home
 * city, so Home opens on real events instead of a city box. Change still picks another.
 */
export const DEFAULT_CITY = "Toronto";

/** Halls listed under "Halls near you", from the same finder answer (no extra request). */
export const NEAR_HALLS = 2;
export const nearHalls = (results: FinderResult[]): FinderResult[] => results.slice(0, NEAR_HALLS);

/** Venues looked up for their event list, nearest first. Each costs one request. */
export const NEAR_VENUES = 4;
export const NEAR_EVENTS = 5;

/** The finder's venues worth asking for their events: those with any coming up, in the finder's order. */
export const venuesToAsk = (results: FinderResult[]): FinderResult[] => results.filter((r) => r.upcomingEvents > 0).slice(0, NEAR_VENUES);

/** The next events at those venues, soonest first. A venue whose lookup failed is skipped. */
export function nearYou(venues: FinderResult[], details: Map<string, ApiCall<VenueDetailReply>>, now: Date): NearYouItem[] {
  const items: NearYouItem[] = [];
  for (const v of venues) {
    const reply = details.get(v.id);
    if (!reply || !reply.ok) continue;
    for (const e of reply.data.events) {
      if (!Number.isFinite(Date.parse(e.startsAt)) || !isUpcoming(e, now.getTime())) continue;
      items.push({
        key: `${v.id}:${e.id}`,
        title: e.title,
        startsAt: e.startsAt,
        venueId: v.id,
        venueName: reply.data.venue.name,
        city: reply.data.venue.city,
        distanceKm: v.distanceKm,
        timezone: reply.data.venue.timezone,
        eventId: e.eventId,
      });
    }
  }
  return items.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.key.localeCompare(b.key)).slice(0, NEAR_EVENTS);
}

/** "2.4 km" or "12 km", or null when the finder gave no distance (a city search). */
export function distanceLabel(km: number | null): string | null {
  if (km === null || !Number.isFinite(km)) return null;
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

/**
 * A position rounded to about a kilometre before it goes to the finder: enough to sort halls
 * by distance, without sending where the phone is to the metre.
 */
export const roundCoord = (n: number): number => Math.round(n * 100) / 100;

// ---- My leagues -----------------------------------------------------------------------

/** The parts of GET /api/v1/leagues/me that Home reads (packages/db/src/league/privacy.ts). */
export type MyLeagueRow = {
  rosterId: string;
  leftAt: string | null;
  team: { id: string; name: string; withdrawn: boolean };
  season: { id: string; name: string; status: string };
  league: { id: string; name: string; archived: boolean };
};
export type MyLeagues = { rows: MyLeagueRow[] };

/** The parts of GET /api/v1/leagues/:leagueId/seasons/:seasonId/schedule that Home reads. */
export type ScheduleFixture = {
  id: string;
  playDate: string;
  status: string;
  home: { id: string; name: string };
  away: { id: string; name: string } | null;
};
export type Schedule = { fixtures: ScheduleFixture[] };

export type SeasonRef = { leagueId: string; seasonId: string };

/** Seasons in play whose schedules are worth asking for. */
export const SEASONS_MAX = 3;

/** The teams the account is on now, in seasons that are being played. */
export function currentTeams(me: MyLeagues): MyLeagueRow[] {
  const rows = Array.isArray(me?.rows) ? me.rows : [];
  return rows.filter((r) => r.leftAt === null && !r.team.withdrawn && !r.league.archived && (r.season.status === "running" || r.season.status === "playoffs"));
}

/** The seasons to fetch, one each, at most SEASONS_MAX. */
export function seasonsToAsk(me: MyLeagues): SeasonRef[] {
  const out: SeasonRef[] = [];
  for (const r of currentTeams(me)) {
    if (out.some((s) => s.seasonId === r.season.id)) continue;
    out.push({ leagueId: r.league.id, seasonId: r.season.id });
  }
  return out.slice(0, SEASONS_MAX);
}

export type LeagueMatch = {
  key: string;
  leagueId: string;
  leagueName: string;
  teamName: string;
  /** The other team, or null for a bye. */
  opponent: string | null;
  home: boolean;
  playDate: string;
};

/** Each current team's next scheduled match from today, soonest first. */
export function nextMatches(me: MyLeagues, schedules: Map<string, ApiCall<Schedule>>, today: string): LeagueMatch[] {
  const out: LeagueMatch[] = [];
  for (const r of currentTeams(me)) {
    const reply = schedules.get(r.season.id);
    if (!reply || !reply.ok || !Array.isArray(reply.data?.fixtures)) continue;
    const next = reply.data.fixtures
      .filter((f) => f.status === "scheduled" && f.playDate >= today && (f.home.id === r.team.id || f.away?.id === r.team.id))
      .sort((a, b) => a.playDate.localeCompare(b.playDate))[0];
    if (!next) continue;
    const home = next.home.id === r.team.id;
    out.push({
      key: r.rosterId,
      leagueId: r.league.id,
      leagueName: r.league.name,
      teamName: r.team.name,
      opponent: home ? (next.away?.name ?? null) : next.home.name,
      home,
      playDate: next.playDate,
    });
  }
  return out.sort((a, b) => a.playDate.localeCompare(b.playDate) || a.key.localeCompare(b.key));
}
