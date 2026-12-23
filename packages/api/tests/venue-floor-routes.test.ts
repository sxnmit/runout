// POS1: the floor routes (tables, rates, table time, tabs) on PGlite built
// from the real migrations, as runout_server, with tokens signed the way
// Supabase signs them. Written test-first by the Team C Tester. The rule
// cases (acceptance 1) are shared with venue-floor-postgres.test.ts; this
// file adds the HTTP steps, the running totals (acceptance 4) and the roles
// (acceptance 3). Old path against new: venue-floor-parity.test.ts. Real
// races (acceptance 2 and 5): venue-floor-races.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import { tableTimeSoFarCents, NO_SUCH_VENUE } from "@runout/domain/venue-floor";
import { handleVenue, handleVenueFloor, isVenueFloorPath, isVenuePath } from "../src/server/index.ts";
import type { FloorReply, FloorTableTime } from "../src/venue-floor-contract.ts";
import {
  end,
  floor,
  floorPath,
  HALL,
  ok,
  openTab,
  OWNER,
  pgliteEnv,
  R_CHEAP,
  R_STD,
  readTab,
  refused,
  RULE_CASES,
  send,
  STAFF,
  start,
  START,
  T1,
  T2,
  T5,
  token,
  MISSING,
} from "./venue-floor-shared.ts";

for (const [name, run] of RULE_CASES) {
  test(`PGlite: ${name}`, async () => {
    const env = await pgliteEnv();
    try {
      await run(env);
      assert.deepEqual(env.reports, [], "no server error reported");
    } finally {
      await env.close();
    }
  });
}

// ---------------------------------------------------------------------------
// Addresses: the floor routes are their own, and the venue routes are as they were
// ---------------------------------------------------------------------------

const V = `/api/v1/venues/${HALL}`;
const FLOOR_PATHS = [
  `${V}/floor`,
  `${V}/tables`,
  `${V}/tables/${T1}`,
  `${V}/rates`,
  `${V}/rates/${R_STD}`,
  `${V}/table-time`,
  `${V}/table-time/${MISSING}/end`,
  `${V}/table-time/${MISSING}/move`,
  `${V}/tabs`,
  `${V}/tabs/${MISSING}`,
  `${V}/floor/`,
];

test("isVenueFloorPath: every floor address and nothing else; isVenuePath claims none of them", () => {
  for (const p of FLOOR_PATHS) {
    assert.equal(isVenueFloorPath(p), true, p);
    assert.equal(isVenuePath(p), false, `${p} is not a venue access route`);
  }
  for (const p of [
    "/api/v1/venues",
    V,
    `${V}/staff`,
    `${V}/invites`,
    "/api/v1/invites/accept",
    "/api/v1/venue-profiles",
    "/api/v1/venues/floor",
    `${V}/floorx`,
    `${V}/tabs/${MISSING}/lines`,
    `${V}/table-time/${MISSING}`,
    "/api/v1/events/x",
  ]) {
    assert.equal(isVenueFloorPath(p), false, p);
  }
});

test("the venue routes are unchanged: handleVenue still answers 404 for floor addresses and serves its own", async () => {
  const env = await pgliteEnv();
  for (const p of FLOOR_PATHS) {
    const s = await send(handleVenue, env.deps, env.now(), STAFF, "GET", p);
    assert.equal(s.status, 404, p);
    assert.equal(s.error?.code, "not-found");
  }
  const mine = await send<{ venues: { venueId: string }[] }>(handleVenue, env.deps, env.now(), STAFF, "GET", "/api/v1/venues");
  assert.equal(mine.status, 200);
  await env.close();
});

test("unknown floor addresses and methods are 404, and nothing is ever deleted through them", async () => {
  const env = await pgliteEnv();
  const s = await ok(start(env, STAFF, { tableId: T1, rateId: R_STD }), "start");
  for (const [method, path] of [
    ["DELETE", `${V}/tables/${T1}`],
    ["DELETE", `${V}/rates/${R_STD}`],
    ["DELETE", `${V}/tabs/${s.tab.tabId}`],
    ["DELETE", `${V}/table-time/${s.tableTime.tableTimeId}`],
    ["PUT", `${V}/floor`],
    ["POST", `${V}/floor`],
    ["GET", `${V}/table-time`],
    ["GET", `${V}/table-time/${s.tableTime.tableTimeId}/end`],
    ["PATCH", `${V}/table-time/${s.tableTime.tableTimeId}`],
  ]) {
    await refused(env.call(STAFF, method, path), 404, "not-found", `${method} ${path}`);
  }
  assert.equal((await env.admin("select count(*)::int as n from venue.sessions where ended_at is null"))[0].n, 2);
  await env.close();
});

// ---------------------------------------------------------------------------
// The HTTP steps, in venue-handle.ts's order
// ---------------------------------------------------------------------------

test("no sign-in, or a bad one: 401 before anything is read; every answer carries no-store", async () => {
  const env = await pgliteEnv();
  const bad = await send(handleVenueFloor, env.deps, env.now(), null, "GET", `${V}/floor`);
  assert.equal(bad.status, 401);
  assert.equal(bad.error?.code, "not-signed-in");
  assert.match(bad.headers.get("cache-control") ?? "", /no-store/);
  const forged = await handleVenueFloor(new Request(`http://localhost${V}/floor`, { headers: { authorization: "Bearer not.a.token" } }), env.deps);
  assert.equal(forged.status, 401);
  const expired = await handleVenueFloor(
    new Request(`http://localhost${V}/floor`, { headers: { authorization: `Bearer ${await token(STAFF, env.now() - 2 * 3_600_000)}` } }),
    env.deps,
  );
  assert.equal(expired.status, 401);
  const good = await env.call(STAFF, "GET", `${V}/floor`);
  assert.equal(good.status, 200);
  assert.match(good.headers.get("cache-control") ?? "", /no-store/, "a floor shows money owed: never cached");
  await env.close();
});

test("without the database, the limits' secret or the sign-in keys, every floor route answers 503 use-legacy", async () => {
  const env = await pgliteEnv();
  for (const missing of ["store", "limits", "auth"] as const) {
    const deps = { ...env.deps, [missing]: null };
    for (const [method, path, body] of [
      ["GET", `${V}/floor`, undefined],
      ["POST", `${V}/table-time`, { tableId: T1, rateId: R_STD }],
      ["POST", `${V}/tabs`, { label: "X" }],
    ] as const) {
      const s = await send(handleVenueFloor, deps, env.now(), STAFF, method, path, body);
      assert.equal(s.status, 503, `${missing} ${method} ${path}`);
      assert.equal(s.error?.code, "use-legacy");
    }
  }
  assert.equal((await env.admin("select count(*)::int as n from venue.sessions"))[0].n, 0);
  await env.close();
});

test("bodies: JSON only (415), parsed (400), small (413), strict (400 with the field)", async () => {
  const env = await pgliteEnv();
  await refused(env.call(STAFF, "POST", `${V}/tabs`, undefined, { text: "label=X", contentType: "text/plain" }), 415, "unsupported-media-type", "text");
  await refused(env.call(STAFF, "POST", `${V}/tabs`, undefined, { text: "{", contentType: "application/json" }), 400, "invalid", "broken JSON");
  await refused(env.call(STAFF, "POST", `${V}/tabs`, undefined, { text: JSON.stringify({ label: "x".repeat(10_000) }), contentType: "application/json" }), 413, "too-large", "big");
  await refused(env.call(STAFF, "POST", `${V}/tabs`, { label: "X", color: "red" }), 400, "invalid", "unknown key");
  await refused(env.call(STAFF, "POST", `${V}/tabs`, ["X"]), 400, "invalid", "not an object");
  assert.equal((await env.admin("select count(*)::int as n from venue.sessions"))[0].n, 0);
  await env.close();
});

test("the request log: method, route pattern, status, venue id and request id; never a token, a user id, a name or a body", async () => {
  const env = await pgliteEnv();
  const s = await ok(start(env, STAFF, { tableId: T1, rateId: R_STD, label: "Secret Sam" }), "start");
  await ok(end(env, STAFF, s.tableTime.tableTimeId), "end");
  await refused(env.call(null, "GET", `${V}/floor`), 401, "not-signed-in", "unsigned");
  assert.equal(env.logs.length, 3, "one line per request");
  assert.deepEqual(
    env.logs.map((l) => [l.method, l.route, l.status, l.venueId]),
    [
      ["POST", "POST /api/v1/venues/:venueId/table-time", 200, HALL],
      ["POST", "POST /api/v1/venues/:venueId/table-time/:tableTimeId/end", 200, HALL],
      ["GET", "GET /api/v1/venues/:venueId/floor", 401, HALL],
    ],
  );
  const text = JSON.stringify(env.logs);
  for (const secret of [STAFF, "Secret Sam", s.tableTime.tableTimeId, T1, R_STD, "Bearer"]) assert.ok(!text.includes(secret), `the log holds no ${secret}`);
  await env.close();
});

// ---------------------------------------------------------------------------
// The floor and its running totals (acceptance 4)
// ---------------------------------------------------------------------------

/** Puts the start (and the tab's start) of table time back to `startedMs`, as the database's owner: 0006 lets nobody else. */
async function startedAt(env: Awaited<ReturnType<typeof pgliteEnv>>, tt: { tableTimeId: string; tabId: string }, startedMs: number, endedMs?: number) {
  await env.admin("alter table venue.sessions disable trigger change_session");
  await env.admin("alter table venue.sessions disable trigger keep_ended_session");
  await env.admin("update venue.sessions set started_at = $2::timestamptz where id = $1::uuid or id = $3::uuid", [tt.tableTimeId, new Date(startedMs).toISOString(), tt.tabId]);
  if (endedMs !== undefined) await env.admin("update venue.sessions set ended_at = $2::timestamptz where id = $1::uuid", [tt.tableTimeId, new Date(endedMs).toISOString()]);
  await env.admin("alter table venue.sessions enable trigger keep_ended_session");
  await env.admin("alter table venue.sessions enable trigger change_session");
}

const snapshotOf = (t: FloorTableTime) => ({
  startedAtMs: Date.parse(t.startedAt),
  endedAtMs: t.endedAt === null ? null : Date.parse(t.endedAt),
  hourlyCents: t.hourlyCents,
  peakHourlyCents: t.peakHourlyCents,
  timezone: t.timezone,
  peakDays: t.peakDays,
  peakStartHour: t.peakStartHour,
  peakEndHour: t.peakEndHour,
});

test("the floor's running total equals tableTimeCents at a fixed clock across the peak boundary (Friday 19:30 to 21:15 is $25.50)", async () => {
  const env = await pgliteEnv();
  const s = await ok(start(env, STAFF, { tableId: T1, rateId: R_STD, label: "Sam" }), "start");
  const FRI_1930 = Date.parse("2026-12-12T00:30:00Z");
  const FRI_2115 = Date.parse("2026-12-12T02:15:00Z");
  await startedAt(env, s.tableTime, FRI_1930);
  env.setNow(FRI_2115);
  const f: FloorReply = await ok(floor(env, STAFF), "floor");
  assert.equal(f.asOf, new Date(FRI_2115).toISOString(), "the totals are read at the server's clock");
  assert.deepEqual([f.venueId, f.currency, f.timezone, f.taxRateBp], [HALL, "CAD", "America/Toronto", 1300]);
  const tab = f.tabs.find((t) => t.tabId === s.tab.tabId);
  assert.ok(tab, "the open tab is on the floor");
  const tt = tab.tableTimes.find((t) => t.tableTimeId === s.tableTime.tableTimeId)!;
  assert.equal(tt.startedAt, new Date(FRI_1930).toISOString());
  assert.equal(tt.soFarCents, 2550, "$12.00 for 19:30-20:30 (begins off peak) + 3/4 of $18.00 for 20:30-21:15");
  assert.equal(tt.soFarCents, tableTimeSoFarCents(snapshotOf(tt), FRI_2115), "the same as the domain reads from the reply");
  assert.equal(tab.tableCents, 2550);
  // The phone reads the same number from the snapshot at any clock (POS2).
  env.setNow(FRI_2115 + 45 * 60_000);
  const later = await ok(floor(env, STAFF), "45 minutes on");
  const tt2 = later.tabs.flatMap((t) => t.tableTimes).find((t) => t.tableTimeId === s.tableTime.tableTimeId)!;
  assert.equal(tt2.soFarCents, 1200 + 1800 + 900, "19:30 to 22:00: $12.00 off peak, $18.00 in peak, then half of $18.00 for 21:30-22:00");
  await env.close();
});

test("ended table time on an open tab bills to its end; a tab's total adds every stretch; GET tab agrees with the floor", async () => {
  const env = await pgliteEnv();
  const a = await ok(start(env, STAFF, { tableId: T1, rateId: R_CHEAP }), "a: $8, no peak price");
  const b = await ok(start(env, STAFF, { tableId: T2, rateId: R_STD, tabId: a.tab.tabId }), "b on the same tab");
  const WED_1400 = Date.parse("2026-12-09T19:00:00Z");
  await startedAt(env, { tableTimeId: b.tableTime.tableTimeId, tabId: b.tableTime.tableTimeId }, WED_1400 + 30 * 60_000);
  await startedAt(env, a.tableTime, WED_1400, WED_1400 + 90 * 60_000);
  env.setNow(WED_1400 + 150 * 60_000);
  const f = await ok(floor(env, STAFF), "floor");
  const tab = f.tabs.find((t) => t.tabId === a.tab.tabId)!;
  const byId = new Map(tab.tableTimes.map((t) => [t.tableTimeId, t]));
  assert.equal(byId.get(a.tableTime.tableTimeId)?.soFarCents, 1200, "$8 for 1.5 hours, ended");
  assert.equal(byId.get(b.tableTime.tableTimeId)?.soFarCents, 2400, "$12 for 2 hours on a Wednesday, still running");
  assert.equal(tab.tableCents, 3600);
  assert.deepEqual(tab.tableTimes.map((t) => t.tableTimeId), [a.tableTime.tableTimeId, b.tableTime.tableTimeId], "oldest first");
  const one = await ok(readTab(env, STAFF, a.tab.tabId), "GET tab");
  assert.equal(one.asOf, f.asOf);
  assert.deepEqual(one.tab, tab, "the tab reads the same on its own as on the floor");
  assert.equal(f.tables.find((t) => t.tableId === T2)?.tableTimeId, b.tableTime.tableTimeId);
  assert.equal(f.tables.find((t) => t.tableId === T1)?.tableTimeId, null, "T1's table time ended");
  await env.close();
});

test("the floor lists every table by number with what runs on it, every rate, and open tabs only, oldest first", async () => {
  const env = await pgliteEnv();
  const first = await ok(openTab(env, STAFF, "First"), "first");
  env.setNow(START + 1000);
  const second = await ok(start(env, STAFF, { tableId: T5, rateId: R_STD, label: "Second" }), "second");
  const closed = await ok(openTab(env, STAFF, "Closed"), "closed");
  await env.legacy(STAFF, "update venue.sessions set ended_at = now() where id = $1::uuid", [closed.tab.tabId]);
  const f = await ok(floor(env, STAFF), "floor");
  assert.deepEqual(f.tables.map((t) => [t.number, t.status, t.tableTimeId]), [
    [1, "available", null],
    [2, "available", null],
    [3, "inactive", null],
    [4, "maintenance", null],
    [5, "available", second.tableTime.tableTimeId],
    [6, "available", null],
  ]);
  assert.deepEqual(f.rates.map((r) => [r.label, r.active, r.currency]), [
    ["Standard", true, "CAD"],
    ["Old", false, "CAD"],
    ["Daytime", true, "CAD"],
  ]);
  assert.deepEqual(new Set(f.tabs.map((t) => t.label)), new Set(["First", "Second"]), "the closed tab is not on the floor");
  assert.ok(f.tabs.every((t) => t.endedAt === null));
  void first;
  await env.close();
});

test("an owner sees the same floor as staff; nobody outside sees it, whatever the address", async () => {
  const env = await pgliteEnv();
  await ok(start(env, STAFF, { tableId: T1, rateId: R_STD }), "start");
  const asStaff = await ok(floor(env, STAFF), "staff");
  const asOwner = await ok(floor(env, OWNER), "owner");
  assert.deepEqual(asOwner, asStaff);
  await refused(env.call(STAFF, "GET", `${floorPath(MISSING)}/floor`), 404, "not-found", "no such venue", NO_SUCH_VENUE);
  void T2;
  await env.close();
});
