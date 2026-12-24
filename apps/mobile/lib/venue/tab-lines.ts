// POS3-4 phone (tests/pos34-contract.md): the food and drink on a tab, its running total, and
// the tab screen's Add items and Close tab buttons. Pure. Money only from the server's
// snapshot (the lines as sent, table time through shownTableTimeCents) and the domain's
// checkoutTotals: the phone adds nothing of its own.
//
// STUB: written test-first by the Team C Tester. The Builder fills it in.

import type { FloorTab } from "@runout/api/venue-floor-contract";
import type { FloorSnapshot } from "./poller.ts";

export type LineRow = {
  lineId: string;
  name: string;
  quantity: number;
  /** "x2". */
  quantityText: string;
  /** "$6.50 each". */
  unitText: string;
  lineCents: number;
  /** formatCents of lineCents. */
  amount: string;
  /** quantity above 1 (to take it to 0, void it). */
  canLower: boolean;
  /** quantity below MAX_LINE_QUANTITY. */
  canRaise: boolean;
};

/** The lines still on the tab (removedAt null), in the order sent (oldest first). */
export function linesView(_tab: FloorTab): LineRow[] {
  throw new Error("POS3-4: linesView is not built yet");
}

export type RunningTotals = {
  tableCents: number;
  itemsCents: number;
  subtotalCents: number;
  taxCents: number;
  /** Exact: no tip, no cash rounding (checkout shows those). */
  totalCents: number;
  /** formatCents of each, in the tab's currency. */
  table: string;
  items: string;
  subtotal: string;
  tax: string;
  total: string;
};

/**
 * What the tab comes to so far at `atMs` (the server's clock, serverNow): table time by
 * shownTableTimeCents over every stretch, items from the lines' lineCents, then
 * checkoutTotals with the venue's tax rate and no tip.
 */
export function runningTotals(_input: { tab: FloorTab; taxRateBp: number; atMs: number }): RunningTotals {
  throw new Error("POS3-4: runningTotals is not built yet");
}

/** `quantity + delta`, kept within 1 and MAX_LINE_QUANTITY. */
export function nextQuantity(_quantity: number, _delta: number): number {
  throw new Error("POS3-4: nextQuantity is not built yet");
}

export type TabButtons = {
  /** Add items: on for an open tab while canAct. */
  add: { enabled: boolean; path: string };
  /** Close tab: opens checkout for an open tab while canAct (POS2's disabled button is replaced). */
  close: { enabled: boolean; path: string };
};

/** The tab screen's two buttons for `tab` at `venueId`, off for a closed tab, offline, while busy, or with no floor shown. */
export function tabButtons(_input: { venueId: string; tab: FloorTab; snapshot: FloorSnapshot; busy: boolean }): TabButtons {
  throw new Error("POS3-4: tabButtons is not built yet");
}
