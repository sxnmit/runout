// The server calls behind each Home card, through lib/api.ts only. Each returns one outcome
// for its card and never throws, so one card's failure stays in that card.
// The api is passed in so tests run these against a stand-in server.

import type { SignupSummary } from "@runout/api/contract";
import type { FinderReply, FinderResult, VenueDetailReply } from "@runout/api/venue-finder-contract";
import { route, type Api, type ApiCall } from "../../lib/api.ts";
import type { SignupCode } from "../../lib/signup-codes.ts";
import {
  localDay,
  nearHalls,
  nearYou,
  nextMatches,
  nextUp,
  nextUpFailed,
  roundCoord,
  seasonsToAsk,
  venuesToAsk,
  type LeagueMatch,
  type MyLeagues,
  type NearYouItem,
  type NextUpItem,
  type Schedule,
} from "./model.ts";

/** A card's data, or the words to show in its place. */
export type CardOutcome<T> = { ok: true; data: T } | { ok: false; message: string };

const failed = (call: ApiCall<unknown>): CardOutcome<never> => ({ ok: false, message: call.ok ? "" : call.message });

/** Next up: the summary of each event the phone holds a sign-up code for. Codes are never sent. */
export async function loadNextUp(api: Api, codes: SignupCode[], now: Date, signal?: AbortSignal): Promise<CardOutcome<NextUpItem[]>> {
  const summaries = new Map<string, ApiCall<SignupSummary | null>>();
  await Promise.all(
    codes.map(async (c) => {
      summaries.set(c.eventId, await api.get<SignupSummary | null>(route`/events/${c.eventId}/signup`, { auth: "none", signal }));
    }),
  );
  if (nextUpFailed(codes, summaries)) {
    const first = summaries.get(codes[0].eventId);
    return { ok: false, message: first && !first.ok ? first.message : "Couldn't check your sign-ups." };
  }
  return { ok: true, data: nextUp(codes, summaries, localDay(now)) };
}

/** Where Near you looks: the phone's position (rounded before it's sent) or a typed city. */
export type Place = { kind: "near"; latitude: number; longitude: number } | { kind: "city"; city: string };

/** `halls` (the nearest few, from the same finder answer) is left out when the finder found none. */
export type NearYouData = { items: NearYouItem[]; venues: number; halls?: FinderResult[] };

/** Near you: the finder's nearest halls with events, then each one's event list. */
export async function loadNearYou(api: Api, place: Place, now: Date, signal?: AbortSignal): Promise<CardOutcome<NearYouData>> {
  const q = new URLSearchParams(
    place.kind === "near" ? { latitude: String(roundCoord(place.latitude)), longitude: String(roundCoord(place.longitude)) } : { city: place.city },
  );
  const found = await api.get<FinderReply>(`/finder?${q.toString()}`, { auth: "none", signal });
  if (!found.ok) return failed(found);
  const venues = venuesToAsk(Array.isArray(found.data?.results) ? found.data.results : []);
  const details = new Map<string, ApiCall<VenueDetailReply>>();
  await Promise.all(
    venues.map(async (v) => {
      details.set(v.id, await api.get<VenueDetailReply>(route`/venue-profiles/${v.id}`, { auth: "none", signal }));
    }),
  );
  // Venues said they had events but none could be read: that is a failure, not "nothing near you".
  if (venues.length > 0 && venues.every((v) => !details.get(v.id)?.ok)) {
    const first = details.get(venues[0].id);
    return { ok: false, message: first && !first.ok ? first.message : "Couldn't load events near you." };
  }
  const halls = nearHalls(found.data.results);
  return { ok: true, data: { items: nearYou(venues, details, now), venues: found.data.results.length, ...(halls.length ? { halls } : {}) } };
}

/**
 * My leagues: the signed-in account's teams, then each season's schedule. Answers ok with no
 * matches for an account on no team, so the card hides itself.
 */
export async function loadLeagues(api: Api, now: Date, signal?: AbortSignal): Promise<CardOutcome<LeagueMatch[]>> {
  const me = await api.get<MyLeagues>("/leagues/me", { auth: "required", signal });
  if (!me.ok) {
    // Signed out, or a server without leagues yet: nothing to show, not an error.
    if (me.code === "not-signed-in" || me.code === "use-legacy" || me.code === "no-server") return { ok: true, data: [] };
    return failed(me);
  }
  const seasons = seasonsToAsk(me.data);
  const schedules = new Map<string, ApiCall<Schedule>>();
  await Promise.all(
    seasons.map(async (s) => {
      schedules.set(s.seasonId, await api.get<Schedule>(route`/leagues/${s.leagueId}/seasons/${s.seasonId}/schedule`, { auth: "none", signal }));
    }),
  );
  if (seasons.length > 0 && seasons.every((s) => !schedules.get(s.seasonId)?.ok)) {
    const first = schedules.get(seasons[0].seasonId);
    return { ok: false, message: first && !first.ok ? first.message : "Couldn't load your league schedule." };
  }
  return { ok: true, data: nextMatches(me.data, schedules, localDay(now)) };
}
