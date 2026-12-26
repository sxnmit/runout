// Shared by memberships-routes.test.ts (PGlite) and memberships-postgres.test.ts
// (real Postgres 16). Contract: /tmp/team/memberships-contract.md. Not a test
// file by itself (no .test. in the name).
//
// Tokens are signed with a test key pair the way Supabase signs them (as in
// venue-access.test.ts). Stripe never gets a call: billing is a fake that
// records what it was asked, and webhooks are signed here with a test secret
// using Stripe's own scheme.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";

export type Interval = "month" | "year";
export type MembershipsSeed = {
  users: { id: string; name: string }[];
  venues: { id: string; name: string; currency?: string; staff: { userId: string; role: "owner" | "manager" | "staff" }[] }[];
};
export type BillingCall = { fn: string; args: unknown };
export type FakeBilling = {
  calls: BillingCall[];
  createCheckout(i: Record<string, unknown>): Promise<{ url: string; sessionId: string }>;
  cancelAtPeriodEnd(sub: string): Promise<void>;
  resume(sub: string): Promise<void>;
  cancelNow(sub: string): Promise<void>;
};
export type MembershipsDeps = {
  store: unknown;
  billing: FakeBilling | null;
  webhookSecret: string | null;
  limits: { secret: string } | null;
  auth: { issuer: string; jwks: unknown; secret: string | null } | null;
  now?: () => number;
  log?: (l: Record<string, unknown>) => void;
  report?: (r: unknown) => void;
};
export type Handler = (request: Request, deps: MembershipsDeps) => Promise<Response>;

export const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
export const WEBHOOK_SECRET = "whsec_test_only_secret_for_memberships";
export const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
export const DAY = 24 * 60 * 60 * 1000;
export const START = Date.parse("2026-12-17T20:00:30Z");

export const U_ANN = "00000000-0000-4000-8000-00000000000a";
export const U_BOB = "00000000-0000-4000-8000-00000000000b";
export const U_OWNER = "00000000-0000-4000-8000-0000000000d1";
export const U_MANAGER = "00000000-0000-4000-8000-0000000000d2";
export const U_STAFF = "00000000-0000-4000-8000-0000000000d3";
export const U_OTHER_OWNER = "00000000-0000-4000-8000-0000000000d4";
export const SHY = "20000000-0000-4000-8000-000000000001";
export const OTHER = "20000000-0000-4000-8000-000000000002";
export const NO_SUCH_VENUE = "20000000-0000-4000-8000-0000000000ff";

export function baseSeed(): MembershipsSeed {
  return {
    users: [
      { id: U_ANN, name: "Ann Lee" },
      { id: U_BOB, name: "Bob Ray" },
      { id: U_OWNER, name: "Olive Owner" },
      { id: U_MANAGER, name: "Max Manager" },
      { id: U_STAFF, name: "Sam Staff" },
      { id: U_OTHER_OWNER, name: "Oscar Other" },
    ],
    venues: [
      {
        id: SHY,
        name: "Shy Lounge",
        currency: "CAD",
        staff: [
          { userId: U_OWNER, role: "owner" },
          { userId: U_MANAGER, role: "manager" },
          { userId: U_STAFF, role: "staff" },
        ],
      },
      { id: OTHER, name: "Other Hall", currency: "CAD", staff: [{ userId: U_OTHER_OWNER, role: "owner" }] },
    ],
  };
}

const keys = await (async () => {
  const ours = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(ours.publicKey)), kid: "ours", alg: "ES256", use: "sig" };
  return { ours: ours.privateKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
})();

export const JWKS = keys.jwks;

export async function token(user: string, at: number): Promise<string> {
  const iat = Math.floor(at / 1000);
  return new SignJWT({ role: "authenticated", aud: "authenticated", iss: ISSUER, sub: user, iat, exp: iat + 3600 })
    .setProtectedHeader({ alg: "ES256", kid: "ours", typ: "JWT" })
    .sign(keys.ours);
}

export function fakeBilling(): FakeBilling {
  const calls: BillingCall[] = [];
  let n = 0;
  return {
    calls,
    async createCheckout(i) {
      calls.push({ fn: "createCheckout", args: i });
      const id = `cs_test_${++n}`;
      return { url: `https://checkout.stripe.com/c/pay/${id}`, sessionId: id };
    },
    async cancelAtPeriodEnd(sub) {
      calls.push({ fn: "cancelAtPeriodEnd", args: sub });
    },
    async resume(sub) {
      calls.push({ fn: "resume", args: sub });
    },
    async cancelNow(sub) {
      calls.push({ fn: "cancelNow", args: sub });
    },
  };
}

/** Stripe's signature header for `payload`, signed at `atMs`. */
export function stripeHeader(payload: string, atMs: number, secret = WEBHOOK_SECRET): string {
  const t = Math.floor(atMs / 1000);
  const v1 = createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex");
  return `t=${t},v1=${v1}`;
}

// Replies are read loosely: the shapes are what the tests check.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Sent = { status: number; body: { data?: any; error?: { code: string; message: string; fields?: { path: string }[] } } };

export function harness(handler: Handler, deps: MembershipsDeps, clock: { now: number }) {
  const base = "https://runout.test/api/v1/memberships";
  async function call(method: string, path: string, opts: { as?: string; body?: unknown; headers?: Record<string, string>; raw?: string } = {}): Promise<Sent> {
    const headers: Record<string, string> = { "x-real-ip": "203.0.113.7", ...(opts.headers ?? {}) };
    if (opts.as) headers.authorization = `Bearer ${await token(opts.as, clock.now)}`;
    let body: string | undefined;
    if (opts.raw !== undefined) body = opts.raw;
    else if (opts.body !== undefined) body = JSON.stringify(opts.body);
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await handler(new Request(base + path, { method, headers, body }), deps);
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : {} };
  }
  let evt = 0;
  async function webhook(type: string, object: Record<string, unknown>, opts: { id?: string; livemode?: boolean; signAt?: number; secret?: string; header?: string } = {}): Promise<Sent> {
    const event = { id: opts.id ?? `evt_test_${++evt}`, object: "event", type, livemode: opts.livemode ?? false, created: Math.floor(clock.now / 1000), data: { object } };
    const raw = JSON.stringify(event);
    const header = opts.header ?? stripeHeader(raw, opts.signAt ?? clock.now, opts.secret);
    return call("POST", "/stripe/webhook", { raw, headers: { "stripe-signature": header } });
  }
  return { call, webhook };
}

export const sec = (ms: number) => Math.floor(ms / 1000);

/**
 * The whole money journey once, every store call touched: owner makes, edits
 * and archives plans; Ann joins, pays (webhook), renews, sees her price,
 * cancels, resumes, cancels, ends, removes; staff list members. Used on both
 * stores; on real Postgres this is the uncast-parameter check.
 */
export async function fullJourney(handler: Handler, deps: MembershipsDeps, clock: { now: number }) {
  const { call, webhook } = harness(handler, deps, clock);
  const billing = deps.billing!;

  const made = await call("POST", `/venues/${SHY}/plans`, { as: U_OWNER, body: { name: "Monthly", priceCents: 2500, interval: "month", eventDiscountPct: 20 } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const plan = made.body.data.plan;
  assert.equal(plan.currency, "CAD");
  assert.equal(plan.active, true);
  const yearly = await call("POST", `/venues/${SHY}/plans`, { as: U_MANAGER, body: { name: "Yearly", priceCents: 25000, interval: "year", eventDiscountPct: 30 } });
  assert.equal(yearly.status, 201, JSON.stringify(yearly.body));
  const edited = await call("PATCH", `/venues/${SHY}/plans/${plan.id}`, { as: U_OWNER, body: { name: "Monthly regular" } });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(edited.body.data.plan.name, "Monthly regular");

  const listed = await call("GET", `/venues/${SHY}/plans`);
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.body.data.plans.map((p: { name: string }) => p.name), ["Monthly regular", "Yearly"]);

  const joined = await call("POST", `/venues/${SHY}/plans/${plan.id}/join`, { as: U_ANN });
  assert.equal(joined.status, 201, JSON.stringify(joined.body));
  const m = joined.body.data.membership;
  assert.equal(m.status, "pending");
  assert.match(joined.body.data.checkoutUrl, /^https:\/\/checkout\.stripe\.com\//);
  const checkout = billing.calls.find((c) => c.fn === "createCheckout")!.args as Record<string, unknown>;
  assert.equal(checkout.membershipId, m.id);
  assert.equal(checkout.priceCents, 2500);
  assert.equal(checkout.currency, "CAD");
  assert.equal(checkout.userId, U_ANN);

  const paid = await webhook("checkout.session.completed", { id: "cs_test_1", object: "checkout.session", mode: "subscription", subscription: "sub_test_ann", customer: "cus_test_ann", metadata: { membershipId: m.id } });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  let mine = await call("GET", "/me", { as: U_ANN });
  assert.equal(mine.status, 200);
  assert.equal(mine.body.data.memberships.length, 1);
  assert.equal(mine.body.data.memberships[0].status, "active");
  assert.equal(mine.body.data.memberships[0].venueName, "Shy Lounge");
  const firstEnd = mine.body.data.memberships[0].periodEnd;
  assert.ok(firstEnd > clock.now + 27 * DAY && firstEnd < clock.now + 32 * DAY, String(firstEnd));

  const nextEnd = sec(firstEnd + 31 * DAY);
  const renewed = await webhook("invoice.paid", { id: "in_test_2", object: "invoice", subscription: "sub_test_ann", lines: { data: [{ period: { start: sec(firstEnd), end: nextEnd } }] } });
  assert.equal(renewed.status, 200);
  mine = await call("GET", "/me", { as: U_ANN });
  assert.equal(mine.body.data.memberships[0].periodEnd, nextEnd * 1000);

  const price = await call("GET", `/venues/${SHY}/price?entry=3000`, { as: U_ANN });
  assert.equal(price.status, 200);
  assert.deepEqual(price.body.data, { cents: 2400, member: true, planId: plan.id });

  const members = await call("GET", `/venues/${SHY}/members`, { as: U_STAFF });
  assert.equal(members.status, 200, JSON.stringify(members.body));
  assert.equal(members.body.data.members.length, 1);
  assert.equal(members.body.data.members[0].userId, U_ANN);
  assert.equal(members.body.data.members[0].planName, "Monthly regular");
  const active = await call("GET", `/venues/${SHY}/members?status=active`, { as: U_OWNER });
  assert.equal(active.body.data.members.length, 1);
  const none = await call("GET", `/venues/${SHY}/members?status=cancelled`, { as: U_OWNER });
  assert.equal(none.body.data.members.length, 0);
  // The member list download (0244's audited call): same rows, a CSV file, never an id.
  const file = await call("GET", `/venues/${SHY}/members/export?status=active`, { as: U_MANAGER });
  assert.equal(file.status, 200, JSON.stringify(file.body));
  assert.equal(file.body.data.rows, 1);
  // The same name the list shows (the real-Postgres seed has no account names, so "A player" there).
  const shownName = (members.body.data.members[0].name as string | null) ?? "A player";
  assert.ok((file.body.data.csv as string).includes(`\r\n${shownName},Monthly regular,Active,`), file.body.data.csv);
  assert.doesNotMatch(file.body.data.csv, new RegExp(U_ANN));

  const cancelled = await call("POST", `/me/${m.id}/cancel`, { as: U_ANN });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.equal(cancelled.body.data.membership.status, "cancelling");
  assert.equal(cancelled.body.data.membership.cancelAt, nextEnd * 1000);
  assert.ok(billing.calls.some((c) => c.fn === "cancelAtPeriodEnd" && c.args === "sub_test_ann"));
  const resumed = await call("POST", `/me/${m.id}/resume`, { as: U_ANN });
  assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
  assert.equal(resumed.body.data.membership.status, "active");
  assert.ok(billing.calls.some((c) => c.fn === "resume" && c.args === "sub_test_ann"));

  const staffCancel = await call("POST", `/venues/${SHY}/members/${m.id}/cancel`, { as: U_MANAGER });
  assert.equal(staffCancel.status, 200, JSON.stringify(staffCancel.body));
  assert.equal(staffCancel.body.data.membership.status, "cancelling");

  const failed = await webhook("invoice.payment_failed", { id: "in_test_3", object: "invoice", subscription: "sub_test_ann" });
  assert.equal(failed.status, 200);
  const gone = await webhook("customer.subscription.deleted", { id: "sub_test_ann", object: "subscription" });
  assert.equal(gone.status, 200);
  mine = await call("GET", "/me", { as: U_ANN });
  assert.equal(mine.body.data.memberships[0].status, "cancelled");
  const after = await call("GET", `/venues/${SHY}/price?entry=3000`, { as: U_ANN });
  assert.deepEqual(after.body.data, { cents: 3000, member: false, planId: null });

  const archived = await call("DELETE", `/venues/${SHY}/plans/${yearly.body.data.plan.id}`, { as: U_OWNER });
  assert.equal(archived.status, 200, JSON.stringify(archived.body));
  assert.equal(archived.body.data.plan.active, false);

  const removed = await call("DELETE", `/me/${m.id}`, { as: U_ANN });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  mine = await call("GET", "/me", { as: U_ANN });
  assert.equal(mine.body.data.memberships.length, 0);
  return { planId: plan.id as string };
}
