// A typed client for the memberships routes (/api/v1/memberships, served by
// server/memberships.ts), for the web app now and the mobile app later.
// Browser-safe: it imports only types. Every call never throws: it answers
// { ok: true, data } or { ok: false, ... } in plain words. The token is the
// signed-in user's Supabase access token; null for the public reads.

import type { Membership, MembershipStatus, Plan, Price } from "@runout/domain/membership";
import type { ApiReply } from "./contract.ts";

export type MembershipCall<T> =
  | { ok: true; data: T }
  /** code: the server's error code, or "offline" (no answer) or "bad-reply". field: the rule or input the message is about. */
  | { ok: false; code: string; message: string; field: string | null; status: number };

export type MyMembership = Membership & { planName: string; venueName: string };
export type MemberRow = {
  membershipId: string;
  userId: string;
  name: string | null;
  planId: string;
  planName: string;
  status: MembershipStatus;
  periodEnd: number | null;
  cancelAt: number | null;
};
/** An event's entry for the caller: the member price when the event is at a venue where their membership runs. */
export type EventPrice = Price & { venueId: string | null; venueName: string | null };
/** An event at a venue, as the venue's staff see it. */
export type VenueEvent = { eventId: string; name: string; date: string; setAt: number };
export type EventVenueReply = { eventId: string; venueId: string | null; venueName: string | null };
/** Where an event is and its last request to a hall, as its director sees it (decision 0050). */
export type EventHallState = {
  venue: { venueId: string; venueName: string } | null;
  /** expired: nobody at the hall answered in 14 days. */
  request: { venueId: string; venueName: string; status: "waiting" | "accepted" | "refused" | "expired"; askedAt: number; answeredAt: number | null } | null;
};
/** linked: put there at once (the director runs the hall); waiting: the hall's owner or managers answer; already: it is there. */
export type HallAskReply = { status: "linked" | "waiting" | "already"; eventId: string; venueId: string; venueName: string };
/** A request waiting at a hall, as its owner and managers see it: the event, never who asked. */
export type HallRequest = { eventId: string; name: string; date: string; askedAt: number };
export type HallAnswerReply = { status: "accepted" | "refused"; eventId: string; venueId: string };
export type PlanBody = { name: string; priceCents: number; interval: "month" | "year"; eventDiscountPct: number };
export type PlanEdit = Partial<{ name: string; priceCents: number; eventDiscountPct: number; active: boolean }>;

export type MembershipClientOptions = { origin?: string; fetch?: typeof fetch; timeoutMs?: number };

const OFFLINE = "Couldn't reach Runout. Check your connection and try again.";
const BASE = "/api/v1/memberships";

async function call<T>(token: string | null, method: string, path: string, body: unknown, opts: MembershipClientOptions): Promise<MembershipCall<T>> {
  const send = opts.fetch ?? fetch;
  let response: Response;
  try {
    response = await send(`${opts.origin ?? ""}${BASE}${path}`, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
      cache: "no-store",
    });
  } catch {
    return { ok: false, code: "offline", message: OFFLINE, field: null, status: 0 };
  }
  let reply: ApiReply<T> | null = null;
  try {
    reply = (await response.json()) as ApiReply<T>;
  } catch {
    reply = null;
  }
  if (reply && "data" in reply && response.ok) return { ok: true, data: reply.data };
  if (reply && "error" in reply && reply.error && typeof reply.error.message === "string") {
    return { ok: false, code: reply.error.code, message: reply.error.message, field: reply.error.fields?.[0]?.path ?? null, status: response.status };
  }
  return { ok: false, code: "bad-reply", message: "Something went wrong. Try again in a moment.", field: null, status: response.status };
}

const v = (id: string) => `/venues/${encodeURIComponent(id)}`;

export const membershipClient = (token: string | null, opts: MembershipClientOptions = {}) => ({
  plans: (venueId: string) => call<{ plans: Plan[] }>(token, "GET", `${v(venueId)}/plans`, undefined, opts),
  /** Every plan, closed ones too: the venue's staff only. */
  allPlans: (venueId: string) => call<{ plans: Plan[] }>(token, "GET", `${v(venueId)}/plans?all=1`, undefined, opts),
  price: (venueId: string, entryCents: number) => call<Price>(token, "GET", `${v(venueId)}/price?entry=${entryCents}`, undefined, opts),
  makePlan: (venueId: string, body: PlanBody) => call<{ plan: Plan }>(token, "POST", `${v(venueId)}/plans`, body, opts),
  editPlan: (venueId: string, planId: string, body: PlanEdit) => call<{ plan: Plan }>(token, "PATCH", `${v(venueId)}/plans/${encodeURIComponent(planId)}`, body, opts),
  closePlan: (venueId: string, planId: string) => call<{ plan: Plan }>(token, "DELETE", `${v(venueId)}/plans/${encodeURIComponent(planId)}`, undefined, opts),
  join: (venueId: string, planId: string) =>
    call<{ membership: Membership; checkoutUrl: string }>(token, "POST", `${v(venueId)}/plans/${encodeURIComponent(planId)}/join`, undefined, opts),
  members: (venueId: string, status?: MembershipStatus) =>
    call<{ members: MemberRow[] }>(token, "GET", `${v(venueId)}/members${status ? `?status=${status}` : ""}`, undefined, opts),
  cancelMember: (venueId: string, membershipId: string) =>
    call<{ membership: Membership }>(token, "POST", `${v(venueId)}/members/${encodeURIComponent(membershipId)}/cancel`, undefined, opts),
  /** The caller's entry for an event (no token: the full price). entryCents is the event's entry fee in cents. */
  eventPrice: (eventId: string, entryCents: number) =>
    call<EventPrice>(token, "GET", `/events/${encodeURIComponent(eventId)}/price?entry=${entryCents}`, undefined, opts),
  /** Puts an event at a venue (venueId) or takes it off (null). directorKey is the event's director key. */
  setEventVenue: (eventId: string, venueId: string | null, directorKey?: string) =>
    call<EventVenueReply>(token, "PUT", `/events/${encodeURIComponent(eventId)}/venue`, directorKey === undefined ? { venueId } : { venueId, directorKey }, opts),
  /** Where the event is and its last hall request; the director key, no sign-in needed. */
  eventHall: (eventId: string, directorKey: string) => call<EventHallState>(token, "POST", `/events/${encodeURIComponent(eventId)}/hall`, { directorKey }, opts),
  /** The signed-in director asks to put the event at a hall (venueId: the hall's venue account, from the hall finder). */
  askHall: (eventId: string, venueId: string, directorKey: string) =>
    call<HallAskReply>(token, "POST", `/events/${encodeURIComponent(eventId)}/hall-request`, { venueId, directorKey }, opts),
  /** The signed-in director takes a waiting request back. */
  withdrawHall: (eventId: string, directorKey: string) =>
    call<{ status: "withdrawn" | "none" }>(token, "DELETE", `/events/${encodeURIComponent(eventId)}/hall-request`, { directorKey }, opts),
  /** The requests waiting at a hall: its owner and managers only. */
  hallRequests: (venueId: string) => call<{ requests: HallRequest[] }>(token, "GET", `${v(venueId)}/hall-requests`, undefined, opts),
  /** The hall's owner or manager accepts (the event is put there) or turns down a waiting request. */
  answerHall: (venueId: string, eventId: string, accept: boolean) =>
    call<HallAnswerReply>(token, "POST", `${v(venueId)}/hall-requests/${encodeURIComponent(eventId)}/${accept ? "accept" : "refuse"}`, undefined, opts),
  /** The events at a venue: its staff only. */
  venueEvents: (venueId: string) => call<{ events: VenueEvent[] }>(token, "GET", `${v(venueId)}/events`, undefined, opts),
  /** holder: the caller's display name as a hall's member list shows it (null with no name; absent from an older server). */
  mine: () => call<{ memberships: MyMembership[]; holder?: string | null }>(token, "GET", "/me", undefined, opts),
  cancel: (membershipId: string) => call<{ membership: Membership }>(token, "POST", `/me/${encodeURIComponent(membershipId)}/cancel`, undefined, opts),
  resume: (membershipId: string) => call<{ membership: Membership }>(token, "POST", `/me/${encodeURIComponent(membershipId)}/resume`, undefined, opts),
  remove: (membershipId: string) => call<{ removed: string }>(token, "DELETE", `/me/${encodeURIComponent(membershipId)}`, undefined, opts),
});

export type MembershipClient = ReturnType<typeof membershipClient>;
