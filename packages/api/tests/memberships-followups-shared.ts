// Shared by memberships-followups.test.ts (PGlite) and
// memberships-followups-postgres.test.ts (real Postgres 16): member prices on
// an event's sign-up page (an event put at a venue with its director key and
// an owner or manager role), and deleting an account cancelling its Stripe
// test-mode subscriptions first.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { MembershipsStore, Store } from "@runout/db/server";
import { endMembershipsOf, handleAccount, handleMemberships, type AccountDeps, type MembershipsDeps as RealDeps } from "../src/server/index.ts";
import { baseSeed, fakeBilling, harness, ISSUER, JWKS, LIMITS_SECRET, SHY, OTHER, token, U_ANN, U_BOB, U_MANAGER, U_OTHER_OWNER, U_OWNER, U_STAFF, WEBHOOK_SECRET, type MembershipsDeps } from "./memberships-shared.ts";

export const EVENT = "evtfri01";
export const OTHER_EVENT = "evtsun02";
export const EVENT_KEY = "director-key-friday-0123456789abcdef";
export const OTHER_KEY = "director-key-sunday-0123456789abcdef";
const hash = (k: string) => createHash("sha256").update(k, "utf8").digest("hex");

/** The memberships seed plus two events with their director keys. */
export function followupSeed() {
  return {
    ...baseSeed(),
    events: [
      { id: EVENT, name: "Friday 9-ball", keyHash: hash(EVENT_KEY) },
      { id: OTHER_EVENT, name: "Sunday 8-ball", keyHash: hash(OTHER_KEY) },
    ],
  };
}

/** The same seed as SQL lines, for psql on a real Postgres (the seed's events as tournaments and keys). */
export function followupEventsSql(): string {
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
  return followupSeed()
    .events.flatMap((e) => [
      `insert into public.tournaments (id, state) values (${q(e.id)}, ${q(JSON.stringify({ id: e.id, name: e.name, date: "2027-02-06", entryFee: 30 }))}::jsonb);`,
      `insert into public.tournament_keys (id, key_hash) values (${q(e.id)}, ${q(e.keyHash)});`,
    ])
    .join("\n");
}

export function depsFor(store: MembershipsStore, clock: { now: number }, billing = fakeBilling()): MembershipsDeps {
  return {
    store,
    billing,
    webhookSecret: WEBHOOK_SECRET,
    limits: { secret: LIMITS_SECRET },
    auth: { issuer: ISSUER, jwks: JWKS, secret: null },
    now: () => clock.now,
    report: (r) => assert.fail(`server error reported: ${JSON.stringify(r)}`),
  };
}

/** Ann joins Shy Lounge's 20%-off plan and pays (webhook): an active membership with subscription `sub`. */
export async function annIsMember(deps: MembershipsDeps, clock: { now: number }, sub = "sub_ann") {
  const { call, webhook } = harness(handleMemberships as never, deps, clock);
  const made = await call("POST", `/venues/${SHY}/plans`, { as: U_OWNER, body: { name: "Monthly", priceCents: 2500, interval: "month", eventDiscountPct: 20 } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const joined = await call("POST", `/venues/${SHY}/plans/${made.body.data.plan.id}/join`, { as: U_ANN });
  assert.equal(joined.status, 201, JSON.stringify(joined.body));
  const membershipId = joined.body.data.membership.id as string;
  const paid = await webhook("checkout.session.completed", { id: "cs_test_1", mode: "subscription", subscription: sub, customer: "cus_ann", metadata: { membershipId } });
  assert.equal(paid.status, 200);
  const me = await call("GET", "/me", { as: U_ANN });
  assert.equal(me.body.data.memberships[0].status, "active");
  return membershipId;
}

/** Member prices on an event: linking rules, the price each caller sees, unlinking. */
export async function eventPriceJourney(deps: MembershipsDeps, clock: { now: number }) {
  const { call } = harness(handleMemberships as never, deps, clock);
  await annIsMember(deps, clock);

  // At no venue yet: everyone pays the entry.
  const before = await call("GET", `/events/${EVENT}/price?entry=3000`, { as: U_ANN });
  assert.equal(before.status, 200, JSON.stringify(before.body));
  assert.deepEqual(before.body.data, { cents: 3000, member: false, planId: null, venueId: null, venueName: null });

  // Linking needs the director key AND an owner or manager role at that venue.
  assert.equal((await call("PUT", `/events/${EVENT}/venue`, { body: { venueId: SHY, directorKey: EVENT_KEY } })).status, 401);
  assert.equal((await call("PUT", `/events/${EVENT}/venue`, { as: U_STAFF, body: { venueId: SHY, directorKey: EVENT_KEY } })).status, 403);
  assert.equal((await call("PUT", `/events/${EVENT}/venue`, { as: U_ANN, body: { venueId: SHY, directorKey: EVENT_KEY } })).status, 403);
  assert.equal((await call("PUT", `/events/${EVENT}/venue`, { as: U_OTHER_OWNER, body: { venueId: SHY, directorKey: EVENT_KEY } })).status, 403);
  const wrongKey = await call("PUT", `/events/${EVENT}/venue`, { as: U_OWNER, body: { venueId: SHY, directorKey: OTHER_KEY } });
  assert.equal(wrongKey.status, 403);
  assert.equal(wrongKey.body.error?.fields?.[0]?.path, "directorKey");
  assert.equal((await call("PUT", `/events/${EVENT}/venue`, { as: U_OWNER, body: { venueId: SHY } })).status, 400);
  assert.equal((await call("PUT", `/events/${EVENT}/venue`, { as: U_OWNER, body: { venueId: "nope", directorKey: EVENT_KEY } })).status, 400);
  assert.equal((await call("PUT", `/events/${EVENT}/venue`, { as: U_OWNER, body: { venueId: SHY, directorKey: EVENT_KEY, extra: 1 } })).status, 400);
  assert.equal((await call("PUT", `/events/${EVENT}/venue`, { as: U_OWNER, body: { venueId: SHY, directorKey: "short" } })).status, 400);
  assert.equal((await call("PUT", `/events/nosuch99/venue`, { as: U_OWNER, body: { venueId: SHY, directorKey: EVENT_KEY } })).status, 404);
  assert.equal((await call("PUT", `/events/BAD/venue`, { as: U_OWNER, body: { venueId: SHY, directorKey: EVENT_KEY } })).status, 404);
  // A refused link changed nothing.
  assert.equal((await call("GET", `/events/${EVENT}/price?entry=3000`, { as: U_ANN })).body.data.member, false);

  const linked = await call("PUT", `/events/${EVENT}/venue`, { as: U_MANAGER, body: { venueId: SHY, directorKey: EVENT_KEY } });
  assert.equal(linked.status, 200, JSON.stringify(linked.body));
  assert.deepEqual(linked.body.data, { eventId: EVENT, venueId: SHY, venueName: "Shy Lounge" });

  // Ann (active member, 20% off) sees the member price; Bob and nobody see the entry.
  const ann = await call("GET", `/events/${EVENT}/price?entry=3000`, { as: U_ANN });
  assert.equal(ann.status, 200);
  assert.equal(ann.body.data.cents, 2400);
  assert.equal(ann.body.data.member, true);
  assert.equal(ann.body.data.venueName, "Shy Lounge");
  const bob = await call("GET", `/events/${EVENT}/price?entry=3000`, { as: U_BOB });
  assert.deepEqual(bob.body.data, { cents: 3000, member: false, planId: null, venueId: SHY, venueName: "Shy Lounge" });
  const nobody = await call("GET", `/events/${EVENT}/price?entry=3000`);
  assert.equal(nobody.status, 200);
  assert.equal(nobody.body.data.member, false);
  assert.equal((await call("GET", `/events/${EVENT}/price?entry=abc`)).status, 400);
  assert.equal((await call("GET", `/events/${EVENT}/price`)).status, 400);
  assert.equal((await call("GET", `/events/nosuch99/price?entry=3000`)).status, 404);
  // Another venue's event shows no member price to Ann.
  assert.equal((await call("PUT", `/events/${OTHER_EVENT}/venue`, { as: U_OWNER, body: { venueId: OTHER, directorKey: OTHER_KEY } })).status, 403);

  // Staff of the venue see its events; others don't.
  const list = await call("GET", `/venues/${SHY}/events`, { as: U_STAFF });
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.data.events.map((e: { eventId: string; name: string }) => [e.eventId, e.name]), [[EVENT, "Friday 9-ball"]]);
  assert.equal((await call("GET", `/venues/${SHY}/events`, { as: U_ANN })).status, 403);
  assert.equal((await call("GET", `/venues/${SHY}/events`)).status, 401);

  // When Ann's membership has ended, her price is the entry again.
  const later = { ...clock };
  later.now = clock.now + 40 * 24 * 60 * 60 * 1000;
  const old = harness(handleMemberships as never, { ...deps, now: () => later.now }, later);
  assert.equal((await old.call("GET", `/events/${EVENT}/price?entry=3000`, { as: U_ANN })).body.data.member, false);

  // Taking the event off: staff can't; a wrong key can't; an owner of the venue can without the key.
  assert.equal((await call("PUT", `/events/${EVENT}/venue`, { as: U_STAFF, body: { venueId: null } })).status, 403);
  assert.equal((await call("PUT", `/events/${EVENT}/venue`, { as: U_OWNER, body: { venueId: null, directorKey: OTHER_KEY } })).status, 403);
  const off = await call("PUT", `/events/${EVENT}/venue`, { as: U_OWNER, body: { venueId: null } });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.deepEqual(off.body.data, { eventId: EVENT, venueId: null, venueName: null });
  assert.equal((await call("GET", `/events/${EVENT}/price?entry=3000`, { as: U_ANN })).body.data.member, false);
  // The director alone (any signed-in account with the key) can take it off too.
  assert.equal((await call("PUT", `/events/${EVENT}/venue`, { as: U_OWNER, body: { venueId: SHY, directorKey: EVENT_KEY } })).status, 200);
  assert.equal((await call("PUT", `/events/${EVENT}/venue`, { as: U_BOB, body: { venueId: null, directorKey: EVENT_KEY } })).status, 200);
  assert.deepEqual((await call("GET", `/venues/${SHY}/events`, { as: U_OWNER })).body.data.events, []);
}

/** Deleting Ann's account cancels her Stripe subscription first; if Stripe fails, nothing is deleted. */
export async function deleteAccountJourney(stores: { memberships: MembershipsStore; main: Store }, clock: { now: number }) {
  const billing = fakeBilling();
  const deps = depsFor(stores.memberships, clock, billing);
  const membershipId = await annIsMember(deps, clock, "sub_ann_del");
  const { call } = harness(handleMemberships as never, deps, clock);

  let failNext = true;
  const real = deps as unknown as RealDeps;
  const accountDeps: AccountDeps = {
    store: stores.main,
    limits: { secret: LIMITS_SECRET },
    auth: { issuer: ISSUER, jwks: JWKS as never, secret: null },
    now: () => clock.now,
    report: () => {},
    beforeDelete: async (userId) => {
      if (failNext) {
        failNext = false;
        const { BillingFailed } = await import("../src/server/billing.ts");
        const down = { ...real, billing: { ...real.billing!, cancelNow: async () => { throw new BillingFailed(500, "api_error"); } } };
        return endMembershipsOf(down, userId);
      }
      return endMembershipsOf(real, userId);
    },
  };
  const del = async (who: string) => {
    const res = await handleAccount(
      new Request("http://localhost/api/v1/account", {
        method: "DELETE",
        headers: { authorization: `Bearer ${await token(who, clock.now)}`, "content-type": "application/json", "x-real-ip": "203.0.113.9" },
        body: JSON.stringify({ confirm: "delete my account" }),
      }),
      accountDeps,
    );
    return { status: res.status, body: await res.json() };
  };

  // Stripe down: 503, the account and the membership stay as they were.
  const down = await del(U_ANN);
  assert.equal(down.status, 503, JSON.stringify(down.body));
  assert.equal(billing.calls.filter((c) => c.fn === "cancelNow").length, 0);
  const still = await call("GET", "/me", { as: U_ANN });
  assert.equal(still.body.data.memberships[0].status, "active");

  // Stripe up: the subscription is cancelled now, then the account goes.
  const ok = await del(U_ANN);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.data.deleted, true);
  assert.deepEqual(billing.calls.filter((c) => c.fn === "cancelNow").map((c) => c.args), ["sub_ann_del"]);
  // Deleted with the sign-in (PGlite), or queued (a real server login can't delete auth.users): either way nothing still bills.
  const left = await stores.memberships.run((tx) => tx.membership(membershipId));
  assert.ok(left === null || left.status === "cancelled", JSON.stringify(left));

  // Bob has no membership: deleting needs no Stripe call.
  const bob = await del(U_BOB);
  assert.equal(bob.status, 200, JSON.stringify(bob.body));
  assert.equal(billing.calls.filter((c) => c.fn === "cancelNow").length, 1);
}
