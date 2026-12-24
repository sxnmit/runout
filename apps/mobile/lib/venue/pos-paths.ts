// POS3-4 phone (tests/pos34-contract.md): where the new venue screens live, ids encoded.
//
// STUB: written test-first by the Team C Tester. The Builder fills it in.

/** /venue/<venueId>/tab/<tabId>/add: the menu, to put items on the tab. */
export function addPath(_venueId: string, _tabId: string): string {
  throw new Error("POS3-4: addPath is not built yet");
}

/** /venue/<venueId>/tab/<tabId>/checkout: cash checkout. */
export function checkoutPath(_venueId: string, _tabId: string): string {
  throw new Error("POS3-4: checkoutPath is not built yet");
}

/** /venue/<venueId>/tab/<tabId>/receipt/<paymentId>. */
export function receiptPath(_venueId: string, _tabId: string, _paymentId: string): string {
  throw new Error("POS3-4: receiptPath is not built yet");
}
