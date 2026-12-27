// The memberships routes under /api/v1/memberships: a venue's plans, players
// joining, paying (Stripe Checkout, test mode only), cancelling, resuming and
// removing, member pricing on event entries, the venue staff's member list, and
// Stripe's webhook. Framework-free like venue-handle.ts: a web Request in, a web
// Response out. Rules: packages/domain/src/membership.ts. Storage:
// packages/db/src/memberships-store.ts. Contract and journeys:
// docs/specs/memberships-journeys.md.
//
// Steps, in this order, so a caller without a valid sign-in or rights learns
// nothing and can't dodge the request limit:
//   1. the route (404 for no such address);
//   2. the server path is on (unavailable without the database, the limits'
//      secret or the sign-in keys; the webhook without its secret);
//   3. the caller's Supabase token, where the route needs one (401); a request
//      without a valid one is counted by address (429);
//   4. a signed-in caller's request is counted per user (429);
//   5. the body (400, 413, 415), then the caller's venue role (403, the same
//      for "not on its staff" and "no such venue"), then ids (404), then the
//      rule (409 conflict, with the rule's key in fields[0].path).
// Stripe is called outside the database transaction, so a slow Stripe never
// holds a row lock; the change is checked again under the lock afterwards.
// The request log holds the method, the route pattern, the status, the time
// and the request id; never a token, a user id, a Stripe id or a body.

import { randomUUID } from "node:crypto";
import {
  CANCEL_REFUSALS,
  JOIN_REFUSALS,
  MAX_PRICE_CENTS,
  PLAN_REFUSALS,
  REMOVE_REFUSALS,
  RESUME_REFUSALS,
  activate,
  cancel,
  cancelRefusal,
  cancelsNow,
  end,
  isMembershipStatus,
  joinRefusal,
  planRefusal,
  priceFor,
  removeRefusal,
  renew,
  resume,
  resumeRefusal,
  type Membership,
  type MembershipStatus,
  type Plan,
  type PlanInput,
} from "@runout/domain/membership";
import { MIN_KEY_LENGTH, MAX_KEY_LENGTH, sameKey } from "@runout/domain/access";
import { StoreUnavailable, type HallAskStatus, type MembershipRow, type MembershipsStore, type MembershipsTx } from "@runout/db/server";
import { ERROR_STATUS, EventId, Uuid, type ApiError, type ErrorCode } from "../contract.ts";
import { BillingFailed, verifyStripeSignature, type Billing } from "./billing.ts";
import { codeOf, isJson, readLimited, refuse, Refused, reply, type Failure } from "./http.ts";
import { callerOf, check, hallAskLimits, overLimit, staffLimits, unsignedStaffLimits, userOf, type LimitsConfig } from "./limits.ts";
import { AuthUnavailable, bearerToken, verifyStaffToken, type StaffAuthConfig } from "./staff-token.ts";
import { presentedHashWith } from "./device-keys.ts";

export type MembershipsRequestLog = { method: string; route: string; status: number; ms: number; requestId: string };
export type MembershipsErrorReport = { requestId: string; route: string; kind: "unavailable" | "internal"; code: string };
/** Something the webhook skipped (an unknown subscription, a payment for a membership that is gone): ids are left out. */
export type MembershipsNote = { requestId: string; route: string; note: string };

export type MembershipsDeps = {
  /** Null without RUNOUT_DATABASE_URL: every route answers unavailable. */
  store: MembershipsStore | null;
  /** Null without a Stripe TEST key: joining, cancelling and resuming a paid membership answer unavailable. */
  billing: Billing | null;
  /** Null without STRIPE_WEBHOOK_SECRET: the webhook answers unavailable. */
  webhookSecret: string | null;
  /** Null without RUNOUT_LIMITS_SECRET: every route answers unavailable. */
  limits: LimitsConfig | null;
  /** Null without RUNOUT_SUPABASE_URL: every route answers unavailable, never "let everyone in". */
  auth: StaffAuthConfig | null;
  now?: () => number;
  log?: (line: MembershipsRequestLog | MembershipsNote) => void;
  report?: (error: MembershipsErrorReport) => void;
  requestId?: () => string;
};

type RouteName =
  | "GET /venues/:venueId/plans"
  | "POST /venues/:venueId/plans"
  | "PATCH /venues/:venueId/plans/:planId"
  | "DELETE /venues/:venueId/plans/:planId"
  | "POST /venues/:venueId/plans/:planId/join"
  | "GET /venues/:venueId/price"
  | "GET /venues/:venueId/members"
  | "POST /venues/:venueId/members/:membershipId/cancel"
  | "GET /venues/:venueId/events"
  | "GET /events/:eventId/price"
  | "PUT /events/:eventId/venue"
  | "POST /events/:eventId/hall"
  | "POST /events/:eventId/hall-request"
  | "DELETE /events/:eventId/hall-request"
  | "GET /venues/:venueId/hall-requests"
  | "POST /venues/:venueId/hall-requests/:eventId/accept"
  | "POST /venues/:venueId/hall-requests/:eventId/refuse"
  | "GET /me"
  | "POST /me/:membershipId/cancel"
  | "POST /me/:membershipId/resume"
  | "DELETE /me/:membershipId"
  | "POST /stripe/webhook";

type Matched = { name: RouteName; venue?: string; item?: string; event?: string };

const PREFIX = "/api/v1/memberships";
const VENUE_PATH = /^\/venues\/([^/]+)\/(plans|price|members|events)(?:\/([^/]+)(?:\/(join|cancel))?)?$/;
const EVENT_PATH = /^\/events\/([^/]+)\/(price|venue|hall|hall-request)$/;
const HALL_REQUESTS_PATH = /^\/venues\/([^/]+)\/hall-requests(?:\/([^/]+)\/(accept|refuse))?$/;
const ME_PATH = /^\/me(?:\/([^/]+)(?:\/(cancel|resume))?)?$/;

/** Whether a path belongs to these routes (the app's catch-all sends those here). */
export const isMembershipsPath = (path: string): boolean => path === PREFIX || path.startsWith(`${PREFIX}/`);

function route(method: string, full: string): Matched | null {
  if (!full.startsWith(`${PREFIX}/`)) return null;
  const path = full.slice(PREFIX.length);
  if (path === "/stripe/webhook") return method === "POST" ? { name: "POST /stripe/webhook" } : null;
  const me = ME_PATH.exec(path);
  if (me) {
    const [, item, action] = me;
    if (item === undefined) return method === "GET" ? { name: "GET /me" } : null;
    if (action === undefined) return method === "DELETE" ? { name: "DELETE /me/:membershipId", item } : null;
    if (method !== "POST") return null;
    return { name: action === "cancel" ? "POST /me/:membershipId/cancel" : "POST /me/:membershipId/resume", item };
  }
  const ev = EVENT_PATH.exec(path);
  if (ev) {
    const [, event, kind] = ev;
    if (kind === "price") return method === "GET" ? { name: "GET /events/:eventId/price", event } : null;
    if (kind === "hall") return method === "POST" ? { name: "POST /events/:eventId/hall", event } : null;
    if (kind === "hall-request") {
      if (method === "POST") return { name: "POST /events/:eventId/hall-request", event };
      if (method === "DELETE") return { name: "DELETE /events/:eventId/hall-request", event };
      return null;
    }
    return method === "PUT" ? { name: "PUT /events/:eventId/venue", event } : null;
  }
  const hr = HALL_REQUESTS_PATH.exec(path);
  if (hr) {
    const [, venue, event, action] = hr;
    if (event === undefined) return method === "GET" ? { name: "GET /venues/:venueId/hall-requests", venue } : null;
    if (method !== "POST") return null;
    return { name: action === "accept" ? "POST /venues/:venueId/hall-requests/:eventId/accept" : "POST /venues/:venueId/hall-requests/:eventId/refuse", venue, event };
  }
  const v = VENUE_PATH.exec(path);
  if (!v) return null;
  const [, venue, kind, item, action] = v;
  if (kind === "events") return item === undefined && method === "GET" ? { name: "GET /venues/:venueId/events", venue } : null;
  if (kind === "price") return item === undefined && method === "GET" ? { name: "GET /venues/:venueId/price", venue } : null;
  if (kind === "members") {
    if (item === undefined) return method === "GET" ? { name: "GET /venues/:venueId/members", venue } : null;
    return action === "cancel" && method === "POST" ? { name: "POST /venues/:venueId/members/:membershipId/cancel", venue, item } : null;
  }
  if (item === undefined) {
    if (method === "GET") return { name: "GET /venues/:venueId/plans", venue };
    if (method === "POST") return { name: "POST /venues/:venueId/plans", venue };
    return null;
  }
  if (action === "join") return method === "POST" ? { name: "POST /venues/:venueId/plans/:planId/join", venue, item } : null;
  if (action !== undefined) return null;
  if (method === "PATCH") return { name: "PATCH /venues/:venueId/plans/:planId", venue, item };
  if (method === "DELETE") return { name: "DELETE /venues/:venueId/plans/:planId", venue, item };
  return null;
}

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  "not-signed-in": "Sign in again to do this.",
  forbidden: "Only this venue's staff can do that.",
  "not-found": "There is no such membership, plan or venue.",
  "too-large": "That request is too big. Nothing was changed.",
  "unsupported-media-type": "A change has to be sent as JSON. Nothing was changed.",
  unavailable: "Memberships can't be reached right now. Nothing was changed. Try again in a moment.",
  internal: "Something went wrong on the server. Nothing was changed.",
};

const MAX_BODY_BYTES = 2_048;
/** Stripe's events are bigger than ours; anything past this is not one we use. */
const MAX_WEBHOOK_BYTES = 256 * 1024;

const PLAN_MANAGERS = ["owner", "manager"];
const VENUE_STAFF = ["owner", "manager", "staff"];

const idOf = (raw: string | undefined): string | null => {
  const parsed = Uuid.safeParse(raw);
  return parsed.success ? parsed.data.toLowerCase() : null;
};

const notFound = (): never => refuse({ code: "not-found" });
const conflict = (key: string, message: string): never => refuse({ code: "conflict", message, fields: [{ path: key, message }] });
const invalid = (key: string, message: string): never => refuse({ code: "invalid", message, fields: [{ path: key, message }] });

async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  if (!isJson(request.headers.get("content-type"))) refuse({ code: "unsupported-media-type" });
  const text = await readLimited(request, MAX_BODY_BYTES);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return invalid("", "The request is not valid JSON. Nothing was changed.");
  }
  if (typeof json !== "object" || json === null || Array.isArray(json)) return invalid("", "Send the plan as a JSON object.");
  return json as Record<string, unknown>;
}

const PLAN_KEYS = new Set(["name", "priceCents", "interval", "eventDiscountPct"]);
const EDIT_KEYS = new Set(["name", "priceCents", "eventDiscountPct", "active"]);

function checkPlan(input: Record<string, unknown>): PlanInput {
  const refusal = planRefusal(input);
  if (refusal) invalid(refusal, PLAN_REFUSALS[refusal]);
  return { name: (input.name as string).trim(), priceCents: input.priceCents as number, interval: input.interval as PlanInput["interval"], eventDiscountPct: input.eventDiscountPct as number };
}

/** A membership as the client sees it: no Stripe ids. */
const view = (m: MembershipRow): Membership => ({
  id: m.id,
  planId: m.planId,
  venueId: m.venueId,
  userId: m.userId,
  status: m.status,
  priceCents: m.priceCents,
  startedAt: m.startedAt,
  periodEnd: m.periodEnd,
  cancelAt: m.cancelAt,
});

async function requireRole(tx: MembershipsTx, venueId: string | null, userId: string, roles: string[]): Promise<string> {
  const role = venueId ? await tx.venueRole(venueId, userId) : null;
  if (role === null || !roles.includes(role)) refuse({ code: "forbidden" });
  return venueId as string;
}

/** Calls Stripe; a failure there is "unavailable", nothing changed on our side. */
async function stripe<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof BillingFailed) throw new StoreUnavailable(`STRIPE_${e.status}`);
    throw e;
  }
}

type Ctx = { store: MembershipsStore; billing: Billing | null; now: number; userId: string | null };

// ---------------------------------------------------------------------------
// Plans
// ---------------------------------------------------------------------------

/** Open plans, cheapest first, for anyone. With ?all=1, the venue's staff also see closed plans (to reopen one). */
async function listPlans({ store, userId }: Ctx, venueId: string | null, all: boolean) {
  if (all && !userId) refuse({ code: "not-signed-in" });
  if (!venueId && !all) notFound();
  return store.run(async (tx) => {
    if (all) await requireRole(tx, venueId, userId as string, VENUE_STAFF);
    else if (!(await tx.venue(venueId as string))) notFound();
    return { plans: await tx.plans(venueId as string, !all) };
  });
}

async function makePlan({ store, now, userId }: Ctx, venueId: string | null, input: Record<string, unknown>) {
  return store.run(async (tx) => {
    const venue = await requireRole(tx, venueId, userId as string, PLAN_MANAGERS);
    const extra = Object.keys(input).filter((k) => !PLAN_KEYS.has(k));
    if (extra.length) invalid(extra[0], "A plan has a name, a price in cents, an interval and an event discount, nothing else.");
    const plan = checkPlan(input);
    const at = await tx.venue(venue);
    if (!at) refuse({ code: "forbidden" });
    return { plan: await tx.addPlan({ ...plan, venueId: venue, currency: (at as { currency: string }).currency }, userId as string, now) };
  });
}

async function ownPlan(tx: MembershipsTx, venueId: string, planId: string | null, lock: boolean): Promise<Plan> {
  const plan = planId ? await tx.plan(planId, lock) : null;
  if (!plan || plan.venueId !== venueId) return notFound();
  return plan;
}

async function editPlan({ store, now, userId }: Ctx, venueId: string | null, planId: string | null, input: Record<string, unknown>) {
  return store.run(async (tx) => {
    const venue = await requireRole(tx, venueId, userId as string, PLAN_MANAGERS);
    const plan = await ownPlan(tx, venue, planId, true);
    if ("interval" in input) invalid("interval", "A plan's interval can't change. Make a new plan and close this one.");
    const keys = Object.keys(input);
    const extra = keys.filter((k) => !EDIT_KEYS.has(k));
    if (extra.length || keys.length === 0) invalid(extra[0] ?? "", "Change the name, the price in cents, the event discount, or reopen the plan.");
    if ("active" in input && typeof input.active !== "boolean") invalid("active", "active is true or false.");
    const merged = checkPlan({ ...plan, ...input, interval: plan.interval });
    return {
      plan: await tx.updatePlan(
        plan.id,
        {
          name: merged.name,
          priceCents: merged.priceCents,
          eventDiscountPct: merged.eventDiscountPct,
          ...(typeof input.active === "boolean" ? { active: input.active } : {}),
        },
        now,
      ),
    };
  });
}

/** Closes a plan to new joins. Running memberships keep going to the end of their period (and renew, as Stripe bills them). */
async function closePlan({ store, now, userId }: Ctx, venueId: string | null, planId: string | null) {
  return store.run(async (tx) => {
    const venue = await requireRole(tx, venueId, userId as string, PLAN_MANAGERS);
    const plan = await ownPlan(tx, venue, planId, true);
    return { plan: await tx.updatePlan(plan.id, { active: false }, now) };
  });
}

// ---------------------------------------------------------------------------
// Joining and paying
// ---------------------------------------------------------------------------

async function join({ store, billing, now, userId }: Ctx, venueId: string | null, planId: string | null) {
  const user = userId as string;
  if (!billing) refuse({ code: "unavailable", message: "Paying for memberships isn't switched on here yet. Nothing was changed." });
  const made = await store.run(async (tx) => {
    const plan = planId ? await tx.plan(planId) : null;
    if (!plan || !venueId) return notFound();
    await tx.lockMember(plan.venueId, user);
    const mine = await tx.membershipsOf(user);
    // Joining the same plan again before paying replaces the unpaid one; its Checkout page is closed below.
    const replaced = mine.filter((x) => x.status === "pending" && x.planId === plan.id);
    for (const m of replaced) await tx.deleteMembership(m.id);
    const refusal = joinRefusal(plan, venueId, mine.filter((x) => !(x.status === "pending" && x.planId === plan.id)), now);
    if (refusal) conflict(refusal, JOIN_REFUSALS[refusal]);
    const venue = await tx.venue(plan.venueId);
    const m = await tx.addMembership(
      { planId: plan.id, venueId: plan.venueId, userId: user, status: "pending", priceCents: plan.priceCents, startedAt: null, periodEnd: null, cancelAt: null, checkoutId: null, subscriptionId: null },
      now,
    );
    await tx.addHistory(m.id, "joined", user, "pending", now);
    return { m, plan, venueName: venue?.name ?? "", stale: replaced.map((x) => x.checkoutId).filter((x): x is string => x !== null) };
  });
  await closeCheckouts(billing, made.stale);
  let checkout: { url: string; sessionId: string };
  try {
    checkout = await stripe(() =>
      (billing as Billing).createCheckout({
        membershipId: made.m.id,
        planId: made.plan.id,
        venueId: made.plan.venueId,
        userId: user,
        priceCents: made.plan.priceCents,
        currency: made.plan.currency,
        interval: made.plan.interval,
        planName: `${made.venueName} ${made.plan.name}`.trim().slice(0, 120),
      }),
    );
  } catch (e) {
    // No page to pay on: take the unpaid membership back, so a retry starts clean.
    await store.run((tx) => tx.deleteMembership(made.m.id)).catch(() => {});
    throw e;
  }
  const membership = await store.run(async (tx) => {
    const m = await tx.membership(made.m.id, true);
    if (!m) return made.m;
    const next = { ...m, checkoutId: checkout.sessionId };
    await tx.putMembership(next, now);
    return next;
  });
  return { membership: view(membership), checkoutUrl: checkout.url };
}

async function price({ store, now, userId }: Ctx, venueId: string | null, entryRaw: string | null) {
  if (entryRaw === null || !/^\d{1,10}$/.test(entryRaw) || Number(entryRaw) > MAX_PRICE_CENTS) {
    invalid("entry", "entry is the event's entry fee in whole cents.");
  }
  const entry = Number(entryRaw);
  if (!venueId) return notFound();
  return store.run(async (tx) => {
    if (!(await tx.venue(venueId))) notFound();
    if (!userId) return { cents: entry, member: false, planId: null };
    const mine = (await tx.membershipsOf(userId)).filter((m) => m.venueId === venueId);
    const plans = await tx.plansById([...new Set(mine.map((m) => m.planId))]);
    return priceFor(entry, venueId, plans, mine, now);
  });
}

// ---------------------------------------------------------------------------
// Events at a venue: the member price on an event's sign-up page
// ---------------------------------------------------------------------------

const eventIdOf = (raw: string | undefined): string | null => {
  const parsed = EventId.safeParse(raw);
  return parsed.success ? parsed.data : null;
};

/**
 * An event's entry for the caller: the member price when the event is at a
 * venue where the caller's membership runs, else the entry as it is. Anyone
 * may ask (no token: the full price). venueId and venueName are null when the
 * event is at no venue.
 */
async function eventPrice({ store, now, userId }: Ctx, eventId: string | null, entryRaw: string | null) {
  if (entryRaw === null || !/^\d{1,10}$/.test(entryRaw) || Number(entryRaw) > MAX_PRICE_CENTS) {
    invalid("entry", "entry is the event's entry fee in whole cents.");
  }
  const entry = Number(entryRaw);
  if (!eventId) return notFound();
  return store.run(async (tx) => {
    if (!(await tx.event(eventId))) notFound();
    const venueId = await tx.eventVenue(eventId);
    const venue = venueId ? await tx.venue(venueId) : null;
    if (!venueId || !venue) return { cents: entry, member: false, planId: null, venueId: null, venueName: null };
    if (!userId) return { cents: entry, member: false, planId: null, venueId, venueName: venue.name };
    const mine = (await tx.membershipsOf(userId)).filter((m) => m.venueId === venueId);
    const plans = await tx.plansById([...new Set(mine.map((m) => m.planId))]);
    return { ...priceFor(entry, venueId, plans, mine, now), venueId, venueName: venue.name };
  });
}


const LINK_KEYS = new Set(["venueId", "directorKey"]);
const WRONG_EVENT_PROOF = "That is not this event's director key.";

/**
 * Puts an event at a venue ({ venueId, directorKey }) or takes it off
 * ({ venueId: null, directorKey }). Putting it at a venue needs both the
 * event's director key and an owner or manager role there, so nobody can
 * claim another director's event or another venue. Taking it off needs the
 * director key, or an owner or manager role at the venue it is at.
 */
async function linkEventVenue({ store, now, userId }: Ctx, eventId: string | null, input: Record<string, unknown>) {
  const extra = Object.keys(input).filter((k) => !LINK_KEYS.has(k));
  if (extra.length) invalid(extra[0], "Send the venue's id (or null) and the event's director key, nothing else.");
  const rawVenue = input.venueId;
  if (rawVenue !== null && typeof rawVenue !== "string") invalid("venueId", "venueId is a venue's id, or null to take the event off its venue.");
  const venueId = rawVenue === null ? null : idOf(rawVenue as string);
  if (rawVenue !== null && !venueId) invalid("venueId", "venueId is a venue's id, or null to take the event off its venue.");
  const key = input.directorKey;
  if (key !== undefined && (typeof key !== "string" || Array.from(key).length < MIN_KEY_LENGTH || Array.from(key).length > MAX_KEY_LENGTH)) {
    invalid("directorKey", "directorKey is the event's director key, from the director's link.");
  }
  if (venueId && key === undefined) invalid("directorKey", "Putting an event at a venue needs the event's director key.");
  if (!eventId) return notFound();
  return store.run(async (tx) => {
    const event = await tx.event(eventId);
    if (!event) return notFound();
    // A device key (0232) stands for this event's own key.
    const keyOk = typeof key === "string" && sameKey(event.keyHash, await presentedHashWith(tx.deviceKeyHash?.bind(tx), key, eventId));
    if (venueId) {
      await requireRole(tx, venueId, userId as string, PLAN_MANAGERS);
      if (!keyOk) refuse({ code: "forbidden", message: WRONG_EVENT_PROOF, fields: [{ path: "directorKey", message: WRONG_EVENT_PROOF }] });
      // 0243 checks the role again and writes the audit entry (by: hall).
      if ((await tx.linkEvent(eventId, venueId, userId as string, now)) !== "linked") refuse({ code: "forbidden" });
      const venue = await tx.venue(venueId);
      return { eventId, venueId, venueName: venue?.name ?? "" };
    }
    const current = await tx.eventVenue(eventId);
    if (!keyOk) {
      if (typeof key === "string") refuse({ code: "forbidden", message: WRONG_EVENT_PROOF, fields: [{ path: "directorKey", message: WRONG_EVENT_PROOF }] });
      await requireRole(tx, current, userId as string, PLAN_MANAGERS);
    }
    // With the key it is the director's step; without it, the hall's (0243 checks the role again).
    if ((await tx.unlinkEvent(eventId, userId, keyOk ? "director" : "hall")) === "forbidden") refuse({ code: "forbidden" });
    return { eventId, venueId: null, venueName: null };
  });
}

// ---------------------------------------------------------------------------
// A director's event at a hall (decision 0050, migration 0243)
// ---------------------------------------------------------------------------

const KEY_MESSAGE = "directorKey is the event's director key, from the director's link.";

/** The body's director key (and venueId when `withVenue`), nothing else. */
function hallBody(input: Record<string, unknown>, withVenue: boolean): { key: string; venueId: string | null } {
  const allowed = withVenue ? ["venueId", "directorKey"] : ["directorKey"];
  const extra = Object.keys(input).filter((k) => !allowed.includes(k));
  if (extra.length) invalid(extra[0], withVenue ? "Send the hall's venue id and the event's director key, nothing else." : "Send the event's director key, nothing else.");
  const key = input.directorKey;
  if (typeof key !== "string" || Array.from(key).length < MIN_KEY_LENGTH || Array.from(key).length > MAX_KEY_LENGTH) invalid("directorKey", KEY_MESSAGE);
  let venueId: string | null = null;
  if (withVenue) {
    venueId = typeof input.venueId === "string" ? idOf(input.venueId) : null;
    if (!venueId) invalid("venueId", "venueId is the id of the hall's venue account, from the hall finder.");
  }
  return { key: key as string, venueId };
}

/** Refuses unless `key` is the event's director key (or a device key for it, 0232). Inside the transaction. */
async function directorOf(tx: MembershipsTx, eventId: string | null, key: string): Promise<string> {
  const event = eventId ? await tx.event(eventId) : null;
  if (!event || !eventId) return notFound();
  if (!sameKey(event.keyHash, await presentedHashWith(tx.deviceKeyHash?.bind(tx), key, eventId))) {
    refuse({ code: "forbidden", message: WRONG_EVENT_PROOF, fields: [{ path: "directorKey", message: WRONG_EVENT_PROOF }] });
  }
  return eventId;
}

/** Where the event is and its last request to a hall, for its director (the key, no sign-in needed). */
async function hallState({ store, now }: Ctx, eventId: string | null, input: Record<string, unknown>) {
  const { key } = hallBody(input, false);
  return store.run(async (tx) => tx.hallState(await directorOf(tx, eventId, key), now));
}

const ASK_REFUSED: Partial<Record<HallAskStatus, string>> = {
  "refused-recently": "That hall turned this event down in the last day. Ask another hall, or ask them again tomorrow.",
  busy: "That hall has too many requests waiting. Ask them in person, or try again later.",
};

/**
 * The signed-in director asks to put their event at a hall. The hall's owner or
 * manager is put there at once (linked); anyone else's request waits for the
 * hall (waiting). Counted per account before the key is checked.
 */
async function hallAsk({ store, now, userId }: Ctx, eventId: string | null, input: Record<string, unknown>, counted: () => Promise<void>) {
  const { key, venueId } = hallBody(input, true);
  await counted();
  return store.run(async (tx) => {
    const id = await directorOf(tx, eventId, key);
    const status = await tx.hallAsk(id, venueId as string, userId as string, now);
    if (status === "no-event") return notFound();
    if (status === "no-venue") refuse({ code: "not-found", message: "There is no such hall. Pick it again from the hall finder.", fields: [{ path: "venueId", message: "No such hall." }] });
    const refused = ASK_REFUSED[status];
    if (refused) conflict(status, refused);
    const venue = await tx.venue(venueId as string);
    return { status, eventId: id, venueId, venueName: venue?.name ?? "" };
  });
}

/** The director takes a waiting request back. */
async function hallWithdraw({ store, userId }: Ctx, eventId: string | null, input: Record<string, unknown>) {
  const { key } = hallBody(input, false);
  return store.run(async (tx) => ({ status: await tx.hallWithdraw(await directorOf(tx, eventId, key), userId) }));
}

/** The requests waiting at a hall: its owner and managers only. */
async function hallRequests({ store, now, userId }: Ctx, venueId: string | null) {
  return store.run(async (tx) => {
    const venue = await requireRole(tx, venueId, userId as string, PLAN_MANAGERS);
    const requests = await tx.hallRequests(venue, userId as string, now);
    if (requests === null) return refuse({ code: "forbidden" });
    return { requests };
  });
}

/** The hall's owner or manager accepts (the event is put there) or turns down a waiting request. */
async function hallAnswer({ store, now, userId }: Ctx, venueId: string | null, eventId: string | null, accept: boolean) {
  return store.run(async (tx) => {
    const venue = await requireRole(tx, venueId, userId as string, PLAN_MANAGERS);
    if (!eventId) return notFound();
    const status = await tx.hallAnswer(eventId, venue, userId as string, accept, now);
    if (status === "forbidden") refuse({ code: "forbidden" });
    if (status === "gone") refuse({ code: "not-found", message: "That request isn't waiting any more. Nothing was changed." });
    return { status, eventId, venueId: venue };
  });
}

/** The events at a venue, for its staff. */
async function venueEvents({ store, userId }: Ctx, venueId: string | null) {
  return store.run(async (tx) => {
    const venue = await requireRole(tx, venueId, userId as string, VENUE_STAFF);
    return { events: await tx.venueEvents(venue) };
  });
}

// ---------------------------------------------------------------------------
// The player's own memberships
// ---------------------------------------------------------------------------

async function mine({ store, userId }: Ctx) {
  return store.run(async (tx) => {
    const rows = await tx.membershipsOf(userId as string);
    const plans = new Map((await tx.plansById([...new Set(rows.map((m) => m.planId))])).map((p) => [p.id, p]));
    const venues = new Map<string, string>();
    for (const id of new Set(rows.map((m) => m.venueId))) venues.set(id, (await tx.venue(id))?.name ?? "");
    // holder: the caller's own display name, read the way a hall's member list reads it, so the
    // member pass shows the same name staff see (@runout/domain/member-check). Only ever the caller's own.
    const holder = (await tx.names([userId as string])).get(userId as string) ?? null;
    return { memberships: rows.map((m) => ({ ...view(m), planName: plans.get(m.planId)?.name ?? "", venueName: venues.get(m.venueId) ?? "" })), holder };
  });
}

type Change = "cancel" | "resume";

/**
 * Cancel (stop at the end of the paid period) or resume, by the member or by
 * the venue's owner or manager. Checked, then Stripe, then written after a
 * second check under the lock.
 */
async function change(ctx: Ctx, membershipId: string | null, kind: Change, staffVenue: string | null) {
  const { store, billing, now, userId } = ctx;
  const user = userId as string;
  const read = async (tx: MembershipsTx) => {
    if (staffVenue !== null) await requireRole(tx, idOf(staffVenue), user, PLAN_MANAGERS);
    const m = membershipId ? await tx.membership(membershipId, true) : null;
    if (!m) return notFound();
    if (staffVenue === null ? m.userId !== user : m.venueId !== idOf(staffVenue)) return notFound();
    const refusal = kind === "cancel" ? cancelRefusal(m, now) : resumeRefusal(m, now);
    if (refusal) conflict(refusal, kind === "cancel" ? CANCEL_REFUSALS[refusal as keyof typeof CANCEL_REFUSALS] : RESUME_REFUSALS[refusal as keyof typeof RESUME_REFUSALS]);
    return m;
  };
  const before = await store.run(read);
  // A failed renewal whose paid period is over ends now (Stripe would otherwise keep retrying it).
  const endsNow = kind === "cancel" && cancelsNow(before, now);
  if (before.subscriptionId) {
    if (!billing) refuse({ code: "unavailable" });
    const sub = before.subscriptionId;
    const b = billing as Billing;
    if (endsNow) await endAtStripe(b, sub);
    else await stripe(() => (kind === "cancel" ? b.cancelAtPeriodEnd(sub) : b.resume(sub)));
  }
  return store.run(async (tx) => {
    const m = await read(tx);
    if (kind === "cancel" && cancelsNow(m, now) !== endsNow) conflict("notActive", CANCEL_REFUSALS.notActive);
    const next = { ...m, ...(kind === "cancel" ? cancel(m, now) : resume(m, now)) };
    await tx.putMembership(next, now);
    await tx.addHistory(m.id, kind === "cancel" ? "cancel_requested" : "resumed", user, next.status, now);
    return { membership: view(next) };
  });
}

/** Best effort: a page that stays open still can't activate anything (the webhook cancels such a subscription at once). */
async function closeCheckouts(billing: Billing | null, sessions: string[]) {
  if (!billing?.expireCheckout) return;
  for (const id of sessions) await billing.expireCheckout(id).catch(() => {});
}

/** Ends a subscription at Stripe now. One Stripe no longer has (404 resource_missing) is already ended. */
async function endAtStripe(billing: Billing, subscriptionId: string) {
  try {
    await billing.cancelNow(subscriptionId);
  } catch (e) {
    if (e instanceof BillingFailed && e.status === 404 && e.stripeCode === "resource_missing") return;
    await stripe(() => Promise.reject(e));
  }
}

/** Whether Stripe may still charge for this membership: a subscription our records don't show as ended. */
const stillBills = (m: MembershipRow) => m.subscriptionId !== null && m.status !== "pending" && m.status !== "cancelled";

/**
 * Removes an unpaid or ended membership from the player's list (and the venue's).
 * A running one has to be cancelled first. A subscription Stripe may still bill
 * (a lapsed renewal, or a period that ran out before Stripe's end event came) is
 * ended at Stripe first; if Stripe can't be reached, nothing is removed.
 */
async function remove({ store, billing, now, userId }: Ctx, membershipId: string | null) {
  const check = async (tx: MembershipsTx) => {
    const m = membershipId ? await tx.membership(membershipId, true) : null;
    if (!m || m.userId !== userId) return notFound();
    const refusal = removeRefusal(m, now);
    if (refusal) conflict(refusal, REMOVE_REFUSALS[refusal]);
    return m;
  };
  const before = await store.run(check);
  if (stillBills(before)) {
    if (!billing) refuse({ code: "unavailable" });
    await endAtStripe(billing as Billing, before.subscriptionId as string);
  }
  const gone = await store.run(async (tx) => {
    const m = await check(tx);
    // A subscription that appeared between the two reads hasn't been ended at Stripe: leave the row.
    if (stillBills(m) && m.subscriptionId !== before.subscriptionId) refuse({ code: "unavailable" });
    await tx.deleteMembership(m.id);
    return m;
  });
  if (gone.status === "pending" && gone.checkoutId) await closeCheckouts(billing, [gone.checkoutId]);
  return { removed: gone.id };
}

// ---------------------------------------------------------------------------
// Deleting an account
// ---------------------------------------------------------------------------

/**
 * Runs before an account is deleted (account-handle.ts's beforeDelete): ends
 * every membership of that user that Stripe still bills, so deleting the
 * account never leaves a test-mode subscription charging someone with no
 * account to cancel it from. Each subscription is cancelled now at Stripe
 * (DELETE /v1/subscriptions/:id, no refund of the period already paid), then
 * the membership is marked ended with a history line. Unpaid Checkout pages
 * are closed (best effort). Throws StoreUnavailable, and the account is left
 * as it is, when Stripe can't be reached or billing is off while a
 * subscription still runs: the player can try again. A subscription Stripe no
 * longer has counts as ended. Answers how many memberships it ended.
 */
export async function endMembershipsOf(deps: Pick<MembershipsDeps, "store" | "billing" | "now">, userId: string): Promise<number> {
  const store = deps.store;
  if (!store) return 0;
  const rows = await store.run((tx) => tx.membershipsOf(userId));
  const billed = rows.filter((m) => m.subscriptionId !== null && m.status !== "cancelled");
  const unpaid = rows.filter((m) => m.status === "pending" && m.checkoutId !== null).map((m) => m.checkoutId as string);
  if (billed.length > 0 && !deps.billing) throw new StoreUnavailable("BILLING_OFF");
  for (const m of billed) {
    try {
      await (deps.billing as Billing).cancelNow(m.subscriptionId as string);
    } catch (e) {
      const gone = e instanceof BillingFailed && e.status === 404 && e.stripeCode === "resource_missing";
      if (!gone) throw e instanceof BillingFailed ? new StoreUnavailable(`STRIPE_${e.status}`) : e;
    }
  }
  await closeCheckouts(deps.billing, unpaid);
  const now = (deps.now ?? Date.now)();
  let ended = 0;
  await store.run(async (tx) => {
    for (const b of billed) {
      const m = await tx.membership(b.id, true);
      if (!m || m.status === "cancelled") continue;
      await tx.putMembership({ ...m, ...end(m) }, now);
      await tx.addHistory(m.id, "ended", userId, "cancelled", now);
      ended += 1;
    }
  });
  return ended;
}

// ---------------------------------------------------------------------------
// The venue's staff
// ---------------------------------------------------------------------------

async function members({ store, userId }: Ctx, venueId: string | null, statusRaw: string | null) {
  if (statusRaw !== null && !isMembershipStatus(statusRaw)) invalid("status", "status is pending, active, cancelling, past_due or cancelled.");
  return store.run(async (tx) => {
    const venue = await requireRole(tx, venueId, userId as string, VENUE_STAFF);
    const rows = await tx.members(venue, (statusRaw as MembershipStatus | null) ?? null);
    return {
      members: rows.map((m) => ({ membershipId: m.id, userId: m.userId, name: m.name, planId: m.planId, planName: m.planName, status: m.status, periodEnd: m.periodEnd, cancelAt: m.cancelAt })),
    };
  });
}

// ---------------------------------------------------------------------------
// Stripe's webhook
// ---------------------------------------------------------------------------

type StripeEvent = { id: string; type: string; livemode: boolean; created: number; data: { object: Record<string, unknown> } };

function eventOf(text: string): StripeEvent | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof json !== "object" || json === null) return null;
  const e = json as Record<string, unknown>;
  const data = e.data as Record<string, unknown> | undefined;
  if (typeof e.id !== "string" || e.id.length === 0 || e.id.length > 255 || typeof e.type !== "string" || typeof e.livemode !== "boolean") return null;
  if (typeof e.created !== "number" || !Number.isFinite(e.created)) return null;
  if (typeof data !== "object" || data === null || typeof data.object !== "object" || data.object === null) return null;
  return e as unknown as StripeEvent;
}

const str = (x: unknown): string | null => (typeof x === "string" && x.length > 0 && x.length <= 255 ? x : null);

/** The latest period end (Stripe seconds) among an invoice's lines, in milliseconds, or null. */
function invoicePeriodEnd(invoice: Record<string, unknown>): number | null {
  const lines = (invoice.lines as { data?: unknown } | undefined)?.data;
  if (!Array.isArray(lines)) return null;
  let end: number | null = null;
  for (const line of lines) {
    const e = (line as { period?: { end?: unknown } } | null)?.period?.end;
    if (typeof e === "number" && Number.isFinite(e) && e > 0) end = Math.max(end ?? 0, e * 1000);
  }
  return end;
}

type Applied = { applied: boolean; note?: string; cancelSubscription?: string };

async function applyEvent(tx: MembershipsTx, e: StripeEvent, now: number): Promise<Applied> {
  if (!(await tx.markEvent(e.id, e.type))) return { applied: false, note: "duplicate event" };
  const o = e.data.object;
  switch (e.type) {
    case "checkout.session.completed": {
      const membershipId = idOf(str((o.metadata as Record<string, unknown> | undefined)?.membershipId) ?? undefined);
      const subscription = str(o.subscription);
      const m = membershipId ? await tx.membership(membershipId, true) : null;
      if (!m) {
        // Paid for a membership that was removed or replaced: stop the subscription so nobody is billed again.
        return { applied: false, note: "checkout for an unknown membership", ...(subscription ? { cancelSubscription: subscription } : {}) };
      }
      if (m.status !== "pending") return { applied: false, note: "checkout for a membership already paid" };
      // Only a subscription Checkout can renew and end through Stripe: anything else leaves it unpaid.
      if (o.mode !== "subscription" || !subscription) return { applied: false, note: "checkout without a subscription" };
      const plan = await tx.plan(m.planId);
      if (!plan) return { applied: false, note: "checkout for a plan that is gone" };
      const next = { ...m, ...activate(m, plan, e.created * 1000), subscriptionId: subscription, checkoutId: str(o.id) ?? m.checkoutId };
      await tx.putMembership(next, now);
      await tx.addHistory(m.id, "activated", null, next.status, now);
      return { applied: true };
    }
    case "invoice.paid": {
      const sub = str(o.subscription);
      const periodEnd = invoicePeriodEnd(o);
      const m = sub ? await tx.bySubscription(sub, true) : null;
      if (!m) return { applied: false, note: "invoice for an unknown subscription" };
      if (periodEnd === null || m.status === "pending" || m.status === "cancelled") return { applied: false, note: "invoice not applied" };
      const plan = await tx.plan(m.planId);
      if (!plan) return { applied: false, note: "invoice for a plan that is gone" };
      const next = { ...m, ...renew(m, plan, periodEnd) };
      await tx.putMembership(next, now);
      await tx.addHistory(m.id, "renewed", null, next.status, now);
      return { applied: true };
    }
    case "invoice.payment_failed": {
      const sub = str(o.subscription);
      const m = sub ? await tx.bySubscription(sub, true) : null;
      if (!m) return { applied: false, note: "failed payment for an unknown subscription" };
      if (m.status !== "active") return { applied: false, note: "failed payment not applied" };
      const next: MembershipRow = { ...m, status: "past_due" };
      await tx.putMembership(next, now);
      await tx.addHistory(m.id, "past_due", null, "past_due", now);
      return { applied: true };
    }
    case "customer.subscription.deleted": {
      const sub = str(o.id);
      const m = sub ? await tx.bySubscription(sub, true) : null;
      if (!m) return { applied: false, note: "end of an unknown subscription" };
      if (m.status === "cancelled") return { applied: false, note: "already ended" };
      const next = { ...m, ...end(m) };
      await tx.putMembership(next, now);
      await tx.addHistory(m.id, "ended", null, "cancelled", now);
      return { applied: true };
    }
    default:
      return { applied: false, note: "event type not used" };
  }
}

async function webhook(request: Request, deps: MembershipsDeps, store: MembershipsStore, now: number, note: (n: string) => void) {
  const secret = deps.webhookSecret as string;
  const text = await readLimited(request, MAX_WEBHOOK_BYTES);
  if (!verifyStripeSignature(text, request.headers.get("stripe-signature") ?? "", secret, now)) {
    invalid("stripe-signature", "The webhook's signature does not match.");
  }
  const event = eventOf(text);
  if (!event) return invalid("", "Not a Stripe event.");
  if (event.livemode) return invalid("livemode", "Live-mode events are never applied: Runout runs Stripe in test mode only.");
  const done = await store.run((tx) => applyEvent(tx, event, now));
  if (done.note) note(done.note);
  if (done.cancelSubscription && deps.billing) {
    const sub = done.cancelSubscription;
    await stripe(() => (deps.billing as Billing).cancelNow(sub)).catch(() => note("could not cancel an orphan subscription"));
  }
  return { received: true, applied: done.applied };
}

// ---------------------------------------------------------------------------
// The entry point
// ---------------------------------------------------------------------------

const PUBLIC: ReadonlySet<RouteName> = new Set(["GET /venues/:venueId/plans", "GET /venues/:venueId/price", "GET /events/:eventId/price", "POST /events/:eventId/hall"]);

export async function handleMemberships(request: Request, deps: MembershipsDeps): Promise<Response> {
  const started = Date.now();
  const requestId = deps.requestId?.() ?? `req_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const found = route(request.method, path);
  const routeName = found ? `${PREFIX} ${found.name}` : `${request.method} unknown`;
  const done = (status: number) => deps.log?.({ method: request.method, route: routeName, status, ms: Date.now() - started, requestId });

  let status = 200;
  let data: unknown;
  let retryAfter: number | undefined;
  try {
    if (!found) refuse({ code: "not-found", message: "There is no such address in the Runout API." });
    if (!deps.store || !deps.limits || !deps.auth) refuse({ code: "unavailable" });
    const { store, limits, auth } = deps;
    const now = (deps.now ?? Date.now)();
    const venueId = idOf(found.venue);
    const itemId = idOf(found.item);

    if (found.name === "POST /stripe/webhook") {
      if (!deps.webhookSecret) refuse({ code: "unavailable", message: "The Stripe webhook isn't set up here." });
      data = await webhook(request, deps, store, now, (n) => deps.log?.({ requestId, route: routeName, note: n }));
    } else {
      // Who is calling. A public route takes a missing token as nobody; a token that doesn't pass is refused everywhere.
      const header = request.headers.get("authorization");
      const token = bearerToken(header);
      const caller = token ? await verifyStaffToken(auth, token, now) : null;
      if (!caller) {
        const unsigned = unsignedStaffLimits(callerOf(request.headers, limits.secret), now);
        const tooMany = overLimit(unsigned, (await store.limit(check(now, unsigned, []))).counts, now);
        if (tooMany) refuse({ code: "rate-limited", message: tooMany.message, retryAfter: tooMany.retryAfter });
        if (header !== null || !PUBLIC.has(found.name)) refuse({ code: "not-signed-in" });
      } else {
        const counted = staffLimits(userOf(caller.userId, limits.secret), now);
        const over = overLimit(counted, (await store.limit(check(now, counted, []))).counts, now);
        if (over) refuse({ code: "rate-limited", message: over.message, retryAfter: over.retryAfter });
      }
      const ctx: Ctx = { store, billing: deps.billing, now, userId: caller?.userId ?? null };
      switch (found.name) {
        case "GET /venues/:venueId/plans":
          data = await listPlans(ctx, venueId, url.searchParams.get("all") === "1");
          break;
        case "GET /venues/:venueId/price":
          data = await price(ctx, venueId, url.searchParams.get("entry"));
          break;
        case "POST /venues/:venueId/plans":
          data = await makePlan(ctx, venueId, await jsonBody(request));
          status = 201;
          break;
        case "PATCH /venues/:venueId/plans/:planId":
          data = await editPlan(ctx, venueId, itemId, await jsonBody(request));
          break;
        case "DELETE /venues/:venueId/plans/:planId":
          data = await closePlan(ctx, venueId, itemId);
          break;
        case "POST /venues/:venueId/plans/:planId/join":
          data = await join(ctx, venueId, itemId);
          status = 201;
          break;
        case "GET /venues/:venueId/members":
          data = await members(ctx, venueId, url.searchParams.get("status"));
          break;
        case "POST /venues/:venueId/members/:membershipId/cancel":
          data = await change(ctx, itemId, "cancel", found.venue ?? "");
          break;
        case "GET /venues/:venueId/events":
          data = await venueEvents(ctx, venueId);
          break;
        case "GET /events/:eventId/price":
          data = await eventPrice(ctx, eventIdOf(found.event), url.searchParams.get("entry"));
          break;
        case "PUT /events/:eventId/venue":
          data = await linkEventVenue(ctx, eventIdOf(found.event), await jsonBody(request));
          break;
        case "POST /events/:eventId/hall":
          data = await hallState(ctx, eventIdOf(found.event), await jsonBody(request));
          break;
        case "POST /events/:eventId/hall-request": {
          const user = userOf(caller?.userId as string, limits.secret);
          data = await hallAsk(ctx, eventIdOf(found.event), await jsonBody(request), async () => {
            const asks = hallAskLimits(user, now);
            const over = overLimit(asks, (await store.limit(check(now, asks, []))).counts, now);
            if (over) refuse({ code: "rate-limited", message: over.message, retryAfter: over.retryAfter });
          });
          break;
        }
        case "DELETE /events/:eventId/hall-request":
          data = await hallWithdraw(ctx, eventIdOf(found.event), await jsonBody(request));
          break;
        case "GET /venues/:venueId/hall-requests":
          data = await hallRequests(ctx, venueId);
          break;
        case "POST /venues/:venueId/hall-requests/:eventId/accept":
        case "POST /venues/:venueId/hall-requests/:eventId/refuse":
          data = await hallAnswer(ctx, venueId, eventIdOf(found.event), found.name.endsWith("/accept"));
          break;
        case "GET /me":
          data = await mine(ctx);
          break;
        case "POST /me/:membershipId/cancel":
          data = await change(ctx, itemId, "cancel", null);
          break;
        case "POST /me/:membershipId/resume":
          data = await change(ctx, itemId, "resume", null);
          break;
        case "DELETE /me/:membershipId":
          data = await remove(ctx, itemId);
          break;
      }
    }
  } catch (e) {
    let failure: Failure;
    if (e instanceof Refused) failure = e.failure;
    else {
      const unavailable = e instanceof StoreUnavailable || e instanceof AuthUnavailable || codeOf(e) === "40P01" || codeOf(e) === "55P03";
      failure = { code: unavailable ? "unavailable" : "internal" };
      deps.report?.({ requestId, route: routeName, kind: unavailable ? "unavailable" : "internal", code: codeOf(e) });
    }
    status = ERROR_STATUS[failure.code];
    retryAfter = failure.retryAfter;
    const error: ApiError = {
      code: failure.code,
      message: failure.message ?? MESSAGES[failure.code] ?? "That was refused.",
      requestId,
      fields: failure.fields ?? [],
    };
    done(status);
    return reply(status, { error }, requestId, "no-store", retryAfter);
  }
  done(status);
  return reply(status, { data }, requestId);
}
