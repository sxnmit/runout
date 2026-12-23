// POS1 fix (POS2 Tester on PR 357): the phone calls /api/v1 on this app's
// origin, so the floor routes (tables, rates, table time, tabs) must be
// mounted here too, the same way as in the venue app: isVenueFloorPath picks
// them out for handleVenueFloor, and every other venue address still goes to
// handleVenue. The route file imports server-only code that node --test can't
// load here, so this reads its source, as apps/venue/tests/api-route.test.ts
// does; the routes themselves are tested in packages/api.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(new URL("../app/api/v1/[...path]/route.ts", import.meta.url), "utf8");
const dispatch = source.slice(source.indexOf("const route = (request: Request)"));

test("the API file imports the floor routes and their address check", () => {
  const imports = source.slice(source.indexOf("import {"), source.indexOf('} from "@runout/api/server"'));
  assert.match(imports, /\bhandleVenueFloor\b/);
  assert.match(imports, /\bisVenueFloorPath\b/);
});

test("floor addresses go to handleVenueFloor, asked before the venue routes (which share the /api/v1/venues start)", () => {
  const floor = dispatch.search(/if \(isVenueFloorPath\(path\)\) return handleVenueFloor\(request, venueDeps\);/);
  const venue = dispatch.search(/if \(isVenuePath\(path\)\) return handleVenue\(request, venueDeps\);/);
  assert.ok(floor >= 0, "the floor routes are dispatched with the venue routes' dependencies");
  assert.ok(venue >= 0, "the venue staff routes are still dispatched");
  assert.ok(floor < venue, "the floor check comes first");
  for (const method of ["GET", "POST", "PATCH"]) assert.match(source, new RegExp(`route as ${method}\\b`), `${method} is still exported`);
});

test("the API file keeps no floor rule or SQL of its own", () => {
  assert.doesNotMatch(source, /venue\.sessions|start_session|server_floor_/);
});
