// DMS1 test-first (apps/mobile/tests/dms1-contract.md). The save-state rules every director
// save follows: what each server answer means (acceptance 1 to 3), the chip's words, the
// refusal line, undo steps, and the lost-reply record (decision 0019).
import test from "node:test";
import assert from "node:assert/strict";
import {
  CONFLICT,
  DELETED_NOTE,
  KEPT,
  UNDO_DEPTH,
  afterSaved,
  fitsUnanswered,
  markSending,
  nextChange,
  refusalNote,
  saveStateLabel,
  stepFor,
  undoChange,
  type Saved,
  type Stored,
} from "../src/director/save-state.ts";

type Ev = Stored & { n: string[] };
let clock = 0;
const state = (...n: string[]): Ev => ({ id: "ev0001", name: "Thursday", date: "2026-12-23", updatedAt: ++clock, n });
const KEY = "director-key-0123456789abcdef";
const inStep = (t: Ev, undo: Ev[] = [], rev = 4): Saved<Ev> => ({ t, key: KEY, undo, rev, unsent: false });
let ids = 0;
const newId = () => `save-id-${String(++ids).padStart(4, "0")}`;

test("A1-A3: the chip reads Saved, Saving, Saved offline or Not saved", () => {
  assert.equal(saveStateLabel("saved"), "Saved");
  assert.equal(saveStateLabel("saving"), "Saving");
  assert.equal(saveStateLabel("offline"), "Saved offline");
  assert.equal(saveStateLabel("refused"), "Not saved");
  assert.equal(saveStateLabel("deleted"), "Not saved");
  // After a conflict the phone holds the server's copy, so it is saved; the CONFLICT line says the change was not.
  assert.equal(saveStateLabel("stale"), "Saved");
});

test("A1, A2: no clear answer (offline, timeout, 5xx, 429, use-legacy) is a retry, never a stop", () => {
  assert.deepEqual(stepFor({ status: "error" }), { do: "retry" });
  // The phone has no old save path, so use-legacy waits and tries again too.
  assert.deepEqual(stepFor({ status: "use-legacy" }), { do: "retry" });
  assert.deepEqual(stepFor({ status: "saved", rev: 7 }), { do: "done", rev: 7 });
});

test("A3: a refusal stops with the server's own words first, then that the changes are kept", () => {
  const step = stepFor({ status: "refused", code: "wrong-key", message: "That is not the director key for this event." });
  assert.equal(step.do, "stop");
  assert.ok(step.do === "stop" && step.message.startsWith("That is not the director key for this event."));
  assert.ok(step.do === "stop" && step.message.includes(KEPT));
  assert.deepEqual(stepFor({ status: "stale", rev: 9 }), { do: "adopt" });
  assert.deepEqual(stepFor({ status: "deleted" }), { do: "gone" });
  assert.ok(DELETED_NOTE.length > 0 && CONFLICT.startsWith("Another device changed this event first."));
});

test("A3: each refusal line says what is wrong, that nothing here is lost, and what to do", () => {
  assert.equal(
    refusalNote("wrong-key", "That is not the director key for this event."),
    "That is not the director key for this event. Your changes are kept on this phone. Run this event from the phone that created it.",
  );
  assert.equal(
    refusalNote("too-large", "That event is too big to save. Nothing was saved."),
    "That event is too big to save. Nothing was saved. Your changes are kept on this phone. Undo your last change and it will save again.",
  );
  for (const code of ["invalid", "unsupported-media-type", "something-new"]) {
    const line = refusalNote(code, "This app sent a save the server can't read. Nothing was saved.");
    assert.ok(line.startsWith("This app sent a save the server can't read. Nothing was saved. "), code);
    assert.ok(line.includes(KEPT), code);
    // The phone has no page to reload.
    assert.equal(/reload the page/i.test(line), false, code);
  }
});

test("A4: a change keeps the old state as an undo step, gets a new save id and remembers where both sides agreed", () => {
  const [s0, s1] = [state(), state("Ann")];
  const next = nextChange(inStep(s0), s1, "save-id-aaaa");
  assert.equal(next.t, s1);
  assert.deepEqual(next.undo, [s0]);
  assert.equal(next.unsent, true);
  assert.equal(next.saveId, "save-id-aaaa");
  assert.deepEqual(next.synced, { t: s0, undo: 0 });
  assert.equal(next.key, KEY);
  // A second unsent change keeps the first agreed point.
  const again = nextChange(next, state("Ann", "Bo"), "save-id-bbbb");
  assert.deepEqual(again.synced, { t: s0, undo: 0 });
  const quiet = nextChange(inStep(s0), s1, "save-id-cccc", { undoable: false });
  assert.deepEqual(quiet.undo, []);
});

test("A4: undo steps are capped at UNDO_DEPTH, oldest dropped", () => {
  let copy = inStep(state());
  for (let i = 0; i < UNDO_DEPTH + 5; i++) copy = nextChange(copy, state(String(i)), newId());
  assert.equal(copy.undo.length, UNDO_DEPTH);
  assert.deepEqual(copy.undo[UNDO_DEPTH - 1].n, [String(UNDO_DEPTH + 3)]);
});

test("A4: undo takes back the last step as a new change; nothing to undo gives null", () => {
  const [s0, s1] = [state(), state("Ann")];
  const changed = { ...inStep(s1, [s0]) };
  const undone = undoChange(changed, "save-id-undo");
  assert.ok(undone);
  assert.equal(undone.t, s0);
  assert.deepEqual(undone.undo, []);
  assert.equal(undone.unsent, true);
  assert.equal(undone.saveId, "save-id-undo");
  assert.equal(undoChange(inStep(s0), "save-id-none"), null);
});

test("A2: a copy going out records its save id as unanswered; a retry keeps the same id", () => {
  const changed = nextChange(inStep(state(), [], 3), state("Ann"), "save-id-keep");
  const out = markSending(changed, newId);
  assert.equal(out.saveId, "save-id-keep");
  assert.deepEqual(out.unanswered, { t: changed.t, rev: 3, saveId: "save-id-keep", undo: 1 });
  assert.equal(markSending(out, newId).saveId, "save-id-keep");
  // A copy queued without a save id gets one, and keeps it.
  const bare: Saved<Ev> = { t: state("Cy"), key: KEY, undo: [], rev: 0, unsent: true };
  const given = markSending(bare, () => "save-id-new1");
  assert.equal(given.saveId, "save-id-new1");
  assert.equal(given.unanswered?.saveId, "save-id-new1");
});

test("A2: an unanswered record is resent only when it fits the copy: same event, same base revision, a save id", () => {
  const copy = markSending(nextChange(inStep(state(), [], 3), state("Ann"), "save-id-fit1"), newId);
  assert.ok(copy.unanswered);
  assert.equal(fitsUnanswered(copy.unanswered, copy), true);
  assert.equal(fitsUnanswered({ ...copy.unanswered, rev: 2 }, copy), false);
  assert.equal(fitsUnanswered({ ...copy.unanswered, saveId: "" }, copy), false);
  assert.equal(fitsUnanswered({ ...copy.unanswered, t: { ...copy.unanswered.t, id: "other1" } }, copy), false);
});

test("A1, A2: once saved, the copy takes the revision and is unsent only if a newer change came meanwhile", () => {
  const sending = markSending(nextChange(inStep(state(), [], 3), state("Ann"), "save-id-s1"), newId);
  const done = afterSaved(sending, sending, 4);
  assert.deepEqual([done.rev, done.unsent, done.saveId, done.unanswered, done.synced], [4, false, undefined, undefined, undefined]);
  const meanwhile = nextChange(sending, state("Ann", "Bo"), "save-id-s2");
  const more = afterSaved(meanwhile, sending, 4);
  assert.deepEqual([more.rev, more.unsent, more.saveId], [4, true, "save-id-s2"]);
  assert.deepEqual(more.synced, { t: sending.t, undo: sending.undo.length });
});
