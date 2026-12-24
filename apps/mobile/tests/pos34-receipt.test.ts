// POS3-4 phone test-first (tests/pos34-contract.md) R: a receipt as staff see and share it,
// every amount the receipt's own, the time on the venue's clock.
import test from "node:test";
import assert from "node:assert/strict";
import { receiptShareText, receiptView, taxRateText } from "../lib/venue/receipt-view.ts";
import { receipt } from "./pos34-fakes.ts";

test("R1 rows: table time, then items; totals in order with the rounding signed, tendered and change", () => {
  const v = receiptView(receipt(), true);
  assert.equal(v.venueName, "Shy Lounge");
  assert.equal(v.tabLabel, "Ann");
  assert.deepEqual(v.rows, [
    { label: "Table time", detail: "1:30", amount: "$18.00" },
    { label: "Ann and Cy", detail: "1:30", amount: "$18.00" },
    { label: "Beer x2", detail: "$6.50 each", amount: "$13.00" },
    { label: "Nachos x1", detail: "$11.99 each", amount: "$11.99" },
  ]);
  assert.deepEqual(v.totals, [
    { label: "Subtotal", detail: null, amount: "$60.99" },
    { label: "Tax (13%)", detail: null, amount: "$7.93" },
    { label: "Tip", detail: null, amount: "$5.00" },
    { label: "Cash rounding", detail: null, amount: "-$0.02" },
    { label: "Total", detail: null, amount: "$73.90" },
    { label: "Cash given", detail: null, amount: "$80.00" },
    { label: "Change", detail: null, amount: "$6.10" },
  ]);
});

test("R2 amounts are the receipt's own, never worked out again", () => {
  const v = receiptView(receipt({ taxCents: 800, totalCents: 7400, changeCents: 600, lines: [{ lineId: "x", name: "Beer", quantity: 2, unitPriceCents: 650, lineCents: 1250 }] }), true);
  const by = new Map(v.totals.map((t) => [t.label, t.amount]));
  assert.equal(by.get("Tax (13%)"), "$8.00");
  assert.equal(by.get("Total"), "$74.00");
  assert.equal(by.get("Change"), "$6.00");
  assert.equal(v.rows.find((r) => r.label === "Beer x2")?.amount, "$12.50");
});

test("R3 no Tip row with no tip and no rounding row when nothing was rounded (a USD venue)", () => {
  const v = receiptView(receipt({ currency: "USD", tipCents: 0, roundingCents: 0, totalCents: 6892, changeCents: 1108 }), true);
  assert.deepEqual(v.totals.map((t) => t.label), ["Subtotal", "Tax (13%)", "Total", "Cash given", "Change"]);
});

test("R4 paid on the venue's clock, 12 or 24 hour, and the business day as stored", () => {
  assert.equal(receiptView(receipt(), true).paidText, "6:05 PM");
  assert.equal(receiptView(receipt(), false).paidText, "18:05");
  assert.equal(receiptView(receipt(), true).dayText, "2026-12-11");
  // 02:30 on the 12th belongs to the night of the 11th: shown as stored, not worked out.
  assert.equal(receiptView(receipt({ paidAt: "2026-12-12T07:30:00.000Z", businessDay: "2026-12-11" }), false).dayText, "2026-12-11");
});

test("R5 tax rate in words", () => {
  assert.equal(taxRateText(1300), "13%");
  assert.equal(taxRateText(1250), "12.5%");
  assert.equal(taxRateText(975), "9.75%");
  assert.equal(taxRateText(0), "0%");
});

test("R6 the share text has the venue, the time, every row and total, and no ids", () => {
  const r = receipt();
  const text = receiptShareText(receiptView(r, true));
  for (const want of ["Shy Lounge", "2026-12-11", "6:05 PM", "Beer x2", "$13.00", "Tax (13%)", "Cash rounding", "-$0.02", "Total", "$73.90", "Cash given", "$80.00", "Change", "$6.10"]) assert.ok(text.includes(want), want);
  for (const id of [r.paymentId, r.venueId, r.tabId, ...r.tableTimes.map((t) => t.tableId), ...r.tableTimes.map((t) => t.tableTimeId), ...r.lines.map((l) => l.lineId)]) assert.ok(!text.includes(id), `no id ${id}`);
  assert.ok(text.split("\n").length >= 10, "one row per line");
});
