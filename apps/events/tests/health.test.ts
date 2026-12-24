import { test } from "node:test";
import assert from "node:assert/strict";
import { judgeProbe, PROBE } from "../lib/health.ts";

test("a wrong-key refusal from Postgres means the database is up", () => {
  assert.deepEqual(judgeProbe(400, { code: "P0001", message: "wrong key" }), { ok: true });
});

test("anything else means the database is not answering", () => {
  // PostgREST's own codes when it cannot reach Postgres.
  assert.deepEqual(judgeProbe(503, { code: "PGRST001" }), { ok: false, reason: "database" });
  assert.deepEqual(judgeProbe(504, { code: "PGRST002" }), { ok: false, reason: "database" });
  // A success would mean the probe event exists, which it never should.
  assert.deepEqual(judgeProbe(200, { private: null }), { ok: false, reason: "database" });
  assert.deepEqual(judgeProbe(400, null), { ok: false, reason: "database" });
  assert.deepEqual(judgeProbe(502, "Bad gateway"), { ok: false, reason: "database" });
});

test("the probe can never be registered: save_tournament refuses both its id and its key", () => {
  assert.doesNotMatch(PROBE.p_id, /^[a-z0-9]{6,16}$/);
  assert.ok(PROBE.p_key.length < 16);
});
