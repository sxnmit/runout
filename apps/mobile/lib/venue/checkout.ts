// POS3-4 phone (tests/pos34-contract.md): what a cash checkout shows and sends. Pure. Totals
// only from @runout/domain/venue-pos's tabCheckoutTotals (method cash, the venue's currency),
// so the phone's total is the server's to the cent and a CAD venue's cash is rounded to the
// nearest 5 cents exactly as the server rounds it. Cash only.

import type { FloorTab } from "@runout/api/venue-floor-contract";
import type { CheckoutBody } from "@runout/api/venue-pos-contract";
import { tabCheckoutTotals, type PosTotals } from "@runout/domain/venue-pos";
import { formatCents } from "./format.ts";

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
export function cashTotals(input: { tab: FloorTab; taxRateBp: number; currency: string; tipCents: number; atMs: number }): CashTotals {
  const { tab, taxRateBp, currency, tipCents, atMs } = input;
  const totals = tabCheckoutTotals({
    tab: {
      tableTimes: tab.tableTimes.map((tt) => ({
        startedAtMs: Date.parse(tt.startedAt),
        endedAtMs: tt.endedAt === null ? null : Date.parse(tt.endedAt),
        hourlyCents: tt.hourlyCents,
        peakHourlyCents: tt.peakHourlyCents,
        timezone: tt.timezone,
        peakDays: tt.peakDays,
        peakStartHour: tt.peakStartHour,
        peakEndHour: tt.peakEndHour,
      })),
      lines: tab.lines.filter((l) => l.removedAt === null).map((l) => ({ quantity: l.quantity, unitPriceCents: l.unitPriceCents })),
    },
    taxRateBp,
    tipCents,
    asOfMs: atMs,
    method: "cash",
    currency,
  });
  // The server's $0 close: nothing billed before rounding and no tip (a cent or two owed is a payment of $0).
  return { ...totals, nothingOwed: totals.subtotalCents + totals.taxCents + totals.tipCents === 0 };
}

/** "20", "20.5", "$20.50", " 1,234.50 " as whole cents; null for anything else (blank, negative, more than 2 decimals, letters, exponents). */
// Digits with or without thousands commas (in threes), then up to 2 decimals; a leading $.
const MONEY = /^\$?(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d{0,2}))?$/;

export function parseMoney(text: string): number | null {
  const m = MONEY.exec(text.trim());
  if (!m) return null;
  const whole = m[1].replace(/,/g, "");
  const part = m[2] ?? "";
  if (whole === "" && part === "") return null;
  const cents = Number(whole || "0") * 100 + Number(part.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}

/** tendered less total, or null when tendered is short. */
export function changeDue(tenderedCents: number, totalCents: number): number | null {
  return tenderedCents >= totalCents ? tenderedCents - totalCents : null;
}

/**
 * Cash amounts to offer as one tap: the exact total first, then the next multiple of $5,
 * $10, $20, $50 and $100 strictly above it, without repeats, ascending, at most 4 in all.
 */
const STEPS_CENTS = [500, 1000, 2000, 5000, 10000];

export function quickTendered(totalCents: number): number[] {
  const out = [totalCents];
  for (const step of STEPS_CENTS) {
    const next = (Math.floor(totalCents / step) + 1) * step;
    if (!out.includes(next)) out.push(next);
  }
  return out.sort((a, b) => a - b).slice(0, 4);
}

/** "+$0.02", "-$0.01", "$0.00" (for the cash rounding line); other currencies as formatCents writes them, with the sign. */
export function signedCents(cents: number, currency: string): string {
  const amount = formatCents(Math.abs(cents), currency);
  return cents > 0 ? `+${amount}` : cents < 0 ? `-${amount}` : amount;
}

/** NOTHING_OWED_LABEL for a $0 close, else "Take <total> cash". */
export function checkoutLabel(totals: CashTotals, currency: string): string {
  return totals.nothingOwed ? NOTHING_OWED_LABEL : `Take ${formatCents(totals.totalCents, currency)} cash`;
}

/** POS4's body, exactly: method "cash" and the four values, nothing else. */
export function checkoutBody(input: { tipCents: number; expectTotalCents: number; tenderedCents: number; key: string }): CheckoutBody {
  return { method: "cash", tipCents: input.tipCents, expectTotalCents: input.expectTotalCents, tenderedCents: input.tenderedCents, idempotencyKey: input.key };
}

/** A new payment key from `randomBytes`: matches IDEMPOTENCY_KEY (8 to 64 of A-Z a-z 0-9 - _). */
export function newCheckoutKey(randomBytes: (n: number) => Uint8Array): string {
  // 16 random bytes as hex: 128 bits, 35 characters with the prefix.
  const bytes = randomBytes(16);
  let hex = "";
  for (let i = 0; i < 16; i++) hex += (bytes[i] ?? 0).toString(16).padStart(2, "0");
  return `co-${hex}`;
}
