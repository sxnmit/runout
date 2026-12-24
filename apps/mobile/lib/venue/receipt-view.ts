// POS3-4 phone (tests/pos34-contract.md): a receipt as staff see and share it. Pure. Every
// amount is the receipt's own (as written at checkout), never worked out again.
//
// STUB: written test-first by the Team C Tester. The Builder fills it in.

import type { Receipt } from "@runout/api/venue-pos-contract";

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
export function taxRateText(_bp: number): string {
  throw new Error("POS3-4: taxRateText is not built yet");
}

export function receiptView(_receipt: Receipt, _hour12: boolean): ReceiptView {
  throw new Error("POS3-4: receiptView is not built yet");
}

/** Plain text for the share sheet: the venue, the day and time, every row and total, one per line. No ids. */
export function receiptShareText(_view: ReceiptView): string {
  throw new Error("POS3-4: receiptShareText is not built yet");
}
