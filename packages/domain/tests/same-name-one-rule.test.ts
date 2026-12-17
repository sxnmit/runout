// A source check for the same-name rule (#166, #278). The merge rehearsal found that Run
// again's quick-add (#266) kept its own looser name match, so it could add a name that
// addPlayer then refused, with no note field to answer it. Every add must decide "is this
// name already on the list" with names.ts. This test fails when a domain file defines its
// own name match. apps/events/tests/same-name-screens.test.ts checks the screens.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(here, "..", "src");

// Name comparisons that are not about the player list, each with why.
const OTHER_PURPOSES: Record<string, string> = {
  // Matches a phone's own sign-ups across events (My sign-ups, #261); adds nobody.
  "my-signups.ts": "sameName",
};

test("only names.ts defines a name match; other domain files import it", () => {
  const own = /\b(?:const|function|let)\s+(nameKey|sameName|hasSameName|isSameName)\b/g;
  const found: string[] = [];
  for (const file of readdirSync(src).filter((f) => f.endsWith(".ts") && f !== "names.ts")) {
    const text = readFileSync(path.join(src, file), "utf8");
    for (const m of text.matchAll(own)) if (OTHER_PURPOSES[file] !== m[1]) found.push(`${file}: ${m[1]}`);
  }
  assert.deepEqual(found, [], "define name matching in names.ts and import it");
});
