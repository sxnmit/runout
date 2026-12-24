// POS3-4 phone test-first (tests/pos34-contract.md) F: one cash checkout from the screen to the
// receipt. One key per checkout, the same on every send; a lost reply is sent again unchanged
// (POS4 replays it, so cash is never recorded twice); a stale total re-reads the tab.
import test from "node:test";
import assert from "node:assert/strict";
import { NO_SUCH_VENUE } from "@runout/domain/venue-floor";
import { TAB_CLOSED } from "@runout/domain/venue-menu";
import { IDEMPOTENCY_KEY_USED, MAX_TIP_CENTS, STALE_TOTAL, TAB_PAID, TENDERED_SHORT } from "@runout/domain/venue-pos";
import { BUSY, OFFLINE_NO_ACTIONS } from "../lib/venue/actions.ts";
import { MONEY_UNREADABLE, TIP_TOO_BIG } from "../lib/venue/checkout.ts";
import { ALREADY_DONE, CHECKOUT_UNSURE, SEND_SAME_FIRST, createCheckout, type CheckoutState } from "../lib/venue/checkout-flow.ts";
import { ARCHIVED_WORDS, VENUE_CLOSED } from "../lib/venue/closed.ts";
import { createPosClient } from "../lib/venue/pos-client.ts";
import { TAB_ANN, TAB_BO, VENUE, err, fakeServer, ok, type Answer, type Sent } from "./pos2-fakes.ts";
import { receipt } from "./pos34-fakes.ts";

const KEY_1 = "co-key-number-one-0001";
const KEY_2 = "co-key-number-two-0002";
const pay = { tipCents: 500, expectTotalCents: 7390, tenderedCents: 8000 };
const sentBody = (key = KEY_1, p = pay) => ({ method: "cash", ...p, idempotencyKey: key });

function setup(answer: (s: Sent, n: number) => Answer, opts: { online?: () => boolean; tabId?: string; token?: string | null } = {}) {
  let n = 0;
  const server = fakeServer((s) => answer(s, n++), { token: opts.token });
  const keys = [KEY_1, KEY_2, "co-key-number-three-03"];
  let made = 0;
  let reads = 0;
  const states: CheckoutState[] = [];
  const checkout = createCheckout({
    client: createPosClient(server.api),
    venueId: VENUE,
    tabId: opts.tabId ?? TAB_ANN,
    online: opts.online ?? (() => true),
    newKey: () => keys[made++],
    readTab: async () => void reads++,
    onChange: (s) => states.push(s),
  });
  return { checkout, sent: server.sent, made: () => made, reads: () => reads, states };
}

test("F1 the screen opens with one key; Take cash sends POS4's body with it and ends on the receipt", async () => {
  const h = setup(() => ok({ receipt: receipt(), replayed: false }));
  assert.equal(h.made(), 1, "one key, made when the checkout starts");
  assert.equal(h.checkout.state().key, KEY_1);
  assert.equal(h.checkout.state().phase, "ready");
  const s = await h.checkout.pay(pay);
  assert.deepEqual(h.sent.map((x) => [x.method, x.path, x.body]), [["POST", `/venues/${VENUE}/tabs/${TAB_ANN}/checkout`, sentBody()]]);
  assert.equal(s.phase, "paid");
  assert.deepEqual(s.receipt, receipt());
  assert.equal(s.replayed, false);
  assert.equal(h.made(), 1);
  assert.ok(h.states.some((x) => x.phase === "sending"), "shows sending while it waits");
});

test("F2 cash short of the total, or a tip out of range, is stopped on the phone", async () => {
  const cases: [typeof pay, string][] = [
    [{ ...pay, tenderedCents: 7385 }, TENDERED_SHORT],
    [{ ...pay, tipCents: MAX_TIP_CENTS + 1 }, TIP_TOO_BIG],
    [{ ...pay, tipCents: -1 }, MONEY_UNREADABLE],
    [{ ...pay, tipCents: 2.5 }, MONEY_UNREADABLE],
    [{ ...pay, tenderedCents: 8000.5 }, MONEY_UNREADABLE],
  ];
  for (const [p, message] of cases) {
    const h = setup(() => ok({ receipt: receipt(), replayed: false }));
    const s = await h.checkout.pay(p);
    assert.deepEqual([s.phase, s.message], ["ready", message], JSON.stringify(p));
    assert.deepEqual(h.sent, []);
  }
});

test("F3 a stale total re-reads the tab once and keeps the key for the next try", async () => {
  const h = setup((_, n) => (n === 0 ? err(409, "conflict", STALE_TOTAL, [{ path: "expectTotalCents", message: STALE_TOTAL }]) : ok({ receipt: receipt({ totalCents: 7900 }), replayed: false })));
  const first = await h.checkout.pay(pay);
  assert.deepEqual([first.phase, first.message, first.key], ["stale", STALE_TOTAL, KEY_1]);
  assert.equal(h.reads(), 1);
  const second = await h.checkout.pay({ ...pay, expectTotalCents: 7900 });
  assert.equal(second.phase, "paid");
  assert.deepEqual(h.sent.map((x) => x.body), [sentBody(), sentBody(KEY_1, { ...pay, expectTotalCents: 7900 })]);
  assert.equal(h.made(), 1);
});

test("F4 no answer: CHECKOUT_UNSURE, then retry sends the very same body and key, and a replay is a receipt", async () => {
  for (const lost of ["offline", "hang"] as const) {
    const h = setup((_, n) => (n === 0 ? lost : ok({ receipt: receipt(), replayed: true })));
    const first = await h.checkout.pay(pay);
    assert.deepEqual([first.phase, first.message], ["unsure", CHECKOUT_UNSURE], lost);
    assert.equal(h.reads(), 0, "nothing is read in place of asking again");
    const again = await h.checkout.retry();
    assert.equal(again.phase, "paid");
    assert.equal(again.replayed, true);
    assert.deepEqual(h.sent.map((x) => x.body), [sentBody(), sentBody()]);
    assert.equal(h.made(), 1);
  }
});

test("F5 while unsure, other amounts are refused on the phone; the same amounts go as a retry", async () => {
  const h = setup((_, n) => (n === 0 ? "offline" : ok({ receipt: receipt(), replayed: true })));
  await h.checkout.pay(pay);
  const other = await h.checkout.pay({ ...pay, tipCents: 0, expectTotalCents: 6890 });
  assert.deepEqual([other.phase, other.message], ["unsure", SEND_SAME_FIRST]);
  assert.equal(h.sent.length, 1);
  const same = await h.checkout.pay(pay);
  assert.equal(same.phase, "paid");
  assert.deepEqual(h.sent.map((x) => x.body), [sentBody(), sentBody()]);
});

test("F6 retry does nothing unless the last send went unanswered", async () => {
  const h = setup(() => ok({ receipt: receipt(), replayed: false }));
  const s = await h.checkout.retry();
  assert.equal(s.phase, "ready");
  assert.deepEqual(h.sent, []);
});

test("F7 a used key is refused in the server's words and the checkout gets a new key", async () => {
  const h = setup((_, n) => (n === 0 ? err(409, "conflict", IDEMPOTENCY_KEY_USED, [{ path: "idempotencyKey", message: IDEMPOTENCY_KEY_USED }]) : ok({ receipt: receipt(), replayed: false })));
  const s = await h.checkout.pay(pay);
  assert.deepEqual([s.phase, s.message, s.key], ["refused", IDEMPOTENCY_KEY_USED, KEY_2]);
  assert.equal(h.made(), 2);
  await h.checkout.pay(pay);
  assert.equal(h.sent[1].body && (h.sent[1].body as { idempotencyKey: string }).idempotencyKey, KEY_2);
});

test("F8 a tab already paid re-reads the tab; a closed tab says so; the key stays", async () => {
  const paid = setup(() => err(409, "conflict", TAB_PAID));
  const s = await paid.checkout.pay(pay);
  assert.deepEqual([s.phase, s.message, s.key], ["refused", TAB_PAID, KEY_1]);
  assert.equal(paid.reads(), 1);
  const closed = setup(() => err(409, "conflict", TAB_CLOSED));
  const c = await closed.checkout.pay(pay);
  assert.deepEqual([c.phase, c.message], ["refused", TAB_CLOSED]);
});

test("F9 a $0 tab closes with no payment: closed-empty, no receipt", async () => {
  const closed = { tabId: TAB_BO, tabLabel: "Bo", closedAt: "2026-12-11T23:02:00.000Z" };
  const h = setup(() => ok({ receipt: null, closed, replayed: false }), { tabId: TAB_BO });
  const s = await h.checkout.pay({ tipCents: 0, expectTotalCents: 0, tenderedCents: 0 });
  assert.deepEqual(h.sent[0].body, { method: "cash", tipCents: 0, expectTotalCents: 0, tenderedCents: 0, idempotencyKey: KEY_1 });
  assert.deepEqual([s.phase, s.receipt, s.closed], ["closed-empty", null, closed]);
});

test("F10 once paid or closed here, nothing more is sent", async () => {
  const h = setup(() => ok({ receipt: receipt(), replayed: false }));
  await h.checkout.pay(pay);
  const again = await h.checkout.pay(pay);
  assert.deepEqual([again.phase, again.message], ["paid", ALREADY_DONE]);
  await h.checkout.retry();
  assert.equal(h.sent.length, 1);
});

test("F11 offline: nothing is sent", async () => {
  const h = setup(() => ok({ receipt: receipt(), replayed: false }), { online: () => false });
  const s = await h.checkout.pay(pay);
  assert.deepEqual([s.phase, s.message], ["ready", OFFLINE_NO_ACTIONS]);
  assert.deepEqual(h.sent, []);
});

test("F12 one send at a time: Take cash pressed twice sends once", async () => {
  // "hang" answers nothing until lib/api.ts's time limit (50 ms in the fakes).
  const h = setup(() => "hang");
  const first = h.checkout.pay(pay);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(h.checkout.state().phase, "sending");
  const second = await h.checkout.pay(pay);
  assert.equal(second.message, BUSY);
  assert.equal(h.sent.length, 1);
  assert.equal((await first).phase, "unsure");
});

test("F13 an archived venue shows as closed: not-found naming no field, or 0224's words", async () => {
  for (const a of [err(404, "not-found", NO_SUCH_VENUE), err(500, "internal", ARCHIVED_WORDS)]) {
    const h = setup(() => a);
    const s = await h.checkout.pay(pay);
    assert.deepEqual([s.phase, s.message], ["venue-closed", VENUE_CLOSED]);
    assert.equal(h.sent.length, 1);
  }
});

test("F14 a tab the venue doesn't have is the server's words, not a closed venue", async () => {
  const h = setup(() => err(404, "not-found", "There is no such tab at this venue.", [{ path: "tabId", message: "There is no such tab at this venue." }]));
  const s = await h.checkout.pay(pay);
  assert.deepEqual([s.phase, s.message], ["refused", "There is no such tab at this venue."]);
});

test("F15 signed out: nothing goes out", async () => {
  const h = setup(() => ok({ receipt: receipt(), replayed: false }), { token: null });
  const s = await h.checkout.pay(pay);
  assert.equal(s.phase, "signed-out");
  assert.deepEqual(h.sent, []);
});

test("F16 other refusals (invalid, rate-limited) show the server's words and keep the key for a later try", async () => {
  for (const a of [err(400, "invalid", "The cash handed over is less than the total.", [{ path: "tenderedCents", message: "x" }]), err(429, "rate-limited", "Too many requests. Wait a moment.")]) {
    const h = setup((_, n) => (n === 0 ? a : ok({ receipt: receipt(), replayed: false })));
    const s = await h.checkout.pay(pay);
    assert.equal(s.phase, "refused");
    assert.equal(s.key, KEY_1);
    assert.equal((await h.checkout.pay(pay)).phase, "paid");
    assert.equal((h.sent[1].body as { idempotencyKey: string }).idempotencyKey, KEY_1);
  }
});
