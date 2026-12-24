// POS4: the venue app's one API file also sends the cash checkout and receipt
// addresses (/tabs/:tabId/checkout, /payments/:paymentId) to the checkout
// routes, next to the floor and menu routes, and everything else to the venue
// routes, as before. The route file imports server-only code that node --test
// can't load here, so this reads its source; the routes themselves are tested
// in packages/api. Written test-first by the Team C Tester.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(new URL("../app/api/v1/[...path]/route.ts", import.meta.url), "utf8");
const dispatch = source.slice(source.indexOf("const route = (request: Request)"));

test("the API file picks the checkout routes by isVenuePosPath, before the venue routes, and keeps the floor and menu routes", () => {
  assert.match(source, /\bhandleVenuePos\b/);
  assert.match(source, /\bisVenuePosPath\b/);
  assert.match(source, /\bhandleVenueMenu\b/);
  assert.match(source, /\bhandleVenueFloor\b/);
  const pos = dispatch.search(/if \(isVenuePosPath\(path\)\) return handleVenuePos\(request, deps\);/);
  const venue = dispatch.search(/return handleVenue\(request, deps\);/);
  assert.ok(pos >= 0 && venue >= 0 && pos < venue, "asked before the venue routes take everything else");
  assert.match(source, /route as POST\b/);
  assert.match(source, /route as GET\b/);
});

test("the API file keeps no checkout rule or SQL of its own", () => {
  assert.doesNotMatch(source, /\b(select|insert|update|delete)\s+(from|into|venue\.)/i);
  assert.doesNotMatch(source, /ledger_entries|venue\.payments|server_checkout_|server_payment_|checkoutTotals/);
});
