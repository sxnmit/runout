// POS3: the phone calls /api/v1 on this app's origin, so the menu and order
// routes (/menu, /tabs/:tabId/lines) are mounted here too, the same way as
// the floor routes: isVenueMenuPath picks them out for handleVenueMenu before
// the venue routes (which share the /api/v1/venues start). The route file
// imports server-only code that node --test can't load here, so this reads
// its source; the routes themselves are tested in packages/api. Written
// test-first by the Team C Tester.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(new URL("../app/api/v1/[...path]/route.ts", import.meta.url), "utf8");
const dispatch = source.slice(source.indexOf("const route = (request: Request)"));

test("the API file imports the menu routes and their address check", () => {
  const imports = source.slice(source.indexOf("import {"), source.indexOf('} from "@runout/api/server"'));
  assert.match(imports, /\bhandleVenueMenu\b/);
  assert.match(imports, /\bisVenueMenuPath\b/);
});

test("menu addresses go to handleVenueMenu with the venue routes' dependencies, asked before the venue routes", () => {
  const menu = dispatch.search(/if \(isVenueMenuPath\(path\)\) return handleVenueMenu\(request, venueDeps\);/);
  const venue = dispatch.search(/if \(isVenuePath\(path\)\) return handleVenue\(request, venueDeps\);/);
  assert.ok(menu >= 0, "the menu routes are dispatched with the venue routes' dependencies");
  assert.ok(venue >= 0, "the venue staff routes are still dispatched");
  assert.ok(menu < venue, "the menu check comes first");
  assert.match(source, /route as DELETE\b/, "DELETE is still exported (taking a line off)");
});

test("the API file keeps no menu rule or SQL of its own", () => {
  assert.doesNotMatch(source, /menu_items|order_lines|server_menu_|server_tab_line/);
});
