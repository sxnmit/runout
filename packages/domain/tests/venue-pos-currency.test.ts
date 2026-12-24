// Q8 (PR 360 review, blocker 3): cash is rounded to 5 cents only in CAD.
// A USD venue still has the penny, so its cash total stays exact. The Tester's
// venue-pos.test.ts has only totals already on a 5-cent mark in USD, so
// rounding every currency passed it; these totals are not on one.

import test from "node:test";
import assert from "node:assert/strict";
import { roundsCash, tabCheckoutTotals, ledgerEntries } from "@runout/domain/venue-pos";

/** One line of $2.51, no table time: 251 exact, 250 in rounded cash. */
const TAB = { tableTimes: [], lines: [{ quantity: 1, unitPriceCents: 251 }] };
const at = (currency: string | undefined, method: "cash" | "card" = "cash", tipCents = 0, taxRateBp = 0) =>
  tabCheckoutTotals({ tab: TAB, taxRateBp, tipCents, asOfMs: Date.parse("2026-12-24T12:00:00Z"), method, currency });

test("roundsCash: CAD only", () => {
  assert.deepEqual(["CAD", "USD", "EUR", "cad"].map(roundsCash), [true, false, false, false]);
});

test("a USD cash total stays exact; the same tab in CAD rounds to the nearest 5 cents", () => {
  const usd = at("USD");
  assert.deepEqual([usd.totalCents, usd.roundingCents], [251, 0]);
  assert.deepEqual(ledgerEntries(usd).map((e) => e.kind), ["item"], "no rounding entry in USD");
  const cad = at("CAD");
  assert.deepEqual([cad.totalCents, cad.roundingCents], [250, -1]);
  assert.deepEqual(ledgerEntries(cad), [{ kind: "item", amountCents: 251 }, { kind: "rounding", amountCents: -1 }]);
});

test("USD stays exact with a tip and tax too, for every last cent from 0 to 4", () => {
  for (let tip = 0; tip < 5; tip++) {
    const exact = at("USD", "card", tip, 800).totalCents;
    const usd = at("USD", "cash", tip, 800);
    assert.deepEqual([usd.totalCents, usd.roundingCents], [exact, 0], `tip ${tip}`);
    const cad = at("CAD", "cash", tip, 800);
    assert.equal(cad.totalCents % 5, 0, `CAD with tip ${tip} lands on 5 cents`);
    assert.ok(Math.abs(cad.totalCents - exact) <= 2, `CAD with tip ${tip} moves at most 2 cents`);
  }
});

test("card is never rounded, in either currency", () => {
  assert.equal(at("CAD", "card").roundingCents, 0);
  assert.equal(at("USD", "card").roundingCents, 0);
});
