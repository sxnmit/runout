// The HTTP entry point for the floor routes (POS1: tables, rates, table time
// and tabs; the list is in ../venue-floor-contract.ts), mounted by the venue
// app next to handleVenue. Framework-free, in the same step order as
// venue-handle.ts: route, server path on, sign-in (401, unsigned counted by
// address), per-user count (429), body (400/413/415), the caller's role at
// the venue (404 for no role, 403 for staff on tables and rates), then the
// rows (404 with fields) and 0006's rules (409).
//
// TEST-FIRST STUB (Team C Tester). Exports are the contract the tests use;
// the Builder writes the bodies (and packages/db/src/venue-floor-store.ts).

import type { VenueDeps, VenueErrorReport, VenueRequestLog } from "./venue-handle.ts";

/** The same dependencies as the venue routes: store, limits, sign-in keys, clock, log, report. */
export type VenueFloorDeps = VenueDeps;
/** One line per request: method, route pattern, status, time, request id and venue id; never a token, a user id or a body. */
export type VenueFloorRequestLog = VenueRequestLog;
export type VenueFloorErrorReport = VenueErrorReport;

/** True for an address the floor routes serve, so the venue app's catch-all can send it here instead of handleVenue. */
export const isVenueFloorPath = (path: string): boolean => {
  void path;
  return false;
};

export async function handleVenueFloor(request: Request, deps: VenueFloorDeps): Promise<Response> {
  void request;
  void deps;
  throw new Error("POS1: handleVenueFloor is not built yet");
}
