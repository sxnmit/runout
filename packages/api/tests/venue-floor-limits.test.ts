// POS1 fix (Reviewer on PR 357): the floor's own request count. Every
// signed-in floor request adds one to floor:<user> (FLOOR_ACTIONS_PER_MINUTE,
// 300 a minute), apart from the staff count (staff:<user>, 120 a minute) the
// venue routes use, so a counter phone reading the floor every few seconds
// never uses up the staff count, and the other way round. PGlite from the real
// migrations, tokens signed the way Supabase signs them.

import test from "node:test";
import assert from "node:assert/strict";
import { FLOOR_ACTIONS_PER_MINUTE, STAFF_ACTIONS_PER_MINUTE } from "../src/server/limit-numbers.ts";
import type { FloorReply } from "../src/venue-floor-contract.ts";
import { HALL, MANAGER, OWNER, pgliteEnv, START } from "./venue-floor-shared.ts";

const FLOOR = `/api/v1/venues/${HALL}/floor`;
const STAFF_LIST = `/api/v1/venues/${HALL}/staff`;
const FLOOR_MESSAGE = /^Too many floor requests from this account in a minute\. Nothing was changed\. Try again /;

test("the numbers are the ones decided: 300 floor requests a minute, 120 staff requests", () => {
  assert.equal(FLOOR_ACTIONS_PER_MINUTE, 300);
  assert.equal(STAFF_ACTIONS_PER_MINUTE, 120);
});

test("the 300th floor request in a minute goes through and the 301st is 429 with the floor's words; staff requests and other users are untouched", { timeout: 180_000 }, async () => {
  const env = await pgliteEnv();
  try {
    env.setNow(START + 1_000); // early in a minute, so all of these fall in one window
    for (let i = 1; i <= FLOOR_ACTIONS_PER_MINUTE; i++) {
      const r = await env.call<FloorReply>(OWNER, "GET", FLOOR);
      assert.equal(r.status, 200, `floor request ${i}`);
    }
    const over = await env.call(OWNER, "GET", FLOOR);
    assert.equal(over.status, 429, "the 301st");
    assert.equal(over.error?.code, "rate-limited");
    assert.match(over.error?.message ?? "", FLOOR_MESSAGE);
    assert.ok(Number(over.headers.get("retry-after")) > 0, "says when to try again");
    // A change is refused the same way and writes nothing.
    const change = await env.call(OWNER, "POST", `/api/v1/venues/${HALL}/tabs`, { label: "Late" });
    assert.equal(change.status, 429);
    assert.deepEqual(await env.admin("select count(*)::int as n from venue.sessions where label = 'Late'"), [{ n: 0 }]);

    // The same user's venue (staff) routes still answer: the floor count is not the staff count.
    assert.equal((await env.callVenue(OWNER, "GET", STAFF_LIST)).status, 200, "staff routes still answer after the floor count is used up");
    // Another user's floor count is their own.
    assert.equal((await env.call(MANAGER, "GET", FLOOR)).status, 200, "another user still reads the floor");

    // The next minute, the floor answers again.
    env.setNow(START + 61_000);
    assert.equal((await env.call(OWNER, "GET", FLOOR)).status, 200, "the next minute");
    assert.deepEqual(env.reports, []);
  } finally {
    await env.close();
  }
});

test("using up the staff count (120 a minute) leaves the floor count alone", { timeout: 180_000 }, async () => {
  const env = await pgliteEnv();
  try {
    env.setNow(START + 1_000);
    for (let i = 1; i <= STAFF_ACTIONS_PER_MINUTE; i++) {
      assert.equal((await env.callVenue(MANAGER, "GET", STAFF_LIST)).status, 200, `staff request ${i}`);
    }
    const over = await env.callVenue(MANAGER, "GET", STAFF_LIST);
    assert.equal(over.status, 429, "the 121st staff request");
    assert.doesNotMatch(over.error?.message ?? "", /floor/, "the staff count's own words");
    // The floor still answers for that user, and its count started at nothing.
    const floor = await env.call<FloorReply>(MANAGER, "GET", FLOOR);
    assert.equal(floor.status, 200, "the floor is not counted with staff requests");
    const counts = await env.admin("select bucket, count from public.api_limits where bucket like 'floor:%' or bucket like 'staff:%' order by bucket");
    const floorRows = counts.filter((r) => String(r.bucket).startsWith("floor:"));
    const staffRows = counts.filter((r) => String(r.bucket).startsWith("staff:"));
    assert.deepEqual(floorRows.map((r) => Number(r.count)), [1], "one floor request counted, in its own bucket");
    assert.deepEqual(staffRows.map((r) => Number(r.count)), [STAFF_ACTIONS_PER_MINUTE + 1], "staff requests counted apart");
  } finally {
    await env.close();
  }
});
