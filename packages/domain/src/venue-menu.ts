// The menu and orders' rules on our server (POS3, /tmp/team/pos-slices.md):
// who may change the menu and the lines on a tab, the names a manager types,
// the limits on a price and a quantity, and the answers staff see when an
// item can't be added. Pure functions, no I/O. The database (0222's
// server_menu_* and server_tab_line_* functions) keeps the same rules as its
// backstop and words its refusals with the constants below, so the phone, the
// web and the server say the same thing; tests/venue-menu.test.ts checks them.

import type { VenueRole } from "./venue-access.ts";
import { NO_SUCH_VENUE, tidyLabel, type LabelCheck } from "./venue-floor.ts";
import { orderSubtotalCents, type OrderLine } from "./venue.ts";

/** What a menu or order route does, for the role-by-action table. */
export type MenuAction = "read-menu" | "change-menu" | "add-line" | "remove-line";

export const MENU_ACTIONS: readonly MenuAction[] = ["read-menu", "change-menu", "add-line", "remove-line"];

/** Staff asking to add, change or hide a menu item. */
export const MENU_MANAGERS_ONLY = "Only an owner or a manager of this venue can change its menu.";

/** Adding to, or taking a line off, a tab that is closed (or paid, once POS4 closes tabs at checkout). */
export const TAB_CLOSED = "That tab is closed. Nothing can be added to it or taken off it.";

/** Adding an item a manager has hidden. */
export const ITEM_HIDDEN = "That item is hidden on the menu right now.";

/** Taking off a line that is already off the tab. */
export const LINE_ALREADY_REMOVED = "That line was already taken off the tab.";

/** The most a menu item can cost, in cents ($10,000). */
export const MAX_ITEM_CENTS = 1_000_000;

/** The most of one item one line can hold. */
export const MAX_LINE_QUANTITY = 99;

/** The most a stock count can be (Postgres's integer). */
export const MAX_STOCK = 2_147_483_647;

/** The longest item name and category, in characters (code points). */
export const MAX_ITEM_NAME = 60;
export const MAX_CATEGORY = 40;

export type MenuRefusal = { code: "not-found" | "forbidden"; message: string };

/**
 * Null when `role` may do `action`; otherwise why not. No role (not on the
 * staff, or no such venue) is always not-found with NO_SUCH_VENUE from
 * @runout/domain/venue-floor, so nothing leaks. Any staff role reads the menu
 * and adds and takes off lines; only an owner or a manager changes the menu.
 */
export function menuRefusal(role: VenueRole | null, action: MenuAction): MenuRefusal | null {
  if (role === null) return { code: "not-found", message: NO_SUCH_VENUE };
  if (action === "change-menu" && role !== "owner" && role !== "manager") return { code: "forbidden", message: MENU_MANAGERS_ONLY };
  return null;
}

/**
 * An item's name or category as a manager typed it, cleaned the way
 * checkFloorLabel cleans a tab's name (venue.tidy_label's spaces off both
 * ends; nothing left is null) and limited to MAX_ITEM_NAME or MAX_CATEGORY
 * characters, counted as code points. A name is needed; a category isn't.
 */
export function checkMenuText(raw: string | null | undefined, kind: "name" | "category"): LabelCheck {
  const label = typeof raw === "string" ? tidyLabel(raw) : "";
  if (label === "") return kind === "name" ? { ok: false, message: "Give the item a name." } : { ok: true, label: null };
  const max = kind === "name" ? MAX_ITEM_NAME : MAX_CATEGORY;
  if ([...label].length > max) {
    return { ok: false, message: kind === "name" ? `An item's name can be at most ${MAX_ITEM_NAME} characters.` : `A category can be at most ${MAX_CATEGORY} characters.` };
  }
  return { ok: true, label };
}

/** What staff see when they ask for more than is left: "That item is sold out." at 0 or less, else "Only N left." */
export function notEnoughStock(left: number): string {
  return left <= 0 ? "That item is sold out." : `Only ${left} left.`;
}

/** An item as the add-a-line rule reads it. stockQuantity null is unlimited. */
export type StockedItem = { available: boolean; stockQuantity: number | null };

/**
 * Why `quantity` of `item` can't go on a tab, or null when it can: hidden
 * first (ITEM_HIDDEN), then not enough left (notEnoughStock). The database
 * checks the same thing again under the item's row lock, so two adds at once
 * never take the count below zero.
 */
export function addLineRefusal(item: StockedItem, quantity: number): string | null {
  if (!item.available) return ITEM_HIDDEN;
  if (item.stockQuantity !== null && item.stockQuantity < quantity) return notEnoughStock(item.stockQuantity);
  return null;
}

/** One line's amount in cents: quantity times the unit price, checked as orderSubtotalCents checks it. */
export function lineCents(line: OrderLine): number {
  return orderSubtotalCents([line]);
}

// ---------------------------------------------------------------------------
// Voids and quantity edits (decisions.md, Dec 23 POS3). Written test-first by
// the Team C Tester (tests/venue-menu.test.ts says what they do); 0222's
// server_tab_line_remove and server_tab_line_change keep the same rules.
// ---------------------------------------------------------------------------

/** A void sent with no reason, or one that is only spaces. */
export const VOID_REASON_NEEDED = "Say why this line is coming off the tab.";

/** The longest void reason, in characters (code points). */
export const MAX_VOID_REASON = 120;

/**
 * Why a line is voided, as staff typed it, cleaned the way checkMenuText
 * cleans a name (tidyLabel), at most MAX_VOID_REASON code points. Nothing
 * left is refused with VOID_REASON_NEEDED; too long with "A reason can be at
 * most 120 characters."
 */
export function checkVoidReason(raw: string | null | undefined): LabelCheck {
  const label = typeof raw === "string" ? tidyLabel(raw) : "";
  if (label === "") return { ok: false, message: VOID_REASON_NEEDED };
  if ([...label].length > MAX_VOID_REASON) return { ok: false, message: `A reason can be at most ${MAX_VOID_REASON} characters.` };
  return { ok: true, label };
}

/**
 * Why a line of `item` can't go from `from` to `to`, or null when it can.
 * Raising is an add of the difference (addLineRefusal(item, to - from)):
 * hidden first, then not enough left. Lowering, or the same quantity, is
 * never refused for stock or for being hidden.
 */
export function changeLineRefusal(item: StockedItem, from: number, to: number): string | null {
  return to > from ? addLineRefusal(item, to - from) : null;
}
