// POS3: the venue app's one API file also sends menu and order addresses
// (/menu, /tabs/:tabId/lines) to the menu routes, next to the floor routes,
// and everything else to the venue routes, as before. The route file imports
// server-only code that node --test can't load here, so this reads its
// source; the routes themselves are tested in packages/api. Written
// test-first by the Team C Tester.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(new URL("../app/api/v1/[...path]/route.ts", import.meta.url), "utf8");

test("the API file picks the menu routes by isVenueMenuPath, keeps the floor and venue routes, and still exports DELETE (taking a line off)", () => {
  assert.match(source, /\bhandleVenueMenu\b/);
  assert.match(source, /\bisVenueMenuPath\b/);
  assert.match(source, /\bhandleVenueFloor\b/);
  assert.match(source, /\bisVenueFloorPath\b/);
  assert.match(source, /\bhandleVenue\b(?!Floor|Menu)/, "the venue access routes still go to handleVenue");
  assert.match(source, /route as DELETE\b/);
});

test("the API file keeps no menu rule or SQL of its own", () => {
  assert.doesNotMatch(source, /\b(select|insert|update|delete)\s+(from|into|venue\.)/i);
  assert.doesNotMatch(source, /menu_items|order_lines|server_menu_|server_tab_line/);
});
