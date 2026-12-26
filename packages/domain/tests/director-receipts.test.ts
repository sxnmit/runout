import test from "node:test";
import assert from "node:assert/strict";
import { addPlayer, createTournament, payouts, reportWinner, setPaid, start, toPublic, updateSettings, type Tournament } from "../src/engine.ts";
import { adopt, sameState } from "../src/director/adopt.ts";
import { markSending, nextChange, undoChange, type Saved } from "../src/director/save-state.ts";

function setup() {
  let t = createTournament({ entryFee: 30 });
  for (const name of ["Ann", "Bo", "Cy", "Dee"]) t = addPlayer(t, { name, paid: name === "Ann", lives: 2 });
  const before = start(updateSettings(t, { entryFee: 40 }));
  const [one, two] = before.matches;
  const first = reportWinner(before, one.id, one.a);
  const second = reportWinner(first, two.id, two.a);
  const saved: Saved<Tournament> = { t: before, key: "director", undo: [], rev: 1 };
  return { before, first, second, saved, ann: t.players[0].id, bo: t.players[1].id };
}

test("two score Undos after a reload keep receipts and unmarks by ID, including a pending save", () => {
  const { before, first, second, saved, ann, bo } = setup();
  const sending = markSending(nextChange(saved, first, "one"), () => "unused");
  const bytes = JSON.stringify(sending.unanswered);
  const scored = nextChange(sending, second, "two");
  const receipts = setPaid(setPaid(second, bo, true), ann, false);
  const marked = nextChange(scored, { ...receipts, players: [...receipts.players].reverse() }, "paid", { undoable: false });
  const reopened: Saved<Tournament> = JSON.parse(JSON.stringify(marked));
  const once = undoChange(reopened, "undo-1")!;
  const twice = undoChange(once, "undo-2")!;
  assert.deepEqual(once.t.matches, first.matches);
  assert.deepEqual(twice.t.matches, before.matches);
  for (const copy of [once, twice]) {
    assert.equal(payouts(copy.t).collected, 40);
    assert.equal(copy.t.players[0].paid, false);
    assert.equal("paidAmount" in copy.t.players[0], false);
    assert.equal(copy.t.players[1].paidAmount, 40);
    assert.equal(JSON.stringify(copy.unanswered), bytes);
    assert.deepEqual(copy.synced?.t, before);
    assert.doesNotMatch(JSON.stringify(toPublic(copy.t)), /"paid(Amount)?"/);
  }
  assert.equal(before.players[0].paidAmount, 30);
  assert.equal(first.players[1].paid, false);
  assert.equal(twice.undo.length, 0);
});

test("a remote receipt adds no Undo step and a remote score Undo pops one even with new receipts", () => {
  const { before, first, saved, bo } = setup();
  const a = adopt(saved, first, 2);
  const paid = setPaid(first, bo, true);
  assert.equal(sameState(first, paid), false, "save comparisons must still see changes in private fields");
  const b = adopt(a, paid, 3);
  assert.equal(b.undo.length, 1);
  const undone = undoChange(b, "undo")!;
  assert.deepEqual(undone.t.matches, before.matches);
  assert.equal(payouts(undone.t).collected, 70);
  const back = adopt(a, setPaid(before, bo, true), 4);
  assert.equal(back.undo.length, 0);
  assert.equal(payouts(back.t).collected, 70);
});

test("Undo across a fee change keeps zero and the actual amount of a legacy receipt", () => {
  const { saved, before, bo } = setup();
  const free = setPaid(updateSettings(before, { entryFee: 0 }), bo, true);
  const older = structuredClone(free);
  delete older.players[0].paidAmount;
  const back = undoChange(nextChange(saved, older, "change"), "undo")!;
  assert.equal(back.t.entryFee, 40);
  assert.equal(back.t.players[0].paidAmount, 0);
  assert.equal(back.t.players[1].paidAmount, 0);
  assert.equal(payouts(back.t).collected, 0);
});

test("Undo of a roster change keeps its membership, and team events keep their own history", () => {
  const { saved, before } = setup();
  const withLate = addPlayer(before, { name: "Eli", lives: 1, paid: true });
  const restored = undoChange(nextChange(saved, withLate, "add"), "undo")!;
  assert.deepEqual(restored.t, before);
  const team = { ...before, kind: "team" };
  const prior = { ...team, players: [] };
  assert.equal(undoChange({ ...saved, t: team, undo: [prior] }, "undo")?.t, prior);
});
