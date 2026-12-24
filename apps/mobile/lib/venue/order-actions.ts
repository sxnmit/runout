// POS3-4 phone (tests/pos34-contract.md): put items on a tab, change a line's quantity, void a
// line with a reason. One action at a time. Nothing is sent offline and nothing is queued.
// A refusal shows the server's words and changes nothing; a write with no answer is never sent
// again by itself (POS3's adds take no idempotency key): the floor is read again instead.
//
// STUB: written test-first by the Team C Tester. The Builder fills it in.

import type { FloorTab } from "@runout/api/venue-floor-contract";
import type { PosClient } from "./pos-client.ts";
import type { FloorSnapshot } from "./poller.ts";

/** A quantity that isn't a whole number from 1 to MAX_LINE_QUANTITY. Nothing is sent. */
export const QUANTITY_RANGE = "A line holds 1 to 99. To take it off the tab, void it.";

export type OrderNoteKind = "done" | "refused" | "unsure" | "blocked" | "invalid" | "closed";
export type OrderResult = { ok: true; note: string } | { ok: false; kind: Exclude<OrderNoteKind, "done">; message: string };
export type OrderState = { busy: boolean; note: string | null; kind: OrderNoteKind | null };

/** Notes after a success, in these words (item names only; never a void's reason or a tab's name). */
export const orderNotes = {
  added: (name: string, quantity: number) => (quantity === 1 ? `Added ${name}.` : `Added ${name} x${quantity}.`),
  changed: (name: string, quantity: number) => `${name} is now x${quantity}.`,
  voided: (name: string) => `Took ${name} off the tab.`,
};

export type OrderActionsDeps = {
  client: PosClient;
  venueId: string;
  tabId: string;
  /** The floor poller's snapshot and refresh (lib/venue/use-floor.ts). */
  floor: { snapshot(): FloorSnapshot; refresh(): Promise<void> };
  /** The tab as the server sent it with a success, so the screen shows it at once. */
  onTab?: (tab: FloorTab, asOf: string) => void;
  onChange?: (state: OrderState) => void;
};

export type OrderActions = {
  state(): OrderState;
  /** Quantity 1 when left out. */
  add(menuItemId: string, quantity?: number): Promise<OrderResult>;
  change(lineId: string, quantity: number): Promise<OrderResult>;
  voidLine(lineId: string, reason: string): Promise<OrderResult>;
};

export function createOrderActions(_deps: OrderActionsDeps): OrderActions {
  throw new Error("POS3-4: createOrderActions is not built yet");
}
