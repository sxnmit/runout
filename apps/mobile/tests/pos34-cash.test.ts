// POS3-4 phone test-first (tests/pos34-contract.md) K: what a cash checkout shows and sends.
// Totals are the domain's tabCheckoutTotals to the cent; a CAD venue's cash rounds to 5 cents,
// a USD venue's stays exact; tendered and change; the $0 close; the body; the payment key.
import test from "node:test";
import assert from "node:assert/strict";
import type { FloorTab } from "@runout/api/venue-floor-contract";
import { CheckoutBody } from "@runout/api/venue-pos-contract";
import { IDEMPOTENCY_KEY, MAX_TIP_CENTS, cashRoundingCents, tabCheckoutTotals } from "@runout/domain/venue-pos";
import { MONEY_UNREADABLE, NOTHING_OWED_LABEL, TIP_TOO_BIG, cashTotals, changeDue, checkoutBody, checkoutLabel, newCheckoutKey, parseMoney, quickTendered, signedCents } from "../lib/venue/checkout.ts";
import { AS_OF_MS, MIN } from "./pos2-fakes.ts";
import { BEER, annTab, emptyTab, line } from "./pos34-fakes.ts";

/** The domain's own answer for a floor tab, the reference every phone total must equal. */
const reference = (tab: FloorTab, taxRateBp: number, tipCents: number, atMs: number, currency: string) =>
  tabCheckoutTotals({
    tab: {
      tableTimes: tab.tableTimes.map((tt) => ({
        startedAtMs: Date.parse(tt.startedAt),
        endedAtMs: tt.endedAt === null ? null : Date.parse(tt.endedAt),
        hourlyCents: tt.hourlyCents,
        peakHourlyCents: tt.peakHourlyCents,
        timezone: tt.timezone,
        peakDays: tt.peakDays,
        peakStartHour: tt.peakStartHour,
        peakEndHour: tt.peakEndHour,
      })),
      lines: tab.lines.filter((l) => l.removedAt === null).map((l) => ({ quantity: l.quantity, unitPriceCents: l.unitPriceCents })),
    },
    taxRateBp,
    tipCents,
    asOfMs: atMs,
    method: "cash",
    currency,
  });

const pick = (t: ReturnType<typeof reference>) => [t.tableCents, t.itemsCents, t.subtotalCents, t.taxCents, t.tipCents, t.roundingCents, t.totalCents];

test("K1 the cash total is the domain's tabCheckoutTotals to the cent, running table time to the server's clock", () => {
  const tab = annTab();
  for (const atMs of [AS_OF_MS, AS_OF_MS + 3 * MIN, AS_OF_MS + 47 * MIN]) {
    for (const tip of [0, 100, 500, 1234]) {
      const got = cashTotals({ tab, taxRateBp: 1300, currency: "CAD", tipCents: tip, atMs });
      assert.deepEqual(pick(got), pick(reference(tab, 1300, tip, atMs, "CAD")), `+${(atMs - AS_OF_MS) / MIN} min, tip ${tip}`);
    }
  }
});

test("K2 a CAD tab rounds once, on the final total with the tip in it, to the nearest 5 cents; tax never on the tip", () => {
  const t = cashTotals({ tab: annTab(), taxRateBp: 1300, currency: "CAD", tipCents: 500, atMs: AS_OF_MS });
  assert.deepEqual(pick(t), [3600, 2499, 6099, 793, 500, -2, 7390]);
  assert.equal(t.nothingOwed, false);
  assert.equal(t.totalCents % 5, 0);
  assert.equal(t.roundingCents, cashRoundingCents(6099 + 793 + 500));
});

test("K3 a USD venue's cash stays exact (the penny is still in use)", () => {
  const t = cashTotals({ tab: annTab(), taxRateBp: 1300, currency: "USD", tipCents: 500, atMs: AS_OF_MS });
  assert.equal(t.roundingCents, 0);
  assert.equal(t.totalCents, 7392);
});

test("K4 an empty tab with no tip is the $0 close; a tip makes it a payment", () => {
  const empty = cashTotals({ tab: emptyTab(), taxRateBp: 1300, currency: "CAD", tipCents: 0, atMs: AS_OF_MS });
  assert.equal(empty.nothingOwed, true);
  assert.equal(empty.totalCents, 0);
  assert.equal(checkoutLabel(empty, "CAD"), NOTHING_OWED_LABEL);
  assert.equal(NOTHING_OWED_LABEL, "Close tab, nothing owed");
  const tipped = cashTotals({ tab: emptyTab(), taxRateBp: 1300, currency: "CAD", tipCents: 200, atMs: AS_OF_MS });
  assert.equal(tipped.nothingOwed, false);
  assert.equal(tipped.totalCents, 200);
  assert.equal(checkoutLabel(tipped, "CAD"), "Take $2.00 cash");
});

test("K5 a tab owing a cent or two rounds to $0 but is a payment of $0, not the $0 close", () => {
  const tab = { ...emptyTab(), lines: [line("b2b2b2b2-0000-4000-8000-0000000000aa", "Mint", 1, 2, { menuItemId: BEER })], itemsCents: 2 };
  const t = cashTotals({ tab, taxRateBp: 0, currency: "CAD", tipCents: 0, atMs: AS_OF_MS });
  assert.deepEqual([t.subtotalCents, t.roundingCents, t.totalCents, t.nothingOwed], [2, -2, 0, false]);
  assert.equal(checkoutLabel(t, "CAD"), "Take $0.00 cash");
});

test("K6 the button names the rounded cash total", () => {
  const t = cashTotals({ tab: annTab(), taxRateBp: 1300, currency: "CAD", tipCents: 500, atMs: AS_OF_MS });
  assert.equal(checkoutLabel(t, "CAD"), "Take $73.90 cash");
});

test("K7 amounts typed by staff", () => {
  const good: [string, number][] = [
    ["20", 2000],
    ["20.5", 2050],
    ["20.50", 2050],
    ["$20.50", 2050],
    [" 1,234.50 ", 123450],
    ["0", 0],
    [".75", 75],
    ["80.", 8000],
  ];
  for (const [text, cents] of good) assert.equal(parseMoney(text), cents, text);
  for (const text of ["", "  ", "-5", "20.555", "abc", "1e3", "20,5", "$", "12.3.4", "Infinity", "0x10"]) assert.equal(parseMoney(text), null, JSON.stringify(text));
  assert.equal(MONEY_UNREADABLE, "Type an amount like 20 or 20.50.");
});

test("K8 change due, and nothing when the cash is short", () => {
  assert.equal(changeDue(8000, 7390), 610);
  assert.equal(changeDue(7390, 7390), 0);
  assert.equal(changeDue(7385, 7390), null);
  assert.equal(changeDue(0, 0), 0);
});

test("K9 one-tap cash amounts: exact first, then the next $5, $10, $20, $50, $100 above, no repeats, at most 4", () => {
  assert.deepEqual(quickTendered(7390), [7390, 7500, 8000, 10000]);
  assert.deepEqual(quickTendered(4070), [4070, 4500, 5000, 6000]);
  assert.deepEqual(quickTendered(5000), [5000, 5500, 6000, 10000]);
  assert.deepEqual(quickTendered(0), [0, 500, 1000, 2000]);
  assert.deepEqual(quickTendered(9995), [9995, 10000], "every step lands on $100: only two");
});

test("K10 the rounding line is signed", () => {
  assert.equal(signedCents(2, "CAD"), "+$0.02");
  assert.equal(signedCents(-1, "CAD"), "-$0.01");
  assert.equal(signedCents(0, "CAD"), "$0.00");
  assert.equal(signedCents(-2, "EUR"), "-0.02 EUR");
});

test("K11 the body is POS4's, cash only, exactly these keys, and passes the server's schema", () => {
  const b = checkoutBody({ tipCents: 500, expectTotalCents: 7390, tenderedCents: 8000, key: "co-0123456789abcdef" });
  assert.deepEqual(b, { method: "cash", tipCents: 500, expectTotalCents: 7390, tenderedCents: 8000, idempotencyKey: "co-0123456789abcdef" });
  assert.ok(CheckoutBody.safeParse(b).success);
  const zero = checkoutBody({ tipCents: 0, expectTotalCents: 0, tenderedCents: 0, key: "co-0123456789abcdef" });
  assert.ok(CheckoutBody.safeParse(zero).success, "the $0 close: expect 0, tendered 0");
});

test("K12 a payment key is 8 to 64 of A-Z a-z 0-9 - _, from the random source given, new each time", () => {
  let asked = 0;
  let seed = 7;
  const bytes = (n: number) => {
    asked++;
    return Uint8Array.from({ length: n }, () => (seed = (seed * 131 + 17) % 256));
  };
  const a = newCheckoutKey(bytes);
  const b = newCheckoutKey(bytes);
  assert.ok(asked >= 2, "uses the source");
  for (const k of [a, b]) assert.match(k, IDEMPOTENCY_KEY);
  assert.notEqual(a, b);
  assert.equal(newCheckoutKey((n) => new Uint8Array(n)), newCheckoutKey((n) => new Uint8Array(n)), "the key comes from the source alone");
});

test("K13 the tip limit words match the domain's limit", () => {
  assert.equal(MAX_TIP_CENTS, 100_000);
  assert.equal(TIP_TOO_BIG, "A tip can be at most $1,000.00.");
});
