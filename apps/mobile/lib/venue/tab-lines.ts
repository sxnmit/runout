// POS3-4 phone (tests/pos34-contract.md): the food and drink on a tab, its running total, and
// the tab screen's Add items and Close tab buttons. Pure. Money only from the server's
// snapshot (the lines as sent, table time through shownTableTimeCents) and the domain's
// checkoutTotals: the phone adds nothing of its own.

import type { FloorTab } from "@runout/api/venue-floor-contract";
import { checkoutTotals } from "@runout/domain/venue";
import { MAX_LINE_QUANTITY } from "@runout/domain/venue-menu";
import { canAct } from "./actions.ts";
import { shownTableTimeCents } from "./floor-view.ts";
import { formatCents } from "./format.ts";
import type { FloorSnapshot } from "./poller.ts";
import { addPath, checkoutPath } from "./pos-paths.ts";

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
export function linesView(tab: FloorTab): LineRow[] {
  return tab.lines
    .filter((l) => l.removedAt === null)
    .map((l) => ({
      lineId: l.lineId,
      name: l.name,
      quantity: l.quantity,
      quantityText: `x${l.quantity}`,
      unitText: `${formatCents(l.unitPriceCents, l.currency)} each`,
      lineCents: l.lineCents,
      amount: formatCents(l.lineCents, l.currency),
      canLower: l.quantity > 1,
      canRaise: l.quantity < MAX_LINE_QUANTITY,
    }));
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
export function runningTotals(input: { tab: FloorTab; taxRateBp: number; atMs: number }): RunningTotals {
  const { tab, taxRateBp, atMs } = input;
  const tableCents = tab.tableTimes.reduce((sum, tt) => sum + shownTableTimeCents(tt, atMs), 0);
  const itemsCents = tab.lines.reduce((sum, l) => (l.removedAt === null ? sum + l.lineCents : sum), 0);
  const totals = checkoutTotals({ tableCents, itemsCents, taxRateBp, tipCents: 0 });
  const money = (cents: number) => formatCents(cents, tab.currency);
  return {
    tableCents,
    itemsCents,
    subtotalCents: totals.subtotalCents,
    taxCents: totals.taxCents,
    totalCents: totals.totalCents,
    table: money(tableCents),
    items: money(itemsCents),
    subtotal: money(totals.subtotalCents),
    tax: money(totals.taxCents),
    total: money(totals.totalCents),
  };
}

/** `quantity + delta`, kept within 1 and MAX_LINE_QUANTITY. */
export function nextQuantity(quantity: number, delta: number): number {
  return Math.min(MAX_LINE_QUANTITY, Math.max(1, quantity + delta));
}

export type TabButtons = {
  /** Add items: on for an open tab while canAct. */
  add: { enabled: boolean; path: string };
  /** Close tab: opens checkout for an open tab while canAct (POS2's disabled button is replaced). */
  close: { enabled: boolean; path: string };
};

/** The tab screen's two buttons for `tab` at `venueId`, off for a closed tab, offline, while busy, or with no floor shown. */
export function tabButtons(input: { venueId: string; tab: FloorTab; snapshot: FloorSnapshot; busy: boolean }): TabButtons {
  const { venueId, tab, snapshot, busy } = input;
  const enabled = tab.endedAt === null && canAct(snapshot, busy);
  return {
    add: { enabled, path: addPath(venueId, tab.tabId) },
    close: { enabled, path: checkoutPath(venueId, tab.tabId) },
  };
}
