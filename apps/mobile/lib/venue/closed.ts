// POS3-4 phone (tests/pos34-contract.md): a venue that was archived (0224: deleted while it had
// money records) or that this account is no longer on the staff of. Both answer every venue
// route with not-found and no field (NO_SUCH_VENUE), so the phone can't tell them apart and
// says the same thing for both. The database's own words for an archived venue (0224's
// refuse_archived) count too, whatever code they come with.
//
// STUB: written test-first by the Team C Tester. The Builder fills it in.

import type { ApiCall } from "../api.ts";
import type { FloorSnapshot } from "./poller.ts";

/** What every venue screen shows for a closed venue, in place of its content. */
export const VENUE_CLOSED = "This venue is closed, or you're no longer on its staff. Nothing can be added, changed or paid here.";

/** 0224's words when something is tried on an archived venue. */
export const ARCHIVED_WORDS = "This venue is archived. Nothing can be added to it or changed.";

/** True for an answer that means the venue is closed to this account: not-found naming no field, or ARCHIVED_WORDS with any code. */
export function isVenueClosed(_call: ApiCall<unknown>): boolean {
  throw new Error("POS3-4: isVenueClosed is not built yet");
}

/** VENUE_CLOSED for a floor that went "gone" (or whose message is ARCHIVED_WORDS); null otherwise. */
export function closedLine(_snapshot: FloorSnapshot): string | null {
  throw new Error("POS3-4: closedLine is not built yet");
}
