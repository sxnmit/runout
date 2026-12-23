// A hall's membership plans on its public page (components/venues.tsx), and
// the choice of venue account its staff link it to (#344). A hall page
// (venue_profiles) and the venue account that owns the plans (venue.venues)
// are two records; migration 0191 links them. The server decides who may
// link; this only keeps the screens from offering what it would refuse.

import type { Plan } from "@runout/domain/membership";
import { LINK_ACCOUNT_ROLES } from "@runout/domain/venue-finder";

/** The plans page for a venue account (components/memberships.tsx, VenuePlans). */
export const plansPath = (venueAccountId: string) => `/memberships/venue/${encodeURIComponent(venueAccountId)}`;

/** A price in whole cents, as the plans page writes it: "$25" or "$25.50". */
export const priceText = (cents: number, currency: string): string =>
  new Intl.NumberFormat("en-CA", { style: "currency", currency, minimumFractionDigits: cents % 100 === 0 ? 0 : 2 }).format(cents / 100);

/** One plan in a line: "Gold, $25 a month, 10% off event entries". */
export function planLine(plan: Pick<Plan, "name" | "priceCents" | "currency" | "interval" | "eventDiscountPct">): string {
  const every = plan.interval === "year" ? "a year" : "a month";
  const off = plan.eventDiscountPct > 0 ? `, ${plan.eventDiscountPct}% off event entries` : "";
  return `${plan.name}, ${priceText(plan.priceCents, plan.currency)} ${every}${off}`;
}

/** Open plans only, cheapest first (the server already leaves closed ones out of the public list). */
export const shownPlans = <P extends Pick<Plan, "active" | "priceCents" | "name">>(plans: readonly P[]): P[] =>
  plans.filter((p) => p.active).sort((a, b) => a.priceCents - b.priceCents || a.name.localeCompare(b.name));

export type AccountChoice = { venueId: string; name: string };

/**
 * The venue accounts the signed-in user may link this hall to: the ones they
 * own (decision 0036, D-L02: the link belongs to the venue account and only its
 * owners set or move it; they, the hall page's owner and an admin may clear it), by name.
 */
export function linkChoices(mine: readonly { venueId: string; name: string; role: string }[]): AccountChoice[] {
  return mine
    .filter((v) => (LINK_ACCOUNT_ROLES as readonly string[]).includes(v.role))
    .map((v) => ({ venueId: v.venueId, name: v.name }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.venueId.localeCompare(b.venueId));
}

/** How the edit page names the current link: the account's name when the user can see it, else a plain note. */
export function linkedText(linked: string | null, choices: readonly AccountChoice[]): string {
  if (!linked) return "Not linked. Players can't see membership plans from this page yet.";
  const known = choices.find((c) => c.venueId === linked);
  return known
    ? `Linked to ${known.name}. Its open membership plans show on this page.`
    : "Linked to a venue account you don't own. Its open membership plans show on this page. Only an owner of that venue account can change it; you can unlink it to take its plans off your page.";
}

/** Whether the signed-in user owns the linked venue account, so may change it to another (they're offered it in `choices`). */
export const ownsLink = (linked: string | null, choices: readonly AccountChoice[]): boolean => linked !== null && choices.some((c) => c.venueId === linked);
