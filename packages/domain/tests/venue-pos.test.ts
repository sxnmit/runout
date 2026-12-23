// POS4 (ledger and cash checkout): the domain's rules in TypeScript. Written
// test-first by the Team C Tester; packages/domain/src/venue-pos.ts holds
// stubs until the Builder fills them in. The SQL side (0223's checks and
// words) is compared on PGlite in packages/db/tests/venue-ledger-server.test.ts
// and through the routes in packages/api/tests/venue-pos-*.test.ts.
//
// Money rules the domain does not have yet are questions in
// packages/api/src/venue-pos-contract.ts, not tests: cash rounding to 5 cents,
// whether cash takes a tip and how a percentage tip is worked out, refunds,
// discounts and comps, split bills, and a tab that comes to $0.

import test from "node:test";
import assert from "node:assert/strict";
import { businessDayOf, checkoutTotals, orderSubtotalCents, taxCents } from "../src/venue.ts";
import { NO_SUCH_VENUE, tabTableCents, type TableTimeSnapshot } from "../src/venue-floor.ts";
import {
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
  type PosAction,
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
  assert.equal(MAX_TIP_CENTS, 100_000);
  assert.deepEqual(LEDGER_KINDS, ["table_time", "item", "tax", "tip", "refund", "comp", "entry_fee_house", "entry_fee_pot"], "the kinds 0223's check allows");
});

test("posRefusal: any staff role takes cash and reads a receipt; no role is NO_SUCH_VENUE (not-found), so nothing leaks", () => {
  assert.deepEqual(POS_ACTIONS, ["checkout", "read-payment"]);
  for (const action of POS_ACTIONS as PosAction[]) {
    for (const role of ["owner", "manager", "staff"] as const) assert.equal(posRefusal(role, action), null, `${role} ${action}`);
    assert.deepEqual(posRefusal(null, action), { code: "not-found", message: NO_SUCH_VENUE }, `no role ${action}`);
  }
});

test("tabCheckoutTotals is checkoutTotals over the tab's table time and lines: tax on both, never on the tip, rounded once", () => {
  const tab = { tableTimes: [PLAYED], lines: [BEER, BEER] };
  const got = tabCheckoutTotals({ tab, taxRateBp: 1300, tipCents: 500, asOfMs: Date.parse("2026-12-20T00:00:00Z") });
  const tableCents = tabTableCents([PLAYED], 0);
  assert.equal(tableCents, 2100, "an hour at $12 and half an hour begun in peak at $18");
  const itemsCents = orderSubtotalCents([BEER, BEER]);
  assert.deepEqual(got, { tableCents, itemsCents, ...checkoutTotals({ tableCents, itemsCents, taxRateBp: 1300, tipCents: 500 }) });
  assert.deepEqual([got.subtotalCents, got.taxCents, got.tipCents, got.totalCents], [3600, 468, 500, 4568]);
  // Rounded once on the whole subtotal: per part it would be 273 + 98 + 98 = 469.
  assert.equal(taxCents(2100, 1300) + taxCents(750, 1300) * 2, 469, "rounding per part would charge a cent more");
  // The tip is never taxed: the same tab with no tip has the same tax.
  assert.equal(tabCheckoutTotals({ tab, taxRateBp: 1300, tipCents: 0, asOfMs: 0 }).taxCents, 468);
});

test("tabCheckoutTotals: table time that ended bills to its end whatever asOfMs is; a tab with nothing comes to zero", () => {
  const tab = { tableTimes: [PLAYED], lines: [] };
  const early = tabCheckoutTotals({ tab, taxRateBp: 1300, tipCents: 0, asOfMs: PLAYED.endedAtMs as number });
  const late = tabCheckoutTotals({ tab, taxRateBp: 1300, tipCents: 0, asOfMs: (PLAYED.endedAtMs as number) + 86_400_000 });
  assert.deepEqual(early, late);
  assert.deepEqual(tabCheckoutTotals({ tab: { tableTimes: [], lines: [] }, taxRateBp: 1300, tipCents: 0, asOfMs: 0 }), {
    tableCents: 0,
    itemsCents: 0,
    subtotalCents: 0,
    taxCents: 0,
    tipCents: 0,
    totalCents: 0,
  });
});

test("tabCheckoutTotals refuses what checkoutTotals and orderSubtotalCents refuse: a negative or fractional tip, a bad line, a bad tax rate", () => {
  const tab = { tableTimes: [], lines: [BEER] };
  assert.throws(() => tabCheckoutTotals({ tab, taxRateBp: 1300, tipCents: -1, asOfMs: 0 }), /tip/i);
  assert.throws(() => tabCheckoutTotals({ tab, taxRateBp: 1300, tipCents: 1.5, asOfMs: 0 }), /tip/i);
  assert.throws(() => tabCheckoutTotals({ tab: { tableTimes: [], lines: [{ quantity: 0, unitPriceCents: 100 }] }, taxRateBp: 0, tipCents: 0, asOfMs: 0 }), /quantity/);
  assert.throws(() => tabCheckoutTotals({ tab, taxRateBp: -5, tipCents: 0, asOfMs: 0 }), /tax rate/);
});

test("ledgerEntries: table_time, item, tax and tip in that order, zeros left out, adding up to the total exactly", () => {
  const totals = { tableCents: 2100, itemsCents: 1500, ...checkoutTotals({ tableCents: 2100, itemsCents: 1500, taxRateBp: 1300, tipCents: 500 }) };
  const entries = ledgerEntries(totals);
  assert.deepEqual(entries, [
    { kind: "table_time", amountCents: 2100 },
    { kind: "item", amountCents: 1500 },
    { kind: "tax", amountCents: 468 },
    { kind: "tip", amountCents: 500 },
  ]);
  assert.equal(entries.reduce((s, e) => s + e.amountCents, 0), totals.totalCents);
  const drinksOnly = { tableCents: 0, itemsCents: 300, ...checkoutTotals({ tableCents: 0, itemsCents: 300, taxRateBp: 0, tipCents: 0 }) };
  assert.deepEqual(ledgerEntries(drinksOnly), [{ kind: "item", amountCents: 300 }], "no table time, no tax, no tip: one entry");
  assert.deepEqual(ledgerEntries({ tableCents: 0, itemsCents: 0, subtotalCents: 0, taxCents: 0, tipCents: 0, totalCents: 0 }), [], "nothing owed, nothing written");
});

/** Thrown by the rule itself, not by a stub that isn't built. */
const ruleError = (e: unknown) => e instanceof Error && !/not built yet/.test(e.message);

test("ledgerEntries refuses totals that don't add up, or a negative or fractional amount, rather than writing them", () => {
  const good = { tableCents: 2100, itemsCents: 1500, ...checkoutTotals({ tableCents: 2100, itemsCents: 1500, taxRateBp: 1300, tipCents: 0 }) };
  assert.throws(() => ledgerEntries({ ...good, totalCents: good.totalCents + 1 }), ruleError, "total off by a cent");
  assert.throws(() => ledgerEntries({ ...good, subtotalCents: good.subtotalCents - 1 }), ruleError, "subtotal not table plus items");
  assert.throws(() => ledgerEntries({ ...good, tableCents: -100, itemsCents: 3700 }), ruleError, "negative table time, though the subtotal still adds up");
  assert.throws(() => ledgerEntries({ ...good, taxCents: 467.5, totalCents: good.totalCents - 0.5 }), ruleError, "fractional tax");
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
