// POS2 (tests/pos2-contract.md): the phone's calls to POS1's floor routes and to the
// venues-I-am-staff-at read, through lib/api.ts. Every call needs a sign-in (auth
// "required"), so nothing is sent while signed out. Writes are never sent twice by this
// file: a write with no answer is the caller's to report (lib/venue/actions.ts).
// The phone changes no tables and no rates: those are set up on the web venue app.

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
import { route, type Api, type ApiCall } from "../api.ts";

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

// Every call keeps lib/api.ts's own time limit (DEFAULT_TIMEOUT_MS), the one other saves use.
const signedIn = { auth: "required" } as const;

export function createFloorClient(api: Api): FloorClient {
  return {
    myVenues: (signal) => api.get<MyVenuesReply>("/venues", { ...signedIn, signal }),
    floor: (venueId, signal) => api.get<FloorReply>(route`/venues/${venueId}/floor`, { ...signedIn, signal }),
    tab: (venueId, tabId, signal) => api.get<FloorTabReply>(route`/venues/${venueId}/tabs/${tabId}`, { ...signedIn, signal }),
    startTableTime: (venueId, body) => api.post<StartTableTimeReply>(route`/venues/${venueId}/table-time`, body, signedIn),
    endTableTime: (venueId, tableTimeId) => api.post<EndTableTimeReply>(route`/venues/${venueId}/table-time/${tableTimeId}/end`, undefined, signedIn),
    moveTableTime: (venueId, tableTimeId, body) => {
      const sent: MoveTableTimeBody = body.rateId === undefined || body.rateId === null ? { tableId: body.tableId } : { tableId: body.tableId, rateId: body.rateId };
      return api.post<MoveTableTimeReply>(route`/venues/${venueId}/table-time/${tableTimeId}/move`, sent, signedIn);
    },
    openTab: (venueId, label) => api.post<FloorTabReply>(route`/venues/${venueId}/tabs`, { label }, signedIn),
    renameTab: (venueId, tabId, label) => api.patch<FloorTabReply>(route`/venues/${venueId}/tabs/${tabId}`, { label }, signedIn),
  };
}
