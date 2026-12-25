// The phone's two calls for "Rate these matches" (@runout/api/rate-event), through lib/api.ts
// with the signed-in account's token: the account's halls (GET /api/v1/venues) and the rankings
// desk's own send (POST /api/v1/rankings/events/:eventId/results, the web's sendResultsOnServer).
// The director key goes in the body, as the desk sends it, never in the address. The note of what
// was sent goes in the copy store beside the event (lib/director/device.ts copyStore), never a key.

import type { MyVenuesReply } from "@runout/api/contract";
import type { RateCalls, RateKv } from "@runout/api/rate-event";
import { route, type Api } from "../api.ts";
import type { CopyStore } from "./store.ts";

export const rateCalls = (a: Api): RateCalls => ({
  venues: () => a.get<MyVenuesReply>("/venues", { auth: "required" }),
  send: (eventId, body) => a.post<{ recorded: number; skipped: number }>(route`/rankings/events/${eventId}/results`, body, { auth: "required" }),
});

export const rateKv = (copies: CopyStore): RateKv => ({
  getItem: (name) => copies.getItem(name),
  setItem: async (name, value) => {
    await copies.setItem(name, value);
  },
});
