// Acceptance tests for the membership routes under /api/v1/memberships (Team
// C, written before the code), on the PGlite test store over the real
// migrations. Contract: /tmp/team/memberships-contract.md, copied into
// docs/specs/memberships-journeys.md. The handler and the test store are looked
// up at run time, so every test here SKIPS (TODO) until handleMemberships
// (src/server/index.ts) and membershipsTestStore (src/testing.ts) exist.
// Stripe is never called: billing is a fake (memberships-shared.ts).

import test from "node:test";
import assert from "node:assert/strict";
import {
  baseSeed,
  DAY,
  fakeBilling,
  fullJourney,
  harness,
  ISSUER,
  JWKS,
  LIMITS_SECRET,
  NO_SUCH_VENUE,
  OTHER,
  SHY,
  START,
  stripeHeader,
  U_ANN,
  U_BOB,
  U_MANAGER,
  U_OTHER_OWNER,
  U_OWNER,
  U_STAFF,
  WEBHOOK_SECRET,
  type Handler,
  type MembershipsDeps,
  type MembershipsSeed,
} from "./memberships-shared.ts";

type ServerModule = {
  handleMemberships?: Handler;
  verifyStripeSignature?: (payload: string, header: string, secret: string, nowMs: number, toleranceSec?: number) => boolean;
  billingFromEnv?: (env: Record<string, string | undefined>) => unknown;
};
type TestingModule = { membershipsTestStore?: (seed: MembershipsSeed) => Promise<unknown> };

const server = (await import("../src/server/index.ts" as string).catch(() => ({}))) as ServerModule;
const testing = (await import("../src/testing.ts" as string).catch(() => ({}))) as TestingModule;
const ready = typeof server.handleMemberships === "function" && typeof testing.membershipsTestStore === "function";
const TODO = "TODO(memberships): handleMemberships and membershipsTestStore not built yet (contract: /tmp/team/memberships-contract.md)";
const rt = (name: string, fn: () => Promise<void>) => test(name, { skip: ready ? false : TODO }, fn);
const sigReady = typeof server.verifyStripeSignature === "function";
const envReady = typeof server.billingFromEnv === "function";

async function setup(over: Partial<MembershipsDeps> = {}) {
  const clock = { now: START };
  const logs: Record<string, unknown>[] = [];
  const reports: unknown[] = [];
  const deps: MembershipsDeps = {
    store: await testing.membershipsTestStore!(baseSeed()),
    billing: fakeBilling(),
    webhookSecret: WEBHOOK_SECRET,
    limits: { secret: LIMITS_SECRET },
    auth: { issuer: ISSUER, jwks: JWKS, secret: null },
    now: () => clock.now,
    log: (l) => logs.push(l),
    report: (r) => reports.push(r),
    ...over,
  };
  return { deps, clock, logs, reports, ...harness(server.handleMemberships!, deps, clock) };
}

async function plan(call: ReturnType<typeof harness>["call"], over: Record<string, unknown> = {}, venue = SHY, as = U_OWNER) {
  const r = await call("POST", `/venues/${venue}/plans`, { as, body: { name: "Monthly", priceCents: 2500, interval: "month", eventDiscountPct: 20, ...over } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data.plan as { id: string; name: string; priceCents: number; active: boolean };
}

/** Ann joins `planId` and the checkout completes. Returns the membership id. */
async function member(s: Awaited<ReturnType<typeof setup>>, planId: string, user = U_ANN, sub = "sub_test_ann", venue = SHY) {
  const j = await s.call("POST", `/venues/${venue}/plans/${planId}/join`, { as: user });
  assert.equal(j.status, 201, JSON.stringify(j.body));
  const id = j.body.data.membership.id as string;
  const w = await s.webhook("checkout.session.completed", { id: `cs_${sub}`, mode: "subscription", subscription: sub, customer: `cus_${sub}`, metadata: { membershipId: id } });
  assert.equal(w.status, 200, JSON.stringify(w.body));
  return id;
}

rt("the whole journey: plans, join, pay, renew, member price, cancel, resume, end, remove", async () => {
  const s = await setup();
  await fullJourney(server.handleMemberships!, s.deps, s.clock);
});

rt("plans: only owner and manager can make, edit or archive; staff and players get 403, no token 401", async () => {
  const s = await setup();
  const body = { name: "Monthly", priceCents: 2500, interval: "month", eventDiscountPct: 20 };
  assert.equal((await s.call("POST", `/venues/${SHY}/plans`, { body })).status, 401);
  assert.equal((await s.call("POST", `/venues/${SHY}/plans`, { as: U_STAFF, body })).status, 403);
  assert.equal((await s.call("POST", `/venues/${SHY}/plans`, { as: U_ANN, body })).status, 403);
  assert.equal((await s.call("POST", `/venues/${SHY}/plans`, { as: U_OTHER_OWNER, body })).status, 403, "another venue's owner");
  const p = await plan(s.call);
  assert.equal((await s.call("PATCH", `/venues/${SHY}/plans/${p.id}`, { as: U_STAFF, body: { name: "x" } })).status, 403);
  assert.equal((await s.call("DELETE", `/venues/${SHY}/plans/${p.id}`, { as: U_ANN })).status, 403);
  assert.equal((await s.call("DELETE", `/venues/${OTHER}/plans/${p.id}`, { as: U_OTHER_OWNER })).status, 404, "a plan from another venue");
  assert.equal((await s.call("POST", `/venues/${NO_SUCH_VENUE}/plans`, { as: U_OWNER, body })).status, 403);
});

rt("plans: bad input is a 400 and nothing is saved", async () => {
  const s = await setup();
  for (const bad of [
    { name: "", priceCents: 2500, interval: "month", eventDiscountPct: 20 },
    { name: "Monthly", priceCents: -5, interval: "month", eventDiscountPct: 20 },
    { name: "Monthly", priceCents: 25.5, interval: "month", eventDiscountPct: 20 },
    { name: "Monthly", priceCents: 2500, interval: "week", eventDiscountPct: 20 },
    { name: "Monthly", priceCents: 2500, interval: "month", eventDiscountPct: 120 },
    { name: "Monthly", priceCents: "2500", interval: "month", eventDiscountPct: 20 },
  ]) {
    const r = await s.call("POST", `/venues/${SHY}/plans`, { as: U_OWNER, body: bad });
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.equal(r.body.error?.code, "invalid");
  }
  assert.equal((await s.call("POST", `/venues/${SHY}/plans`, { as: U_OWNER, raw: "{not json" })).status, 400);
  const listed = await s.call("GET", `/venues/${SHY}/plans`);
  assert.equal(listed.body.data.plans.length, 0);
  const p = await plan(s.call);
  assert.equal((await s.call("PATCH", `/venues/${SHY}/plans/${p.id}`, { as: U_OWNER, body: { interval: "year" } })).status, 400, "interval can't change");
  assert.equal((await s.call("PATCH", `/venues/${SHY}/plans/${p.id}`, { as: U_OWNER, body: { eventDiscountPct: -1 } })).status, 400);
});

rt("public plan list: active plans of that venue only, cheapest first; unknown venue 404", async () => {
  const s = await setup();
  await plan(s.call, { name: "Yearly", priceCents: 25000, interval: "year" });
  const monthly = await plan(s.call, { name: "Monthly" });
  await plan(s.call, { name: "Elsewhere" }, OTHER, U_OTHER_OWNER);
  const gone = await plan(s.call, { name: "Old" });
  assert.equal((await s.call("DELETE", `/venues/${SHY}/plans/${gone.id}`, { as: U_OWNER })).status, 200);
  const r = await s.call("GET", `/venues/${SHY}/plans`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.data.plans.map((p: { name: string }) => p.name), ["Monthly", "Yearly"]);
  assert.equal(r.body.data.plans[0].id, monthly.id);
  assert.equal((await s.call("GET", `/venues/${NO_SUCH_VENUE}/plans`)).status, 404);
  assert.equal((await s.call("GET", `/venues/not-a-uuid/plans`)).status, 404);
});

rt("join: no token 401; archived plan, second join, wrong venue are 409; no billing is 503 with nothing saved", async () => {
  const s = await setup();
  const p = await plan(s.call);
  assert.equal((await s.call("POST", `/venues/${SHY}/plans/${p.id}/join`)).status, 401);
  assert.equal((await s.call("POST", `/venues/${OTHER}/plans/${p.id}/join`, { as: U_ANN })).status, 409, "plan of another venue");
  await member(s, p.id);
  assert.equal((await s.call("POST", `/venues/${SHY}/plans/${p.id}/join`, { as: U_ANN })).status, 409, "already a member");
  const old = await plan(s.call, { name: "Old" });
  await s.call("DELETE", `/venues/${SHY}/plans/${old.id}`, { as: U_OWNER });
  assert.equal((await s.call("POST", `/venues/${SHY}/plans/${old.id}/join`, { as: U_BOB })).status, 409, "archived plan");

  const off = await setup({ billing: null });
  const q = await plan(off.call);
  const r = await off.call("POST", `/venues/${SHY}/plans/${q.id}/join`, { as: U_BOB });
  assert.equal(r.status, 503);
  assert.equal((await off.call("GET", "/me", { as: U_BOB })).body.data.memberships.length, 0);
});

rt("join twice before paying: the pending one is replaced, not duplicated", async () => {
  const s = await setup();
  const p = await plan(s.call);
  const a = await s.call("POST", `/venues/${SHY}/plans/${p.id}/join`, { as: U_BOB });
  assert.equal(a.status, 201);
  const b = await s.call("POST", `/venues/${SHY}/plans/${p.id}/join`, { as: U_BOB });
  assert.equal(b.status, 201, JSON.stringify(b.body));
  const mine = await s.call("GET", "/me", { as: U_BOB });
  assert.equal(mine.body.data.memberships.length, 1);
  assert.equal(mine.body.data.memberships[0].status, "pending");
});

rt("a plan price edit applies to new joins only", async () => {
  const s = await setup();
  const p = await plan(s.call);
  await member(s, p.id);
  const e = await s.call("PATCH", `/venues/${SHY}/plans/${p.id}`, { as: U_OWNER, body: { priceCents: 3500 } });
  assert.equal(e.status, 200);
  assert.equal(e.body.data.plan.priceCents, 3500);
  const mine = await s.call("GET", "/me", { as: U_ANN });
  assert.equal(mine.body.data.memberships[0].priceCents, 2500);
  await s.call("POST", `/venues/${SHY}/plans/${p.id}/join`, { as: U_BOB });
  const last = s.deps.billing!.calls.filter((c) => c.fn === "createCheckout").at(-1)!.args as { priceCents: number };
  assert.equal(last.priceCents, 3500);
});

rt("archiving a plan keeps live members to the end of their period", async () => {
  const s = await setup();
  const p = await plan(s.call);
  await member(s, p.id);
  assert.equal((await s.call("DELETE", `/venues/${SHY}/plans/${p.id}`, { as: U_OWNER })).status, 200);
  const mine = await s.call("GET", "/me", { as: U_ANN });
  assert.equal(mine.body.data.memberships[0].status, "active");
  assert.equal((await s.call("GET", `/venues/${SHY}/price?entry=3000`, { as: U_ANN })).body.data.member, true);
});

rt("my memberships: only my own; someone else's id is a 404 for cancel, resume and remove", async () => {
  const s = await setup();
  const p = await plan(s.call);
  const id = await member(s, p.id);
  assert.equal((await s.call("GET", "/me")).status, 401);
  assert.equal((await s.call("GET", "/me", { as: U_BOB })).body.data.memberships.length, 0);
  assert.equal((await s.call("POST", `/me/${id}/cancel`, { as: U_BOB })).status, 404);
  assert.equal((await s.call("POST", `/me/${id}/resume`, { as: U_BOB })).status, 404);
  assert.equal((await s.call("DELETE", `/me/${id}`, { as: U_BOB })).status, 404);
  assert.equal((await s.call("POST", `/me/not-a-uuid/cancel`, { as: U_ANN })).status, 404);
});

rt("cancel and remove refusals: cancel twice 409, resume an active one 409, remove a live one 409", async () => {
  const s = await setup();
  const p = await plan(s.call);
  const id = await member(s, p.id);
  assert.equal((await s.call("DELETE", `/me/${id}`, { as: U_ANN })).status, 409, "cancel first");
  assert.equal((await s.call("POST", `/me/${id}/resume`, { as: U_ANN })).status, 409);
  assert.equal((await s.call("POST", `/me/${id}/cancel`, { as: U_ANN })).status, 200);
  assert.equal((await s.call("POST", `/me/${id}/cancel`, { as: U_ANN })).status, 409);
  assert.equal((await s.call("DELETE", `/me/${id}`, { as: U_ANN })).status, 409, "still live until the period ends");
  // Period runs out: resume is refused and the membership can be removed.
  s.clock.now += 40 * DAY;
  assert.equal((await s.call("POST", `/me/${id}/resume`, { as: U_ANN })).status, 409);
  assert.equal((await s.call("DELETE", `/me/${id}`, { as: U_ANN })).status, 200);
});

rt("a pending membership (never paid) can be removed and no Stripe cancel is sent", async () => {
  const s = await setup();
  const p = await plan(s.call);
  const j = await s.call("POST", `/venues/${SHY}/plans/${p.id}/join`, { as: U_BOB });
  const r = await s.call("DELETE", `/me/${j.body.data.membership.id}`, { as: U_BOB });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(s.deps.billing!.calls.filter((c) => c.fn !== "createCheckout").length, 0);
});

rt("member list: owner, manager and staff of that venue only; no emails or phones; other venues' members hidden", async () => {
  const s = await setup();
  const p = await plan(s.call);
  await member(s, p.id);
  const q = await plan(s.call, {}, OTHER, U_OTHER_OWNER);
  await member(s, q.id, U_BOB, "sub_test_bob", OTHER);
  for (const who of [U_OWNER, U_MANAGER, U_STAFF]) {
    const r = await s.call("GET", `/venues/${SHY}/members`, { as: who });
    assert.equal(r.status, 200, who);
    assert.deepEqual(r.body.data.members.map((x: { userId: string }) => x.userId), [U_ANN]);
    assert.equal(r.body.data.members[0].name, "Ann Lee");
    const text = JSON.stringify(r.body);
    assert.doesNotMatch(text, /email|phone/i);
  }
  assert.equal((await s.call("GET", `/venues/${SHY}/members`, { as: U_ANN })).status, 403);
  assert.equal((await s.call("GET", `/venues/${SHY}/members`, { as: U_OTHER_OWNER })).status, 403);
  assert.equal((await s.call("GET", `/venues/${SHY}/members`)).status, 401);
  assert.equal((await s.call("GET", `/venues/${SHY}/members?status=bogus`, { as: U_OWNER })).status, 400);
});

rt("staff cancel: owner and manager only, that venue's members only", async () => {
  const s = await setup();
  const p = await plan(s.call);
  const id = await member(s, p.id);
  assert.equal((await s.call("POST", `/venues/${SHY}/members/${id}/cancel`, { as: U_STAFF })).status, 403);
  assert.equal((await s.call("POST", `/venues/${OTHER}/members/${id}/cancel`, { as: U_OTHER_OWNER })).status, 404);
  const r = await s.call("POST", `/venues/${SHY}/members/${id}/cancel`, { as: U_OWNER });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.membership.status, "cancelling");
});

rt("member price: full price without a token or membership, bad entry 400", async () => {
  const s = await setup();
  const p = await plan(s.call, { eventDiscountPct: 50 });
  await member(s, p.id);
  assert.deepEqual((await s.call("GET", `/venues/${SHY}/price?entry=3000`)).body.data, { cents: 3000, member: false, planId: null });
  assert.deepEqual((await s.call("GET", `/venues/${SHY}/price?entry=3000`, { as: U_BOB })).body.data, { cents: 3000, member: false, planId: null });
  assert.deepEqual((await s.call("GET", `/venues/${OTHER}/price?entry=3000`, { as: U_ANN })).body.data, { cents: 3000, member: false, planId: null });
  assert.deepEqual((await s.call("GET", `/venues/${SHY}/price?entry=3000`, { as: U_ANN })).body.data, { cents: 1500, member: true, planId: p.id });
  for (const e of ["", "-1", "12.5", "abc", "99999999999"]) assert.equal((await s.call("GET", `/venues/${SHY}/price?entry=${e}`)).status, 400, e);
});

rt("webhook: bad, old or missing signature is 400 and changes nothing", async () => {
  const s = await setup();
  const p = await plan(s.call);
  const j = await s.call("POST", `/venues/${SHY}/plans/${p.id}/join`, { as: U_ANN });
  const obj = { id: "cs_x", mode: "subscription", subscription: "sub_x", customer: "cus_x", metadata: { membershipId: j.body.data.membership.id } };
  assert.equal((await s.webhook("checkout.session.completed", obj, { secret: "whsec_wrong" })).status, 400);
  assert.equal((await s.webhook("checkout.session.completed", obj, { signAt: s.clock.now - 10 * 60 * 1000 })).status, 400, "older than 5 minutes");
  assert.equal((await s.webhook("checkout.session.completed", obj, { header: "" })).status, 400);
  assert.equal((await s.webhook("checkout.session.completed", obj, { header: "t=1,v1=00" })).status, 400);
  assert.equal((await s.call("POST", "/stripe/webhook", { raw: "{}", headers: { "stripe-signature": stripeHeader("{}", s.clock.now) } })).status, 400, "not an event");
  assert.equal((await s.call("GET", "/me", { as: U_ANN })).body.data.memberships[0].status, "pending");
});

rt("webhook: live-mode events are refused; no webhook secret is 503", async () => {
  const s = await setup();
  const p = await plan(s.call);
  const j = await s.call("POST", `/venues/${SHY}/plans/${p.id}/join`, { as: U_ANN });
  const obj = { id: "cs_live", mode: "subscription", subscription: "sub_live", customer: "cus_live", metadata: { membershipId: j.body.data.membership.id } };
  assert.equal((await s.webhook("checkout.session.completed", obj, { livemode: true })).status, 400);
  assert.equal((await s.call("GET", "/me", { as: U_ANN })).body.data.memberships[0].status, "pending");
  const off = await setup({ webhookSecret: null });
  assert.equal((await off.webhook("checkout.session.completed", obj)).status, 503);
});

rt("webhook: the same event twice is applied once; unknown types and subscriptions are ignored with 200", async () => {
  const s = await setup();
  const p = await plan(s.call);
  await member(s, p.id);
  const end1 = (await s.call("GET", "/me", { as: U_ANN })).body.data.memberships[0].periodEnd as number;
  const inv = { id: "in_dup", subscription: "sub_test_ann", lines: { data: [{ period: { start: Math.floor(end1 / 1000), end: Math.floor((end1 + 31 * DAY) / 1000) } }] } };
  assert.equal((await s.webhook("invoice.paid", inv, { id: "evt_dup" })).status, 200);
  assert.equal((await s.webhook("invoice.paid", inv, { id: "evt_dup" })).status, 200);
  const end2 = (await s.call("GET", "/me", { as: U_ANN })).body.data.memberships[0].periodEnd as number;
  assert.equal(end2, Math.floor((end1 + 31 * DAY) / 1000) * 1000);
  assert.equal((await s.webhook("customer.created", { id: "cus_new" })).status, 200);
  assert.equal((await s.webhook("invoice.paid", { ...inv, id: "in_unknown", subscription: "sub_nobody" })).status, 200);
  assert.equal((await s.webhook("checkout.session.completed", { id: "cs_y", mode: "subscription", subscription: "sub_y", metadata: { membershipId: "30000000-0000-4000-8000-0000000000ff" } })).status, 200);
});

rt("webhook: a failed payment marks past_due and keeps member pricing until the period ends", async () => {
  const s = await setup();
  const p = await plan(s.call);
  await member(s, p.id);
  assert.equal((await s.webhook("invoice.payment_failed", { id: "in_f", subscription: "sub_test_ann" })).status, 200);
  const mine = await s.call("GET", "/me", { as: U_ANN });
  assert.equal(mine.body.data.memberships[0].status, "past_due");
  assert.equal((await s.call("GET", `/venues/${SHY}/price?entry=3000`, { as: U_ANN })).body.data.member, true);
  s.clock.now += 40 * DAY;
  assert.equal((await s.call("GET", `/venues/${SHY}/price?entry=3000`, { as: U_ANN })).body.data.member, false);
});

rt("rejoin after the subscription ended", async () => {
  const s = await setup();
  const p = await plan(s.call);
  await member(s, p.id);
  await s.webhook("customer.subscription.deleted", { id: "sub_test_ann" });
  const again = await s.call("POST", `/venues/${SHY}/plans/${p.id}/join`, { as: U_ANN });
  assert.equal(again.status, 201, JSON.stringify(again.body));
});

test("verifyStripeSignature: Stripe's scheme, tolerance, several v1 values", { skip: sigReady ? false : TODO }, () => {
  const v = server.verifyStripeSignature!;
  const payload = '{"id":"evt_1"}';
  const now = START;
  const good = stripeHeader(payload, now);
  assert.equal(v(payload, good, WEBHOOK_SECRET, now), true);
  assert.equal(v(payload + " ", good, WEBHOOK_SECRET, now), false, "payload changed");
  assert.equal(v(payload, good, "whsec_other", now), false);
  assert.equal(v(payload, good, WEBHOOK_SECRET, now + 301_000), false, "too old");
  assert.equal(v(payload, good, WEBHOOK_SECRET, now + 299_000), true);
  assert.equal(v(payload, good, WEBHOOK_SECRET, now + 3_000, 1), false, "custom tolerance");
  const [t, v1] = good.split(",");
  assert.equal(v(payload, `${t},v1=deadbeef,${v1}`, WEBHOOK_SECRET, now), true, "any matching v1");
  assert.equal(v(payload, v1, WEBHOOK_SECRET, now), false, "no t");
  assert.equal(v(payload, t, WEBHOOK_SECRET, now), false, "no v1");
  assert.equal(v(payload, "garbage", WEBHOOK_SECRET, now), false);
});

test("billingFromEnv: test-mode keys only; a live key or no key gives no billing", { skip: envReady ? false : TODO }, () => {
  const f = server.billingFromEnv!;
  assert.equal(f({}), null);
  assert.equal(f({ STRIPE_SECRET_KEY: "" }), null);
  assert.equal(f({ STRIPE_SECRET_KEY: "sk_live_abc123" }), null);
  assert.equal(f({ STRIPE_SECRET_KEY: "rk_live_abc123" }), null);
  assert.equal(f({ STRIPE_SECRET_KEY: "pk_test_abc123" }), null, "a publishable key can't charge");
  assert.notEqual(f({ STRIPE_SECRET_KEY: "sk_test_abc123" }), null);
  assert.notEqual(f({ STRIPE_SECRET_KEY: "rk_test_abc123" }), null);
});

rt("two tabs: an old checkout paid after a re-join stops its subscription and doesn't activate the new one", async () => {
  const s = await setup();
  const p = await plan(s.call);
  const first = await s.call("POST", `/venues/${SHY}/plans/${p.id}/join`, { as: U_BOB });
  const second = await s.call("POST", `/venues/${SHY}/plans/${p.id}/join`, { as: U_BOB });
  assert.equal(second.status, 201);
  const old = { id: "cs_old", mode: "subscription", subscription: "sub_old", customer: "cus_bob", metadata: { membershipId: first.body.data.membership.id } };
  assert.equal((await s.webhook("checkout.session.completed", old)).status, 200);
  assert.ok(s.deps.billing!.calls.some((c) => c.fn === "cancelNow" && c.args === "sub_old"), "the orphan subscription is stopped so Bob isn't billed again");
  const mine = await s.call("GET", "/me", { as: U_BOB });
  assert.equal(mine.body.data.memberships.length, 1);
  assert.equal(mine.body.data.memberships[0].status, "pending");
});

rt("a checkout with no subscription id never activates a membership", async () => {
  const s = await setup();
  const p = await plan(s.call);
  const j = await s.call("POST", `/venues/${SHY}/plans/${p.id}/join`, { as: U_BOB });
  const r = await s.webhook("checkout.session.completed", { id: "cs_pay", mode: "payment", customer: "cus_bob", metadata: { membershipId: j.body.data.membership.id } });
  assert.equal(r.status, 200);
  assert.equal((await s.call("GET", "/me", { as: U_BOB })).body.data.memberships[0].status, "pending");
});

rt("past_due then a paid invoice brings the member back to active", async () => {
  const s = await setup();
  const p = await plan(s.call);
  const id = await member(s, p.id);
  const end1 = (await s.call("GET", "/me", { as: U_ANN })).body.data.memberships[0].periodEnd as number;
  await s.webhook("invoice.payment_failed", { id: "in_f2", subscription: "sub_test_ann" });
  const inv = { id: "in_ok", subscription: "sub_test_ann", lines: { data: [{ period: { start: Math.floor(end1 / 1000), end: Math.floor((end1 + 31 * DAY) / 1000) } }] } };
  assert.equal((await s.webhook("invoice.paid", inv)).status, 200);
  const m = (await s.call("GET", "/me", { as: U_ANN })).body.data.memberships.find((x: { id: string }) => x.id === id);
  assert.equal(m.status, "active");
});

// ---- counter check (audit Dec 27, item 6): the member pass shows what the staff list shows ----

rt("member pass: GET /me names only the caller, as the staff list names them; the pass and the staff row say the same", async () => {
  const { memberPass, staffLine, counterWord } = await import("@runout/domain/member-check");
  const s = await setup();
  const p = await plan(s.call);
  const id = await member(s, p.id);
  const ann = await s.call("GET", "/me", { as: U_ANN });
  assert.equal(ann.status, 200);
  assert.equal(ann.body.data.holder, "Ann Lee");
  const staff = await s.call("GET", `/venues/${SHY}/members`, { as: U_STAFF });
  const row = staff.body.data.members.find((x: { membershipId: string }) => x.membershipId === id);
  assert.equal(row.name, ann.body.data.holder, "the pass's name is the staff list's name");
  const mine = ann.body.data.memberships.find((x: { id: string }) => x.id === id);
  const pass = memberPass(mine, ann.body.data.holder, s.clock.now);
  assert.equal(pass.line, staffLine(row.status, row.periodEnd), "the pass line is the staff row's line");
  assert.equal(pass.headline, counterWord(row, s.clock.now).word);
  assert.equal(pass.member, true);

  // Nobody else's name or ids ride along: not other staff, not other members.
  const text = JSON.stringify(ann.body);
  for (const other of ["Bob Ray", "Olive Owner", "Max Manager", "Sam Staff", "Oscar Other", U_BOB, U_OWNER, U_STAFF]) assert.ok(!text.includes(other), other);
  assert.doesNotMatch(text, /email|phone/i);

  // Bob, with no membership, gets his own name and nothing of Ann's.
  const bob = await s.call("GET", "/me", { as: U_BOB });
  assert.equal(bob.body.data.holder, "Bob Ray");
  assert.equal(bob.body.data.memberships.length, 0);
  assert.ok(!JSON.stringify(bob.body).includes("Ann Lee"));

  // A sign-in with no Runout account yet: no name, nothing else.
  const nobody = await s.call("GET", "/me", { as: "00000000-0000-4000-8000-0000000000e9" });
  assert.equal(nobody.status, 200, JSON.stringify(nobody.body));
  assert.deepEqual(nobody.body.data, { memberships: [], holder: null });
  assert.equal((await s.call("GET", "/me")).status, 401, "signed out: nothing");
});
