// POS3-4 phone test-first (tests/pos34-contract.md) L: the lines on a tab, the running total,
// quantity steps, and the tab screen's Add items and Close tab buttons.
import test from "node:test";
import assert from "node:assert/strict";
import { checkoutTotals } from "@runout/domain/venue";
import { MAX_LINE_QUANTITY } from "@runout/domain/venue-menu";
import { floorView, shownTableTimeCents } from "../lib/venue/floor-view.ts";
import type { FloorSnapshot } from "../lib/venue/poller.ts";
import { linesView, nextQuantity, runningTotals, tabButtons } from "../lib/venue/tab-lines.ts";
import { AS_OF_MS, MIN, TAB_ANN, VENUE, floorReply } from "./pos2-fakes.ts";
import { LINE_BEER, LINE_GONE, LINE_NACHOS, annTab, line } from "./pos34-fakes.ts";

const snap = (over: Partial<FloorSnapshot> = {}): FloorSnapshot => ({
  venueId: VENUE,
  received: { reply: { ...floorReply(), tabs: [annTab()] }, receivedAtMs: 1_000 },
  load: "ready",
  online: true,
  lastGoodMs: 1_000,
  message: null,
  ...over,
});

test("L1 lines on the tab in the order sent, with quantity, unit price and amount", () => {
  const rows = linesView(annTab());
  assert.deepEqual(rows, [
    { lineId: LINE_BEER, name: "Beer", quantity: 2, quantityText: "x2", unitText: "$6.50 each", lineCents: 1300, amount: "$13.00", canLower: true, canRaise: true },
    { lineId: LINE_NACHOS, name: "Nachos", quantity: 1, quantityText: "x1", unitText: "$11.99 each", lineCents: 1199, amount: "$11.99", canLower: false, canRaise: true },
  ]);
});

test("L2 a line taken off (removedAt set) is never shown", () => {
  const tab = annTab({ lines: [line(LINE_BEER, "Beer", 2, 650), line(LINE_GONE, "Cider", 1, 700, { removedAt: "2026-12-11T22:30:00.000Z" })] });
  assert.deepEqual(linesView(tab).map((r) => r.lineId), [LINE_BEER]);
});

test("L3 a line at 99 can't be raised; at 1 it can't be lowered (void it instead)", () => {
  const [top] = linesView(annTab({ lines: [line(LINE_BEER, "Beer", MAX_LINE_QUANTITY, 650)] }));
  assert.equal(top.canRaise, false);
  assert.equal(top.canLower, true);
});

test("L4 the running total is table time so far plus the items, tax on both, no tip, no rounding", () => {
  const tab = annTab();
  for (const atMs of [AS_OF_MS, AS_OF_MS + 7 * MIN, AS_OF_MS + 61 * MIN]) {
    const table = tab.tableTimes.reduce((s, tt) => s + shownTableTimeCents(tt, atMs), 0);
    const want = checkoutTotals({ tableCents: table, itemsCents: 2499, taxRateBp: 1300, tipCents: 0 });
    const got = runningTotals({ tab, taxRateBp: 1300, atMs });
    assert.deepEqual(
      [got.tableCents, got.itemsCents, got.subtotalCents, got.taxCents, got.totalCents],
      [table, 2499, want.subtotalCents, want.taxCents, want.totalCents],
      `at +${(atMs - AS_OF_MS) / MIN} min`,
    );
  }
  const now = runningTotals({ tab, taxRateBp: 1300, atMs: AS_OF_MS });
  assert.deepEqual([now.table, now.items, now.subtotal, now.tax, now.total], ["$36.00", "$24.99", "$60.99", "$7.93", "$68.92"]);
});

test("L5 the running total counts only lines still on the tab, by their own lineCents", () => {
  const tab = annTab({ lines: [line(LINE_BEER, "Beer", 2, 650), line(LINE_GONE, "Cider", 1, 700, { removedAt: "2026-12-11T22:30:00.000Z" })], itemsCents: 1300 });
  assert.equal(runningTotals({ tab, taxRateBp: 0, atMs: AS_OF_MS }).itemsCents, 1300);
});

test("L6 nextQuantity stays within 1 and 99", () => {
  assert.equal(nextQuantity(2, 1), 3);
  assert.equal(nextQuantity(2, -1), 1);
  assert.equal(nextQuantity(1, -1), 1);
  assert.equal(nextQuantity(99, 1), 99);
  assert.equal(nextQuantity(5, 200), 99);
});

test("L7 the floor's open tab rows show table time plus items", () => {
  const view = floorView({ reply: { ...floorReply(), tabs: [annTab()] }, receivedAtMs: 1_000 }, 1_000, true);
  const ann = view.tabs.find((t) => t.tabId === TAB_ANN);
  assert.equal(ann?.cents, 3600 + 2499);
  assert.equal(ann?.amount, "$60.99");
});

test("L8 Add items and Close tab are on for an open tab and point at the new screens", () => {
  const b = tabButtons({ venueId: VENUE, tab: annTab(), snapshot: snap(), busy: false });
  assert.deepEqual(b, {
    add: { enabled: true, path: `/venue/${VENUE}/tab/${TAB_ANN}/add` },
    close: { enabled: true, path: `/venue/${VENUE}/tab/${TAB_ANN}/checkout` },
  });
});

test("L9 both buttons are off for a closed tab, offline, while an action runs, or with no floor shown", () => {
  const cases: [string, Parameters<typeof tabButtons>[0]][] = [
    ["closed", { venueId: VENUE, tab: annTab({ endedAt: "2026-12-11T23:10:00.000Z" }), snapshot: snap(), busy: false }],
    ["offline", { venueId: VENUE, tab: annTab(), snapshot: snap({ online: false }), busy: false }],
    ["busy", { venueId: VENUE, tab: annTab(), snapshot: snap(), busy: true }],
    ["no floor", { venueId: VENUE, tab: annTab(), snapshot: snap({ received: null, load: "loading" }), busy: false }],
    ["gone", { venueId: VENUE, tab: annTab(), snapshot: snap({ received: null, load: "gone", message: "There is no such venue." }), busy: false }],
  ];
  for (const [name, input] of cases) {
    const b = tabButtons(input);
    assert.deepEqual([b.add.enabled, b.close.enabled], [false, false], name);
  }
});
