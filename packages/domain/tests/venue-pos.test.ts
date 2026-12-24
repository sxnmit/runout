// POS4 (ledger and cash checkout): the domain's rules in TypeScript. Written
// test-first by the Team C Tester; packages/domain/src/venue-pos.ts holds
// stubs until the Builder fills them in. The SQL side (0223's checks and
// words) is compared on PGlite in packages/db/tests/venue-ledger-server.test.ts
// and through the routes in packages/api/tests/venue-pos-*.test.ts.
//
// Cash rounding follows decisions.md (Dec 24, POS4): cash totals round once,
// on the final total (tip included), to the nearest 5 cents, recorded as a
// signed rounding entry; card stays exact. Money rules the domain does not
// have yet are questions in packages/api/src/venue-pos-contract.ts, not
// tests: percentage tips, refunds, discounts and comps, split bills.

import test from "node:test";
import assert from "node:assert/strict";
import { businessDayOf, checkoutTotals, orderSubtotalCents, taxCents } from "../src/venue.ts";
import { NO_SUCH_VENUE, tabTableCents, type TableTimeSnapshot } from "../src/venue-floor.ts";
import {
  CASH_ROUNDING_STEP_CENTS,
  cashRoundingCents,
  IDEMPOTENCY_KEY,
  IDEMPOTENCY_KEY_USED,
  isIdempotencyKey,
  LEDGER_APPEND_ONLY,
  LEDGER_KINDS,
  ledgerEntries,
  MAX_TIP_CENTS,
  PAYMENT_LOCKED,
  POS_ACTIONS,
  posRefusal,
  STALE_TOTAL,
  TAB_PAID,
  tabCheckoutTotals,
  TENDERED_SHORT,
  type PosAction,
  type PosTotals,
} from "../src/venue-pos.ts";

const TZ = "America/Toronto";
/** Friday Dec 11 2026, 19:30 to 21:00 in Toronto: an hour at $12 from 19:30, then half an hour begun in peak (20:30) at $18. */
const PLAYED: TableTimeSnapshot = {
  startedAtMs: Date.parse("2026-12-12T00:30:00Z"),
  endedAtMs: Date.parse("2026-12-12T02:00:00Z"),
  hourlyCents: 1200,
  peakHourlyCents: 1800,
  timezone: TZ,
  peakDays: [5],
  peakStartHour: 20,
  peakEndHour: 2,
};
const BEER = { quantity: 1, unitPriceCents: 750 };

test("the words staff see are fixed: the database and the screens use these exact strings", () => {
  assert.equal(TAB_PAID, "That tab is already paid.");
  assert.equal(STALE_TOTAL, "The total changed since this screen loaded. Check the new total with the customer, then take payment again.");
  assert.equal(IDEMPOTENCY_KEY_USED, "That payment key was already used for a different payment. Start the checkout again.");
  assert.equal(LEDGER_APPEND_ONLY, "The ledger is append only. Add a correcting entry instead.");
  assert.equal(PAYMENT_LOCKED, "A payment that went through can't be changed or deleted.");
  assert.equal(TENDERED_SHORT, "The cash handed over is less than the total.");
  assert.equal(MAX_TIP_CENTS, 100_000);
  assert.equal(CASH_ROUNDING_STEP_CENTS, 5);
  assert.deepEqual(LEDGER_KINDS, ["table_time", "item", "tax", "tip", "rounding", "refund", "comp", "entry_fee_house", "entry_fee_pot"], "the kinds 0223's check allows");
});

test("posRefusal: any staff role takes cash and reads a receipt; no role is NO_SUCH_VENUE (not-found), so nothing leaks", () => {
  assert.deepEqual(POS_ACTIONS, ["checkout", "read-payment"]);
  for (const action of POS_ACTIONS as PosAction[]) {
    for (const role of ["owner", "manager", "staff"] as const) assert.equal(posRefusal(role, action), null, `${role} ${action}`);
    assert.deepEqual(posRefusal(null, action), { code: "not-found", message: NO_SUCH_VENUE }, `no role ${action}`);
  }
});

test("tabCheckoutTotals is checkoutTotals over the tab's table time and lines: tax on both, never on the tip, rounded once; card stays exact", () => {
  const tab = { tableTimes: [PLAYED], lines: [BEER, BEER] };
  const got = tabCheckoutTotals({ tab, taxRateBp: 1300, tipCents: 500, asOfMs: Date.parse("2026-12-20T00:00:00Z"), method: "card" });
  const tableCents = tabTableCents([PLAYED], 0);
  assert.equal(tableCents, 2100, "an hour at $12 and half an hour begun in peak at $18");
  const itemsCents = orderSubtotalCents([BEER, BEER]);
  assert.deepEqual(got, { tableCents, itemsCents, roundingCents: 0, ...checkoutTotals({ tableCents, itemsCents, taxRateBp: 1300, tipCents: 500 }) });
  assert.deepEqual([got.subtotalCents, got.taxCents, got.tipCents, got.roundingCents, got.totalCents], [3600, 468, 500, 0, 4568], "card: to the cent");
  // Rounded once on the whole subtotal: per part it would be 273 + 98 + 98 = 469.
  assert.equal(taxCents(2100, 1300) + taxCents(750, 1300) * 2, 469, "rounding per part would charge a cent more");
  // The tip is never taxed: the same tab with no tip has the same tax.
  assert.equal(tabCheckoutTotals({ tab, taxRateBp: 1300, tipCents: 0, asOfMs: 0, method: "card" }).taxCents, 468);
});

test("tabCheckoutTotals for cash: the same split, then the final total (tip included) rounded once to the nearest 5 cents", () => {
  const tab = { tableTimes: [PLAYED], lines: [BEER, BEER] };
  const card = tabCheckoutTotals({ tab, taxRateBp: 1300, tipCents: 500, asOfMs: 0, method: "card" });
  const got = tabCheckoutTotals({ tab, taxRateBp: 1300, tipCents: 500, asOfMs: 0, method: "cash" });
  assert.deepEqual(got, { ...card, roundingCents: 2, totalCents: 4570 }, "$45.68 in cash is $45.70; tax and the tip don't move");
  assert.deepEqual(tabCheckoutTotals({ tab, taxRateBp: 1300, tipCents: 0, asOfMs: 0, method: "cash" }).totalCents, 4070, "$40.68 is $40.70");
  // Rounded once, on the final total: the tip goes in first. $40.68 + $0.03 tip is $40.71, so $40.70 (down).
  const tipped = tabCheckoutTotals({ tab, taxRateBp: 1300, tipCents: 3, asOfMs: 0, method: "cash" });
  assert.deepEqual([tipped.taxCents, tipped.tipCents, tipped.roundingCents, tipped.totalCents], [468, 3, -1, 4070]);
  // A total already on 5 cents is not rounded: two beers, no table time, 13% is $16.95.
  const even = tabCheckoutTotals({ tab: { tableTimes: [], lines: [BEER, BEER] }, taxRateBp: 1300, tipCents: 0, asOfMs: 0, method: "cash" });
  assert.deepEqual([even.roundingCents, even.totalCents], [0, 1695]);
  // A cent or two in cash rounds to nothing; the split still says what it was.
  const tiny = tabCheckoutTotals({ tab: { tableTimes: [], lines: [{ quantity: 1, unitPriceCents: 2 }] }, taxRateBp: 0, tipCents: 0, asOfMs: 0, method: "cash" });
  assert.deepEqual(tiny, { tableCents: 0, itemsCents: 2, subtotalCents: 2, taxCents: 0, tipCents: 0, roundingCents: -2, totalCents: 0 });
});

test("cashRoundingCents: to the nearest 5 cents, by the last digit; never more than 2 cents either way", () => {
  // x.x1 and x.x2 down, x.x3 and x.x4 up, x.x5 none; the same for x.x6 to x.x9 and x.x0.
  const byDigit = [0, -1, -2, 2, 1, 0, -1, -2, 2, 1];
  for (const base of [0, 10, 4060, 123_450, 2_147_483_630]) {
    for (let d = 0; d < 10; d++) {
      const n = base + d;
      const r = cashRoundingCents(n);
      assert.equal(r, byDigit[d], `${n}`);
      assert.equal((n + r) % 5, 0, `${n} + ${r} is on 5 cents`);
      assert.ok(Math.abs(r) <= 2, `${n}: at most 2 cents`);
    }
  }
  assert.deepEqual([4061, 4062, 4063, 4064, 4065].map((n) => n + cashRoundingCents(n)), [4060, 4060, 4065, 4065, 4065], "x.x1/x.x2 down, x.x3/x.x4 up, x.x5 none");
  assert.deepEqual([4066, 4067, 4068, 4069, 4070].map((n) => n + cashRoundingCents(n)), [4065, 4065, 4070, 4070, 4070]);
  for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) assert.throws(() => cashRoundingCents(bad), (e: unknown) => e instanceof Error && !/not built yet/.test(e.message), String(bad));
});

test("tabCheckoutTotals: table time that ended bills to its end whatever asOfMs is; a tab with nothing comes to zero", () => {
  const tab = { tableTimes: [PLAYED], lines: [] };
  const early = tabCheckoutTotals({ tab, taxRateBp: 1300, tipCents: 0, asOfMs: PLAYED.endedAtMs as number, method: "cash" });
  const late = tabCheckoutTotals({ tab, taxRateBp: 1300, tipCents: 0, asOfMs: (PLAYED.endedAtMs as number) + 86_400_000, method: "cash" });
  assert.deepEqual(early, late);
  for (const method of ["cash", "card"] as const) {
    assert.deepEqual(tabCheckoutTotals({ tab: { tableTimes: [], lines: [] }, taxRateBp: 1300, tipCents: 0, asOfMs: 0, method }), {
      tableCents: 0,
      itemsCents: 0,
      subtotalCents: 0,
      taxCents: 0,
      tipCents: 0,
      roundingCents: 0,
      totalCents: 0,
    }, method);
  }
});

test("tabCheckoutTotals refuses what checkoutTotals and orderSubtotalCents refuse: a negative or fractional tip, a bad line, a bad tax rate", () => {
  const tab = { tableTimes: [], lines: [BEER] };
  assert.throws(() => tabCheckoutTotals({ tab, taxRateBp: 1300, tipCents: -1, asOfMs: 0, method: "cash" }), /tip/i);
  assert.throws(() => tabCheckoutTotals({ tab, taxRateBp: 1300, tipCents: 1.5, asOfMs: 0, method: "cash" }), /tip/i);
  assert.throws(() => tabCheckoutTotals({ tab: { tableTimes: [], lines: [{ quantity: 0, unitPriceCents: 100 }] }, taxRateBp: 0, tipCents: 0, asOfMs: 0, method: "cash" }), /quantity/);
  assert.throws(() => tabCheckoutTotals({ tab, taxRateBp: -5, tipCents: 0, asOfMs: 0, method: "card" }), /tax rate/);
});

/** Exact (card) totals with no rounding, as tabCheckoutTotals answers them. */
const exact = (tableCents: number, itemsCents: number, taxRateBp: number, tipCents: number): PosTotals => ({
  tableCents,
  itemsCents,
  roundingCents: 0,
  ...checkoutTotals({ tableCents, itemsCents, taxRateBp, tipCents }),
});

test("ledgerEntries: table_time, item, tax and tip in that order, zeros left out, adding up to the total exactly", () => {
  const totals = exact(2100, 1500, 1300, 500);
  const entries = ledgerEntries(totals);
  assert.deepEqual(entries, [
    { kind: "table_time", amountCents: 2100 },
    { kind: "item", amountCents: 1500 },
    { kind: "tax", amountCents: 468 },
    { kind: "tip", amountCents: 500 },
  ]);
  assert.equal(entries.reduce((s, e) => s + e.amountCents, 0), totals.totalCents);
  assert.deepEqual(ledgerEntries(exact(0, 300, 0, 0)), [{ kind: "item", amountCents: 300 }], "no table time, no tax, no tip: one entry");
  assert.deepEqual(ledgerEntries(exact(0, 0, 0, 0)), [], "nothing owed, nothing written");
});

test("ledgerEntries for cash: the rounding is its own signed entry, last, and the entries still add up to the cash total", () => {
  const tab = { tableTimes: [PLAYED], lines: [BEER, BEER] };
  const up = tabCheckoutTotals({ tab, taxRateBp: 1300, tipCents: 0, asOfMs: 0, method: "cash" });
  assert.deepEqual(ledgerEntries(up), [
    { kind: "table_time", amountCents: 2100 },
    { kind: "item", amountCents: 1500 },
    { kind: "tax", amountCents: 468 },
    { kind: "rounding", amountCents: 2 },
  ]);
  const down = tabCheckoutTotals({ tab, taxRateBp: 1300, tipCents: 3, asOfMs: 0, method: "cash" });
  const entries = ledgerEntries(down);
  assert.deepEqual(entries.slice(-2), [{ kind: "tip", amountCents: 3 }, { kind: "rounding", amountCents: -1 }], "rounded down: a negative entry");
  assert.equal(entries.reduce((s, e) => s + e.amountCents, 0), 4070);
  const even = tabCheckoutTotals({ tab: { tableTimes: [], lines: [BEER, BEER] }, taxRateBp: 1300, tipCents: 0, asOfMs: 0, method: "cash" });
  assert.ok(!ledgerEntries(even).some((e) => e.kind === "rounding"), "no rounding, no rounding entry");
});

/** Thrown by the rule itself, not by a stub that isn't built. */
const ruleError = (e: unknown) => e instanceof Error && !/not built yet/.test(e.message);

test("ledgerEntries refuses totals that don't add up, or a negative or fractional amount, rather than writing them", () => {
  const good = exact(2100, 1500, 1300, 0);
  assert.throws(() => ledgerEntries({ ...good, totalCents: good.totalCents + 1 }), ruleError, "total off by a cent");
  assert.throws(() => ledgerEntries({ ...good, subtotalCents: good.subtotalCents - 1 }), ruleError, "subtotal not table plus items");
  assert.throws(() => ledgerEntries({ ...good, tableCents: -100, itemsCents: 3700 }), ruleError, "negative table time, though the subtotal still adds up");
  assert.throws(() => ledgerEntries({ ...good, taxCents: 467.5, totalCents: good.totalCents - 0.5 }), ruleError, "fractional tax");
  // 4068: the cash rounding is +2 (4070). Anything else is refused, even when the total adds up.
  assert.throws(() => ledgerEntries({ ...good, roundingCents: 2 }), ruleError, "rounding not in the total");
  assert.throws(() => ledgerEntries({ ...good, roundingCents: -3, totalCents: 4065 }), ruleError, "rounded the wrong way (down to 4065)");
  assert.throws(() => ledgerEntries({ ...good, roundingCents: 7, totalCents: 4075 }), ruleError, "more than to the nearest 5 cents");
  assert.throws(() => ledgerEntries({ ...good, roundingCents: 0.5, totalCents: 4068.5 }), ruleError, "fractional rounding");
  assert.doesNotThrow(() => ledgerEntries({ ...good, roundingCents: 2, totalCents: 4070 }), "the cash rounding");
  assert.doesNotThrow(() => ledgerEntries(good), "no rounding (card)");
});

test("isIdempotencyKey: 8 to 64 letters, digits, - or _; a UUID fits; anything else is refused", () => {
  assert.equal(IDEMPOTENCY_KEY.source, "^[A-Za-z0-9_-]{8,64}$");
  for (const k of ["checkout-1", "a1b2c3d4", crypto.randomUUID(), "x".repeat(64), "A_b-C_d-"]) assert.equal(isIdempotencyKey(k), true, k);
  for (const k of ["short", "", "x".repeat(65), "has space1", "semi;colon", "üñíçødé123", 12345678, null, undefined, ["checkout-1"]]) {
    assert.equal(isIdempotencyKey(k), false, String(k));
  }
});

test("the business day a payment lands on is businessDayOf on the venue's clock: 02:30 is still the night before", () => {
  // Already domain code (venue.ts); here because #56 asks for it on the ledger. 0223's venue.business_day_of
  // is compared with this in packages/db/tests/venue-ledger-server.test.ts.
  assert.equal(businessDayOf(Date.parse("2026-12-12T07:30:00Z"), TZ, 3), "2026-12-11", "Saturday 02:30 belongs to Friday");
  assert.equal(businessDayOf(Date.parse("2026-12-12T08:00:00Z"), TZ, 3), "2026-12-12", "03:00 starts Saturday");
});
