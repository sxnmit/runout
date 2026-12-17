// Acceptance tests for the membership rules (Team C, written before the code).
// Contract: /tmp/team/memberships-contract.md, copied into
// docs/specs/memberships-journeys.md. The module is looked up at run time, so
// every test here SKIPS (TODO) until src/membership.ts exists, then turns on.

import test from "node:test";
import assert from "node:assert/strict";

type Interval = "month" | "year";
type Plan = { id: string; venueId: string; currency: string; active: boolean; name: string; priceCents: number; interval: Interval; eventDiscountPct: number };
type Status = "pending" | "active" | "cancelling" | "past_due" | "cancelled";
type Membership = {
  id: string;
  planId: string;
  venueId: string;
  userId: string;
  status: Status;
  priceCents: number;
  startedAt: number | null;
  periodEnd: number | null;
  cancelAt: number | null;
};
type Mod = {
  INTERVALS: readonly string[];
  MAX_PLAN_NAME: number;
  MAX_PRICE_CENTS: number;
  PLAN_REFUSALS: Record<string, string>;
  JOIN_REFUSALS: Record<string, string>;
  CANCEL_REFUSALS: Record<string, string>;
  RESUME_REFUSALS: Record<string, string>;
  REMOVE_REFUSALS: Record<string, string>;
  planRefusal(i: unknown): string | null;
  addInterval(at: number, i: Interval): number;
  isMember(m: Membership, now: number): boolean;
  joinRefusal(p: Plan, venueId: string, mine: Membership[], now: number): string | null;
  activate(m: Membership, p: Plan, paidAt: number): Membership;
  renew(m: Membership, p: Plan, periodEnd: number): Membership;
  cancelRefusal(m: Membership, now: number): string | null;
  cancel(m: Membership, now: number): Membership;
  cancelsNow(m: Membership, now: number): boolean;
  resumeRefusal(m: Membership, now: number): string | null;
  resume(m: Membership, now: number): Membership;
  end(m: Membership): Membership;
  removeRefusal(m: Membership, now: number): string | null;
  memberPriceCents(entryCents: number, pct: number): number;
  priceFor(entryCents: number, venueId: string, plans: Plan[], mine: Membership[], now: number): { cents: number; member: boolean; planId: string | null };
};

const mod = (await import("../src/membership.ts" as string).catch(() => null)) as Mod | null;
const TODO = "TODO(memberships): packages/domain/src/membership.ts not built yet (contract: /tmp/team/memberships-contract.md)";
const mt = (name: string, fn: (m: Mod) => void) => test(name, { skip: mod ? false : TODO }, () => fn(mod as Mod));

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-17T12:00:00Z");
const SHY = "20000000-0000-4000-8000-000000000001";
const OTHER = "20000000-0000-4000-8000-000000000002";
const plan = (over: Partial<Plan> = {}): Plan => ({
  id: "p-monthly",
  venueId: SHY,
  currency: "CAD",
  active: true,
  name: "Monthly",
  priceCents: 2500,
  interval: "month",
  eventDiscountPct: 20,
  ...over,
});
const membership = (over: Partial<Membership> = {}): Membership => ({
  id: "m1",
  planId: "p-monthly",
  venueId: SHY,
  userId: "u1",
  status: "active",
  priceCents: 2500,
  startedAt: NOW - 10 * DAY,
  periodEnd: NOW + 20 * DAY,
  cancelAt: null,
  ...over,
});
const frozen = <T>(x: T): T => JSON.parse(JSON.stringify(x));

mt("plan input: name, price, interval and discount are checked", (m) => {
  const ok = { name: "Monthly", priceCents: 2500, interval: "month", eventDiscountPct: 20 };
  assert.equal(m.planRefusal(ok), null);
  assert.equal(m.planRefusal({ ...ok, priceCents: 0 }), null, "a free plan is allowed");
  assert.equal(m.planRefusal({ ...ok, eventDiscountPct: 0 }), null);
  assert.equal(m.planRefusal({ ...ok, eventDiscountPct: 100 }), null);
  assert.equal(m.planRefusal({ ...ok, interval: "year" }), null);
  assert.equal(m.planRefusal({ ...ok, name: "   " }), "noName");
  assert.equal(m.planRefusal({ ...ok, name: "x".repeat(m.MAX_PLAN_NAME + 1) }), "nameTooLong");
  assert.equal(m.planRefusal({ ...ok, name: "x".repeat(m.MAX_PLAN_NAME) }), null);
  for (const p of [-1, 25.5, Number.NaN, m.MAX_PRICE_CENTS + 1, "2500" as unknown as number]) {
    assert.equal(m.planRefusal({ ...ok, priceCents: p }), "badPrice", String(p));
  }
  assert.equal(m.planRefusal({ ...ok, interval: "week" }), "badInterval");
  for (const d of [-1, 101, 12.5, Number.NaN]) assert.equal(m.planRefusal({ ...ok, eventDiscountPct: d }), "badDiscount", String(d));
  assert.deepEqual([...m.INTERVALS].sort(), ["month", "year"]);
  for (const k of ["noName", "nameTooLong", "badPrice", "badInterval", "badDiscount"]) assert.equal(typeof m.PLAN_REFUSALS[k], "string", k);
});

mt("addInterval: calendar months in UTC, clamped to the month's end", (m) => {
  const d = (s: string) => Date.parse(s);
  assert.equal(m.addInterval(d("2026-01-15T10:00:00Z"), "month"), d("2026-02-15T10:00:00Z"));
  assert.equal(m.addInterval(d("2027-01-31T10:00:00Z"), "month"), d("2027-02-28T10:00:00Z"));
  assert.equal(m.addInterval(d("2028-01-31T10:00:00Z"), "month"), d("2028-02-29T10:00:00Z"));
  assert.equal(m.addInterval(d("2026-12-31T23:30:00Z"), "month"), d("2027-01-31T23:30:00Z"));
  assert.equal(m.addInterval(d("2026-12-17T12:00:00Z"), "year"), d("2027-12-17T12:00:00Z"));
  assert.equal(m.addInterval(d("2028-02-29T12:00:00Z"), "year"), d("2029-02-28T12:00:00Z"));
});

mt("isMember: live statuses before period end only", (m) => {
  assert.equal(m.isMember(membership(), NOW), true);
  assert.equal(m.isMember(membership({ status: "cancelling", cancelAt: NOW + 20 * DAY }), NOW), true);
  assert.equal(m.isMember(membership({ status: "past_due" }), NOW), true);
  assert.equal(m.isMember(membership({ status: "pending", periodEnd: null, startedAt: null }), NOW), false);
  assert.equal(m.isMember(membership({ status: "cancelled" }), NOW), false);
  assert.equal(m.isMember(membership({ periodEnd: NOW }), NOW), false, "ends exactly at periodEnd");
  assert.equal(m.isMember(membership({ periodEnd: NOW - 1 }), NOW), false);
});

mt("join: one membership per venue at a time, only active plans of that venue", (m) => {
  assert.equal(m.joinRefusal(plan(), SHY, [], NOW), null);
  assert.equal(m.joinRefusal(plan({ active: false }), SHY, [], NOW), "planInactive");
  assert.equal(m.joinRefusal(plan(), OTHER, [], NOW), "wrongVenue");
  assert.equal(m.joinRefusal(plan(), SHY, [membership()], NOW), "alreadyMember");
  assert.equal(m.joinRefusal(plan(), SHY, [membership({ status: "cancelling" })], NOW), "alreadyMember");
  assert.equal(m.joinRefusal(plan(), SHY, [membership({ status: "pending", periodEnd: null })], NOW), "alreadyMember");
  assert.equal(m.joinRefusal(plan(), SHY, [membership({ venueId: OTHER })], NOW), null, "a membership elsewhere doesn't count");
  assert.equal(m.joinRefusal(plan(), SHY, [membership({ status: "cancelled" })], NOW), null, "rejoin after cancelling");
  assert.equal(m.joinRefusal(plan(), SHY, [membership({ periodEnd: NOW - DAY })], NOW), null, "rejoin after the period ran out");
});

mt("activate and renew: periods extend, renew is idempotent, a cancelling member stays cancelling", (m) => {
  const pending = membership({ status: "pending", startedAt: null, periodEnd: null });
  const before = frozen(pending);
  const a = m.activate(pending, plan(), NOW);
  assert.deepEqual(pending, before, "input not mutated");
  assert.equal(a.status, "active");
  assert.equal(a.startedAt, NOW);
  assert.equal(a.periodEnd, m.addInterval(NOW, "month"));
  assert.equal(a.cancelAt, null);
  const end2 = m.addInterval(a.periodEnd!, "month");
  const r = m.renew(a, plan(), end2);
  assert.equal(r.periodEnd, end2);
  assert.equal(r.status, "active");
  assert.deepEqual(m.renew(r, plan(), end2), r, "same period twice changes nothing");
  assert.equal(m.renew(r, plan(), a.periodEnd!).periodEnd, end2, "an older invoice never shortens the period");
  assert.equal(m.renew(membership({ status: "past_due" }), plan(), end2).status, "active", "a paid invoice clears past_due");
  const c = m.renew(membership({ status: "cancelling", cancelAt: NOW + 20 * DAY }), plan(), end2);
  assert.equal(c.status, "cancelling");
});

mt("cancel: at period end, refusals, input untouched", (m) => {
  const live = membership();
  const before = frozen(live);
  const c = m.cancel(live, NOW);
  assert.deepEqual(live, before);
  assert.equal(c.status, "cancelling");
  assert.equal(c.cancelAt, live.periodEnd);
  assert.equal(m.isMember(c, NOW), true, "still a member until the period ends");
  assert.equal(m.cancelRefusal(c, NOW), "alreadyCancelling");
  assert.equal(m.cancelRefusal(membership({ status: "pending", periodEnd: null }), NOW), "notActive");
  assert.equal(m.cancelRefusal(membership({ status: "cancelled" }), NOW), "notActive");
  assert.equal(m.cancelRefusal(membership({ periodEnd: NOW - 1 }), NOW), "notActive");
  assert.equal(m.cancelRefusal(membership({ status: "past_due" }), NOW), null, "past_due can be cancelled");
  assert.throws(() => m.cancel(c, NOW));
  for (const k of ["notActive", "alreadyCancelling"]) assert.equal(typeof m.CANCEL_REFUSALS[k], "string");
});

mt("cancel a failed renewal: at period end while it runs, at once after it ran out", (m) => {
  const running = membership({ status: "past_due" });
  assert.equal(m.cancelsNow(running, NOW), false);
  assert.equal(m.cancel(running, NOW).status, "cancelling");
  const lapsed = membership({ status: "past_due", periodEnd: NOW - 1 });
  assert.equal(m.cancelRefusal(lapsed, NOW), null, "Stripe still retries, so it can be cancelled");
  assert.equal(m.cancelsNow(lapsed, NOW), true);
  const c = m.cancel(lapsed, NOW);
  assert.equal(c.status, "cancelled");
  assert.equal(c.cancelAt, NOW);
  assert.equal(m.cancelsNow(membership({ periodEnd: NOW - 1 }), NOW), false, "only a failed renewal");
});

mt("resume: only a cancelling membership whose period is still running", (m) => {
  const c = m.cancel(membership(), NOW);
  const r = m.resume(c, NOW + DAY);
  assert.equal(r.status, "active");
  assert.equal(r.cancelAt, null);
  assert.equal(r.periodEnd, c.periodEnd);
  assert.equal(m.resumeRefusal(membership(), NOW), "notCancelling");
  assert.equal(m.resumeRefusal(c, c.periodEnd!), "periodOver");
  assert.throws(() => m.resume(membership(), NOW));
});

mt("end and remove: a live membership must be cancelled before it can be removed", (m) => {
  const e = m.end(membership());
  assert.equal(e.status, "cancelled");
  assert.equal(e.periodEnd, membership().periodEnd, "period kept for history");
  assert.equal(m.removeRefusal(membership(), NOW), "cancelFirst");
  assert.equal(m.removeRefusal(m.cancel(membership(), NOW), NOW), "cancelFirst", "still live until the period ends");
  assert.equal(m.removeRefusal(e, NOW), null);
  assert.equal(m.removeRefusal(membership({ status: "pending", periodEnd: null }), NOW), null);
  assert.equal(m.removeRefusal(membership({ periodEnd: NOW - 1 }), NOW), null);
  assert.equal(typeof m.REMOVE_REFUSALS.cancelFirst, "string");
});

mt("member price: discount rounds to the cent, never negative or above the entry", (m) => {
  assert.equal(m.memberPriceCents(3000, 20), 2400);
  assert.equal(m.memberPriceCents(3000, 0), 3000);
  assert.equal(m.memberPriceCents(3000, 100), 0);
  assert.equal(m.memberPriceCents(999, 33), 669);
  assert.equal(m.memberPriceCents(0, 50), 0);
});

mt("priceFor: best live membership at that venue, full price otherwise", (m) => {
  const monthly = plan();
  const vip = plan({ id: "p-vip", priceCents: 9000, eventDiscountPct: 50 });
  const elsewhere = plan({ id: "p-other", venueId: OTHER, eventDiscountPct: 90 });
  const plans = [monthly, vip, elsewhere];
  assert.deepEqual(m.priceFor(3000, SHY, plans, [], NOW), { cents: 3000, member: false, planId: null });
  assert.deepEqual(m.priceFor(3000, SHY, plans, [membership()], NOW), { cents: 2400, member: true, planId: "p-monthly" });
  const both = [membership(), membership({ id: "m2", planId: "p-vip" })];
  assert.deepEqual(m.priceFor(3000, SHY, plans, both, NOW), { cents: 1500, member: true, planId: "p-vip" });
  const other = [membership({ planId: "p-other", venueId: OTHER })];
  assert.deepEqual(m.priceFor(3000, SHY, plans, other, NOW), { cents: 3000, member: false, planId: null }, "other venue's plan");
  assert.equal(m.priceFor(3000, SHY, plans, [membership({ status: "pending" })], NOW).member, false);
  assert.equal(m.priceFor(3000, SHY, plans, [membership({ periodEnd: NOW - 1 })], NOW).member, false);
  assert.equal(m.priceFor(3000, SHY, plans, [membership({ status: "cancelling" })], NOW).cents, 2400, "cancelling keeps the price");
  // The discount follows the plan as it is now (ASSUMED small).
  assert.equal(m.priceFor(3000, SHY, [plan({ eventDiscountPct: 10 })], [membership()], NOW).cents, 2700);
});
