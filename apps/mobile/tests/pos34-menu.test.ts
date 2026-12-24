// POS3-4 phone test-first (tests/pos34-contract.md) M: the menu as staff see it when adding to
// a tab: hidden items left out, sections by category in the server's order, stock shown,
// sold-out items shown but not addable.
import test from "node:test";
import assert from "node:assert/strict";
import { MAX_LINE_QUANTITY } from "@runout/domain/venue-menu";
import { MENU_EMPTY, MENU_OTHER, SOLD_OUT, menuView, stockText } from "../lib/venue/menu-view.ts";
import { BEER, CHIPS, CIDER, GUM, NACHOS, WINE, item, menuReply } from "./pos34-fakes.ts";

test("M1 sections follow the server's order; no category goes under Other, last; hidden items and all-hidden categories are left out", () => {
  const view = menuView(menuReply());
  assert.equal(view.empty, false);
  assert.deepEqual(
    view.sections.map((s) => [s.category, s.items.map((i) => i.menuItemId)]),
    [
      ["Drinks", [BEER, CIDER, WINE]],
      ["Food", [NACHOS]],
      [MENU_OTHER, [CHIPS, GUM]],
    ],
  );
  assert.equal(MENU_OTHER, "Other");
});

test("M2 each row has the name, price in the venue's money, stock and whether it can be added", () => {
  const rows = new Map(menuView(menuReply()).sections.flatMap((s) => s.items).map((r) => [r.menuItemId, r]));
  assert.deepEqual(rows.get(BEER), { menuItemId: BEER, name: "Beer", price: "$6.50", priceCents: 650, stockText: null, canAdd: true, maxQuantity: MAX_LINE_QUANTITY });
  assert.deepEqual(rows.get(CIDER), { menuItemId: CIDER, name: "Cider", price: "$7.00", priceCents: 700, stockText: "3 left", canAdd: true, maxQuantity: 3 });
  assert.deepEqual(rows.get(WINE), { menuItemId: WINE, name: "Wine", price: "$9.00", priceCents: 900, stockText: SOLD_OUT, canAdd: false, maxQuantity: 0 });
  assert.equal(rows.get(GUM)?.maxQuantity, MAX_LINE_QUANTITY, "120 left, but one line holds at most 99");
  assert.equal(rows.get(NACHOS)?.price, "$11.99");
});

test("M3 stock in words", () => {
  assert.equal(stockText(null), null);
  assert.equal(stockText(0), "Sold out");
  assert.equal(stockText(1), "1 left");
  assert.equal(stockText(42), "42 left");
});

test("M4 a menu with nothing shown is empty, with the words that send managers to the web", () => {
  for (const items of [[], [item(BEER, "Beer", 650, { available: false })]]) {
    const view = menuView(menuReply(items));
    assert.deepEqual(view, { sections: [], empty: true });
  }
  assert.match(MENU_EMPTY, /web venue app/);
});

test("M5 a price in another currency is written that currency's way", () => {
  const view = menuView({ ...menuReply([item(BEER, "Beer", 650, { currency: "EUR" })]), currency: "EUR" });
  assert.equal(view.sections[0].items[0].price, "6.50 EUR");
});

test("M6 items in one category stay in the server's order even when categories interleave", () => {
  const view = menuView(
    menuReply([
      item(BEER, "Beer", 650, { category: "Drinks", sortOrder: 0 }),
      item(NACHOS, "Nachos", 1199, { category: "Food", sortOrder: 1 }),
      item(CIDER, "Cider", 700, { category: "Drinks", sortOrder: 2 }),
    ]),
  );
  assert.deepEqual(
    view.sections.map((s) => [s.category, s.items.map((i) => i.name)]),
    [
      ["Drinks", ["Beer", "Cider"]],
      ["Food", ["Nachos"]],
    ],
  );
});
