// POS3-4 phone test-first (tests/pos34-contract.md) C: the phone calls only POS3's order routes
// and POS4's cash checkout and receipt routes, with exactly their bodies, signed in. It never
// changes the menu and has no card route.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AddLineBody, ChangeLineBody, VoidLineBody } from "@runout/api/venue-menu-contract";
import { CheckoutBody } from "@runout/api/venue-pos-contract";
import { createPosClient } from "../lib/venue/pos-client.ts";
import { addPath, checkoutPath, receiptPath } from "../lib/venue/pos-paths.ts";
import { TAB_ANN, VENUE, fakeServer, ok } from "./pos2-fakes.ts";
import { BEER, LINE_BEER, PAYMENT } from "./pos34-fakes.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const body = { method: "cash", tipCents: 500, expectTotalCents: 7390, tenderedCents: 8000, idempotencyKey: "co-0123456789abcdef" } as const;

test("C1 each call goes to its POS3 or POS4 route with exactly the contract's body", async () => {
  const server = fakeServer(() => ok({}));
  const c = createPosClient(server.api);
  await c.menu(VENUE);
  await c.addLine(VENUE, TAB_ANN, BEER);
  await c.addLine(VENUE, TAB_ANN, BEER, 3);
  await c.changeLine(VENUE, TAB_ANN, LINE_BEER, 4);
  await c.voidLine(VENUE, TAB_ANN, LINE_BEER, "Spilled");
  await c.checkout(VENUE, TAB_ANN, body);
  await c.receipt(VENUE, PAYMENT);
  assert.deepEqual(
    server.sent.map((s) => [s.method, s.path, s.body]),
    [
      ["GET", `/venues/${VENUE}/menu`, undefined],
      ["POST", `/venues/${VENUE}/tabs/${TAB_ANN}/lines`, { menuItemId: BEER }],
      ["POST", `/venues/${VENUE}/tabs/${TAB_ANN}/lines`, { menuItemId: BEER, quantity: 3 }],
      ["PATCH", `/venues/${VENUE}/tabs/${TAB_ANN}/lines/${LINE_BEER}`, { quantity: 4 }],
      ["DELETE", `/venues/${VENUE}/tabs/${TAB_ANN}/lines/${LINE_BEER}`, { reason: "Spilled" }],
      ["POST", `/venues/${VENUE}/tabs/${TAB_ANN}/checkout`, body],
      ["GET", `/venues/${VENUE}/payments/${PAYMENT}`, undefined],
    ],
  );
});

test("C2 every body the client sends passes the server's own strict schema", async () => {
  const server = fakeServer(() => ok({}));
  const c = createPosClient(server.api);
  await c.addLine(VENUE, TAB_ANN, BEER);
  await c.addLine(VENUE, TAB_ANN, BEER, 2);
  await c.changeLine(VENUE, TAB_ANN, LINE_BEER, 2);
  await c.voidLine(VENUE, TAB_ANN, LINE_BEER, "Wrong order");
  await c.checkout(VENUE, TAB_ANN, body);
  const [a1, a2, ch, v, co] = server.sent.map((s) => s.body);
  for (const b of [a1, a2]) assert.ok(AddLineBody.safeParse(b).success, JSON.stringify(b));
  assert.ok(ChangeLineBody.safeParse(ch).success);
  assert.ok(VoidLineBody.safeParse(v).success);
  assert.ok(CheckoutBody.safeParse(co).success);
});

test("C3 every call is signed in: nothing goes out with no token", async () => {
  const server = fakeServer(() => ok({}), { token: null });
  const c = createPosClient(server.api);
  const calls = [
    await c.menu(VENUE),
    await c.addLine(VENUE, TAB_ANN, BEER),
    await c.changeLine(VENUE, TAB_ANN, LINE_BEER, 2),
    await c.voidLine(VENUE, TAB_ANN, LINE_BEER, "Spilled"),
    await c.checkout(VENUE, TAB_ANN, body),
    await c.receipt(VENUE, PAYMENT),
  ];
  assert.deepEqual(server.sent, []);
  for (const call of calls) assert.equal(call.ok ? "ok" : call.code, "not-signed-in");
});

test("C4 every id goes into the path encoded", async () => {
  const server = fakeServer(() => ok({}));
  const c = createPosClient(server.api);
  await c.voidLine("v/1", "t?2", "l#3", "x reason");
  await c.receipt("v/1", "p 4");
  assert.equal(server.sent[0].path, "/venues/v%2F1/tabs/t%3F2/lines/l%233");
  assert.equal(server.sent[1].path, "/venues/v%2F1/payments/p%204");
});

test("C5 the client has these six calls and no other: no menu changes, no card", () => {
  const server = fakeServer(() => ok({}));
  assert.deepEqual(Object.keys(createPosClient(server.api)).sort(), ["addLine", "changeLine", "checkout", "menu", "receipt", "voidLine"]);
  const src = readFileSync(join(here, "lib/venue/pos-client.ts"), "utf8");
  assert.doesNotMatch(src, /\/menu\/\$\{|api\.(post|patch)<[^>]*>\(route`\/venues\/\$\{[^}]+\}\/menu`/, "never POST or PATCH the menu");
  assert.doesNotMatch(src.replace(/^\/\/.*$/gm, ""), /card|stripe|terminal/i, "no card code");
});

test("C6 paths for the new screens, ids encoded", () => {
  assert.equal(addPath(VENUE, TAB_ANN), `/venue/${VENUE}/tab/${TAB_ANN}/add`);
  assert.equal(checkoutPath(VENUE, TAB_ANN), `/venue/${VENUE}/tab/${TAB_ANN}/checkout`);
  assert.equal(receiptPath(VENUE, TAB_ANN, PAYMENT), `/venue/${VENUE}/tab/${TAB_ANN}/receipt/${PAYMENT}`);
  assert.equal(addPath("a/b", "c d"), "/venue/a%2Fb/tab/c%20d/add");
});
