// Migration 0180 (memberships) and its store: who can read the tables, the
// guards in the schema, and every store call, run on PGlite and, when
// RUNOUT_PG_BIN names a Postgres 16 bin folder, on a real Postgres through the
// pooled connection the deployed server uses. That connection sends every
// parameter as text, so a missing cast or a list not sent as JSON fails there
// and not on PGlite (the bug class of Dec 17).

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { freshDatabase, membershipsSeedSql, pgliteMembershipsStore, type MembershipsSeed } from "../src/local.ts";
import { startCluster, supabaseLike, type Cluster } from "../src/cluster.ts";
import { membershipsStore, type MembershipsStore } from "../src/server.ts";

const OWNER = "0b000000-0000-4000-8000-0000000000a1";
const STAFF = "0b000000-0000-4000-8000-0000000000a2";
const ANN = "0b000000-0000-4000-8000-0000000000b1";
const BOB = "0b000000-0000-4000-8000-0000000000b2";
const V1 = "0b000000-0000-4000-8000-0000000000c1";
const V2 = "0b000000-0000-4000-8000-0000000000c2";
const NOPE = "0b000000-0000-4000-8000-0000000000ff";

const SEED: MembershipsSeed = {
  users: [
    { id: OWNER, name: "Olive Owner" },
    { id: STAFF, name: "Sam Staff" },
    { id: ANN, name: "Ann Lee" },
    { id: BOB, name: "Bob Ray" },
  ],
  venues: [
    { id: V1, name: "Shy Lounge", staff: [{ userId: OWNER, role: "owner" }, { userId: STAFF, role: "staff" }] },
    { id: V2, name: "Corner Pocket", currency: "USD", staff: [{ userId: OWNER, role: "owner" }] },
  ],
  events: [
    { id: "evtmemb01", name: "Friday 9-ball", keyHash: "a".repeat(64) },
    { id: "evtmemb02", name: "Sunday 8-ball", keyHash: "b".repeat(64) },
  ],
};

const T0 = Date.UTC(2027, 0, 31, 12);
const DAY = 24 * 60 * 60 * 1000;

/** Every store call once, with its main answers. */
async function everyCall(store: MembershipsStore) {
  const venue = await store.run((tx) => tx.venue(V1));
  assert.deepEqual(venue, { name: "Shy Lounge", currency: "CAD" });
  assert.equal(await store.run((tx) => tx.venue(NOPE)), null);
  assert.equal(await store.run((tx) => tx.venueRole(V1, OWNER)), "owner");
  assert.equal(await store.run((tx) => tx.venueRole(V1, STAFF)), "staff");
  assert.equal(await store.run((tx) => tx.venueRole(V1, ANN)), null);
  const names = await store.run((tx) => tx.names([ANN, BOB, NOPE]));
  assert.deepEqual([...names.entries()].sort(), [[ANN, "Ann Lee"], [BOB, "Bob Ray"]]);
  assert.equal((await store.run((tx) => tx.names([]))).size, 0);

  const gold = await store.run((tx) =>
    tx.addPlan({ venueId: V1, name: "Gold", priceCents: 4000, currency: "CAD", interval: "month", eventDiscountPct: 20 }, OWNER, T0),
  );
  assert.equal(gold.active, true);
  assert.equal(gold.interval, "month");
  const basic = await store.run((tx) =>
    tx.addPlan({ venueId: V1, name: "Basic", priceCents: 0, currency: "CAD", interval: "year", eventDiscountPct: 0 }, OWNER, T0),
  );
  assert.deepEqual((await store.run((tx) => tx.plans(V1, true))).map((p) => p.name), ["Basic", "Gold"]);
  const edited = await store.run((tx) => tx.updatePlan(gold.id, { name: "Gold+", priceCents: 4500 }, T0 + 1));
  assert.equal(edited.name, "Gold+");
  assert.equal(edited.priceCents, 4500);
  assert.equal(edited.eventDiscountPct, 20);
  await store.run((tx) => tx.updatePlan(basic.id, { active: false }, T0 + 2));
  assert.deepEqual((await store.run((tx) => tx.plans(V1, true))).map((p) => p.name), ["Gold+"]);
  assert.equal((await store.run((tx) => tx.plans(V1, false))).length, 2);
  assert.equal((await store.run((tx) => tx.plansById([gold.id, basic.id]))).length, 2);
  assert.deepEqual(await store.run((tx) => tx.plansById([])), []);
  assert.equal((await store.run((tx) => tx.plan(gold.id, true)))?.id, gold.id);
  assert.equal(await store.run((tx) => tx.plan(NOPE)), null);

  const pending = await store.run(async (tx) => {
    await tx.lockMember(V1, ANN);
    return tx.addMembership(
      { planId: gold.id, venueId: V1, userId: ANN, status: "pending", priceCents: 4500, startedAt: null, periodEnd: null, cancelAt: null, checkoutId: "cs_test_1", subscriptionId: null },
      T0,
    );
  });
  assert.equal(pending.status, "pending");
  assert.equal(pending.startedAt, null);
  await store.run((tx) => tx.addHistory(pending.id, "joined", ANN, "pending", T0));
  const active = { ...pending, status: "active" as const, startedAt: T0, periodEnd: T0 + 28 * DAY, subscriptionId: "sub_test_1" };
  await store.run((tx) => tx.putMembership(active, T0 + 5));
  await store.run((tx) => tx.addHistory(pending.id, "activated", null, "active", T0 + 5));
  const read = await store.run((tx) => tx.membership(pending.id, true));
  assert.equal(read?.status, "active");
  assert.equal(read?.periodEnd, T0 + 28 * DAY);
  assert.equal(read?.subscriptionId, "sub_test_1");
  assert.equal((await store.run((tx) => tx.bySubscription("sub_test_1", true)))?.id, pending.id);
  assert.equal(await store.run((tx) => tx.bySubscription("sub_nope")), null);
  assert.equal((await store.run((tx) => tx.membershipsOf(ANN))).length, 1);
  assert.equal((await store.run((tx) => tx.membershipsOf(BOB))).length, 0);

  const bobs = await store.run((tx) =>
    tx.addMembership(
      { planId: gold.id, venueId: V1, userId: BOB, status: "pending", priceCents: 4500, startedAt: null, periodEnd: null, cancelAt: null, checkoutId: null, subscriptionId: null },
      T0 + 10,
    ),
  );
  const all = await store.run((tx) => tx.members(V1, null));
  assert.deepEqual(all.map((m) => [m.name, m.planName, m.status]), [["Bob Ray", "Gold+", "pending"], ["Ann Lee", "Gold+", "active"]]);
  assert.deepEqual((await store.run((tx) => tx.members(V1, "active"))).map((m) => m.userId), [ANN]);
  assert.deepEqual(await store.run((tx) => tx.members(V2, null)), []);

  assert.equal(await store.run((tx) => tx.markEvent("evt_test_1", "invoice.paid")), true);
  assert.equal(await store.run((tx) => tx.markEvent("evt_test_1", "invoice.paid")), false);

  assert.equal(await store.run((tx) => tx.deleteMembership(bobs.id)), true);
  assert.equal(await store.run((tx) => tx.deleteMembership(bobs.id)), false);

  // Events at a venue (0181).
  assert.deepEqual(await store.run((tx) => tx.event("evtmemb01")), { keyHash: "a".repeat(64), name: "Friday 9-ball" });
  assert.equal(await store.run((tx) => tx.event("nosuchevt")), null);
  assert.equal(await store.run((tx) => tx.eventVenue("evtmemb01")), null);
  assert.equal(await store.run((tx) => tx.linkEvent("evtmemb01", V2, OWNER, T0)), "linked");
  assert.equal(await store.run((tx) => tx.linkEvent("evtmemb01", V1, OWNER, T0 + 1)), "linked");
  assert.equal(await store.run((tx) => tx.linkEvent("evtmemb02", V1, OWNER, T0 + 2)), "linked");
  // Plain staff can't (0243 checks the role itself), and nothing changes.
  assert.equal(await store.run((tx) => tx.linkEvent("evtmemb02", V1, STAFF, T0 + 3)), "forbidden");
  assert.equal(await store.run((tx) => tx.linkEvent("nosuchevt", V1, OWNER, T0 + 3)), "no-event");
  assert.equal(await store.run((tx) => tx.eventVenue("evtmemb01")), V1);
  assert.deepEqual(await store.run((tx) => tx.venueEvents(V1)), [
    { eventId: "evtmemb02", name: "Sunday 8-ball", date: "2027-02-06", setAt: T0 + 2 },
    { eventId: "evtmemb01", name: "Friday 9-ball", date: "2027-02-06", setAt: T0 + 1 },
  ]);
  assert.deepEqual(await store.run((tx) => tx.venueEvents(V2)), []);
  assert.equal(await store.run((tx) => tx.unlinkEvent("evtmemb02", STAFF, "hall")), "forbidden");
  assert.equal(await store.run((tx) => tx.unlinkEvent("evtmemb02", null, "director")), "unlinked");
  assert.equal(await store.run((tx) => tx.unlinkEvent("evtmemb02", null, "director")), "none");
  assert.equal(await store.run((tx) => tx.eventVenue("evtmemb02")), null);

  // A director's request (0243): Ann asks, the owner accepts; Ann asks V2 for evtmemb02 and withdraws.
  assert.equal(await store.run((tx) => tx.hallAsk("evtmemb02", V1, ANN, T0 + 10)), "waiting");
  assert.deepEqual(await store.run((tx) => tx.hallRequests(V1, OWNER, T0 + 20)), [{ eventId: "evtmemb02", name: "Sunday 8-ball", date: "2027-02-06", askedAt: T0 + 10 }]);
  assert.equal(await store.run((tx) => tx.hallRequests(V1, STAFF, T0 + 20)), null);
  assert.deepEqual(await store.run((tx) => tx.hallState("evtmemb02", T0 + 20)), {
    venue: null,
    request: { venueId: V1, venueName: "Shy Lounge", status: "waiting", askedAt: T0 + 10, answeredAt: null },
  });
  assert.equal(await store.run((tx) => tx.hallAnswer("evtmemb02", V1, STAFF, true, T0 + 11)), "forbidden");
  assert.equal(await store.run((tx) => tx.hallAnswer("evtmemb02", V1, OWNER, true, T0 + 12)), "accepted");
  assert.equal(await store.run((tx) => tx.hallAnswer("evtmemb02", V1, OWNER, false, T0 + 13)), "gone");
  assert.deepEqual(await store.run((tx) => tx.hallState("evtmemb02", T0 + 20)), { venue: { venueId: V1, venueName: "Shy Lounge" }, request: null });
  assert.equal(await store.run((tx) => tx.hallAsk("evtmemb02", V1, ANN, T0 + 14)), "already");
  assert.equal(await store.run((tx) => tx.hallAsk("evtmemb02", V2, ANN, T0 + 15)), "waiting");
  assert.equal(await store.run((tx) => tx.hallWithdraw("evtmemb02", ANN)), "withdrawn");
  assert.equal(await store.run((tx) => tx.hallWithdraw("evtmemb02", ANN)), "none");
  assert.equal(await store.run((tx) => tx.hallAsk("evtmemb02", V2, OWNER, T0 + 16)), "linked");
  assert.equal(await store.run((tx) => tx.hallAsk("nosuchevt", V2, ANN, T0 + 16)), "no-event");
  assert.equal(await store.run((tx) => tx.hallAsk("evtmemb02", NOPE, ANN, T0 + 16)), "no-venue");
  assert.equal(await store.run((tx) => tx.unlinkEvent("evtmemb02", OWNER, "hall")), "unlinked");
  return { gold, ann: pending.id };
}

test("every memberships store call on PGlite, as the server's role", async () => {
  const db = await freshDatabase();
  await db.exec(membershipsSeedSql(SEED));
  await everyCall(pgliteMembershipsStore(db));
});

test("anon and signed-in users read and write none of the memberships tables", async () => {
  const db = await freshDatabase();
  await db.exec(membershipsSeedSql(SEED));
  for (const role of ["anon", "authenticated"] as const) {
    for (const table of ["membership_plans", "memberships", "membership_history", "stripe_events", "event_venues", "event_hall_requests"]) {
      await assert.rejects(
        db.transaction(async (tx) => {
          await tx.query(`set local role ${role}`);
          await tx.query(`select * from public.${table}`);
        }),
        /permission denied/,
        `${role} on ${table}`,
      );
    }
    await assert.rejects(
      db.transaction(async (tx) => {
        await tx.query(`set local role ${role}`);
        await tx.query(`select * from public.server_memberships_names('[]'::jsonb)`);
      }),
      /permission denied/,
    );
  }
});

test("a venue with a running membership can't be deleted; once it has ended, it can", async () => {
  const db = await freshDatabase();
  await db.exec(membershipsSeedSql(SEED));
  const { ann } = await everyCall(pgliteMembershipsStore(db));
  await assert.rejects(db.query(`delete from venue.venues where id = $1`, [V1]), /running memberships/);
  await db.query(`update public.memberships set status = 'cancelled' where id = $1`, [ann]);
  await db.query(`delete from venue.venues where id = $1`, [V1]);
  const left = await db.query<{ n: number }>(`select count(*)::int as n from public.memberships`);
  assert.equal(left.rows[0].n, 0);
});

test("deleting an account deletes its memberships and their history", async () => {
  const db = await freshDatabase();
  await db.exec(membershipsSeedSql(SEED));
  await everyCall(pgliteMembershipsStore(db));
  await db.query(`delete from auth.users where id = $1`, [ANN]);
  const left = await db.query<{ m: number; h: number }>(
    `select (select count(*)::int from public.memberships) as m, (select count(*)::int from public.membership_history) as h`,
  );
  assert.deepEqual(left.rows[0], { m: 0, h: 0 });
});

// Real Postgres 16: off unless RUNOUT_PG_BIN is set (CI's races job sets it).
const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real Postgres checks";
let cluster: Cluster | null = null;

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("mem");
  cluster.psqlFile("mem", supabaseLike(`alter role runout_server login;\n${membershipsSeedSql(SEED)}`));
});
after(() => cluster?.stop());

test("every memberships store call on real Postgres: casts on every parameter, lists as JSON", { skip }, async () => {
  const { dir, port } = cluster as Cluster;
  await everyCall(membershipsStore({ host: dir, port, user: "runout_server", database: "mem" }));
});
