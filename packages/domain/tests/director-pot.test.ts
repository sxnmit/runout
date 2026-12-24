// DMS5 test-first (apps/mobile/tests/dms5-contract.md): the pot rule lives once, in
// @runout/domain/director/pot, moved from apps/events/lib/pot.ts. The web imports it from here
// and keeps no copy, so the phone and the web director show the same "$N pot".
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { addPlayer, createTournament, payouts, toPublic, updateSettings, type Tournament } from "../src/engine.ts";
import { directorPot, publicPot } from "../src/director/pot.ts";

function rngFrom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** $20 entry, $5 cut, Ann and Ben paid, Cy not yet. */
function night(): Tournament {
  const rng = rngFrom(3);
  let t = createTournament({ entryFee: 20, houseFee: 5, firstPct: 70 }, rng);
  for (const [name, paid] of [["Ann", true], ["Ben", true], ["Cy", false]] as const) t = addPlayer(t, { name, lives: 1, paid }, rng);
  return t;
}

test("DMS5: directorPot is payouts().expected, before and after an entry change (#178)", () => {
  const t = night();
  assert.equal(directorPot(t), 60);
  assert.equal(directorPot(t), payouts(t).expected);
  const raised = updateSettings(t, { entryFee: 50 });
  assert.equal(directorPot(raised), 90, "$40 paid at $20 + Cy owing $50");
  assert.equal(directorPot(raised), payouts(raised).expected);
});

test("DMS5: publicPot counts every player at the current entry, from the public copy only", () => {
  const t = night();
  assert.equal(publicPot(toPublic(t)), 60);
  assert.equal(publicPot(toPublic(updateSettings(t, { entryFee: 50 }))), 150, "the known limitation: what each paid is private");
});

const web = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "apps", "events", "lib");

test("DMS5: apps/events/lib/pot.ts takes the pot from @runout/domain/director/pot and keeps no copy", () => {
  const text = readFileSync(join(web, "pot.ts"), "utf8");
  assert.match(text, /from "@runout\/domain\/director\/pot"/);
  assert.equal(/payouts\(|players\.length \*/.test(text), false, "the web keeps no copy of the rule");
});

test("DMS5: @runout/domain exports ./director/pot", () => {
  const pkg = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8")) as { exports: Record<string, string> };
  assert.equal(pkg.exports["./director/pot"], "./src/director/pot.ts");
});
