// DMS6 test-first (tests/dms6-contract.md), A2: End early previews who shares first place, the
// prize, each share and what doesn't split, before the confirm, and the saved result is the
// web's endEarly (payouts' split pays exactly the preview). Numbers are hand-worked from the
// fixtures (whole dollars; prize = entries - cut).
import test from "node:test";
import assert from "node:assert/strict";
import { alive, endEarly, payouts, splitPrize, type Tournament } from "@runout/domain/engine";
import { REASON_MAX } from "@runout/domain/lifecycle";
import { cancelStep, endPreview, endQuestion, endStep } from "../components/director/manage/manage-view.ts";
import { event, held, phone, playDownTo, publishedCopy, serverCopy, started, stillIn } from "./dms5-fixtures.ts";

/** The web's endPreviewOf, written out from director.tsx, to compare against. */
function webPreview(t: Tournament) {
  if (t.status !== "running" || t.cancelled) return null;
  const { prize } = payouts(t);
  const { players, each, leftover } = splitPrize(prize, alive(t));
  return { names: players.map((p) => p.name), prize, each, leftover };
}

const strip = (t: Tournament) => {
  const { updatedAt, ended, ...rest } = t;
  void updatedAt;
  return { ...rest, endedReason: ended?.reason };
};

test("A2: the preview is the web's: who is still in, the prize, each share and the leftover (hand-worked)", () => {
  // 5 x $20 = $100, cut 5 x $5 = $25, prize $75; 4 still in: $18 each, $3 left over.
  const four = playDownTo(started(event(5, { entryFee: 20, houseFee: 5 })), 4);
  assert.equal(stillIn(four).length, 4);
  assert.deepEqual(endPreview(four), { names: alive(four).map((p) => p.name), prize: 75, each: 18, leftover: 3 });
  // 7 x $25 = $175, cut $35, prize $140; 3 still in: $46 each, $2 left over.
  const three = playDownTo(started(event(7, { entryFee: 25, houseFee: 5 })), 3);
  assert.deepEqual(endPreview(three), { names: alive(three).map((p) => p.name), prize: 140, each: 46, leftover: 2 });
  // 4 x $30 = $120, no cut; 4 still in: $30 each, nothing left over.
  const even = started(event(4, { entryFee: 30, houseFee: 0 }));
  assert.deepEqual(endPreview(even), { names: ["Ann", "Bo", "Cy", "Di"], prize: 120, each: 30, leftover: 0 });
  for (const t of [four, three, even]) assert.deepEqual(endPreview(t), webPreview(t));
});

test("A2: no preview, and no End early, unless the event is running and not cancelled", () => {
  const running = started(event(4));
  assert.equal(endPreview(event(4)), null);
  assert.equal(endPreview(cancelStep("Snow")(running)), null);
  assert.equal(endPreview(playDownTo(started(event(3)), 1)), null);
});

test("A2: the question uses the web's words", () => {
  const four = playDownTo(started(event(5, { entryFee: 20, houseFee: 5 })), 4);
  const preview = endPreview(four);
  assert.ok(preview);
  const [a, b, c, d] = preview.names;
  assert.deepEqual(endQuestion(four, preview), {
    heading: "End Thursday Lives now?",
    shareLine: `The 4 players still in share first place: ${a}, ${b}, ${c} and ${d}. Matches still on a table or waiting aren't played.`,
    eachLabel: "Each gets",
    each: "$18",
    splitLine: "$75 prize split 4 ways. $3 doesn't split evenly. Settle it with them yourself.",
    reasonLabel: "Reason, shown to players (optional)",
    confirm: "End it now",
    keep: "Keep playing",
    undoNote: "Undo takes it back if you tap this by mistake.",
  });
  const even = started(event(4, { entryFee: 30, houseFee: 0 }));
  const q = endQuestion(even, endPreview(even)!);
  assert.equal(q.splitLine, "$120 prize split 4 ways.", "no leftover sentence when it splits evenly");
  const two = playDownTo(started(event(4)), 2);
  assert.match(endQuestion(two, endPreview(two)!).shareLine, /^The 2 players still in share first place: \w+ and \w+\./);
});

test("A2: ending saves the web's endEarly once, and payouts pay exactly the preview", async () => {
  const t = playDownTo(started(event(7, { entryFee: 25, houseFee: 5 })), 3);
  const preview = endPreview(t);
  assert.ok(preview);
  const p = await phone(t);
  const before = p.fake.saves().length;
  assert.deepEqual(await p.event.apply(endStep("  Bar   closing ")), { ok: true });
  await p.sync.flushAll();
  assert.equal(p.fake.saves().length, before + 1);
  const saved = serverCopy(p.fake, p.id);
  assert.equal(saved.status, "done");
  assert.equal(saved.ended?.reason, "Bar closing");
  assert.deepEqual(strip(saved), strip(endEarly(t, "Bar closing")), "the same result as the web's End it now");
  const split = payouts(saved).split;
  assert.ok(split);
  assert.deepEqual({ names: split.players.map((x) => x.name), each: split.each, leftover: split.leftover, prize: payouts(saved).prize }, {
    names: preview.names,
    each: preview.each,
    leftover: preview.leftover,
    prize: preview.prize,
  });
  const pub = publishedCopy(p.fake, p.id) as { status: string; ended?: { reason: string } };
  assert.equal(pub.status, "done");
  assert.equal(pub.ended?.reason, "Bar closing", "the live view shows play was stopped, and why");
});

test("A2: Undo takes an end early back, and a long reason is refused with nothing saved", async () => {
  const p = await phone(playDownTo(started(event(5)), 3));
  const saves = p.fake.saves().length;
  assert.deepEqual(await p.event.apply(endStep("x".repeat(REASON_MAX + 1))), { ok: false, message: `Keep the reason to ${REASON_MAX} characters` });
  assert.equal(p.fake.saves().length, saves);
  await p.event.apply(endStep(""));
  assert.equal(held(p).status, "done");
  assert.equal(await p.event.undo(), true);
  assert.equal(held(p).status, "running");
  assert.equal(held(p).ended, undefined);
});

test("A2: ending a cancelled or unstarted event is refused with the engine's words", () => {
  assert.throws(() => endStep("")(event(4)), { message: "The tournament hasn't started" });
  assert.throws(() => endStep("")(cancelStep("")(started(event(4)))), { message: "This event is cancelled. Reopen it first." });
});
