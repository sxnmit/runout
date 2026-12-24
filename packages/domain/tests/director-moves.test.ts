// DMS1 test-first (apps/mobile/tests/dms1-contract.md), acceptance 7: the pure director rules
// live once, here. The web files import them instead of keeping their own copy (no fork).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const web = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "apps", "events", "lib");
const read = (name: string) => readFileSync(join(web, name), "utf8");

test("A7: apps/events/lib/adopt.ts takes adopt and sameState from @runout/domain/director/adopt", () => {
  const text = read("adopt.ts");
  assert.match(text, /from "@runout\/domain\/director\/adopt"/);
  assert.equal(/function (adopt|sameState|canonical)\b/.test(text), false, "the web keeps no copy of the rule");
});

test("A7: apps/events/lib/director-refusal.ts takes refusal from @runout/domain/director/refusal", () => {
  const text = read("director-refusal.ts");
  assert.match(text, /from "@runout\/domain\/director\/refusal"/);
  assert.equal(/function refusal\b/.test(text), false, "the web keeps no copy of the rule");
});

test("DMS3: apps/events/lib/signup-settings.ts takes the settings rule from @runout/domain/director/signup-settings", () => {
  const text = read("signup-settings.ts");
  assert.match(text, /from "@runout\/domain\/director\/signup-settings"/);
  assert.equal(/function settingsSender\b|const (toggleOpen|capFromSpots|spotsRefused)\s*=/.test(text), false, "the web keeps no copy of the rule");
});
