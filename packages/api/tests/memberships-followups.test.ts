// Memberships follow-ups on PGlite (the real migrations): member prices on an
// event's sign-up page, and deleting an account cancelling its Stripe
// test-mode subscriptions first. The same journeys run on a real Postgres 16
// in memberships-followups-postgres.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import { freshDatabase, membershipsSeedSql, pgliteMembershipsStore, pgliteStore } from "@runout/db/local";
import { endMembershipsOf } from "../src/server/index.ts";
import { BillingFailed } from "../src/server/billing.ts";
import { START, U_ANN } from "./memberships-shared.ts";
import { annIsMember, deleteAccountJourney, depsFor, eventPriceJourney, followupSeed } from "./memberships-followups-shared.ts";
import { hallAskLimit, hallJourney } from "./memberships-hall-shared.ts";

async function db() {
  const pg = await freshDatabase();
  await pg.exec(membershipsSeedSql(followupSeed()));
  return pg;
}

test("an event put at a venue shows its members the member price; linking needs the director key and an owner or manager role", async () => {
  const clock = { now: START };
  await eventPriceJourney(depsFor(pgliteMembershipsStore(await db()), clock), clock);
});

test("a director puts their own event at a hall: the hall's owner or manager at once, anyone else on the hall's yes; every step audited, nobody told anything", async () => {
  const clock = { now: START };
  const pg = await db();
  const actions = async () =>
    (await pg.query<{ action: string }>("select action from public.audit_log where action like 'event.hall%' order by id")).rows.map((r) => r.action);
  await hallJourney(depsFor(pgliteMembershipsStore(pg), clock), clock, actions);
});

test("hall requests: one account sends at most 10 an hour", async () => {
  const clock = { now: START };
  await hallAskLimit(depsFor(pgliteMembershipsStore(await db()), clock), clock);
});

test("deleting an account cancels its Stripe subscription first, and keeps the account when Stripe fails", async () => {
  const pg = await db();
  await deleteAccountJourney({ memberships: pgliteMembershipsStore(pg), main: pgliteStore(pg) }, { now: START });
});

test("endMembershipsOf: billing off with a running subscription refuses; a subscription Stripe no longer has counts as ended", async () => {
  const clock = { now: START };
  const store = pgliteMembershipsStore(await db());
  const deps = depsFor(store, clock);
  const id = await annIsMember(deps, clock);
  await assert.rejects(endMembershipsOf({ store, billing: null, now: () => clock.now }, U_ANN), /BILLING_OFF/);
  assert.equal((await store.run((tx) => tx.membership(id)))?.status, "active");
  const gone = { ...deps.billing!, cancelNow: async () => { throw new BillingFailed(404, "resource_missing"); } };
  assert.equal(await endMembershipsOf({ store, billing: gone as never, now: () => clock.now }, U_ANN), 1);
  assert.equal((await store.run((tx) => tx.membership(id)))?.status, "cancelled");
  // Nothing left to stop: no Stripe call, nothing ended.
  assert.equal(await endMembershipsOf({ store, billing: null, now: () => clock.now }, U_ANN), 0);
  assert.equal(await endMembershipsOf({ store: null, billing: null }, U_ANN), 0);
});
