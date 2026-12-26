// A membership plan's form, shared by the web's staff page (apps/events/components/memberships.tsx)
// and the phone's (apps/mobile/app/venues/manage/[venueId]/memberships.tsx): the text the boxes
// hold, the plan they start from when editing, and the body the server's plan routes take
// (POST and PATCH /api/v1/memberships/venues/:venueId/plans). The server checks every field
// again (planRefusal in @runout/domain/membership). Browser-safe and pure.

import type { Interval, Plan } from "@runout/domain/membership";
import type { PlanBody } from "./membership-client.ts";

/** What the plan form's boxes hold: the price in dollars and the discount as typed. */
export type PlanDraft = { name: string; price: string; interval: Interval; discount: string };

export const EMPTY_PLAN: PlanDraft = { name: "", price: "", interval: "month", discount: "0" };

/** Dollars typed as "25" or "25.50" (a leading $ is fine) to whole cents, or null. */
export function centsOf(typed: string): number | null {
  const t = typed.trim().replace(/^\$/, "");
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(t)) return null;
  const [whole, part = ""] = t.split(".");
  return Number(whole) * 100 + Number(part.padEnd(2, "0"));
}

/** A plan's draft for its edit form: "25" for a whole-dollar price, "25.50" otherwise. */
export const draftOf = (p: Plan): PlanDraft => ({
  name: p.name,
  price: (p.priceCents / 100).toFixed(p.priceCents % 100 === 0 ? 0 : 2),
  interval: p.interval,
  discount: String(p.eventDiscountPct),
});

/**
 * The body a draft sends. A price that isn't dollars goes as -1 so the server names the
 * price field; the discount goes as the number typed (the server refuses anything that isn't a
 * whole number from 0 to 100).
 */
export const planBodyOf = (d: PlanDraft): PlanBody => ({
  name: d.name.trim(),
  priceCents: centsOf(d.price) ?? -1,
  interval: d.interval,
  eventDiscountPct: Number(d.discount),
});

/** "$25 a month", "$25.50 a year", in the plan's own currency. */
export const priceText = (cents: number, currency: string, interval: Interval): string =>
  `${new Intl.NumberFormat("en-CA", { style: "currency", currency, minimumFractionDigits: cents % 100 === 0 ? 0 : 2 }).format(cents / 100)} ${interval === "year" ? "a year" : "a month"}`;
