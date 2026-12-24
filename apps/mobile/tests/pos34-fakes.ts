// POS3-4 phone test-first fixtures (tests/pos34-contract.md): a menu, Ann's tab with food and
// drink on it, and a receipt, built on POS2's floor fixtures (tests/pos2-fakes.ts).

import type { FloorTab } from "@runout/api/venue-floor-contract";
import type { MenuItem, MenuReply, TabLine } from "@runout/api/venue-menu-contract";
import type { Receipt } from "@runout/api/venue-pos-contract";
import { AS_OF, TAB_ANN, TZ, VENUE, floorReply } from "./pos2-fakes.ts";

export const BEER = "a1a1a1a1-0000-4000-8000-000000000001";
export const CIDER = "a1a1a1a1-0000-4000-8000-000000000002";
export const WINE = "a1a1a1a1-0000-4000-8000-000000000003";
export const NACHOS = "a1a1a1a1-0000-4000-8000-000000000004";
export const SECRET = "a1a1a1a1-0000-4000-8000-000000000005";
export const GUM = "a1a1a1a1-0000-4000-8000-000000000006";
export const CHIPS = "a1a1a1a1-0000-4000-8000-000000000007";
export const HAT = "a1a1a1a1-0000-4000-8000-000000000008";
export const LINE_BEER = "b2b2b2b2-0000-4000-8000-000000000001";
export const LINE_NACHOS = "b2b2b2b2-0000-4000-8000-000000000002";
export const LINE_GONE = "b2b2b2b2-0000-4000-8000-000000000003";
export const PAYMENT = "c3c3c3c3-0000-4000-8000-000000000001";

export const item = (menuItemId: string, name: string, priceCents: number, over: Partial<MenuItem> = {}): MenuItem => ({
  menuItemId,
  name,
  category: null,
  priceCents,
  currency: "CAD",
  available: true,
  stockQuantity: null,
  sortOrder: 0,
  ...over,
});

/**
 * The server's order (sortOrder, then name, then id): Chips (no category) first, then Drinks
 * (Beer unlimited, Cider 3 left, Wine sold out), Food (Nachos; Secret hidden), Gum (no
 * category, 120 left) and Hat (Merch, hidden: its category has nothing shown).
 */
export function menuReply(items?: MenuItem[]): MenuReply {
  return {
    venueId: VENUE,
    currency: "CAD",
    items: items ?? [
      item(CHIPS, "Chips", 300, { sortOrder: -1 }),
      item(BEER, "Beer", 650, { category: "Drinks", sortOrder: 0 }),
      item(CIDER, "Cider", 700, { category: "Drinks", sortOrder: 1, stockQuantity: 3 }),
      item(WINE, "Wine", 900, { category: "Drinks", sortOrder: 2, stockQuantity: 0 }),
      item(NACHOS, "Nachos", 1199, { category: "Food", sortOrder: 3 }),
      item(SECRET, "Secret", 500, { category: "Food", sortOrder: 4, available: false }),
      item(GUM, "Gum", 150, { sortOrder: 5, stockQuantity: 120 }),
      item(HAT, "Hat", 2500, { category: "Merch", sortOrder: 6, available: false }),
    ],
  };
}

export const line = (lineId: string, name: string, quantity: number, unitPriceCents: number, over: Partial<TabLine> = {}): TabLine => ({
  lineId,
  tabId: TAB_ANN,
  menuItemId: BEER,
  name,
  quantity,
  unitPriceCents,
  currency: "CAD",
  lineCents: quantity * unitPriceCents,
  addedAt: "2026-12-11T22:00:00.000Z",
  removedAt: null,
  ...over,
});

/** Ann's tab from POS2's floor (two stretches of table time, one running at AS_OF) with Beer x2 and Nachos on it. */
export function annTab(over: Partial<FloorTab> = {}): FloorTab {
  const base = floorReply().tabs[0];
  const lines = over.lines ?? [line(LINE_BEER, "Beer", 2, 650), line(LINE_NACHOS, "Nachos", 1, 1199, { menuItemId: NACHOS, addedAt: "2026-12-11T22:10:00.000Z" })];
  return { ...base, lines, itemsCents: lines.reduce((s, l) => s + l.lineCents, 0), ...over };
}

/** Bo's walk-up tab: nothing on it. */
export function emptyTab(): FloorTab {
  return { ...floorReply().tabs[1], lines: [], itemsCents: 0 };
}

/**
 * Ann's receipt, paid in cash at 18:05 Toronto: table time $36.00 (two stretches of $18.00),
 * Beer x2 $13.00 and Nachos $11.99, subtotal $60.99, tax 13% $7.93, tip $5.00 = $73.92,
 * rounded -$0.02 to $73.90; $80.00 handed over, $6.10 change.
 */
export function receipt(over: Partial<Receipt> = {}): Receipt {
  return {
    paymentId: PAYMENT,
    venueId: VENUE,
    venueName: "Shy Lounge",
    timezone: TZ,
    tabId: TAB_ANN,
    tabLabel: "Ann",
    method: "cash",
    status: "succeeded",
    currency: "CAD",
    tableTimes: [
      { tableTimeId: "ffffffff-ffff-4fff-8fff-ffffffffffff", tableId: "22222222-2222-4222-8222-222222222222", label: null, hourlyCents: 1200, peakHourlyCents: 1600, startedAt: "2026-12-11T20:00:00.000Z", endedAt: "2026-12-11T21:30:00.000Z", cents: 1800 },
      { tableTimeId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", tableId: "11111111-1111-4111-8111-111111111111", label: "Ann and Cy", hourlyCents: 1200, peakHourlyCents: 1600, startedAt: "2026-12-11T21:30:00.000Z", endedAt: AS_OF, cents: 1800 },
    ],
    lines: [
      { lineId: LINE_BEER, name: "Beer", quantity: 2, unitPriceCents: 650, lineCents: 1300 },
      { lineId: LINE_NACHOS, name: "Nachos", quantity: 1, unitPriceCents: 1199, lineCents: 1199 },
    ],
    tableCents: 3600,
    itemsCents: 2499,
    subtotalCents: 6099,
    taxRateBp: 1300,
    taxCents: 793,
    tipCents: 500,
    roundingCents: -2,
    totalCents: 7390,
    tenderedCents: 8000,
    changeCents: 610,
    paidAt: "2026-12-11T23:05:00.000Z",
    businessDay: "2026-12-11",
    ...over,
  };
}
