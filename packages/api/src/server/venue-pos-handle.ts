// The HTTP entry point for the cash checkout and receipt routes (POS4: take
// cash for a tab and close it, read a receipt; the list is in
// ../venue-pos-contract.ts), mounted by the venue app and the events app next
// to handleVenueMenu. Framework-free, in the same step order as
// venue-menu-handle.ts: route, server path on, sign-in (401, unsigned counted
// by address), the floor's per-user count (429, floor:<user>), body
// (400/413/415), the caller's role at the venue (404 for no role), then the
// rows (404 with fields) and the rules (409). Answers carry no-store. The
// request log holds the method, the route pattern, the status, the time, the
// request id and the venue id; never a token, a user id, a tab or payment id,
// a key, an amount or a body. POS5's card routes are added here later.
//
// TEST-FIRST STUB (Team C Tester, POS4). Exports are the contract the tests
// use; the Builder writes the bodies (and the server step, venue-pos.ts, the
// store, venue-pos-store.ts in packages/db, and 0223's tables and function
// bodies).

import type { VenueDeps, VenueErrorReport, VenueRequestLog } from "./venue-handle.ts";

/** The same dependencies as the venue, floor and menu routes: store, limits, sign-in keys, clock, log, report. */
export type VenuePosDeps = VenueDeps;
/** One line per request: method, route pattern, status, time, request id and venue id; never a token, a user id, a key, an amount or a body. */
export type VenuePosRequestLog = VenueRequestLog;
export type VenuePosErrorReport = VenueErrorReport;

/**
 * True for an address the checkout and receipt routes serve
 * (/tabs/:tabId/checkout and /payments/:paymentId under
 * /api/v1/venues/:venueId), so the apps' catch-alls can send it here.
 * isVenueFloorPath and isVenueMenuPath claim none of them.
 */
export const isVenuePosPath = (path: string): boolean => {
  void path;
  return false;
};

export async function handleVenuePos(request: Request, deps: VenuePosDeps): Promise<Response> {
  void request;
  void deps;
  throw new Error("POS4: handleVenuePos is not built yet");
}
