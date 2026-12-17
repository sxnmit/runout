import test from "node:test";
import assert from "node:assert/strict";

// Which database answers count as "heard" for the match clock (#255, decision 0021).
// Reviewer finding A1/A2 on the merge rehearsal: only a save the database took, or a
// revision answer that shows this copy is current, may say the copy is up to date.
const { heardOnSave, revStep } = await import("../lib/heard.ts");

test("a save counts as heard only when the database took it", () => {
  const cases = { saved: true, stale: false, deleted: false, refused: false, error: false, off: false } as const;
  for (const [status, heard] of Object.entries(cases)) {
    assert.equal(heardOnSave(status as keyof typeof cases), heard, status);
  }
});

test("a newer revision is followed, an equal or older one says the copy is current", () => {
  assert.equal(revStep(5, 4), "follow");
  assert.equal(revStep(4, 4), "current");
  assert.equal(revStep(3, 4), "current");
  assert.equal(revStep(0, 0), "current");
});

test("no such event asks whether it was deleted and never counts as current", () => {
  // Even with no revision held: a failed or "no" deleted check must not vouch for the copy.
  assert.equal(revStep("none", 0), "check-deleted");
  assert.equal(revStep("none", 7), "check-deleted");
});

test("no answer or an old database notes nothing", () => {
  assert.equal(revStep("error", 3), "nothing");
  assert.equal(revStep("unsupported", 3), "nothing");
});
