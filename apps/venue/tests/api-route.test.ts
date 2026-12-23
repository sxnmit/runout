// POS1: the venue app's one API file sends floor addresses to the floor
// routes and everything else to the venue routes, as before. The route file
// imports server-only code that node --test can't load here, so this reads
// its source; the routes themselves are tested in packages/api. Written
// test-first by the Team C Tester.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(new URL("../app/api/v1/[...path]/route.ts", import.meta.url), "utf8");

test("the API file picks the floor routes by isVenueFloorPath and keeps handleVenue for the rest", () => {
  assert.match(source, /\bhandleVenueFloor\b/);
  assert.match(source, /\bisVenueFloorPath\b/);
  assert.match(source, /\bhandleVenue\b(?!Floor)/, "the venue access routes still go to handleVenue");
  for (const method of ["GET", "POST", "PATCH"]) assert.match(source, new RegExp(`\\b${method}\\b`), `${method} is still exported`);
});

test("the API file keeps no rule or SQL of its own: it only builds dependencies and dispatches", () => {
  assert.doesNotMatch(source, /\b(select|insert|update|delete)\s+(from|into|venue\.)/i);
  assert.doesNotMatch(source, /venue\.sessions|start_session|server_floor_/);
});
