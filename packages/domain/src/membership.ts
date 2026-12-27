// Venue memberships (migration block 0180-0199): the rules for a venue's plans,
// a player's membership in one, and the member price of an event entry. Pure
// functions, no I/O and no clock reads: the server reads the rows, hands them
// here with the time, and stores what comes back.
//
// Money is whole cents in the venue's currency. Times are milliseconds since
// 1970 (Stripe's seconds are converted at the edge, in packages/api).
//
// A membership's life:
//   pending     made when the player starts paying (Stripe Checkout, test mode
//               only); never counts as a member and may be removed.
//   active      paid; counts until periodEnd. Each paid invoice moves
//               periodEnd on (renew).
//   cancelling  the player or the venue asked to stop at the end of the paid
//               period; still a member until then, and may be resumed.
//   past_due    a renewal payment failed; Stripe retries, and the player keeps
//               member pricing until periodEnd (ASSUMED medium). Once that
//               period is over, a cancel ends the subscription at once.
//   cancelled   the subscription is gone at Stripe; kept for history until the
//               player removes it.

export const INTERVALS = ["month", "year"] as const;
export type Interval = (typeof INTERVALS)[number];
export const isInterval = (x: unknown): x is Interval => typeof x === "string" && (INTERVALS as readonly string[]).includes(x);

export const MAX_PLAN_NAME = 60;
/** 100,000 dollars, in cents. */
export const MAX_PRICE_CENTS = 100_000_00;

export const PLAN_REFUSALS = {
  noName: "Give the plan a name.",
  nameTooLong: `Keep the plan's name to ${MAX_PLAN_NAME} characters.`,
  badPrice: "The price has to be a whole number of cents from 0 to 100,000 dollars.",
  badInterval: "A plan renews every month or every year.",
  badDiscount: "The event discount has to be a whole percent from 0 to 100.",
} as const;
export type PlanRefusal = keyof typeof PLAN_REFUSALS;

export const JOIN_REFUSALS = {
  planInactive: "This plan is closed to new members.",
  alreadyMember: "You already have a membership at this venue.",
  wrongVenue: "This plan belongs to another venue.",
} as const;
export type JoinRefusal = keyof typeof JOIN_REFUSALS;

export const CANCEL_REFUSALS = {
  notActive: "This membership isn't running, so there is nothing to cancel.",
  alreadyCancelling: "This membership already ends at the end of the paid period.",
} as const;
export type CancelRefusal = keyof typeof CANCEL_REFUSALS;

export const RESUME_REFUSALS = {
  notCancelling: "This membership isn't set to end, so there is nothing to resume.",
  periodOver: "The paid period is over. Join again to become a member.",
} as const;
export type ResumeRefusal = keyof typeof RESUME_REFUSALS;

export const REMOVE_REFUSALS = {
  cancelFirst: "This membership is still running. Cancel it first; you can remove it once it has ended.",
} as const;
export type RemoveRefusal = keyof typeof REMOVE_REFUSALS;

export type PlanInput = { name: string; priceCents: number; interval: Interval; eventDiscountPct: number };
export type Plan = PlanInput & { id: string; venueId: string; currency: string; active: boolean };

export const MEMBERSHIP_STATUSES = ["pending", "active", "cancelling", "past_due", "cancelled"] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];
export const isMembershipStatus = (x: unknown): x is MembershipStatus =>
  typeof x === "string" && (MEMBERSHIP_STATUSES as readonly string[]).includes(x);

export type Membership = {
  id: string;
  planId: string;
  venueId: string;
  userId: string;
  status: MembershipStatus;
  /** The plan's price when the player joined; a later price edit applies to new joins only. */
  priceCents: number;
  startedAt: number | null;
  periodEnd: number | null;
  cancelAt: number | null;
};

const isWhole = (n: unknown, min: number, max: number): boolean => typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;

/** Why a plan can't be saved as given, or null when it can. */
export function planRefusal(input: Partial<Record<keyof PlanInput, unknown>>): PlanRefusal | null {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (name.length === 0) return "noName";
  if (name.length > MAX_PLAN_NAME) return "nameTooLong";
  if (!isWhole(input.priceCents, 0, MAX_PRICE_CENTS)) return "badPrice";
  if (!isInterval(input.interval)) return "badInterval";
  if (!isWhole(input.eventDiscountPct, 0, 100)) return "badDiscount";
  return null;
}

const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

/** One interval after `at`, in calendar months (UTC), the day kept or clamped to the month's last day. */
export function addInterval(at: number, interval: Interval): number {
  const d = new Date(at);
  const months = interval === "year" ? 12 : 1;
  const total = d.getUTCMonth() + months;
  const year = d.getUTCFullYear() + Math.floor(total / 12);
  const month = total % 12;
  const day = Math.min(d.getUTCDate(), daysIn(year, month));
  return Date.UTC(year, month, day, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds());
}

/** Whether the membership counts (member pricing, the venue's member list) at `now`. */
export function isMember(m: Pick<Membership, "status" | "periodEnd">, now: number): boolean {
  if (m.status !== "active" && m.status !== "cancelling" && m.status !== "past_due") return false;
  return m.periodEnd !== null && m.periodEnd > now;
}

/** Why this user can't join this plan at this venue now, or null. `mine` is every membership of theirs. */
export function joinRefusal(plan: Plan, venueId: string, mine: Membership[], now: number): JoinRefusal | null {
  if (!plan.active) return "planInactive";
  if (plan.venueId !== venueId) return "wrongVenue";
  if (mine.some((m) => m.venueId === venueId && (isMember(m, now) || m.status === "pending"))) return "alreadyMember";
  return null;
}

/** The first payment went through (Checkout completed). */
export function activate(m: Membership, plan: Plan, paidAt: number): Membership {
  return { ...m, status: "active", startedAt: m.startedAt ?? paidAt, periodEnd: addInterval(paidAt, plan.interval), cancelAt: null };
}

/** A renewal was paid: the period now runs to `periodEnd`. Paying the same invoice twice changes nothing. */
export function renew(m: Membership, _plan: Plan, periodEnd: number): Membership {
  return {
    ...m,
    status: m.status === "cancelling" ? "cancelling" : "active",
    periodEnd: Math.max(m.periodEnd ?? 0, periodEnd),
  };
}

export function cancelRefusal(m: Membership, now: number): CancelRefusal | null {
  if (m.status === "cancelling") return "alreadyCancelling";
  // A failed renewal keeps Stripe retrying after the paid period, so it can always be cancelled.
  if (m.status === "past_due") return null;
  if (!isMember(m, now)) return "notActive";
  return null;
}

/** Whether a cancel ends the subscription now: a failed renewal whose paid period is over has no period left to run to. */
export function cancelsNow(m: Membership, now: number): boolean {
  return m.status === "past_due" && !isMember(m, now);
}

/** Stops the membership at the end of the paid period, or now when that period is already over (cancelsNow). */
export function cancel(m: Membership, now: number): Membership {
  const refusal = cancelRefusal(m, now);
  if (refusal) throw new Error(CANCEL_REFUSALS[refusal]);
  if (cancelsNow(m, now)) return { ...m, status: "cancelled", cancelAt: now };
  return { ...m, status: "cancelling", cancelAt: m.periodEnd };
}

export function resumeRefusal(m: Membership, now: number): ResumeRefusal | null {
  if (m.status !== "cancelling") return "notCancelling";
  if (m.periodEnd === null || m.periodEnd <= now) return "periodOver";
  return null;
}

/** Takes back a cancel before the paid period ends. */
export function resume(m: Membership, now: number): Membership {
  const refusal = resumeRefusal(m, now);
  if (refusal) throw new Error(RESUME_REFUSALS[refusal]);
  return { ...m, status: "active", cancelAt: null };
}

/** The subscription is gone at Stripe. periodEnd stays, for history. */
export function end(m: Membership): Membership {
  return { ...m, status: "cancelled" };
}

/**
 * A pending (never charged) or ended membership may be removed; a running one has to be cancelled first.
 * The server still ends at Stripe any subscription that isn't ended yet before it removes the row.
 */
export function removeRefusal(m: Membership, now: number): RemoveRefusal | null {
  if (m.status === "pending") return null;
  return isMember(m, now) ? "cancelFirst" : null;
}

/** An entry fee with a member discount, in whole cents, never below 0 or above the fee. */
export function memberPriceCents(entryCents: number, discountPct: number): number {
  const cents = Math.round((entryCents * (100 - discountPct)) / 100);
  return Math.max(0, Math.min(entryCents, cents));
}

export type Price = { cents: number; member: boolean; planId: string | null };

/**
 * What this user pays to enter an event at this venue: the lowest member price
 * among their memberships there that count now, each at its plan's current
 * discount. Not a member there: the full entry fee.
 */
export function priceFor(entryCents: number, venueId: string, plans: Plan[], mine: Membership[], now: number): Price {
  let best: Price = { cents: entryCents, member: false, planId: null };
  for (const m of mine) {
    if (m.venueId !== venueId || !isMember(m, now)) continue;
    const plan = plans.find((p) => p.id === m.planId);
    if (!plan) continue;
    const cents = memberPriceCents(entryCents, plan.eventDiscountPct);
    if (!best.member || cents < best.cents) best = { cents, member: true, planId: plan.id };
  }
  return best;
}
