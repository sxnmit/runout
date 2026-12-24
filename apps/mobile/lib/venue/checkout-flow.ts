// POS3-4 phone (tests/pos34-contract.md): one cash checkout, from the screen opening to the
// receipt. One payment key per checkout screen, the same on every send, so a lost reply can be
// sent again safely (POS4 replays it). A stale total re-reads the tab; nothing is paid twice.
//
// STUB: written test-first by the Team C Tester. The Builder fills it in.

import type { CheckoutBody, EmptyClose, Receipt } from "@runout/api/venue-pos-contract";
import type { PosClient } from "./pos-client.ts";

/** No answer to a checkout. The same payment can be sent again: it keeps its key. */
export const CHECKOUT_UNSURE = "Couldn't tell if the payment went through. Send it again: it keeps the same payment key, so it is never taken twice.";
/** After CHECKOUT_UNSURE, a send with other amounts. Nothing is sent. */
export const SEND_SAME_FIRST = "Send the same payment again first, to find out if it went through.";
/** A send after the tab is paid or closed here. Nothing is sent. */
export const ALREADY_DONE = "This tab is already closed.";

export type CheckoutPhase = "ready" | "sending" | "paid" | "closed-empty" | "stale" | "unsure" | "refused" | "venue-closed" | "signed-out";

export type CheckoutState = {
  phase: CheckoutPhase;
  /** What to show: the server's words, or the constants here and in lib/venue. */
  message: string | null;
  receipt: Receipt | null;
  closed: EmptyClose | null;
  /** True when the server answered with the first payment for this key. */
  replayed: boolean;
  /** This checkout's payment key. */
  key: string;
  /** The last body sent, for retry(). */
  sent: CheckoutBody | null;
};

export type CheckoutDeps = {
  client: PosClient;
  venueId: string;
  tabId: string;
  /** The floor's online flag. */
  online: () => boolean;
  /** A new payment key (newCheckoutKey on the phone's random source). Called once at the start, and again only after IDEMPOTENCY_KEY_USED. */
  newKey: () => string;
  /** Read the tab again (after a stale total or TAB_PAID). */
  readTab: () => Promise<void>;
  onChange?: (state: CheckoutState) => void;
};

export type Checkout = {
  state(): CheckoutState;
  /** Take cash: tip, the total the screen showed (rounded cash total), the cash handed over. */
  pay(input: { tipCents: number; expectTotalCents: number; tenderedCents: number }): Promise<CheckoutState>;
  /** After CHECKOUT_UNSURE: send the last body again, unchanged. Anything else: nothing is sent. */
  retry(): Promise<CheckoutState>;
};

export function createCheckout(_deps: CheckoutDeps): Checkout {
  throw new Error("POS3-4: createCheckout is not built yet");
}
