// POS3-4 phone (tests/pos34-contract.md): where the new venue screens live, ids encoded.

import { route } from "../api.ts";

/** /venue/<venueId>/tab/<tabId>/add: the menu, to put items on the tab. */
export function addPath(venueId: string, tabId: string): string {
  return route`/venue/${venueId}/tab/${tabId}/add`;
}

/** /venue/<venueId>/tab/<tabId>/checkout: cash checkout. */
export function checkoutPath(venueId: string, tabId: string): string {
  return route`/venue/${venueId}/tab/${tabId}/checkout`;
}

/** /venue/<venueId>/tab/<tabId>/receipt/<paymentId>. */
export function receiptPath(venueId: string, tabId: string, paymentId: string): string {
  return route`/venue/${venueId}/tab/${tabId}/receipt/${paymentId}`;
}
