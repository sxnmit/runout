// Director QA round 1, F10 (second half): Move up on the waiting list asks first when no spot
// is left, instead of going over the limit and explaining after. The sheet can't render in
// Node, so its wiring is read from the source.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { moveUpQuestion } from "../lib/director/signups.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(here, path), "utf8");

test("Move up asks only when no spot is left", () => {
  assert.equal(moveUpQuestion("Ann Lee", null), null, "no limit");
  assert.equal(moveUpQuestion("Ann Lee", 2), null, "a spot is free");
  const q = moveUpQuestion("Ann Lee", 0);
  assert.ok(q && q.includes("Ann Lee") && q.startsWith("No spots left."));
});

test("the sheet holds Move up behind the question and only 'Move up anyway' moves", () => {
  const sheet = read("components/director/signups/actions.tsx");
  assert.match(sheet, /action === "confirm" && !sure && moveUpQuestion\(registration\.name, spotsLeft\)\) return setAsking/);
  assert.ok(sheet.includes('onPress={() => void act("confirm", true)}'));
  assert.ok(read("app/director/[id]/signups.tsx").includes("spotsLeft={view.spotsLeft}"));
});
