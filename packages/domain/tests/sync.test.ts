import test from "node:test";
import assert from "node:assert/strict";
import { isNewer } from "../src/sync.ts";

test("the first copy is always shown", () => {
  assert.equal(isNewer({ updatedAt: 0 }, null), true);
});

test("only a later copy replaces the one on screen", () => {
  const seen = { updatedAt: 1000 };
  assert.equal(isNewer({ updatedAt: 1001 }, seen), true);
  assert.equal(isNewer({ updatedAt: 999 }, seen), false, "a slow reply carrying an older state is ignored");
  assert.equal(isNewer({ updatedAt: 1000 }, seen), false, "the same state again changes nothing");
});
