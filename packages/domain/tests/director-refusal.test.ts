// DMS1 test-first (apps/mobile/tests/dms1-contract.md): the sign-up route refusal words, moved
// here from apps/events/lib/director-refusal.ts unchanged.
import test from "node:test";
import assert from "node:assert/strict";
import { NOT_DIRECTOR, refusal } from "../src/director/refusal.ts";

test("a missing or wrong key, and the wrong-key limit, read as not the director and stop asking", () => {
  for (const code of ["no-key", "wrong-key", "rate-limited"]) {
    assert.deepEqual(refusal(code, "Server words."), { error: NOT_DIRECTOR, notDirector: true }, code);
  }
});

test("any other refusal shows the server's words and keeps asking", () => {
  assert.deepEqual(refusal("invalid", "The cap must be a whole number."), { error: "The cap must be a whole number.", notDirector: false });
});
