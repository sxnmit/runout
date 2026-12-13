import test from "node:test";
import assert from "node:assert/strict";
import { adopt, sameState } from "../lib/adopt.ts";
import type { Saved, Stored } from "../lib/store.ts";

type Ev = Stored & { n: string[] };
let clock = 0;
const state = (...n: string[]): Ev => ({ id: "e1", name: "Night", date: "2026-11-19", updatedAt: ++clock, n });
/** A device whose copy matches the database, having made `steps` on the way to `now`. */
const inStep = (steps: Ev[], now: Ev): Saved<Ev> => ({ t: now, key: "k", undo: steps, rev: 5, unsent: false });

test("states are compared by content, not by key order or when they were touched", () => {
  const a = { ...state("x"), extra: { p: 1, q: 2 } };
  const b = { extra: { q: 2, p: 1 }, n: ["x"], updatedAt: 99, date: a.date, name: a.name, id: "e1" };
  assert.equal(sameState(a, b), true);
  const changed = { ...b, n: ["y"] };
  assert.equal(sameState(a, changed), false);
});

test("a change from another device becomes one more step this device can undo", () => {
  const [s0, s1, s2] = [state(), state("Ann"), state("Ann", "Ben")];
  const next = adopt(inStep([s0], s1), s2, 6);
  assert.deepEqual(next.undo, [s0, s1]);
  assert.deepEqual([next.t, next.rev, next.unsent], [s2, 6, false]);
});

test("when the other device undoes, this device steps back with it and keeps its older steps", () => {
  const [s0, s1, s2] = [state(), state("Ann"), state("Ann", "Ben")];
  const undone = { ...s1, updatedAt: ++clock };
  const next = adopt(inStep([s0, s1], s2), undone, 7);
  assert.deepEqual(next.undo, [s0]);
  assert.equal(next.t, undone);
});

test("a refused device drops its unsent changes and their undo steps, and keeps the rest", () => {
  const [s0, s1, mine, theirs] = [state(), state("Ann"), state("Ann", "Cy"), state("Ann", "Ben")];
  // Agreed with the database at s1, then added Cy without getting it saved.
  const behind: Saved<Ev> = { t: mine, key: "k", undo: [s0, s1], rev: 5, unsent: true, synced: { t: s1, undo: 1 } };
  const next = adopt(behind, theirs, 6);
  assert.deepEqual(next.undo, [s0, s1]);
  assert.equal(next.t, theirs);
  assert.equal(next.undo.includes(mine), false);
  assert.equal(next.synced, undefined);
});

test("a copy with unsent changes and no record of where it agreed starts undo afresh", () => {
  const next = adopt({ t: state("x"), key: "k", undo: [state()], rev: 0, unsent: true }, state("y"), 3);
  assert.deepEqual(next.undo, []);
});
