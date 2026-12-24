// Director QA round 1, minor findings on the Run tabs (Players and Round): F3 Remove asks first,
// F4 a typed fix clears the reason, F7 the Paid box's name, F12 the grid never leaves an empty
// column, F14 Start takes two taps. Screens can't render in Node, so the tsx checks read the source.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { removedNote, removeQuestion, startPath } from "../components/director/players/player-form.ts";
import { asksOnOpen, GRID_GAP, GRID_PADDING, MIN_CELL_WIDTH, tableGrid } from "../components/director/round/round-view.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(here, path), "utf8");
const PLAYERS = read("app/director/[id]/players.tsx");
const ROUND = read("app/director/[id]/round.tsx");

test("F12: never more columns than tables, so 2 tables fill a 500 pt row", () => {
  const two = tableGrid(500, 2);
  assert.equal(two.columns, 2);
  assert.equal(two.rows, 1);
  assert.equal(two.cellWidth, (500 - 2 * GRID_PADDING - GRID_GAP) / 2);
  const one = tableGrid(768, 1);
  assert.equal(one.columns, 1);
  assert.equal(one.cellWidth, 768 - 2 * GRID_PADDING);
  // Many tables still get as many columns as fit.
  assert.equal(tableGrid(768, 12).columns, Math.floor((768 - 2 * GRID_PADDING + GRID_GAP) / (MIN_CELL_WIDTH + GRID_GAP)));
  // No tables yet: the grid still has one column, never zero.
  assert.equal(tableGrid(375, 0).columns >= 1, true);
});

test("F12: the confirm button may wrap to two lines instead of cutting the winner's name", () => {
  // v1 look: "Confirm" and "<name> wins" sit on lines of their own, the name may wrap to two,
  // and the button is read out with the full confirmWinnerLabel words.
  assert.match(ROUND, /<Text numberOfLines=\{2\}[^>]*>\s*\{winner\.name\} wins/);
  assert.ok(ROUND.includes("aria-label={confirmLabel}"));
  assert.ok(ROUND.includes("whitespace-normal"), "the button doesn't keep web's no-wrap");
});

test("F14: the Players tab's Start opens the Round tab with the question already showing", () => {
  assert.equal(startPath("ab c"), "/director/ab%20c/round?ask=start");
  assert.equal(asksOnOpen("start"), true);
  assert.equal(asksOnOpen(["start"]), true);
  assert.equal(asksOnOpen(undefined), false);
  assert.equal(asksOnOpen("other"), false);
  assert.ok(PLAYERS.includes("router.replace(startPath(id))"));
  assert.ok(ROUND.includes("useState(() => asksOnOpen(ask))"));
  // The draw is still made only by the question's own Start.
  assert.ok(ROUND.includes("onPress={begin}"));
});

test("F3: Remove asks first in the row, and the note after says who was removed", () => {
  assert.equal(removeQuestion("Alpha QA"), "Remove Alpha QA from the list?");
  assert.equal(removedNote("Alpha QA"), "Removed Alpha QA. Undo brings them back.");
  // The row's Remove only opens the question; the engine's remove runs from "Yes, remove".
  assert.ok(PLAYERS.includes("onPress={() => setRemoving(p.id)}"));
  assert.equal(PLAYERS.includes("onPress={() => run(removeStep(p.id))}"), false);
  assert.ok(PLAYERS.includes("removeQuestion(p.name)"));
  assert.ok(PLAYERS.includes("onPress={() => remove(p)}"));
  // The note goes once the player is back on the list (Undo).
  assert.ok(PLAYERS.includes("!t.players.some((x) => x.id === removed.id)"));
});

test("F4: typing in the add form clears the reason shown under it", () => {
  for (const handler of ["onChangeText={edit(setName)}", "onChangeText={edit(setNameNote)}", "onChangeText={edit((x: string) => setRating(cleanRating(x)))}", "onChangeText={edit((x: string) => setLives(cleanLives(x)))}"]) {
    assert.ok(PLAYERS.includes(handler), handler);
  }
  assert.match(PLAYERS, /function edit<V>[\s\S]{0,120}setProblem\(null\)/);
});

test("F7: the Paid box is named 'Paid $N' and its tick is not read out", () => {
  assert.ok(PLAYERS.includes("aria-label={`Paid $${t.entryFee}`}"));
  assert.match(PLAYERS, /aria-hidden importantForAccessibility="no">\s*✓/);
});
