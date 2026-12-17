// The player's membership row (lib/membership-row.ts): a failed renewal whose
// paid period is over still bills at Stripe, so it shows as a failed payment
// with a cancel that ends it now, never as "Ended" with Remove.

import test from "node:test";
import assert from "node:assert/strict";
import type { Membership } from "@runout/domain/membership";
import { rowView } from "../lib/membership-row.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-17T12:00:00Z");
const WORDS = { pending: "Waiting", active: "Active", cancelling: "Ending", past_due: "Payment failed", cancelled: "Ended" } as const;
const m = (over: Partial<Membership>): Membership => ({
  id: "m1",
  planId: "p1",
  venueId: "v1",
  userId: "u1",
  status: "active",
  priceCents: 2500,
  startedAt: NOW - 20 * DAY,
  periodEnd: NOW + 10 * DAY,
  cancelAt: null,
  ...over,
});

test("a failed renewal past its period: payment failed, cancel now, no Remove", () => {
  const v = rowView(m({ status: "past_due", periodEnd: NOW - DAY }), NOW, WORDS);
  assert.deepEqual(v, { label: "Payment failed", live: false, cancel: "now", resume: false, remove: false });
});

test("a failed renewal inside its period: still a member, cancel at period end", () => {
  assert.deepEqual(rowView(m({ status: "past_due" }), NOW, WORDS), { label: "Payment failed", live: true, cancel: "atPeriodEnd", resume: false, remove: false });
});

test("active, cancelling, ended and pending rows", () => {
  assert.deepEqual(rowView(m({}), NOW, WORDS), { label: "Active", live: true, cancel: "atPeriodEnd", resume: false, remove: false });
  assert.deepEqual(rowView(m({ status: "cancelling" }), NOW, WORDS), { label: "Ending", live: true, cancel: null, resume: true, remove: false });
  assert.deepEqual(rowView(m({ status: "cancelling", periodEnd: NOW - DAY }), NOW, WORDS), { label: "Ended", live: false, cancel: null, resume: false, remove: true });
  assert.deepEqual(rowView(m({ status: "cancelled" }), NOW, WORDS), { label: "Ended", live: false, cancel: null, resume: false, remove: true });
  assert.deepEqual(rowView(m({ status: "pending", periodEnd: null, startedAt: null }), NOW, WORDS), { label: "Waiting", live: false, cancel: null, resume: false, remove: true });
});
