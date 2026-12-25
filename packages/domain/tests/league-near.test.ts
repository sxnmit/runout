// Leagues near a player: the search a caller may send (league-near.ts). The
// place follows the venue finder's rules and limits; the page is its own.

import test from "node:test";
import assert from "node:assert/strict";
import { checkLeagueNearQuery, LEAGUE_PAGE_SIZE, MAX_LEAGUE_OFFSET, MAX_LEAGUE_PAGE_SIZE } from "../src/league-near.ts";
import { DEFAULT_RADIUS_KM, MAX_RADIUS_KM } from "../src/venue-finder.ts";

test("a point searches by distance with the finder's default radius and the default page", () => {
  assert.deepEqual(checkLeagueNearQuery({ latitude: "43.65", longitude: "-79.38" }), {
    ok: true,
    value: { mode: "near", latitude: 43.65, longitude: -79.38, radiusKm: DEFAULT_RADIUS_KM, limit: LEAGUE_PAGE_SIZE, offset: 0 },
  });
});

test("the radius runs from 1 km to the finder's cap, never past it", () => {
  assert.equal(checkLeagueNearQuery({ latitude: 1, longitude: 1, radiusKm: String(MAX_RADIUS_KM) }).ok, true);
  for (const radiusKm of [String(MAX_RADIUS_KM + 1), "0", "abc", "Infinity"]) {
    const r = checkLeagueNearQuery({ latitude: 1, longitude: 1, radiusKm });
    assert.equal(r.ok, false, radiusKm);
    if (!r.ok) assert.equal(r.field, "radiusKm");
  }
});

test("without a point, a city; with neither, the message names leagues", () => {
  const r = checkLeagueNearQuery({ city: " Toronto " });
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual([r.value.mode, r.value.mode === "city" && r.value.cityKey], ["city", "toronto"]);
  const none = checkLeagueNearQuery({ city: "  " });
  assert.equal(none.ok, false);
  if (!none.ok) {
    assert.equal(none.field, "city");
    assert.match(none.message, /leagues near you/);
  }
});

test("a page holds 1 to 50 leagues and starts from 0 to 1000, in whole numbers", () => {
  const ok = checkLeagueNearQuery({ city: "x", limit: "50", offset: "1000" });
  assert.ok(ok.ok);
  if (ok.ok) assert.deepEqual([ok.value.limit, ok.value.offset], [MAX_LEAGUE_PAGE_SIZE, MAX_LEAGUE_OFFSET]);
  for (const [limit, offset, field] of [
    ["0", null, "limit"],
    ["51", null, "limit"],
    ["2.5", null, "limit"],
    ["1e1", null, "limit"],
    [null, "-1", "offset"],
    [null, "1001", "offset"],
    [null, "ten", "offset"],
  ] as const) {
    const r = checkLeagueNearQuery({ city: "x", limit, offset });
    assert.equal(r.ok, false, `${limit} ${offset}`);
    if (!r.ok) assert.equal(r.field, field);
  }
});
