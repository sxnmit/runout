// POS4: the phone calls /api/v1 on this app's origin, so the cash checkout and
// receipt routes (/tabs/:tabId/checkout, /payments/:paymentId) are mounted
// here too, the same way as the floor and menu routes: isVenuePosPath picks
// them out for handleVenuePos before the venue routes (which share the
// /api/v1/venues start). The route file imports server-only code that node
// --test can't load here, so this reads its source; the routes themselves are
// tested in packages/api. Written test-first by the Team C Tester.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(new URL("../app/api/v1/[...path]/route.ts", import.meta.url), "utf8");
const dispatch = source.slice(source.indexOf("const route = (request: Request)"));

test("the API file imports the checkout routes and their address check", () => {
  const imports = source.slice(source.indexOf("import {"), source.indexOf('} from "@runout/api/server"'));
  assert.match(imports, /\bhandleVenuePos\b/);
  assert.match(imports, /\bisVenuePosPath\b/);
});

test("checkout and receipt addresses go to handleVenuePos with the venue routes' dependencies, asked before the venue routes", () => {
  const pos = dispatch.search(/if \(isVenuePosPath\(path\)\) return handleVenuePos\(request, venueDeps\);/);
  const venue = dispatch.search(/if \(isVenuePath\(path\)\) return handleVenue\(request, venueDeps\);/);
  assert.ok(pos >= 0, "the checkout routes are dispatched with the venue routes' dependencies");
  assert.ok(venue >= 0, "the venue staff routes are still dispatched");
  assert.ok(pos < venue, "the checkout check comes first");
  assert.match(source, /route as POST\b/);
  assert.match(source, /route as GET\b/);
});

test("the API file keeps no checkout rule or SQL of its own", () => {
  assert.doesNotMatch(source, /ledger_entries|venue\.payments|server_checkout_|server_payment_|checkoutTotals/);
});
