// POS2 (tests/pos2-contract.md): who sees venue staff mode, the venue picker's rows and the
// venue screens' paths. Pure.

import type { MyVenuesReply } from "@runout/api/contract";
import type { VenueRole } from "@runout/domain/venue-access";
import { route, type ApiCall } from "../api.ts";

export const VENUE_ENTRY_LABEL = "Venue staff";
export const VENUE_HOME = "/venue";
export const NO_VENUES = "You're not on the staff of any venue.";

export type VenueEntry = { show: false } | { show: true; label: typeof VENUE_ENTRY_LABEL; path: typeof VENUE_HOME };

/**
 * The Me tab's Venue staff row: shown only with the build flag on, someone signed in, and a
 * venues read that answered with at least one venue. Anything else (flag off, signed out,
 * no read yet, a failed read, no venues) hides it.
 */
export function venueEntry(input: { flagOn: boolean; signedIn: boolean; venues: ApiCall<MyVenuesReply> | null }): VenueEntry {
  const { flagOn, signedIn, venues } = input;
  if (!flagOn || !signedIn || !venues || !venues.ok || venues.data.venues.length === 0) return { show: false };
  return { show: true, label: VENUE_ENTRY_LABEL, path: VENUE_HOME };
}

export type VenueRow = { venueId: string; name: string; role: VenueRole; roleLabel: "Owner" | "Manager" | "Staff"; path: string };

const ROLE_LABEL: Record<VenueRole, VenueRow["roleLabel"]> = { owner: "Owner", manager: "Manager", staff: "Staff" };

/** The picker's rows: every venue in the reply and nothing else, by name. */
export function venueListView(reply: MyVenuesReply): VenueRow[] {
  return [...reply.venues]
    .sort((a, b) => a.name.localeCompare(b.name) || (a.venueId < b.venueId ? -1 : a.venueId > b.venueId ? 1 : 0))
    .map((v) => ({ venueId: v.venueId, name: v.name, role: v.role, roleLabel: ROLE_LABEL[v.role], path: floorPath(v.venueId) }));
}

/** /venue/<id>/floor, the id encoded. */
export function floorPath(venueId: string): string {
  return route`/venue/${venueId}/floor`;
}

/** /venue/<venueId>/tab/<tabId>, both encoded. */
export function tabPath(venueId: string, tabId: string): string {
  return route`/venue/${venueId}/tab/${tabId}`;
}
