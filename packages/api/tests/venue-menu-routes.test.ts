// POS3: the menu and order routes on PGlite built from the real migrations,
// as runout_server, with tokens signed the way Supabase signs them. Written
// test-first by the Team C Tester; the contract is ../src/venue-menu-contract.ts.
// The acceptance cases (venue-menu-shared.ts MENU_CASES) run here and on
// Postgres 16 (venue-menu-postgres.test.ts); this file adds the addresses,
// the HTTP steps, the log and the request count. Real races (two adds at
// once never take stock below zero, no deadlock): venue-menu-races.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import { handleVenue, handleVenueFloor, handleVenueMenu, isVenueFloorPath, isVenueMenuPath, isVenuePath } from "../src/server/index.ts";
import { HALL, MANAGER, MISSING, ok, pgliteEnv, R_STD, refused, send, STAFF, START, T1, token } from "./venue-floor-shared.ts";
import { addItem, addLine, changeLine, I_BEER, I_COLA, MENU_CASES, MENU_SEED_SQL, menuCall, newTab, readMenu, removeLine, V } from "./venue-menu-shared.ts";

const menuEnv = () => pgliteEnv(MENU_SEED_SQL);

for (const [name, run] of MENU_CASES) {
  test(`PGlite: ${name}`, async () => {
    const env = await menuEnv();
    try {
      await run(env);
      assert.deepEqual(env.reports, [], "no server error reported");
    } finally {
      await env.close();
    }
  });
}

// ---------------------------------------------------------------------------
// Addresses: the menu routes are their own; the floor and venue routes are as they were
// ---------------------------------------------------------------------------

const MENU_PATHS = [`${V}/menu`, `${V}/menu/${I_COLA}`, `${V}/tabs/${MISSING}/lines`, `${V}/tabs/${MISSING}/lines/${MISSING}`, `${V}/menu/`];

test("isVenueMenuPath: every menu and order address and nothing else; the floor and venue checks claim none of them", () => {
  for (const p of MENU_PATHS) {
    assert.equal(isVenueMenuPath(p), true, p);
    assert.equal(isVenueFloorPath(p), false, `${p} is not a floor route`);
    assert.equal(isVenuePath(p), false, `${p} is not a venue access route`);
  }
  for (const p of [
    "/api/v1/venues",
    V,
    `${V}/floor`,
    `${V}/tabs`,
    `${V}/tabs/${MISSING}`,
    `${V}/tables/${MISSING}`,
    `${V}/staff`,
    `${V}/menux`,
    `${V}/menu/${I_COLA}/lines`,
    `${V}/tabs/${MISSING}/lines/${MISSING}/x`,
    `${V}/tabs/lines`,
    "/api/v1/venues/menu",
    "/api/v1/menu",
  ]) {
    assert.equal(isVenueMenuPath(p), false, p);
  }
});

test("the floor and venue routes are unchanged: both answer 404 for menu addresses", async () => {
  const env = await menuEnv();
  for (const p of MENU_PATHS) {
    for (const handler of [handleVenueFloor, handleVenue]) {
      const s = await send(handler, env.deps, env.now(), STAFF, "GET", p);
      assert.equal(s.status, 404, p);
      assert.equal(s.error?.code, "not-found");
    }
  }
  await env.close();
});

test("unknown menu addresses and methods are 404, and no item is ever deleted through them", async () => {
  const env = await menuEnv();
  const tab = await newTab(env);
  const line = await ok(addLine(env, STAFF, tab, { menuItemId: I_COLA }), "cola");
  for (const [method, path] of [
    ["DELETE", `${V}/menu/${I_COLA}`],
    ["PUT", `${V}/menu/${I_COLA}`],
    ["PATCH", `${V}/menu`],
    ["DELETE", `${V}/menu`],
    ["GET", `${V}/menu/${I_COLA}`],
    ["GET", `${V}/tabs/${tab}/lines`],
    ["DELETE", `${V}/tabs/${tab}/lines`],
    ["PATCH", `${V}/tabs/${tab}/lines`],
    ["PUT", `${V}/tabs/${tab}/lines/${line.line.lineId}`],
    ["GET", `${V}/tabs/${tab}/lines/${line.line.lineId}`],
    ["POST", `${V}/tabs/${tab}/lines/${line.line.lineId}`],
  ]) {
    await refused(menuCall(env, MANAGER, method, path), 404, "not-found", `${method} ${path}`);
  }
  assert.deepEqual(await env.admin("select count(*)::int as n from venue.menu_items"), [{ n: 5 }]);
  assert.deepEqual(await env.admin("select count(*)::int as n from venue.order_lines where removed_at is null"), [{ n: 1 }]);
  await env.close();
});

// ---------------------------------------------------------------------------
// The HTTP steps, in venue-floor-handle.ts's order
// ---------------------------------------------------------------------------

test("no sign-in, or a bad one: 401 before anything is read; every answer carries no-store", async () => {
  const env = await menuEnv();
  const bad = await menuCall(env, null, "GET", `${V}/menu`);
  assert.equal(bad.status, 401);
  assert.equal(bad.error?.code, "not-signed-in");
  assert.match(bad.headers.get("cache-control") ?? "", /no-store/);
  const forged = await handleVenueMenu(new Request(`http://localhost${V}/menu`, { headers: { authorization: "Bearer not.a.token" } }), env.deps);
  assert.equal(forged.status, 401);
  const expired = await handleVenueMenu(
    new Request(`http://localhost${V}/menu`, { headers: { authorization: `Bearer ${await token(STAFF, env.now() - 2 * 3_600_000)}` } }),
    env.deps,
  );
  assert.equal(expired.status, 401);
  const good = await readMenu(env, STAFF);
  assert.equal(good.status, 200);
  assert.match(good.headers.get("cache-control") ?? "", /no-store/, "prices and tabs: never cached");
  const tab = await newTab(env);
  const added = await addLine(env, STAFF, tab, { menuItemId: I_COLA });
  assert.equal(added.status, 200);
  assert.match(added.headers.get("cache-control") ?? "", /no-store/);
  await env.close();
});

test("without the database, the limits' secret or the sign-in keys, every menu route answers 503 use-legacy and writes nothing", async () => {
  const env = await menuEnv();
  const tab = await newTab(env);
  for (const missing of ["store", "limits", "auth"] as const) {
    const deps = { ...env.deps, [missing]: null };
    for (const [method, path, body] of [
      ["GET", `${V}/menu`, undefined],
      ["POST", `${V}/menu`, { name: "X", priceCents: 1 }],
      ["PATCH", `${V}/menu/${I_COLA}`, { priceCents: 1 }],
      ["POST", `${V}/tabs/${tab}/lines`, { menuItemId: I_COLA }],
      ["PATCH", `${V}/tabs/${tab}/lines/${MISSING}`, { quantity: 2 }],
      ["DELETE", `${V}/tabs/${tab}/lines/${MISSING}`, { reason: "Why" }],
    ] as const) {
      const s = await send(handleVenueMenu, deps, env.now(), STAFF, method, path, body);
      assert.equal(s.status, 503, `${missing} ${method} ${path}`);
      assert.equal(s.error?.code, "use-legacy");
    }
  }
  assert.deepEqual(await env.admin("select count(*)::int as n from venue.order_lines"), [{ n: 0 }]);
  assert.deepEqual(await env.admin("select count(*)::int as n from venue.menu_items"), [{ n: 5 }]);
  await env.close();
});

test("a store without the menu part answers 503 use-legacy, not a server error", async () => {
  const env = await menuEnv();
  const deps = { ...env.deps, store: { ...env.deps.store!, menu: undefined } as typeof env.deps.store };
  const s = await send(handleVenueMenu, deps, env.now(), STAFF, "GET", `${V}/menu`);
  assert.equal(s.status, 503);
  assert.equal(s.error?.code, "use-legacy");
  assert.deepEqual(env.reports, []);
  await env.close();
});

test("bodies: JSON only (415), parsed (400), small (413), strict (400 with the field)", async () => {
  const env = await menuEnv();
  const tab = await newTab(env);
  await refused(menuCall(env, MANAGER, "POST", `${V}/menu`, undefined, { text: "name=X", contentType: "text/plain" }), 415, "unsupported-media-type", "text");
  await refused(menuCall(env, MANAGER, "POST", `${V}/menu`, undefined, { text: "{", contentType: "application/json" }), 400, "invalid", "broken JSON");
  await refused(
    menuCall(env, MANAGER, "POST", `${V}/menu`, undefined, { text: JSON.stringify({ name: "x".repeat(10_000), priceCents: 1 }), contentType: "application/json" }),
    413,
    "too-large",
    "big",
  );
  await refused(addItem(env, MANAGER, ["X"] as unknown as Record<string, unknown>), 400, "invalid", "not an object");
  await refused(menuCall(env, STAFF, "POST", `${V}/tabs/${tab}/lines`, undefined, { text: "{", contentType: "application/json" }), 400, "invalid", "broken line");
  await refused(menuCall(env, STAFF, "POST", `${V}/tabs/${tab}/lines`, undefined, { text: "item", contentType: null }), 415, "unsupported-media-type", "no type");
  assert.deepEqual(await env.admin("select count(*)::int as n from venue.order_lines"), [{ n: 0 }]);
  await env.close();
});

test("a void and a quantity edit read their JSON body as every change does: no type 415, broken 400, too big 413; then exactly that line's stock moves", async () => {
  const env = await menuEnv();
  const tab = await newTab(env);
  const line = await ok(addLine(env, STAFF, tab, { menuItemId: I_BEER, quantity: 2 }), "beers");
  const path = `${V}/tabs/${tab}/lines/${line.line.lineId}`;
  for (const method of ["DELETE", "PATCH"]) {
    await refused(menuCall(env, STAFF, method, path, undefined, { text: "reason=Spilled", contentType: "text/plain" }), 415, "unsupported-media-type", `${method} text`);
    await refused(menuCall(env, STAFF, method, path, undefined, { text: "{", contentType: "application/json" }), 400, "invalid", `${method} broken JSON`);
    await refused(
      menuCall(env, STAFF, method, path, undefined, { text: JSON.stringify({ reason: "x".repeat(10_000), quantity: 1 }), contentType: "application/json" }),
      413,
      "too-large",
      `${method} big`,
    );
  }
  assert.deepEqual(await env.admin("select stock_quantity::int as s from venue.menu_items where id = $1::uuid", [I_BEER]), [{ s: 3 }], "nothing moved yet");
  await ok(changeLine(env, STAFF, tab, line.line.lineId, { quantity: 3 }), "one more");
  assert.deepEqual(await env.admin("select stock_quantity::int as s from venue.menu_items where id = $1::uuid", [I_BEER]), [{ s: 2 }], "exactly one more taken");
  await ok(removeLine(env, STAFF, tab, line.line.lineId, HALL, "Spilled"), "void");
  assert.deepEqual(await env.admin("select stock_quantity::int as s from venue.menu_items where id = $1::uuid", [I_BEER]), [{ s: 5 }], "exactly the line's three back");
  await env.close();
});

test("the request log for a quantity edit and a void: route patterns and statuses; never the reason, a user id or a line id", async () => {
  const env = await menuEnv();
  const tab = await newTab(env);
  const line = await ok(addLine(env, STAFF, tab, { menuItemId: I_BEER }), "beer");
  const before = env.logs.length;
  await ok(changeLine(env, STAFF, tab, line.line.lineId, { quantity: 2 }), "two");
  await refused(changeLine(env, STAFF, tab, line.line.lineId, { quantity: 0 }), 400, "invalid", "zero");
  await ok(removeLine(env, MANAGER, tab, line.line.lineId, HALL, "Sam asked to take it off"), "void");
  const mine = env.logs.slice(before);
  assert.deepEqual(
    mine.map((l) => [l.method, l.route, l.status, l.venueId]),
    [
      ["PATCH", "PATCH /api/v1/venues/:venueId/tabs/:tabId/lines/:lineId", 200, HALL],
      ["PATCH", "PATCH /api/v1/venues/:venueId/tabs/:tabId/lines/:lineId", 400, HALL],
      ["DELETE", "DELETE /api/v1/venues/:venueId/tabs/:tabId/lines/:lineId", 200, HALL],
    ],
  );
  const text = JSON.stringify(mine);
  for (const secret of ["Sam asked", STAFF, MANAGER, line.line.lineId, tab, "Bearer"]) assert.ok(!text.includes(secret), `the log holds no ${secret}`);
  await env.close();
});

test("the request log: method, route pattern, status, venue id and request id; never a token, a user id, an item name or a body", async () => {
  const env = await menuEnv();
  const tab = await newTab(env, "Secret Sam");
  const before = env.logs.length;
  const item = await ok(addItem(env, MANAGER, { name: "Secret sauce", priceCents: 200 }), "add");
  const line = await ok(addLine(env, STAFF, tab, { menuItemId: item.item.menuItemId, quantity: 3 }), "line");
  await ok(removeLine(env, STAFF, tab, line.line.lineId), "off");
  await refused(menuCall(env, null, "GET", `${V}/menu`), 401, "not-signed-in", "unsigned");
  const mine = env.logs.slice(before);
  assert.deepEqual(
    mine.map((l) => [l.method, l.route, l.status, l.venueId]),
    [
      ["POST", "POST /api/v1/venues/:venueId/menu", 200, HALL],
      ["POST", "POST /api/v1/venues/:venueId/tabs/:tabId/lines", 200, HALL],
      ["DELETE", "DELETE /api/v1/venues/:venueId/tabs/:tabId/lines/:lineId", 200, HALL],
      ["GET", "GET /api/v1/venues/:venueId/menu", 401, HALL],
    ],
  );
  const text = JSON.stringify(mine);
  for (const secret of [STAFF, MANAGER, "Secret sauce", "Secret Sam", item.item.menuItemId, line.line.lineId, tab, "Bearer"]) {
    assert.ok(!text.includes(secret), `the log holds no ${secret}`);
  }
  await env.close();
});

// ---------------------------------------------------------------------------
// The request count: the floor's own (floor:<user>), shared with the floor routes
// ---------------------------------------------------------------------------

test("every signed-in menu request adds one to the user's floor count (the same counter phone), not to the staff count", async () => {
  const env = await menuEnv();
  env.setNow(START + 1_000);
  const tab = await newTab(env); // one floor request
  await ok(readMenu(env, MANAGER), "menu");
  await ok(addLine(env, MANAGER, tab, { menuItemId: I_COLA }), "line");
  await refused(addItem(env, STAFF, { name: "X", priceCents: 1 }), 403, "forbidden", "a refused request counts too");
  const rows = await env.admin("select bucket, count from public.api_limits where bucket like 'floor:%' or bucket like 'staff:%' order by count");
  assert.ok(rows.every((r) => String(r.bucket).startsWith("floor:")), `only floor buckets: ${JSON.stringify(rows.map((r) => r.bucket))}`);
  assert.deepEqual(rows.map((r) => Number(r.count)), [2, 2], "the manager's two menu requests; the staff member's tab and refused add");
  await env.close();
});

test("start, then an add on the same tab: the floor's replies and the menu's agree on the tab", async () => {
  const env = await menuEnv();
  const started = await ok(
    env.call<{ tab: { tabId: string; itemsCents: number; lines: unknown[] } }>(STAFF, "POST", `${V}/table-time`, { tableId: T1, rateId: R_STD }),
    "start",
  );
  assert.deepEqual([started.tab.itemsCents, started.tab.lines], [0, []], "a new tab has no lines");
  const r = await ok(addLine(env, STAFF, started.tab.tabId, { menuItemId: I_BEER, quantity: 2 }), "beers");
  assert.equal(r.tab.tableTimes.length, 1, "the tab in the line's reply has its table time too");
  assert.equal(r.tab.itemsCents, 1500);
  await env.close();
});
