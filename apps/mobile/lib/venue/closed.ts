// POS3-4 phone (tests/pos34-contract.md): a venue that was archived (0224: deleted while it had
// money records) or that this account is no longer on the staff of. Both answer every venue
// route with not-found and no field (NO_SUCH_VENUE), so the phone can't tell them apart and
// says the same thing for both. The database's own words for an archived venue (0224's
// refuse_archived) count too, whatever code they come with.

import { VENUE_ARCHIVED } from "@runout/domain/venue-floor";
import type { ApiCall } from "../api.ts";
import type { FloorSnapshot } from "./poller.ts";

/** What every venue screen shows for a closed venue, in place of its content. */
export const VENUE_CLOSED = "This venue is closed, or you're no longer on its staff. Nothing can be added, changed or paid here.";

/** 0224's words when something is tried on an archived venue. */
export const ARCHIVED_WORDS = VENUE_ARCHIVED;

/** True for an answer that means the venue is closed to this account: not-found naming no field, or ARCHIVED_WORDS with any code. */
export function isVenueClosed(call: ApiCall<unknown>): boolean {
  if (call.ok) return false;
  if (call.message === ARCHIVED_WORDS) return true;
  return call.code === "not-found" && call.field === null;
}

/** VENUE_CLOSED for a floor that went "gone" (or whose message is ARCHIVED_WORDS); null otherwise. */
export function closedLine(snapshot: FloorSnapshot): string | null {
  return snapshot.load === "gone" || snapshot.message === ARCHIVED_WORDS ? VENUE_CLOSED : null;
}
