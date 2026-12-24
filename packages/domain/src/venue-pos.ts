// The cash checkout and the ledger's rules on our server (POS4,
// /tmp/team/pos-slices.md; issue #56 and #57 on the server path): who may take
// a payment and read a receipt, what a tab comes to (only through
// checkoutTotals in ./venue.ts: tax on table time plus items, never on the
// tip, rounded once; then, for cash only, the final total rounded once to the
// nearest 5 cents), how a payment splits into ledger entries, and the
// answers staff see when a checkout is refused. Pure functions, no I/O. The
// database (0223's server_checkout_* and server_payment_* functions) keeps
// the same rules as its backstop and words its refusals with the constants
// below, so the phone, the web and the server say the same thing.
//
// Cash rounding is for currencies with no smallest coin left in use
// (decisions.md, Q8: only CAD among the currencies a venue can have; USD
// still has the penny, so a USD venue's cash stays exact). roundsCash says
// which; tabCheckoutTotals takes the venue's currency for it.

import type { VenueRole } from "./venue-access.ts";
import { NO_SUCH_VENUE, tabTableCents, type TableTimeSnapshot } from "./venue-floor.ts";
import { checkoutTotals, orderSubtotalCents, type CheckoutTotals, type OrderLine } from "./venue.ts";

/** What a checkout route does, for the role-by-action table. */
export type PosAction = "checkout" | "read-payment";

export const POS_ACTIONS: readonly PosAction[] = ["checkout", "read-payment"];

/** A second checkout of a tab that a payment already closed. */
export const TAB_PAID = "That tab is already paid.";

/**
 * The total the screen showed (expectTotalCents) is not what the server
 * makes it now: a line was added or taken off, or the table time was still
 * running and has now stopped. Nothing is paid; the screen reads the tab again.
 */
export const STALE_TOTAL = "The total changed since this screen loaded. Check the new total with the customer, then take payment again.";

/** The same payment key sent again for a different tab, method, tip or total. */
export const IDEMPOTENCY_KEY_USED = "That payment key was already used for a different payment. Start the checkout again.";

/** Any update, delete or truncate of a ledger entry, by anyone. */
export const LEDGER_APPEND_ONLY = "The ledger is append only. Add a correcting entry instead.";

/** Any change to a payment that went through (amount, currency, tab, method, key, status back), or deleting one. */
export const PAYMENT_LOCKED = "A payment that went through can't be changed or deleted.";

/** Cash handed over (tenderedCents) that is less than the cash total. */
export const TENDERED_SHORT = "The cash handed over is less than the total.";

/** The most a tip can be, in cents ($1,000): a typo guard, like MAX_ITEM_CENTS. */
export const MAX_TIP_CENTS = 100_000;

/** A payment key: 8 to 64 letters, digits, - or _ (a UUID fits). Sent by the screen, the same on every retry of one checkout. */
export const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * What a ledger entry is for. POS4 writes the first five (rounding only on
 * cash, signed: -2 to +2 cents); refund, comp and the entry fees are later
 * slices' (POS8, POS10).
 */
export type LedgerKind = "table_time" | "item" | "tax" | "tip" | "rounding" | "refund" | "comp" | "entry_fee_house" | "entry_fee_pot";

export const LEDGER_KINDS: readonly LedgerKind[] = ["table_time", "item", "tax", "tip", "rounding", "refund", "comp", "entry_fee_house", "entry_fee_pot"];

/** How a tab is paid. POS4 takes cash; card is POS5's. */
export type PaymentMethod = "cash" | "card";

/**
 * Cash is rounded to the nearest 5 cents (decisions.md, Dec 24: Canada has
 * no pennies); card is charged to the cent.
 */
export const CASH_ROUNDING_STEP_CENTS = 5;

/**
 * The currencies whose cash totals are rounded to CASH_ROUNDING_STEP_CENTS
 * (decisions.md, Dec 24, Q8): Canada dropped the penny in 2013. Others stay
 * exact, cash or card.
 */
export const CASH_ROUNDED_CURRENCIES: readonly string[] = ["CAD"];

/** True when a cash total in `currency` is rounded to the nearest 5 cents. */
export const roundsCash = (currency: string): boolean => CASH_ROUNDED_CURRENCIES.includes(currency);

export type LedgerEntry = { kind: LedgerKind; amountCents: number };

export type PosRefusal = { code: "not-found" | "forbidden"; message: string };

/**
 * Null when `role` may do `action`; otherwise why not. No role (not on the
 * staff, or no such venue) is always not-found with NO_SUCH_VENUE from
 * ./venue-floor.ts, so nothing leaks. Any staff role (owner, manager or
 * staff) takes cash and reads a receipt.
 */
export function posRefusal(role: VenueRole | null, action: PosAction): PosRefusal | null {
  if (role === null || !POS_ACTIONS.includes(action)) return { code: "not-found", message: NO_SUCH_VENUE };
  // Every action here is any staff's: owner, manager and staff alike.
  return null;
}

/** A tab as checkout reads it: its table time (all ended by then) and the lines still on it. */
export type CheckoutTab = { tableTimes: readonly TableTimeSnapshot[]; lines: readonly OrderLine[] };

/**
 * What a tab comes to, split the way the ledger and the receipt show it.
 * roundingCents is 0 for card; for cash it is cashRoundingCents of the total
 * before rounding, and totalCents already includes it.
 */
export type PosTotals = CheckoutTotals & { tableCents: number; itemsCents: number; roundingCents: number };

/**
 * The signed amount (-2 to +2 cents) that takes `totalCents` to the nearest
 * multiple of CASH_ROUNDING_STEP_CENTS: ends in 1 or 6, -1; 2 or 7, -2; 3 or
 * 8, +2; 4 or 9, +1; 0 or 5, 0. Refuses (throws) a negative or fractional
 * amount.
 */
export function cashRoundingCents(totalCents: number): number {
  if (!Number.isSafeInteger(totalCents) || totalCents < 0) {
    throw new Error(`A cash total must be a whole number of cents, 0 or more (got ${totalCents}).`);
  }
  const off = totalCents % CASH_ROUNDING_STEP_CENTS;
  // Half the step or less goes down, more goes up: 1 and 2 down, 3 and 4 up. Never -0.
  if (off === 0) return 0;
  return off * 2 <= CASH_ROUNDING_STEP_CENTS ? -off : CASH_ROUNDING_STEP_CENTS - off;
}

/**
 * What a tab comes to: tabTableCents over its table time at `asOfMs` (all
 * ended at checkout, so asOfMs changes nothing then), orderSubtotalCents over
 * its lines, then checkoutTotals with the venue's tax rate and the tip; for
 * cash, then the final total (tip included) rounded once with
 * cashRoundingCents. Card stays exact (roundingCents 0). The only way the
 * server, the phone and the receipt get a total.
 *
 * `currency` is the venue's: cash is rounded only in a currency roundsCash
 * names (Q8). Left out, cash is rounded, as in a CAD venue.
 */
export function tabCheckoutTotals(input: {
  tab: CheckoutTab;
  taxRateBp: number;
  tipCents: number;
  asOfMs: number;
  method: PaymentMethod;
  currency?: string;
}): PosTotals {
  const { tab, taxRateBp, tipCents, asOfMs, method, currency } = input;
  const tableCents = tabTableCents(tab.tableTimes, asOfMs);
  const itemsCents = orderSubtotalCents(tab.lines);
  const totals = checkoutTotals({ tableCents, itemsCents, taxRateBp, tipCents });
  const rounded = method === "cash" && (currency === undefined || roundsCash(currency));
  const roundingCents = rounded ? cashRoundingCents(totals.totalCents) : 0;
  return { tableCents, itemsCents, roundingCents, ...totals, totalCents: totals.totalCents + roundingCents };
}

/**
 * How a payment of `totals` is written to the ledger: one entry for each of
 * table_time, item, tax, tip and rounding, in that order, each with its
 * amount (rounding signed), leaving out any that is zero. The entries add up
 * to totals.totalCents exactly. Refuses (throws) totals that don't add up
 * (subtotal not table plus items, total not subtotal plus tax plus tip plus
 * rounding), a rounding that is neither 0 nor cashRoundingCents of the total
 * before rounding, or a negative (rounding aside) or fractional amount.
 */
export function ledgerEntries(totals: PosTotals): LedgerEntry[] {
  const { tableCents, itemsCents, subtotalCents, taxCents, tipCents, roundingCents, totalCents } = totals;
  const amounts: [string, number][] = [
    ["Table time", tableCents],
    ["The items", itemsCents],
    ["The subtotal", subtotalCents],
    ["The tax", taxCents],
    ["The tip", tipCents],
    ["The total", totalCents],
  ];
  for (const [what, cents] of amounts) {
    if (!Number.isSafeInteger(cents) || cents < 0) throw new Error(`${what} must be a whole number of cents, 0 or more (got ${cents}).`);
  }
  if (!Number.isSafeInteger(roundingCents)) throw new Error(`The cash rounding must be a whole number of cents (got ${roundingCents}).`);
  if (subtotalCents !== tableCents + itemsCents) throw new Error("The subtotal is not the table time plus the items.");
  const before = subtotalCents + taxCents + tipCents;
  if (roundingCents !== 0 && roundingCents !== cashRoundingCents(before)) {
    throw new Error("The cash rounding is not to the nearest 5 cents of the total.");
  }
  if (totalCents !== before + roundingCents) throw new Error("The total is not the subtotal plus the tax, the tip and the rounding.");
  const entries: LedgerEntry[] = [
    { kind: "table_time", amountCents: tableCents },
    { kind: "item", amountCents: itemsCents },
    { kind: "tax", amountCents: taxCents },
    { kind: "tip", amountCents: tipCents },
    { kind: "rounding", amountCents: roundingCents },
  ];
  return entries.filter((e) => e.amountCents !== 0);
}

/** True for a payment key the screen may send (IDEMPOTENCY_KEY). */
export function isIdempotencyKey(key: unknown): key is string {
  return typeof key === "string" && IDEMPOTENCY_KEY.test(key);
}
