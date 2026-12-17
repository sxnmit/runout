// A source check for the same-name rule (#166, #278), the screens' half (the domain half is
// packages/domain/tests/same-name-one-rule.test.ts). The merge rehearsal found that check-in
// at the door (#264) added sign-ups with addRegistrations but showed no note field, so a
// sign-up whose name was already on the list was refused with no way past it. Every director
// screen that can add a player by name must offer the "Note to tell them apart" field.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const components = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "components");

test("every director screen that adds players can take a note to tell same names apart", () => {
  // The rules that add a player by name and can refuse a same name (SameNameError).
  const adds = /\b(addPlayer|addRegistrations|checkIn)\(/;
  const missing: string[] = [];
  const adding: string[] = [];
  for (const file of readdirSync(components).filter((f) => f.endsWith(".tsx"))) {
    const text = readFileSync(path.join(components, file), "utf8");
    if (!adds.test(text)) continue;
    adding.push(file);
    if (!/Note to tell them apart/.test(text)) missing.push(file);
  }
  // director.tsx (Players tab), signups.tsx (Sign-ups tab), checkin.tsx (the door): if this
  // finds fewer, the pattern above no longer matches how screens add players.
  assert.ok(adding.length >= 3, `found only ${adding.join(", ")}`);
  assert.deepEqual(missing, [], "a screen that adds players needs the note field (see signups.tsx)");
});
