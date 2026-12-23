// Director QA round 1, F3: the line under Undo says what Undo did and goes once the event
// changes again, instead of "Undone" staying on screen under later changes.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { UNDONE, undoNote, undoNoteShown } from "../lib/director/undo-note.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");

test("the note shows after Undo and goes with the next change", () => {
  const note = undoNote(true, 1_000);
  assert.deepEqual(note, { text: UNDONE, at: 1_000 });
  // The copy Undo left was stamped at or before the note.
  assert.equal(undoNoteShown(note, { updatedAt: 990 }), UNDONE);
  assert.equal(undoNoteShown(note, { updatedAt: 1_000 }), UNDONE);
  // Any later change stamps a newer time, and the note goes.
  assert.equal(undoNoteShown(note, { updatedAt: 1_001 }), null);
});

test("nothing to undo shows no note, and the words say what happened", () => {
  assert.equal(undoNote(false, 1_000), null);
  assert.equal(undoNoteShown(null, { updatedAt: 1 }), null);
  assert.equal(undoNoteShown(undoNote(true, 5), null), null);
  assert.notEqual(UNDONE, "Undone");
  assert.match(UNDONE, /\.$/);
});

test("the event shell shows the note through undoNoteShown", () => {
  const src = readFileSync(join(here, "app", "director", "[id]", "_layout.tsx"), "utf8");
  assert.ok(src.includes("undoNoteShown(note, t)"));
  assert.equal(src.includes('"Undone"'), false);
});
