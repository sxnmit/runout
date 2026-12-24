// POS4: the cash checkout and receipt routes on PGlite built from the real
// migrations, as runout_server, with tokens signed the way Supabase signs
// them. Written test-first by the Team C Tester; the contract is
// ../src/venue-pos-contract.ts. The acceptance cases (venue-pos-shared.ts
// POS_CASES) run here and on Postgres 16 (venue-pos-postgres.test.ts); this
// file adds the addresses, the HTTP steps, the strict body, the log and the
// request count. Real races (two staff closing one tab at once, the same key
// at once, a checkout against adds, voids and table time, no deadlock):
// venue-pos-races.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import { handleVenue, handleVenueFloor, handleVenueMenu, handleVenuePos, isVenueFloorPath, isVenueMenuPath, isVenuePath, isVenuePosPath } from "../src/server/index.ts";
import { HALL, MANAGER, MISSING, ok, OWNER, pgliteEnv, refused, send, STAFF, START, token } from "./venue-floor-shared.ts";
import { billedTab, cash, checkout, colaTab, paymentCount, POS_CASES, POS_SEED_SQL, posCall, posRows, receiptOf, V } from "./venue-pos-shared.ts";

const posEnv = () => pgliteEnv(POS_SEED_SQL);

for (const [name, run] of POS_CASES) {
  test(`PGlite: ${name}`, async () => {
    const env = await posEnv();
    try {
      await run(env);
      assert.deepEqual(env.reports, [], "no server error reported");
    } finally {
      await env.close();
    }
  });
}

// ---------------------------------------------------------------------------
// Addresses: the checkout routes are their own; the floor, menu and venue routes are as they were
// ---------------------------------------------------------------------------

const POS_PATHS = [`${V}/tabs/${MISSING}/checkout`, `${V}/payments/${MISSING}`, `${V}/tabs/${MISSING}/checkout/`, `${V}/payments/x`];

test("isVenuePosPath: every checkout and receipt address and nothing else; the floor, menu and venue checks claim none of them", () => {
  for (const p of POS_PATHS) {
    assert.equal(isVenuePosPath(p), true, p);
    assert.equal(isVenueFloorPath(p), false, `${p} is not a floor route`);
    assert.equal(isVenueMenuPath(p), false, `${p} is not a menu route`);
    assert.equal(isVenuePath(p), false, `${p} is not a venue access route`);
  }
  for (const p of [
    "/api/v1/venues",
    V,
    `${V}/floor`,
    `${V}/tabs`,
    `${V}/tabs/${MISSING}`,
    `${V}/tabs/${MISSING}/lines`,
    `${V}/menu`,
    `${V}/payments`,
    `${V}/payments/${MISSING}/refund`,
    `${V}/tabs/${MISSING}/checkout/x`,
    `${V}/tabs/checkout`,
    `${V}/checkout`,
    "/api/v1/venues/payments/x",
    "/api/v1/payments/x",
  ]) {
    assert.equal(isVenuePosPath(p), false, p);
  }
});

test("the floor, menu and venue routes are unchanged: each answers 404 for checkout and receipt addresses", async () => {
  const env = await posEnv();
  for (const p of POS_PATHS) {
    for (const handler of [handleVenueFloor, handleVenueMenu, handleVenue]) {
      const s = await send(handler, env.deps, env.now(), STAFF, "POST", p, {});
      assert.equal(s.status, 404, p);
      assert.equal(s.error?.code, "not-found");
    }
  }
  assert.equal(await paymentCount(env), 0);
  await env.close();
});

test("unknown checkout addresses and methods are 404, and no payment is ever changed or deleted through them", async () => {
  const env = await posEnv();
  const tab = await colaTab(env);
  const paid = await ok(checkout(env, STAFF, tab.tabId, cash(tab.totalCents, "methods-1")), "pay");
  const id = paid.receipt.paymentId;
  const rows = await posRows(env);
  for (const [method, path] of [
    ["GET", `${V}/tabs/${tab.tabId}/checkout`],
    ["PUT", `${V}/tabs/${tab.tabId}/checkout`],
    ["PATCH", `${V}/tabs/${tab.tabId}/checkout`],
    ["DELETE", `${V}/tabs/${tab.tabId}/checkout`],
    ["POST", `${V}/payments/${id}`],
    ["PUT", `${V}/payments/${id}`],
    ["PATCH", `${V}/payments/${id}`],
    ["DELETE", `${V}/payments/${id}`],
  ]) {
    await refused(posCall(env, OWNER, method, path, method === "GET" ? undefined : { amountCents: 0 }), 404, "not-found", `${method} ${path}`);
  }
  assert.equal(await posRows(env), rows);
  await env.close();
});

// ---------------------------------------------------------------------------
// The HTTP steps, in venue-menu-handle.ts's order
// ---------------------------------------------------------------------------

test("no sign-in, or a bad one: 401 before anything is read or written; every answer carries no-store", async () => {
  const env = await posEnv();
  const tab = await colaTab(env);
  const bad = await posCall(env, null, "POST", `${V}/tabs/${tab.tabId}/checkout`, cash(tab.totalCents, "unsigned-1"));
  assert.equal(bad.status, 401);
  assert.equal(bad.error?.code, "not-signed-in");
  assert.match(bad.headers.get("cache-control") ?? "", /no-store/);
  const forged = await handleVenuePos(
    new Request(`http://localhost${V}/tabs/${tab.tabId}/checkout`, {
      method: "POST",
      headers: { authorization: "Bearer not.a.token", "content-type": "application/json" },
      body: JSON.stringify(cash(tab.totalCents, "forged-1")),
    }),
    env.deps,
  );
  assert.equal(forged.status, 401);
  const expired = await handleVenuePos(
    new Request(`http://localhost${V}/tabs/${tab.tabId}/checkout`, {
      method: "POST",
      headers: { authorization: `Bearer ${await token(STAFF, env.now() - 2 * 3_600_000)}`, "content-type": "application/json" },
      body: JSON.stringify(cash(tab.totalCents, "expired-1")),
    }),
    env.deps,
  );
  assert.equal(expired.status, 401);
  assert.equal(await paymentCount(env), 0, "nothing paid without a sign-in");
  const good = await checkout(env, STAFF, tab.tabId, cash(tab.totalCents, "signed-1"));
  assert.equal(good.status, 200);
  assert.match(good.headers.get("cache-control") ?? "", /no-store/, "a payment: never cached");
  const read = await receiptOf(env, STAFF, good.data.receipt.paymentId);
  assert.equal(read.status, 200);
  assert.match(read.headers.get("cache-control") ?? "", /no-store/, "a receipt: never cached");
  const refusedOne = await checkout(env, STAFF, tab.tabId, cash(tab.totalCents, "signed-2"));
  assert.equal(refusedOne.status, 409);
  assert.match(refusedOne.headers.get("cache-control") ?? "", /no-store/);
  await env.close();
});

test("without the database, the limits' secret or the sign-in keys, every checkout route answers 503 use-legacy and writes nothing", async () => {
  const env = await posEnv();
  const tab = await colaTab(env);
  for (const missing of ["store", "limits", "auth"] as const) {
    const deps = { ...env.deps, [missing]: null };
    for (const [method, path, body] of [
      ["POST", `${V}/tabs/${tab.tabId}/checkout`, cash(tab.totalCents, `legacy-${missing}`)],
      ["GET", `${V}/payments/${MISSING}`, undefined],
    ] as const) {
      const s = await send(handleVenuePos, deps, env.now(), STAFF, method, path, body);
      assert.equal(s.status, 503, `${missing} ${method} ${path}`);
      assert.equal(s.error?.code, "use-legacy");
    }
  }
  assert.equal(await paymentCount(env), 0);
  await env.close();
});

test("a store without the checkout part answers 503 use-legacy, not a server error", async () => {
  const env = await posEnv();
  const tab = await colaTab(env);
  const deps = { ...env.deps, store: { ...env.deps.store!, pos: undefined } as typeof env.deps.store };
  for (const [method, path, body] of [
    ["POST", `${V}/tabs/${tab.tabId}/checkout`, cash(tab.totalCents, "no-pos-part-1")],
    ["GET", `${V}/payments/${MISSING}`, undefined],
  ] as const) {
    const s = await send(handleVenuePos, deps, env.now(), STAFF, method, path, body);
    assert.equal(s.status, 503, `${method} ${path}`);
    assert.equal(s.error?.code, "use-legacy");
  }
  assert.deepEqual(env.reports, []);
  assert.equal(await paymentCount(env), 0);
  await env.close();
});

test("the checkout body: JSON only (415), parsed (400), small (413), strict (400 naming the field); nothing is paid", async () => {
  const env = await posEnv();
  const tab = await colaTab(env);
  const path = `${V}/tabs/${tab.tabId}/checkout`;
  const good = cash(tab.totalCents, "body-check-1");
  await refused(posCall(env, STAFF, "POST", path), 415, "unsupported-media-type", "no body");
  await refused(posCall(env, STAFF, "POST", path, undefined, { text: "method=cash", contentType: "text/plain" }), 415, "unsupported-media-type", "text");
  await refused(posCall(env, STAFF, "POST", path, undefined, { text: "{", contentType: "application/json" }), 400, "invalid", "broken JSON");
  await refused(posCall(env, STAFF, "POST", path, undefined, { text: JSON.stringify({ ...good, idempotencyKey: "x".repeat(10_000) }), contentType: "application/json" }), 413, "too-large", "big");
  await refused(posCall(env, STAFF, "POST", path, ["cash"]), 400, "invalid", "not an object");
  for (const [what, body, field] of [
    ["a card (POS5)", { ...good, method: "card" }, "method"],
    ["no method", { tipCents: 0, expectTotalCents: tab.totalCents, tenderedCents: tab.totalCents, idempotencyKey: "body-check-1" }, "method"],
    ["a negative tip", { ...good, tipCents: -1 }, "tipCents"],
    ["a fractional tip", { ...good, tipCents: 0.5 }, "tipCents"],
    ["a tip over $1,000", { ...good, tipCents: 100_001 }, "tipCents"],
    ["a tip as text", { ...good, tipCents: "0" }, "tipCents"],
    ["no tip", { method: "cash", expectTotalCents: tab.totalCents, tenderedCents: tab.totalCents, idempotencyKey: "body-check-1" }, "tipCents"],
    ["no expected total", { method: "cash", tipCents: 0, tenderedCents: tab.totalCents, idempotencyKey: "body-check-1" }, "expectTotalCents"],
    ["a negative expected total", { ...good, expectTotalCents: -339 }, "expectTotalCents"],
    ["dollars, not cents", { ...good, expectTotalCents: 3.39 }, "expectTotalCents"],
    ["no tendered amount", { method: "cash", tipCents: 0, expectTotalCents: tab.totalCents, idempotencyKey: "body-check-1" }, "tenderedCents"],
    ["less handed over than the total", { ...good, tenderedCents: tab.totalCents - 5 }, "tenderedCents"],
    ["a fractional amount handed over", { ...good, tenderedCents: tab.totalCents + 0.5 }, "tenderedCents"],
    ["no key", { method: "cash", tipCents: 0, expectTotalCents: tab.totalCents, tenderedCents: tab.totalCents }, "idempotencyKey"],
    ["a short key", { ...good, idempotencyKey: "abc" }, "idempotencyKey"],
    ["a long key", { ...good, idempotencyKey: "k".repeat(65) }, "idempotencyKey"],
    ["a key with a space", { ...good, idempotencyKey: "body check 1" }, "idempotencyKey"],
    ["a key as a number", { ...good, idempotencyKey: 12345678 }, "idempotencyKey"],
    ["the caller's own amount", { ...good, amountCents: 1 }, ""],
    ["a currency", { ...good, currency: "USD" }, ""],
    ["a venue", { ...good, venueId: HALL }, ""],
    ["who took it", { ...good, createdBy: OWNER }, ""],
    ["a total", { ...good, totalCents: 1 }, ""],
    ["the change", { ...good, changeCents: 0 }, ""],
    ["a rounding", { ...good, roundingCents: 0 }, ""],
    ["a payment intent", { ...good, stripePaymentIntentId: "pi_123" }, ""],
  ] as const) {
    const s = await refused(checkout(env, STAFF, tab.tabId, body as Record<string, unknown>), 400, "invalid", what);
    if (field) assert.equal(s.error?.fields?.[0]?.path, field, `${what}: names ${field}`);
    else assert.ok((s.error?.fields?.length ?? 0) > 0, `${what}: says which key`);
  }
  assert.equal(await paymentCount(env), 0, "nothing paid");
  await ok(checkout(env, STAFF, tab.tabId, good), "the good body pays");
  await env.close();
});

test("the request log: method, route pattern, status, venue id; never a token, a user id, a tab or payment id, a key, a name or an amount", async () => {
  const env = await posEnv();
  const tab = await billedTab(env, "Secret Sam");
  const before = env.logs.length;
  await refused(checkout(env, STAFF, tab.tabId, cash(tab.totalCents - 1, "secret-key-stale")), 409, "conflict", "stale");
  const paid = await ok(checkout(env, STAFF, tab.tabId, cash(tab.totalCents, "secret-key-1")), "pay");
  await ok(receiptOf(env, MANAGER, paid.receipt.paymentId), "read");
  await refused(posCall(env, null, "GET", `${V}/payments/${paid.receipt.paymentId}`), 401, "not-signed-in", "unsigned");
  const mine = env.logs.slice(before);
  assert.deepEqual(
    mine.map((l) => [l.method, l.route, l.status, l.venueId]),
    [
      ["POST", "POST /api/v1/venues/:venueId/tabs/:tabId/checkout", 409, HALL],
      ["POST", "POST /api/v1/venues/:venueId/tabs/:tabId/checkout", 200, HALL],
      ["GET", "GET /api/v1/venues/:venueId/payments/:paymentId", 200, HALL],
      ["GET", "GET /api/v1/venues/:venueId/payments/:paymentId", 401, HALL],
    ],
  );
  const text = JSON.stringify(mine);
  for (const secret of [STAFF, MANAGER, "Secret Sam", tab.tabId, paid.receipt.paymentId, "secret-key", String(tab.totalCents), "Bearer"]) {
    assert.ok(!text.includes(secret), `the log holds no ${secret}`);
  }
  await env.close();
});

// ---------------------------------------------------------------------------
// The request count: the floor's own (floor:<user>), shared with the floor and menu routes
// ---------------------------------------------------------------------------

test("every signed-in checkout or receipt request adds one to the user's floor count (the same counter phone), not to the staff count", async () => {
  const env = await posEnv();
  env.setNow(START + 1_000);
  const tab = await colaTab(env, "Count", MANAGER); // two floor and menu requests by the manager
  const paid = await ok(checkout(env, OWNER, tab.tabId, cash(tab.totalCents, "count-01")), "pay");
  await ok(receiptOf(env, OWNER, paid.receipt.paymentId), "read");
  await refused(checkout(env, OWNER, tab.tabId, cash(tab.totalCents, "count-02")), 409, "conflict", "a refused request counts too");
  const rows = await env.admin("select bucket, count from public.api_limits where bucket like 'floor:%' or bucket like 'staff:%' order by count");
  assert.ok(rows.every((r) => String(r.bucket).startsWith("floor:")), `only floor buckets: ${JSON.stringify(rows.map((r) => r.bucket))}`);
  assert.deepEqual(rows.map((r) => Number(r.count)), [2, 3], "the manager's tab and line; the owner's checkout, receipt and refused checkout");
  await env.close();
});
