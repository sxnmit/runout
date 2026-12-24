// POS3-4 phone (tests/pos34-contract.md): one cash checkout, from the screen opening to the
// receipt. One payment key per checkout screen, the same on every send, so a lost reply can be
// sent again safely (POS4 replays it). A stale total re-reads the tab; nothing is paid twice.

import type { CheckoutAnswer, CheckoutBody, EmptyClose, Receipt } from "@runout/api/venue-pos-contract";
import { IDEMPOTENCY_KEY_USED, MAX_TIP_CENTS, STALE_TOTAL, TAB_PAID, TENDERED_SHORT } from "@runout/domain/venue-pos";
import type { ApiCall } from "../api.ts";
import { BUSY, OFFLINE_NO_ACTIONS } from "./actions.ts";
import { checkoutBody, MONEY_UNREADABLE, TIP_TOO_BIG } from "./checkout.ts";
import { isVenueClosed, VENUE_CLOSED } from "./closed.ts";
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

/** Answers that may or may not have reached the server: the same payment can be sent again. */
const NO_ANSWER = new Set(["offline", "timeout", "bad-reply", "cancelled"]);

const wholeCents = (n: number) => Number.isSafeInteger(n) && n >= 0;

const sameBody = (a: CheckoutBody, b: CheckoutBody) =>
  a.method === b.method && a.tipCents === b.tipCents && a.expectTotalCents === b.expectTotalCents && a.tenderedCents === b.tenderedCents && a.idempotencyKey === b.idempotencyKey;

export function createCheckout(deps: CheckoutDeps): Checkout {
  const { client, venueId, tabId } = deps;
  // One key for this checkout screen, made once when it opens.
  let state: CheckoutState = { phase: "ready", message: null, receipt: null, closed: null, replayed: false, key: deps.newKey(), sent: null };
  const set = (next: Partial<CheckoutState>): CheckoutState => {
    state = { ...state, ...next };
    deps.onChange?.(state);
    return state;
  };
  const done = () => state.phase === "paid" || state.phase === "closed-empty";

  async function send(body: CheckoutBody): Promise<CheckoutState> {
    set({ phase: "sending", message: null, sent: body });
    let answer: ApiCall<CheckoutAnswer>;
    try {
      answer = await client.checkout(venueId, tabId, body);
    } catch {
      return set({ phase: "unsure", message: CHECKOUT_UNSURE });
    }
    if (answer.ok) {
      const data = answer.data;
      if (data.receipt) return set({ phase: "paid", message: null, receipt: data.receipt, closed: null, replayed: data.replayed });
      return set({ phase: "closed-empty", message: null, receipt: null, closed: data.closed, replayed: data.replayed });
    }
    if (NO_ANSWER.has(answer.code)) return set({ phase: "unsure", message: CHECKOUT_UNSURE });
    if (answer.code === "not-signed-in") return set({ phase: "signed-out", message: answer.message });
    if (isVenueClosed(answer)) return set({ phase: "venue-closed", message: VENUE_CLOSED });
    if (answer.message === STALE_TOTAL || (answer.code === "conflict" && answer.field === "expectTotalCents")) {
      // Nothing was paid: read the tab again for the new total, and keep the key (POS4 kept none).
      set({ phase: "stale", message: answer.message });
      await deps.readTab();
      return state;
    }
    if (answer.message === IDEMPOTENCY_KEY_USED || (answer.code === "conflict" && answer.field === "idempotencyKey")) {
      // This key was spent on another payment: the next try needs a new one.
      return set({ phase: "refused", message: answer.message, key: deps.newKey(), sent: null });
    }
    if (answer.message === TAB_PAID) {
      set({ phase: "refused", message: answer.message });
      await deps.readTab();
      return state;
    }
    // Closed by the old path, invalid, rate-limited, no server: the server's words; the key stays.
    return set({ phase: "refused", message: answer.message });
  }

  /** Words for a check the phone makes first, with nothing sent and the phase kept. */
  const stopped = (message: string) => set({ message });

  return {
    state: () => state,
    async pay(input) {
      // A second press while one is being sent: nothing is sent and nothing changes.
      if (state.phase === "sending") return { ...state, message: BUSY };
      if (done()) return stopped(ALREADY_DONE);
      if (!deps.online()) return stopped(OFFLINE_NO_ACTIONS);
      const { tipCents, expectTotalCents, tenderedCents } = input;
      if (!wholeCents(tipCents) || !wholeCents(expectTotalCents) || !wholeCents(tenderedCents)) return stopped(MONEY_UNREADABLE);
      if (tipCents > MAX_TIP_CENTS) return stopped(TIP_TOO_BIG);
      if (tenderedCents < expectTotalCents) return stopped(TENDERED_SHORT);
      const body = checkoutBody({ tipCents, expectTotalCents, tenderedCents, key: state.key });
      // After no answer, only the very same payment may go, to find out if it went through.
      if (state.phase === "unsure" && state.sent && !sameBody(state.sent, body)) return stopped(SEND_SAME_FIRST);
      return send(body);
    },
    async retry() {
      if (state.phase !== "unsure" || !state.sent) return state;
      if (!deps.online()) return stopped(OFFLINE_NO_ACTIONS);
      return send(state.sent);
    },
  };
}
