// The HTTP entry point for the menu and order routes (POS3: the venue's menu,
// and the lines on a tab; the list is in ../venue-menu-contract.ts), mounted
// by the venue app and the events app next to handleVenueFloor. Framework-free,
// in the same step order as venue-floor-handle.ts: route, server path on,
// sign-in (401, unsigned counted by address), the floor's per-user count
// (429, floor:<user>), body (400/413/415), the caller's role at the venue (404
// for no role, 403 for staff changing the menu), then the rows (404 with
// fields) and the rules (409). Answers carry no-store. The request log holds
// the method, the route pattern, the status, the time, the request id and the
// venue id; never a token, a user id, an item name or a body.
//
// TEST-FIRST STUB (Team C Tester, POS3). Exports are the contract the tests
// use; the Builder writes the bodies (and the store, venue-menu-store.ts in
// packages/db, and 0222's function bodies and tables).

import type { VenueDeps, VenueErrorReport, VenueRequestLog } from "./venue-handle.ts";

/** The same dependencies as the venue and floor routes: store, limits, sign-in keys, clock, log, report. */
export type VenueMenuDeps = VenueDeps;
/** One line per request: method, route pattern, status, time, request id and venue id; never a token, a user id or a body. */
export type VenueMenuRequestLog = VenueRequestLog;
export type VenueMenuErrorReport = VenueErrorReport;

/**
 * True for an address the menu and order routes serve (/menu, /menu/:itemId,
 * /tabs/:tabId/lines, /tabs/:tabId/lines/:lineId under /api/v1/venues/:venueId),
 * so the apps' catch-alls can send it here. isVenueFloorPath claims none of them.
 */
export const isVenueMenuPath = (path: string): boolean => {
  void path;
  return false;
};

export async function handleVenueMenu(request: Request, deps: VenueMenuDeps): Promise<Response> {
  void request;
  void deps;
  throw new Error("POS3: handleVenueMenu is not built yet");
}
