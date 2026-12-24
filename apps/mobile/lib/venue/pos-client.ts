// POS3-4 phone (tests/pos34-contract.md): the phone's calls to POS3's order routes and POS4's
// cash checkout and receipt routes, through lib/api.ts. Every call needs a sign-in. The phone
// reads the menu but never changes it (setup is on the web venue app), and takes cash only:
// no card route, no card body. A write is never sent twice by this file.
//
// STUB: written test-first by the Team C Tester. The Builder fills it in.

import type { CheckoutAnswer, CheckoutBody, ReceiptReply } from "@runout/api/venue-pos-contract";
import type { MenuReply, TabLineReply } from "@runout/api/venue-menu-contract";
import type { Api, ApiCall } from "../api.ts";

export type PosClient = {
  /** GET /venues/:venueId/menu. */
  menu(venueId: string, signal?: AbortSignal): Promise<ApiCall<MenuReply>>;
  /** POST /venues/:venueId/tabs/:tabId/lines { menuItemId, quantity? }: quantity only when given. */
  addLine(venueId: string, tabId: string, menuItemId: string, quantity?: number): Promise<ApiCall<TabLineReply>>;
  /** PATCH /venues/:venueId/tabs/:tabId/lines/:lineId { quantity }. */
  changeLine(venueId: string, tabId: string, lineId: string, quantity: number): Promise<ApiCall<TabLineReply>>;
  /** DELETE /venues/:venueId/tabs/:tabId/lines/:lineId { reason }. */
  voidLine(venueId: string, tabId: string, lineId: string, reason: string): Promise<ApiCall<TabLineReply>>;
  /** POST /venues/:venueId/tabs/:tabId/checkout with exactly the body given. */
  checkout(venueId: string, tabId: string, body: CheckoutBody): Promise<ApiCall<CheckoutAnswer>>;
  /** GET /venues/:venueId/payments/:paymentId. */
  receipt(venueId: string, paymentId: string, signal?: AbortSignal): Promise<ApiCall<ReceiptReply>>;
};

export function createPosClient(_api: Api): PosClient {
  throw new Error("POS3-4: createPosClient is not built yet");
}
