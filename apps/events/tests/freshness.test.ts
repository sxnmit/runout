import { test } from "node:test";
import assert from "node:assert/strict";
import { isStale, lastUpdateText, STALE_AFTER_MS } from "../lib/freshness.ts";

test("a screen is live until no update has arrived for 20 seconds", () => {
  const heard = 1_000_000;
  assert.equal(isStale(heard, heard), false);
  assert.equal(isStale(heard, heard + STALE_AFTER_MS - 1), false);
  assert.equal(isStale(heard, heard + STALE_AFTER_MS), true);
  assert.equal(isStale(heard, heard + 10 * 60_000), true);
});

test("nothing is stale before the first copy arrives", () => {
  assert.equal(isStale(null, Date.now()), false);
});

test("the last update is told as a clock time", () => {
  const at = new Date(2026, 11, 12, 21, 42).getTime();
  assert.match(lastUpdateText(at, "en-CA"), /^Last update 9:42\sp\.m\.$/);
  assert.match(lastUpdateText(at, "en-US"), /^Last update 9:42\sPM$/);
});
