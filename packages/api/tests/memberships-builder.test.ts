// Builder's checks beyond the tester's contract (memberships-routes.test.ts):
// paths the screens use that the contract doesn't cover. Same harness.

import test from "node:test";
import assert from "node:assert/strict";
import { baseSeed, DAY, fakeBilling, harness, ISSUER, JWKS, LIMITS_SECRET, SHY, START, U_ANN, U_OWNER, U_STAFF, WEBHOOK_SECRET, type MembershipsDeps } from "./memberships-shared.ts";
import { handleMemberships } from "../src/server/index.ts";
import { membershipsTestStore } from "../src/testing.ts";
import { BillingFailed } from "../src/server/billing.ts";

async function setup(over: Partial<MembershipsDeps> = {}) {
  const clock = { now: START };
  const deps: MembershipsDeps = {
    store: await membershipsTestStore(baseSeed()),
    billing: fakeBilling(),
    webhookSecret: WEBHOOK_SECRET,
    limits: { secret: LIMITS_SECRET },
    auth: { issuer: ISSUER, jwks: JWKS, secret: null },
    now: () => clock.now,
    report: (r) => assert.fail(`server error reported: ${JSON.stringify(r)}`),
    ...over,
  };
  return { deps, clock, ...harness(handleMemberships as never, deps, clock) };
}

test("staff see closed plans with ?all=1 and an owner reopens one; players and nobody can't", async () => {
  const s = await setup();
  const made = await s.call("POST", `/venues/${SHY}/plans`, { as: U_OWNER, body: { name: "Old", priceCents: 1000, interval: "month", eventDiscountPct: 0 } });
  const id = made.body.data.plan.id as string;
  assert.equal((await s.call("DELETE", `/venues/${SHY}/plans/${id}`, { as: U_OWNER })).status, 200);
  assert.equal((await s.call("GET", `/venues/${SHY}/plans`)).body.data.plans.length, 0);
  const all = await s.call("GET", `/venues/${SHY}/plans?all=1`, { as: U_STAFF });
  assert.equal(all.status, 200);
  assert.deepEqual(all.body.data.plans.map((p: { active: boolean }) => p.active), [false]);
  assert.equal((await s.call("GET", `/venues/${SHY}/plans?all=1`, { as: U_ANN })).status, 403);
  assert.equal((await s.call("GET", `/venues/${SHY}/plans?all=1`)).status, 401);
  assert.equal((await s.call("PATCH", `/venues/${SHY}/plans/${id}`, { as: U_STAFF, body: { active: true } })).status, 403);
  const back = await s.call("PATCH", `/venues/${SHY}/plans/${id}`, { as: U_OWNER, body: { active: true } });
  assert.equal(back.status, 200);
  assert.equal(back.body.data.plan.active, true);
  assert.equal((await s.call("GET", `/venues/${SHY}/plans`)).body.data.plans.length, 1);
  assert.equal((await s.call("PATCH", `/venues/${SHY}/plans/${id}`, { as: U_OWNER, body: { active: "yes" } })).status, 400);
  assert.equal((await s.call("PATCH", `/venues/${SHY}/plans/${id}`, { as: U_OWNER, body: {} })).status, 400);
});

test("a paid Checkout for a membership that was replaced or removed cancels that subscription at once", async () => {
  const s = await setup();
  const made = await s.call("POST", `/venues/${SHY}/plans`, { as: U_OWNER, body: { name: "Monthly", priceCents: 2500, interval: "month", eventDiscountPct: 10 } });
  const plan = made.body.data.plan.id as string;
  const first = await s.call("POST", `/venues/${SHY}/plans/${plan}/join`, { as: U_ANN });
  const gone = first.body.data.membership.id as string;
  assert.equal((await s.call("DELETE", `/me/${gone}`, { as: U_ANN })).status, 200);
  const w = await s.webhook("checkout.session.completed", { id: "cs_old", mode: "subscription", subscription: "sub_orphan", metadata: { membershipId: gone } });
  assert.equal(w.status, 200);
  assert.ok(s.deps.billing!.calls.some((c) => c.fn === "cancelNow" && c.args === "sub_orphan"));
  assert.equal((await s.call("GET", "/me", { as: U_ANN })).body.data.memberships.length, 0);
});

test("a Stripe failure while joining leaves nothing behind and answers unavailable", async () => {
  const billing = fakeBilling();
  billing.createCheckout = async () => {
    throw Object.assign(new Error("down"), { name: "BillingFailed", status: 500, stripeCode: "api_error" });
  };
  const s = await setup({ billing, report: () => {} });
  const made = await s.call("POST", `/venues/${SHY}/plans`, { as: U_OWNER, body: { name: "Monthly", priceCents: 2500, interval: "month", eventDiscountPct: 10 } });
  const r = await s.call("POST", `/venues/${SHY}/plans/${made.body.data.plan.id}/join`, { as: U_ANN });
  assert.ok(r.status === 503 || r.status === 500, String(r.status));
  assert.equal((await s.call("GET", "/me", { as: U_ANN })).body.data.memberships.length, 0);
});

test("joining again or removing an unpaid membership closes its Checkout page when billing can", async () => {
  const billing = fakeBilling() as ReturnType<typeof fakeBilling> & { expireCheckout?: (id: string) => Promise<void> };
  billing.expireCheckout = async (id) => {
    billing.calls.push({ fn: "expireCheckout", args: id });
  };
  const s = await setup({ billing });
  const made = await s.call("POST", `/venues/${SHY}/plans`, { as: U_OWNER, body: { name: "Monthly", priceCents: 2500, interval: "month", eventDiscountPct: 10 } });
  const plan = made.body.data.plan.id as string;
  await s.call("POST", `/venues/${SHY}/plans/${plan}/join`, { as: U_ANN });
  const again = await s.call("POST", `/venues/${SHY}/plans/${plan}/join`, { as: U_ANN });
  assert.deepEqual(billing.calls.filter((c) => c.fn === "expireCheckout").map((c) => c.args), ["cs_test_1"]);
  assert.equal((await s.call("DELETE", `/me/${again.body.data.membership.id}`, { as: U_ANN })).status, 200);
  assert.deepEqual(billing.calls.filter((c) => c.fn === "expireCheckout").map((c) => c.args), ["cs_test_1", "cs_test_2"]);
});

/** Ann pays for `plan` through Checkout (subscription sub_test_ann), then a renewal fails and the paid period runs out. */
async function lapsedPastDue(s: Awaited<ReturnType<typeof setup>>) {
  const made = await s.call("POST", `/venues/${SHY}/plans`, { as: U_OWNER, body: { name: "Monthly", priceCents: 2500, interval: "month", eventDiscountPct: 10 } });
  const j = await s.call("POST", `/venues/${SHY}/plans/${made.body.data.plan.id}/join`, { as: U_ANN });
  const id = j.body.data.membership.id as string;
  await s.webhook("checkout.session.completed", { id: "cs_ann", mode: "subscription", subscription: "sub_test_ann", customer: "cus_ann", metadata: { membershipId: id } });
  assert.equal((await s.webhook("invoice.payment_failed", { id: "in_f", subscription: "sub_test_ann" })).status, 200);
  s.clock.now += 40 * DAY;
  return id;
}

const stripeCancels = (s: { deps: MembershipsDeps }) => s.deps.billing!.calls.filter((c) => c.fn === "cancelNow" || c.fn === "cancelAtPeriodEnd");

test("a failed renewal whose period ran out: cancel ends the subscription at Stripe now, not a 409", async () => {
  const s = await setup();
  const id = await lapsedPastDue(s);
  const r = await s.call("POST", `/me/${id}/cancel`, { as: U_ANN });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.membership.status, "cancelled");
  assert.deepEqual(stripeCancels(s), [{ fn: "cancelNow", args: "sub_test_ann" }]);
  // Stripe's own end event afterwards changes nothing, and the ended membership can be removed with no second Stripe call.
  assert.equal((await s.webhook("customer.subscription.deleted", { id: "sub_test_ann" })).status, 200);
  assert.equal((await s.call("DELETE", `/me/${id}`, { as: U_ANN })).status, 200);
  assert.equal(stripeCancels(s).length, 1);
});

test("removing a membership whose subscription may still bill cancels it at Stripe first; a Stripe failure removes nothing", async () => {
  const billing = fakeBilling();
  let down = true;
  const cancelNow = billing.cancelNow;
  billing.cancelNow = async (sub) => {
    if (down) throw new BillingFailed(500, "api_error");
    await cancelNow(sub);
  };
  const s = await setup({ billing, report: () => {} });
  const id = await lapsedPastDue(s);
  const failed = await s.call("DELETE", `/me/${id}`, { as: U_ANN });
  assert.equal(failed.status, 503, JSON.stringify(failed.body));
  assert.equal((await s.call("GET", "/me", { as: U_ANN })).body.data.memberships.length, 1, "kept while Stripe may still bill");
  down = false;
  assert.equal((await s.call("DELETE", `/me/${id}`, { as: U_ANN })).status, 200);
  assert.deepEqual(stripeCancels(s), [{ fn: "cancelNow", args: "sub_test_ann" }]);
  assert.equal((await s.call("GET", "/me", { as: U_ANN })).body.data.memberships.length, 0);
});

test("removing a membership Stripe already deleted (404 resource_missing) still removes it", async () => {
  const billing = fakeBilling();
  billing.cancelNow = async () => {
    throw new BillingFailed(404, "resource_missing");
  };
  const s = await setup({ billing });
  const id = await lapsedPastDue(s);
  assert.equal((await s.call("DELETE", `/me/${id}`, { as: U_ANN })).status, 200);
  assert.equal((await s.call("GET", "/me", { as: U_ANN })).body.data.memberships.length, 0);
});
