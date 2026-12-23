// POS2 (tests/pos2-contract.md): the phone's calls to POS1's floor routes and to the
// venues-I-am-staff-at read, through lib/api.ts. Every call needs a sign-in (auth
// "required"), so nothing is sent while signed out. Writes are never sent twice by this
// file: a write with no answer is the caller's to report (lib/venue/actions.ts).
// The phone changes no tables and no rates: those are set up on the web venue app.
// Test-first stub: the Builder fills it in.

import type { MyVenuesReply } from "@runout/api/contract";
import type {
  EndTableTimeReply,
  FloorReply,
  FloorTabReply,
  MoveTableTimeBody,
  MoveTableTimeReply,
  StartTableTimeBody,
  StartTableTimeReply,
} from "@runout/api/venue-floor-contract";
import type { Api, ApiCall } from "../api.ts";

export type FloorClient = {
  /** GET /venues: the signed-in person's venues and role at each. */
  myVenues(signal?: AbortSignal): Promise<ApiCall<MyVenuesReply>>;
  /** GET /venues/:venueId/floor. */
  floor(venueId: string, signal?: AbortSignal): Promise<ApiCall<FloorReply>>;
  /** GET /venues/:venueId/tabs/:tabId. */
  tab(venueId: string, tabId: string, signal?: AbortSignal): Promise<ApiCall<FloorTabReply>>;
  /** POST /venues/:venueId/table-time with exactly the body given. */
  startTableTime(venueId: string, body: StartTableTimeBody): Promise<ApiCall<StartTableTimeReply>>;
  /** POST /venues/:venueId/table-time/:id/end with no body. */
  endTableTime(venueId: string, tableTimeId: string): Promise<ApiCall<EndTableTimeReply>>;
  /** POST /venues/:venueId/table-time/:id/move. */
  moveTableTime(venueId: string, tableTimeId: string, body: MoveTableTimeBody): Promise<ApiCall<MoveTableTimeReply>>;
  /** POST /venues/:venueId/tabs { label }. */
  openTab(venueId: string, label: string): Promise<ApiCall<FloorTabReply>>;
  /** PATCH /venues/:venueId/tabs/:tabId { label }. */
  renameTab(venueId: string, tabId: string, label: string): Promise<ApiCall<FloorTabReply>>;
};

export function createFloorClient(api: Api): FloorClient {
  void api;
  throw new Error("POS2: createFloorClient is not built yet");
}
