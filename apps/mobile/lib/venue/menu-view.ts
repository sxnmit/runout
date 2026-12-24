// POS3-4 phone (tests/pos34-contract.md): the menu as staff see it when adding to a tab.
// Pure.
//
// STUB: written test-first by the Team C Tester. The Builder fills it in.

import type { MenuReply } from "@runout/api/venue-menu-contract";

/** The section for items with no category; always last. */
export const MENU_OTHER = "Other";
/** An item with a stock count of 0. */
export const SOLD_OUT = "Sold out";
/** No item shown (none, or all hidden). */
export const MENU_EMPTY = "Nothing on the menu yet. An owner or a manager adds food and drinks on the web venue app.";

export type MenuRow = {
  menuItemId: string;
  name: string;
  /** formatCents of the price in the item's currency. */
  price: string;
  priceCents: number;
  /** stockText of its stock. */
  stockText: string | null;
  /** False when sold out. */
  canAdd: boolean;
  /** The most one add may ask for: MAX_LINE_QUANTITY, or the stock left if that is less. */
  maxQuantity: number;
};

export type MenuSection = { category: string; items: MenuRow[] };

export type MenuView = { sections: MenuSection[]; empty: boolean };

/** null for unlimited stock, SOLD_OUT at 0, else "<n> left". */
export function stockText(_stockQuantity: number | null): string | null {
  throw new Error("POS3-4: stockText is not built yet");
}

/**
 * Hidden items (available false) left out. Sections by category, in the order the server
 * lists items (sortOrder, name, id), items kept in that order; items with no category under
 * MENU_OTHER, last. empty when nothing is shown.
 */
export function menuView(_reply: MenuReply): MenuView {
  throw new Error("POS3-4: menuView is not built yet");
}
