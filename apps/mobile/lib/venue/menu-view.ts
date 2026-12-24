// POS3-4 phone (tests/pos34-contract.md): the menu as staff see it when adding to a tab.
// Pure.

import type { MenuItem, MenuReply } from "@runout/api/venue-menu-contract";
import { MAX_LINE_QUANTITY } from "@runout/domain/venue-menu";
import { formatCents } from "./format.ts";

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
export function stockText(stockQuantity: number | null): string | null {
  if (stockQuantity === null) return null;
  return stockQuantity <= 0 ? SOLD_OUT : `${stockQuantity} left`;
}

function rowOf(item: MenuItem): MenuRow {
  const left = item.stockQuantity === null ? MAX_LINE_QUANTITY : Math.max(0, Math.min(MAX_LINE_QUANTITY, item.stockQuantity));
  return {
    menuItemId: item.menuItemId,
    name: item.name,
    price: formatCents(item.priceCents, item.currency),
    priceCents: item.priceCents,
    stockText: stockText(item.stockQuantity),
    canAdd: left > 0,
    maxQuantity: left,
  };
}

/**
 * Hidden items (available false) left out. Sections by category, in the order the server
 * lists items (sortOrder, name, id), items kept in that order; items with no category under
 * MENU_OTHER, last. empty when nothing is shown.
 */
export function menuView(reply: MenuReply): MenuView {
  // A Map keeps categories in the order their first shown item comes in the server's list.
  const byCategory = new Map<string, MenuRow[]>();
  const other: MenuRow[] = [];
  for (const item of reply.items) {
    if (!item.available) continue;
    const row = rowOf(item);
    if (item.category === null || item.category === "" || item.category === MENU_OTHER) {
      other.push(row);
      continue;
    }
    const rows = byCategory.get(item.category);
    if (rows) rows.push(row);
    else byCategory.set(item.category, [row]);
  }
  const sections: MenuSection[] = [...byCategory].map(([category, items]) => ({ category, items }));
  if (other.length > 0) sections.push({ category: MENU_OTHER, items: other });
  return { sections, empty: sections.length === 0 };
}
