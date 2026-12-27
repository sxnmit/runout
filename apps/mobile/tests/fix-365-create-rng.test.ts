// PR 365 fix: the phone's create paths must hand their secure source to the engine. The engine's
// createTournament and createTeamEvent fall back to Math.random when no rng is passed, so a
// dropped `deps.rng` would quietly make event ids and draw seeds weak again while every other
// test stays green. These tests pin it: a constant rng must show up in the id and the seed, an rng
// that throws must stop the create, and the screens must pass lib/random's secureRandom.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { Rng, Tournament } from "@runout/domain/engine";
import { newKey, secureRandomFrom } from "@runout/domain/random";
import { createDefaults, createEvent, newEventCopy, type EventInit } from "../components/director/create/create-event.ts";
import { createTeam } from "../components/director/team/create-team.ts";
import { createDirectorStore } from "../lib/director/store.ts";
import { createDirectorSync } from "../lib/director/sync.ts";
import { NO_RANDOM_SOURCE, secureRandomBytes, type FillRandom } from "../lib/random-bytes.ts";
import { fakeServer, memCopyStore, memKeyStore, saveIds } from "./dms1-fakes.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string) => readFileSync(join(here, rel), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

/** An rng that always answers `x` and counts its calls. Math.random never gives a run like this. */
function constant(x: number) {
  const rng = Object.assign(() => (rng.calls++, x), { calls: 0 });
  return rng;
}
const REFUSED = "refused: not the phone's secure source";
const refuse: Rng = () => {
  throw new Error(REFUSED);
};
// The engine's id letters: rng 0 picks the first, rng just under 1 the last.
const FIRST = "a";
const LAST = "9";

const init: EventInit = { name: "Thursday 9-Ball", date: "2026-12-24", startTime: "", entryFee: 30, houseFee: 5, firstPct: 70, tables: 2, depositToHold: false };

function phone() {
  const fake = fakeServer();
  const copies = memCopyStore();
  const store = createDirectorStore({ copies, keys: memKeyStore() });
  const newSaveId = saveIds();
  const sync = createDirectorSync({ store, server: fake.server, newSaveId });
  return { store, sync, newSaveId };
}

test("C1 newEventCopy takes the event id and the draw seed from deps.rng", () => {
  for (const [x, letter] of [[0, FIRST], [0.9999, LAST]] as const) {
    const rng = constant(x);
    const { t } = newEventCopy(init, { rng, newKey, newSaveId: saveIds() });
    assert.equal(t.id, letter.repeat(8), "event id");
    assert.equal(t.seed, letter.repeat(16), "draw seed: every round's draw comes from it");
    assert.equal(rng.calls, 24, "8 id letters and 16 seed letters, none from anywhere else");
  }
});

test("C2 newEventCopy stops when deps.rng throws, so no other source can stand in", () => {
  assert.throws(() => newEventCopy(init, { rng: refuse, newKey, newSaveId: saveIds() }), { message: REFUSED });
});

test("C3 createEvent makes, keeps and retries with deps.rng only", async () => {
  const p = phone();
  const rng = constant(0);
  const made = await createEvent({ ...p, rng, newKey }, createDefaults(new Date(2026, 11, 24, 19)));
  assert.equal(made.ok, true);
  assert.ok(made.ok && made.id === FIRST.repeat(8));
  const kept = await p.store.load(FIRST.repeat(8));
  assert.equal((kept?.t as Tournament | undefined)?.seed, FIRST.repeat(16));
  // A second event from the same constant rng clashes with the first every time, so it gives up
  // after its retries. With any other source the retry would quietly pick a fresh id.
  const again = constant(0);
  const clash = await createEvent({ ...p, rng: again, newKey }, createDefaults(new Date(2026, 11, 24, 19)));
  assert.equal(clash.ok, false);
  assert.equal(again.calls, 4 * 24, "the first try and 3 retries, each from deps.rng");
  await assert.rejects(createEvent({ ...phone(), rng: refuse, newKey }, createDefaults(new Date(2026, 11, 24, 19))), { message: REFUSED });
});

test("C4 createTeam takes the team event's id from deps.rng", async () => {
  for (const [x, letter] of [[0, FIRST], [0.9999, LAST]] as const) {
    const { store } = phone();
    const rng = constant(x);
    const made = await createTeam({ store, rng, newKey }, { name: "Sunday Scotch Doubles", date: "2027-02-07" });
    assert.ok(made.ok, "made");
    assert.equal(made.id, letter.repeat(8));
    assert.equal(rng.calls, 8);
    assert.notEqual(await store.load(made.id), null, "kept under that id");
  }
  await assert.rejects(createTeam({ store: phone().store, rng: refuse, newKey }, { name: "Breakers", date: "" }), { message: REFUSED });
});

test("C5 the screens hand lib/random's secureRandom to every create, not a stand-in", () => {
  const imports = /import \{[^}]*\bsecureRandom\b[^}]*\} from "@\/lib\/random";/;
  const calls: [string, RegExp][] = [
    ["components/director/create/create-form.tsx", /createEvent\(\{[^}]*\brng: secureRandom\b[^}]*\}/],
    ["app/director/team/new.tsx", /createTeam\(\{[^}]*\brng: secureRandom\b[^}]*\}/],
    ["app/director/team/[id]/teams.tsx", /formStep\([^)]*,\s*secureRandom\)/],
  ];
  for (const [rel, call] of calls) {
    const src = noComments(read(rel));
    assert.match(src, imports, `${rel}: secureRandom from @/lib/random`);
    assert.match(src, call, `${rel}: passes secureRandom itself`);
    assert.doesNotMatch(src, /\b(const|let|var|function)\s+secureRandom\b/, `${rel}: no local secureRandom`);
  }
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === "node_modules" ? [] : sourceFiles(p);
    return /\.tsx?$/.test(name) ? [p] : [];
  });
}

test("C6 only create-event.ts and create-team.ts call the engine's event makers, so C1 to C4 cover every phone path", () => {
  const allowed = new Set([join("components", "director", "create", "create-event.ts"), join("components", "director", "team", "create-team.ts")]);
  const found: string[] = [];
  for (const file of ["app", "components", "lib"].flatMap((d) => sourceFiles(join(here, d)))) {
    const rel = relative(here, file);
    if (/\b(createTournament|createTeamEvent)\s*\(/.test(noComments(readFileSync(file, "utf8"))) && !allowed.has(rel)) found.push(rel);
  }
  assert.deepEqual(found, [], "a new call site needs its own deps.rng test here");
});

test("C7 a short read from a source that fills nothing is refused too", () => {
  const zeros: FillRandom = { getRandomValues: (b) => b };
  const sources = { os: "ios", expo: zeros };
  for (const n of [1, 4, 7, 8, 16]) assert.throws(() => secureRandomBytes(n, sources), { message: NO_RANDOM_SOURCE }, `${n} bytes`);
  assert.throws(() => secureRandomFrom((n) => secureRandomBytes(n, sources))(), { message: NO_RANDOM_SOURCE }, "a draw number");
  const real = { os: "ios", expo: webcrypto as unknown as FillRandom };
  for (const n of [0, 1, 4, 8, 18]) assert.equal(secureRandomBytes(n, real).length, n);
});
