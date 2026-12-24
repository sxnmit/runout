// DMS1 test-first (apps/mobile/tests/dms1-contract.md), acceptance 4: undo on the phone takes
// back the last change from either device. Same rules as apps/events/lib/adopt.ts, moved here.
import test from "node:test";
import assert from "node:assert/strict";
import { adopt, sameState } from "../src/director/adopt.ts";
import type { Saved, Stored } from "../src/director/save-state.ts";

type Ev = Stored & { n: string[] };
let clock = 0;
const state = (...n: string[]): Ev => ({ id: "ev0001", name: "Night", date: "2026-12-23", updatedAt: ++clock, n });
const inStep = (steps: Ev[], now: Ev): Saved<Ev> => ({ t: now, key: "k", undo: steps, rev: 5, unsent: false });

test("A4: states are compared by content, not key order or when they were touched", () => {
  const a = { ...state("x"), extra: { p: 1, q: 2 } };
  const b = { extra: { q: 2, p: 1 }, n: ["x"], updatedAt: 99, date: a.date, name: a.name, id: "ev0001" };
  assert.equal(sameState(a, b), true);
  const changed: Ev = { ...b, n: ["y"] };
  assert.equal(sameState(a, changed), false);
});

test("A4: a change from the laptop becomes one more step the phone can undo", () => {
  const [s0, s1, s2] = [state(), state("Ann"), state("Ann", "Ben")];
  const next = adopt(inStep([s0], s1), s2, 6);
  assert.deepEqual(next.undo, [s0, s1]);
  assert.deepEqual([next.t, next.rev, next.unsent, next.key], [s2, 6, false, "k"]);
});

test("A4: when the laptop undoes, the phone steps back with it", () => {
  const [s0, s1, s2] = [state(), state("Ann"), state("Ann", "Ben")];
  const undone = { ...s1, updatedAt: ++clock };
  const next = adopt(inStep([s0, s1], s2), undone, 7);
  assert.deepEqual(next.undo, [s0]);
  assert.equal(next.t, undone);
});

test("A3 stale: a phone that lost the race drops its unsent change and its undo step, keeps the rest", () => {
  const [s0, s1, mine, theirs] = [state(), state("Ann"), state("Ann", "Cy"), state("Ann", "Ben")];
  const behind: Saved<Ev> = { t: mine, key: "k", undo: [s0, s1], rev: 5, unsent: true, synced: { t: s1, undo: 1 }, saveId: "save-id-x1" };
  const next = adopt(behind, theirs, 6);
  assert.deepEqual(next.undo, [s0, s1]);
  assert.equal(next.t, theirs);
  assert.equal(next.synced, undefined);
  assert.equal(next.unsent, false);
});
