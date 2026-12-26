// Where a venue's rankings live on the web, and who is offered the desk.
// The leaderboard is public; the rankings desk (/rankings/manage/<venue>:
// appeals, corrections, sending an event's results) is for the venue's owner
// and managers, as the server's rankings routes allow (rankings-handle.ts
// requireManager). Staff see the leaderboard link only. The ids here are venue
// accounts (venue.venues), the same id the rankings routes take.

import type { VenueRole } from "@runout/domain/venue-access";

export const leaderboardPath = (venueId: string) => `/rankings?venue=${encodeURIComponent(venueId)}`;
export const rankingsDeskPath = (venueId: string) => `/rankings/manage/${encodeURIComponent(venueId)}`;

/** Owners and managers answer appeals and correct results; plain staff can't. */
export const mayUseRankingsDesk = (role: VenueRole | null | undefined): boolean => role === "owner" || role === "manager";

export type VenueLink = { href: string; label: string };

/** The rankings links on a venue's staff page, for the signed-in person's role there. */
export function staffRankingsLinks(venueId: string, role: VenueRole | null | undefined): VenueLink[] {
  const links: VenueLink[] = [];
  if (mayUseRankingsDesk(role)) links.push({ href: rankingsDeskPath(venueId), label: "Rankings desk: appeals and corrections" });
  links.push({ href: leaderboardPath(venueId), label: "This venue's leaderboard" });
  return links;
}
