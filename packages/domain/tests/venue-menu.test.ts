// POS3 (menu and orders): the domain's rules in TypeScript. Written test-first
// by the Team C Tester; packages/domain/src/venue-menu.ts and venue.ts's
// orderSubtotalCents hold stubs until the Builder fills them in. The SQL side
// (0222's checks and words) is compared on PGlite in
// packages/db/tests/venue-menu-server.test.ts and through the routes in
// packages/api/tests/venue-menu-*.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import { checkoutTotals, orderSubtotalCents, type OrderLine } from "../src/venue.ts";
import { checkFloorLabel, NO_SUCH_VENUE } from "../src/venue-floor.ts";
import {
  addLineRefusal,
  changeLineRefusal,
  checkMenuText,
  checkVoidReason,
  ITEM_HIDDEN,
  lineCents,
  MAX_CATEGORY,
  MAX_ITEM_CENTS,
  MAX_ITEM_NAME,
  MAX_LINE_QUANTITY,
  MAX_VOID_REASON,
  MENU_ACTIONS,
  MENU_MANAGERS_ONLY,
  menuRefusal,
  notEnoughStock,
  VOID_REASON_NEEDED,
  type MenuAction,
} from "../src/venue-menu.ts";

// ---------------------------------------------------------------------------
// orderSubtotalCents, next to checkoutTotals (#55 "Domain")
// ---------------------------------------------------------------------------

test("orderSubtotalCents: no lines is $0", () => {
  assert.equal(orderSubtotalCents([]), 0);
});

test("orderSubtotalCents: quantity times unit price, added exactly, across lines", () => {
  const lines: OrderLine[] = [
    { quantity: 2, unitPriceCents: 750 }, // two beers at $7.50
    { quantity: 1, unitPriceCents: 1299 }, // wings at $12.99
    { quantity: 3, unitPriceCents: 300 }, // three colas at $3.00
  ];
  assert.equal(orderSubtotalCents(lines), 1500 + 1299 + 900);
});

test("orderSubtotalCents: a free item (0 cents) counts as nothing and is not refused", () => {
  assert.equal(orderSubtotalCents([{ quantity: 4, unitPriceCents: 0 }, { quantity: 1, unitPriceCents: 250 }]), 250);
});

test("orderSubtotalCents: the order of lines never changes the total", () => {
  const lines: OrderLine[] = [
    { quantity: 7, unitPriceCents: 333 },
    { quantity: 1, unitPriceCents: 1 },
    { quantity: 99, unitPriceCents: MAX_ITEM_CENTS },
  ];
  assert.equal(orderSubtotalCents(lines), orderSubtotalCents([...lines].reverse()));
  assert.equal(orderSubtotalCents(lines), 7 * 333 + 1 + 99 * MAX_ITEM_CENTS);
});

test("orderSubtotalCents: a quantity under 1, a fraction, a negative price or a fractional cent is refused, not counted", () => {
  for (const bad of [
    { quantity: 0, unitPriceCents: 500 },
    { quantity: -1, unitPriceCents: 500 },
    { quantity: 1.5, unitPriceCents: 500 },
    { quantity: 1, unitPriceCents: -1 },
    { quantity: 1, unitPriceCents: 2.5 },
    { quantity: Number.NaN, unitPriceCents: 500 },
    { quantity: 1, unitPriceCents: Number.POSITIVE_INFINITY },
  ]) {
    assert.throws(() => orderSubtotalCents([{ quantity: 1, unitPriceCents: 100 }, bad]), /./, JSON.stringify(bad));
  }
});

test("orderSubtotalCents is what checkoutTotals takes as itemsCents: tax on table time plus items, rounded once", () => {
  const items = orderSubtotalCents([
    { quantity: 3, unitPriceCents: 333 },
    { quantity: 1, unitPriceCents: 1 },
  ]);
  assert.equal(items, 1000);
  // $27.50 of table time and $10.00 of items at 13%: tax on $37.50 is $4.875, rounded once to $4.88.
  assert.deepEqual(checkoutTotals({ tableCents: 2750, itemsCents: items, taxRateBp: 1300, tipCents: 0 }), {
    subtotalCents: 3750,
    taxCents: 488,
    tipCents: 0,
    totalCents: 4238,
  });
});

test("lineCents: one line's amount, checked the same way", () => {
  assert.equal(lineCents({ quantity: 2, unitPriceCents: 750 }), 1500);
  assert.equal(lineCents({ quantity: MAX_LINE_QUANTITY, unitPriceCents: MAX_ITEM_CENTS }), 99_000_000);
  assert.throws(() => lineCents({ quantity: 0, unitPriceCents: 750 }));
  assert.throws(() => lineCents({ quantity: 1, unitPriceCents: -750 }));
});

// ---------------------------------------------------------------------------
// Who may do what (#55: menu admin is manager and owner; adding is any staff)
// ---------------------------------------------------------------------------

test("menuRefusal: owner and manager may do everything; staff all but change the menu; no role is NO_SUCH_VENUE for every action", () => {
  assert.deepEqual([...MENU_ACTIONS].sort(), ["add-line", "change-menu", "read-menu", "remove-line"]);
  for (const action of MENU_ACTIONS) {
    assert.equal(menuRefusal("owner", action), null, `owner ${action}`);
    assert.equal(menuRefusal("manager", action), null, `manager ${action}`);
    assert.deepEqual(menuRefusal(null, action), { code: "not-found", message: NO_SUCH_VENUE }, `no role ${action}`);
  }
  const staff: Record<MenuAction, ReturnType<typeof menuRefusal>> = {
    "read-menu": null,
    "add-line": null,
    "remove-line": null,
    "change-menu": { code: "forbidden", message: MENU_MANAGERS_ONLY },
  };
  for (const action of MENU_ACTIONS) assert.deepEqual(menuRefusal("staff", action), staff[action], `staff ${action}`);
});

// ---------------------------------------------------------------------------
// Names and categories
// ---------------------------------------------------------------------------

test("checkMenuText: a name is trimmed as a tab's name is, and nothing left is refused", () => {
  assert.deepEqual(checkMenuText("  Coke \n", "name"), { ok: true, label: "Coke" });
  for (const empty of [null, undefined, "", "   ", "\t\n"]) {
    const r = checkMenuText(empty, "name");
    assert.equal(r.ok, false, JSON.stringify(empty));
    if (!r.ok) assert.equal(r.message, "Give the item a name.");
  }
});

test("checkMenuText: a category is optional (nothing left is null) and trimmed the same way", () => {
  assert.deepEqual(checkMenuText(" Drinks ", "category"), { ok: true, label: "Drinks" });
  for (const empty of [null, undefined, "", "  "]) assert.deepEqual(checkMenuText(empty, "category"), { ok: true, label: null }, JSON.stringify(empty));
});

test("checkMenuText: trims exactly what checkFloorLabel (venue.tidy_label) trims, and keeps a no-break space", () => {
  for (const raw of ["\u3000Ramen\u2028", "\u00a0Tea\u00a0", " \u2007Pie\u2007 ", "\ufeffSoda"]) {
    const floor = checkFloorLabel(raw, "table-time");
    const menu = checkMenuText(raw, "name");
    assert.ok(floor.ok && menu.ok, JSON.stringify(raw));
    if (floor.ok && menu.ok) assert.equal(menu.label, floor.label, JSON.stringify(raw));
  }
});

test("checkMenuText: at most 60 characters for a name and 40 for a category, counted as code points", () => {
  assert.equal(MAX_ITEM_NAME, 60);
  assert.equal(MAX_CATEGORY, 40);
  assert.equal(checkMenuText("x".repeat(60), "name").ok, true);
  const long = checkMenuText("x".repeat(61), "name");
  assert.equal(long.ok, false);
  if (!long.ok) assert.equal(long.message, "An item's name can be at most 60 characters.");
  // 60 emoji are 120 UTF-16 units but 60 code points, as Postgres counts them.
  assert.equal(checkMenuText("\u{1F37A}".repeat(60), "name").ok, true);
  assert.equal(checkMenuText("y".repeat(40), "category").ok, true);
  const cat = checkMenuText("y".repeat(41), "category");
  assert.equal(cat.ok, false);
  if (!cat.ok) assert.equal(cat.message, "A category can be at most 40 characters.");
});

// ---------------------------------------------------------------------------
// Stock and hidden items
// ---------------------------------------------------------------------------

test("notEnoughStock: sold out at 0 (or below, which the database never stores), else how many are left", () => {
  assert.equal(notEnoughStock(0), "That item is sold out.");
  assert.equal(notEnoughStock(-3), "That item is sold out.");
  assert.equal(notEnoughStock(1), "Only 1 left.");
  assert.equal(notEnoughStock(12), "Only 12 left.");
});

test("addLineRefusal: unlimited stock always goes on; a count goes on up to what is left; hidden is refused first", () => {
  assert.equal(addLineRefusal({ available: true, stockQuantity: null }, MAX_LINE_QUANTITY), null);
  assert.equal(addLineRefusal({ available: true, stockQuantity: 2 }, 2), null, "the last two");
  assert.equal(addLineRefusal({ available: true, stockQuantity: 2 }, 3), "Only 2 left.");
  assert.equal(addLineRefusal({ available: true, stockQuantity: 0 }, 1), "That item is sold out.");
  assert.equal(addLineRefusal({ available: false, stockQuantity: 5 }, 1), ITEM_HIDDEN);
  assert.equal(addLineRefusal({ available: false, stockQuantity: 0 }, 1), ITEM_HIDDEN, "hidden wins over sold out");
  assert.equal(addLineRefusal({ available: false, stockQuantity: null }, 1), ITEM_HIDDEN);
});

test("the limits are the ones decided: $10,000 an item, 99 of one item a line", () => {
  assert.equal(MAX_ITEM_CENTS, 1_000_000);
  assert.equal(MAX_LINE_QUANTITY, 99);
});

// ---------------------------------------------------------------------------
// Voids and quantity edits (decisions.md, Dec 23 POS3)
// ---------------------------------------------------------------------------

test("checkVoidReason: a reason is needed, trimmed as a name is; nothing left is VOID_REASON_NEEDED", () => {
  assert.equal(VOID_REASON_NEEDED, "Say why this line is coming off the tab.");
  assert.deepEqual(checkVoidReason("  Rang up twice \n"), { ok: true, label: "Rang up twice" });
  for (const empty of [null, undefined, "", "   ", "\t\n", "\u3000"]) {
    const r = checkVoidReason(empty);
    assert.equal(r.ok, false, JSON.stringify(empty));
    if (!r.ok) assert.equal(r.message, VOID_REASON_NEEDED, JSON.stringify(empty));
  }
  for (const raw of ["\u3000Spilled\u2028", "\u00a0Sent back\u00a0"]) {
    const name = checkMenuText(raw, "name");
    const reason = checkVoidReason(raw);
    assert.ok(name.ok && reason.ok, JSON.stringify(raw));
    if (name.ok && reason.ok) assert.equal(reason.label, name.label, `trims what checkMenuText trims: ${JSON.stringify(raw)}`);
  }
});

test("checkVoidReason: at most 120 characters, counted as code points", () => {
  assert.equal(MAX_VOID_REASON, 120);
  assert.equal(checkVoidReason("x".repeat(120)).ok, true);
  assert.equal(checkVoidReason("\u{1F37A}".repeat(120)).ok, true, "120 emoji are 120 code points");
  const long = checkVoidReason("x".repeat(121));
  assert.equal(long.ok, false);
  if (!long.ok) assert.equal(long.message, "A reason can be at most 120 characters.");
});

test("changeLineRefusal: raising is an add of the difference; lowering or the same is never refused", () => {
  // Raising: 2 to 5 needs 3 more.
  assert.equal(changeLineRefusal({ available: true, stockQuantity: 3 }, 2, 5), null, "exactly enough");
  assert.equal(changeLineRefusal({ available: true, stockQuantity: 2 }, 2, 5), "Only 2 left.");
  assert.equal(changeLineRefusal({ available: true, stockQuantity: 0 }, 1, 2), "That item is sold out.");
  assert.equal(changeLineRefusal({ available: true, stockQuantity: null }, 1, MAX_LINE_QUANTITY), null, "unlimited");
  assert.equal(changeLineRefusal({ available: false, stockQuantity: 10 }, 1, 2), ITEM_HIDDEN, "hidden: no more of it");
  assert.equal(changeLineRefusal({ available: false, stockQuantity: 0 }, 1, 2), ITEM_HIDDEN, "hidden wins over sold out");
  // Lowering puts stock back: never refused, hidden or sold out.
  for (const item of [
    { available: true, stockQuantity: 0 },
    { available: false, stockQuantity: 0 },
    { available: false, stockQuantity: null },
  ]) {
    assert.equal(changeLineRefusal(item, 5, 1), null, `lower ${JSON.stringify(item)}`);
    assert.equal(changeLineRefusal(item, 3, 3), null, `same ${JSON.stringify(item)}`);
  }
});
