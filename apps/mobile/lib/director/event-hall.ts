// The phone's calls for a director's event at a hall (docs/decisions/0050-event-at-a-hall.md),
// through lib/api.ts only, the same routes as the web's membership client. The words and steps
// are @runout/domain/director/event-hall's, shared with the web. Pure: the Api is passed in, so
// Node tests record every call.
//
//   director (Sign-ups tab)   read with the director key alone; ask, take back and take off
//                             with the signed-in token (auth: required)
//   hall (Hall requests)      the halls this account owns or manages (GET /venues), each one's
//                             waiting requests, Accept and Turn down

import type { MyVenuesReply } from "@runout/api/contract";
import type { FinderReply } from "@runout/api/venue-finder-contract";
import { hallsRun, pickable, type Answer, type HallCalls, type HallChoice, type HallRequestItem, type HallView } from "@runout/domain/director/event-hall";
import { route, type Api, type ApiCall } from "../api.ts";

export const hallStatePath = (id: string) => route`/memberships/events/${id}/hall`;
export const hallAskPath = (id: string) => route`/memberships/events/${id}/hall-request`;
export const eventVenuePath = (id: string) => route`/memberships/events/${id}/venue`;
export const hallRequestsPath = (venueId: string) => route`/memberships/venues/${venueId}/hall-requests`;
export const hallAnswerPath = (venueId: string, eventId: string, accept: boolean) =>
  `${route`/memberships/venues/${venueId}/hall-requests/${eventId}`}/${accept ? "accept" : "refuse"}`;
/** The screen where a hall's owner or manager answers. */
export const HALL_REQUESTS_SCREEN = "/venues/requests";

export const SIGN_IN_ROUTE = "/account/sign-in";

/** An ApiCall as the shared steps read it. */
const answer = <T>(r: ApiCall<T>): Answer<T> => (r.ok ? { ok: true, data: r.data } : { ok: false, message: r.message, status: r.status });

/** The director's card calls for one event. The key goes in the body only, never the address. */
export function phoneHallCalls(api: Api, id: string, directorKey: string): HallCalls {
  return {
    state: async () => answer(await api.post<HallView>(hallStatePath(id), { directorKey }, { auth: "none" })),
    ask: async (venueId) =>
      answer(await api.post<{ status: "linked" | "waiting" | "already"; venueName: string }>(hallAskPath(id), { venueId, directorKey }, { auth: "required" })),
    withdraw: async () => answer(await api.delete<{ status: "withdrawn" | "none" }>(hallAskPath(id), { directorKey }, { auth: "required" })),
    unlink: async () => answer(await api.put<unknown>(eventVenuePath(id), { venueId: null, directorKey }, { auth: "required" })),
  };
}

/** Halls in a city from the hall finder, the ones that can take an event first. No sign-in sent. */
export async function findHalls(api: Api, city: string): Promise<Answer<HallChoice[]>> {
  const r = await api.get<FinderReply>(`/finder?${new URLSearchParams({ city: city.trim() }).toString()}`, { auth: "none" });
  if (!r.ok) return { ok: false, message: r.code === "use-legacy" ? "The hall finder isn't switched on here yet." : r.message, status: r.status };
  return {
    ok: true,
    data: pickable(r.data.results.map((v) => ({ id: v.id, name: v.name, city: v.city, addressLine: v.addressLine, venueAccountId: v.venueAccountId }))),
  };
}

/** The venue accounts this account owns or manages (GET /venues); none when that can't be read. */
export async function myHallsRun(api: Api): Promise<ReadonlySet<string>> {
  const r = await api.get<MyVenuesReply>("/venues", { auth: "required" });
  return r.ok ? hallsRun(r.data.venues) : new Set();
}

export type HallWithRequests = { venueId: string; name: string; requests: HallRequestItem[] | null; problem: string | null };

/** Every hall this account owns or manages, with its waiting requests (plain staff answer none, so they aren't asked). */
export async function myHallRequests(api: Api): Promise<Answer<HallWithRequests[]>> {
  const mine = await api.get<MyVenuesReply>("/venues", { auth: "required" });
  if (!mine.ok) return answer(mine);
  const runs = mine.data.venues.filter((v) => v.role === "owner" || v.role === "manager");
  const out: HallWithRequests[] = [];
  for (const v of runs) {
    const r = await api.get<{ requests: HallRequestItem[] }>(hallRequestsPath(v.venueId), { auth: "required" });
    out.push({ venueId: v.venueId, name: v.name, requests: r.ok ? r.data.requests : null, problem: r.ok ? null : r.message });
  }
  return { ok: true, data: out };
}

export async function answerHall(api: Api, venueId: string, eventId: string, accept: boolean): Promise<Answer<unknown>> {
  return answer(await api.post<unknown>(hallAnswerPath(venueId, eventId, accept), undefined, { auth: "required" }));
}
