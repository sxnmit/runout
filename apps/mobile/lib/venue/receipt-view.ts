// POS3-4 phone (tests/pos34-contract.md): a receipt as staff see and share it. Pure. Every
// amount is the receipt's own (as written at checkout), never worked out again.

import type { Receipt } from "@runout/api/venue-pos-contract";
import { signedCents } from "./checkout.ts";
import { elapsedText, formatCents, venueClock } from "./format.ts";

export type ReceiptRow = { label: string; detail: string | null; amount: string };

export type ReceiptView = {
  venueName: string;
  tabLabel: string;
  /** The venue's clock at paidAt: "9:42 PM" or "21:42". */
  paidText: string;
  /** The business day as stored, "2026-12-11". */
  dayText: string;
  /** Table time first (label, or "Table time"; detail elapsedText; amount), then items ("Beer x2"; detail "$6.50 each"). */
  rows: ReceiptRow[];
  /**
   * In order: "Subtotal"; "Tax (13%)"; "Tip" (only when above 0); "Cash rounding" (only when
   * not 0, signedCents); "Total"; "Cash given" (tendered); "Change". detail null on each.
   */
  totals: ReceiptRow[];
};

/** 1300 as "13%", 1250 as "12.5%", 975 as "9.75%", 0 as "0%". */
export function taxRateText(bp: number): string {
  // Basis points as a percent with no trailing zeros, by hand (no float: 975 is 9.75, never 9.749999).
  const whole = Math.floor(bp / 100);
  const part = String(bp % 100).padStart(2, "0").replace(/0+$/, "");
  return part === "" ? `${whole}%` : `${whole}.${part}%`;
}

export function receiptView(receipt: Receipt, hour12: boolean): ReceiptView {
  const money = (cents: number) => formatCents(cents, receipt.currency);
  const rows: ReceiptRow[] = [
    ...receipt.tableTimes.map((tt) => ({
      label: tt.label ?? "Table time",
      detail: elapsedText(Date.parse(tt.endedAt) - Date.parse(tt.startedAt)),
      amount: money(tt.cents),
    })),
    ...receipt.lines.map((l) => ({ label: `${l.name} x${l.quantity}`, detail: `${money(l.unitPriceCents)} each`, amount: money(l.lineCents) })),
  ];
  const total = (label: string, amount: string): ReceiptRow => ({ label, detail: null, amount });
  const totals: ReceiptRow[] = [
    total("Subtotal", money(receipt.subtotalCents)),
    total(`Tax (${taxRateText(receipt.taxRateBp)})`, money(receipt.taxCents)),
    ...(receipt.tipCents > 0 ? [total("Tip", money(receipt.tipCents))] : []),
    ...(receipt.roundingCents !== 0 ? [total("Cash rounding", signedCents(receipt.roundingCents, receipt.currency))] : []),
    total("Total", money(receipt.totalCents)),
    total("Cash given", money(receipt.tenderedCents)),
    total("Change", money(receipt.changeCents)),
  ];
  return {
    venueName: receipt.venueName,
    tabLabel: receipt.tabLabel,
    paidText: venueClock(Date.parse(receipt.paidAt), receipt.timezone, hour12),
    dayText: receipt.businessDay,
    rows,
    totals,
  };
}

/** Plain text for the share sheet: the venue, the day and time, every row and total, one per line. No ids. */
export function receiptShareText(view: ReceiptView): string {
  const line = (r: ReceiptRow) => (r.detail ? `${r.label} (${r.detail}): ${r.amount}` : `${r.label}: ${r.amount}`);
  // The tab's name (a customer's) stays off the shared text: the receipt needs no name.
  return [view.venueName, "Paid in cash", `${view.dayText} ${view.paidText}`, "", ...view.rows.map(line), "", ...view.totals.map(line)].join("\n");
}
