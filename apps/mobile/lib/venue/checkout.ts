// POS3-4 phone (tests/pos34-contract.md): what a cash checkout shows and sends. Pure. Totals
// only from @runout/domain/venue-pos's tabCheckoutTotals (method cash, the venue's currency),
// so the phone's total is the server's to the cent and a CAD venue's cash is rounded to the
// nearest 5 cents exactly as the server rounds it. Cash only.
//
// STUB: written test-first by the Team C Tester. The Builder fills it in.

import type { FloorTab } from "@runout/api/venue-floor-contract";
import type { CheckoutBody } from "@runout/api/venue-pos-contract";
import type { PosTotals } from "@runout/domain/venue-pos";

/** A tip over MAX_TIP_CENTS. Nothing is sent. */
export const TIP_TOO_BIG = "A tip can be at most $1,000.00.";
/** Text that isn't an amount of money. */
export const MONEY_UNREADABLE = "Type an amount like 20 or 20.50.";
/** The button for a tab that comes to nothing (no table time billed, no items, no tip). */
export const NOTHING_OWED_LABEL = "Close tab, nothing owed";

export type CashTotals = PosTotals & {
  /** True when the tab comes to nothing before rounding and there is no tip: the $0 close. */
  nothingOwed: boolean;
};

/**
 * tabCheckoutTotals for `tab` at `atMs` (the server's clock) with method "cash" and the
 * venue's `currency`: table time from every stretch (running ones to atMs), the lines on the
 * tab, tax at `taxRateBp`, the tip untaxed, then cash rounding (CAD only).
 */
export function cashTotals(_input: { tab: FloorTab; taxRateBp: number; currency: string; tipCents: number; atMs: number }): CashTotals {
  throw new Error("POS3-4: cashTotals is not built yet");
}

/** "20", "20.5", "$20.50", " 1,234.50 " as whole cents; null for anything else (blank, negative, more than 2 decimals, letters, exponents). */
export function parseMoney(_text: string): number | null {
  throw new Error("POS3-4: parseMoney is not built yet");
}

/** tendered less total, or null when tendered is short. */
export function changeDue(_tenderedCents: number, _totalCents: number): number | null {
  throw new Error("POS3-4: changeDue is not built yet");
}

/**
 * Cash amounts to offer as one tap: the exact total first, then the next multiple of $5,
 * $10, $20, $50 and $100 strictly above it, without repeats, ascending, at most 4 in all.
 */
export function quickTendered(_totalCents: number): number[] {
  throw new Error("POS3-4: quickTendered is not built yet");
}

/** "+$0.02", "-$0.01", "$0.00" (for the cash rounding line); other currencies as formatCents writes them, with the sign. */
export function signedCents(_cents: number, _currency: string): string {
  throw new Error("POS3-4: signedCents is not built yet");
}

/** NOTHING_OWED_LABEL for a $0 close, else "Take <total> cash". */
export function checkoutLabel(_totals: CashTotals, _currency: string): string {
  throw new Error("POS3-4: checkoutLabel is not built yet");
}

/** POS4's body, exactly: method "cash" and the four values, nothing else. */
export function checkoutBody(_input: { tipCents: number; expectTotalCents: number; tenderedCents: number; key: string }): CheckoutBody {
  throw new Error("POS3-4: checkoutBody is not built yet");
}

/** A new payment key from `randomBytes`: matches IDEMPOTENCY_KEY (8 to 64 of A-Z a-z 0-9 - _). */
export function newCheckoutKey(_randomBytes: (n: number) => Uint8Array): string {
  throw new Error("POS3-4: newCheckoutKey is not built yet");
}
