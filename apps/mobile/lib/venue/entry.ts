// POS2 (tests/pos2-contract.md): who sees venue staff mode, the venue picker's rows and the
// venue screens' paths. Pure.
// Test-first stub: the Builder fills it in.

import type { MyVenuesReply } from "@runout/api/contract";
import type { VenueRole } from "@runout/domain/venue-access";
import type { ApiCall } from "../api.ts";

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
  void input;
  throw new Error("POS2: venueEntry is not built yet");
}

export type VenueRow = { venueId: string; name: string; role: VenueRole; roleLabel: "Owner" | "Manager" | "Staff"; path: string };

/** The picker's rows: every venue in the reply and nothing else, by name. */
export function venueListView(reply: MyVenuesReply): VenueRow[] {
  void reply;
  throw new Error("POS2: venueListView is not built yet");
}

/** /venue/<id>/floor, the id encoded. */
export function floorPath(venueId: string): string {
  void venueId;
  throw new Error("POS2: floorPath is not built yet");
}

/** /venue/<venueId>/tab/<tabId>, both encoded. */
export function tabPath(venueId: string, tabId: string): string {
  void venueId;
  void tabId;
  throw new Error("POS2: tabPath is not built yet");
}
