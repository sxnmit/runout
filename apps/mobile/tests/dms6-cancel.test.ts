// DMS6 test-first (tests/dms6-contract.md), A1: cancel with a reason shown to players, the
// cancelled banner, changes blocked until Reopen, and Reopen, exactly as the web director does
// (cancelTournament, reopenEvent, cleanReason, REASON_MAX; event-actions.tsx's words). Saves go
// through DMS1's real store and sync, so an offline cancel waits and goes on reconnect.
import test from "node:test";
import assert from "node:assert/strict";
import { addPlayer, cancelTournament, currentMatches, reportWinner, start, type Tournament } from "@runout/domain/engine";
import { CANCELLED, REASON_MAX } from "@runout/domain/lifecycle";
import { cancelQuestion, cancelStep, cancelledBanner, reopenStep } from "../components/director/manage/manage-view.ts";
import { seeded } from "./dms1-fakes.ts";
import { event, held, phone, play, playDownTo, publishedCopy, serverCopy, started } from "./dms5-fixtures.ts";

const without = (t: Tournament) => {
  const { updatedAt, cancelled, ...rest } = t;
  void updatedAt;
  void cancelled;
  return rest;
};

test("A1: the cancel question uses the web's words, and the reason is optional as on the web", () => {
  const q = cancelQuestion(event(4));
  assert.deepEqual(q, {
    heading: "Cancel Thursday Lives?",
    text: "Players see that it's cancelled on the live page, the board and the sign-up page, and sign-ups close. Nothing is deleted, and you can reopen it.",
    reasonLabel: "Reason, shown to players (optional)",
    reasonPlaceholder: "Venue lost power",
    reasonMax: REASON_MAX,
    confirm: "Yes, cancel it",
    keep: "Keep it",
  });
  assert.equal(q.reasonMax, 140);
});

test("A1: cancelStep is the web's cancelTournament: the reason is cleaned to one line and kept", () => {
  const t = started(event(4));
  const after = cancelStep("  Hall   double-booked\n tonight  ")(t);
  assert.deepEqual(after.cancelled?.reason, "Hall double-booked tonight");
  assert.equal(typeof after.cancelled?.at, "number");
  assert.deepEqual(without(after), without(cancelTournament(t, "x")), "nothing else changes: play is kept for Reopen");
  assert.equal(cancelStep("")(t).cancelled?.reason, "", "no reason is fine, as on the web");
});

test("A1: a reason over REASON_MAX is refused with the engine's words and nothing saves", async () => {
  const p = await phone(event(4));
  const saves = p.fake.saves().length;
  const result = await p.event.apply(cancelStep("x".repeat(REASON_MAX + 1)));
  assert.deepEqual(result, { ok: false, message: `Keep the reason to ${REASON_MAX} characters` });
  assert.equal(held(p).cancelled, undefined);
  assert.equal(p.fake.saves().length, saves);
  assert.equal((await p.event.apply(cancelStep("y".repeat(REASON_MAX)))).ok, true, "exactly REASON_MAX is fine");
});

test("A1: a finished event can't be cancelled, with the engine's words", async () => {
  const done = playDownTo(started(event(3)), 1);
  assert.equal(done.status, "done");
  assert.throws(() => cancelStep("late")(done), { message: "This tournament is finished. Delete it instead if it should go" });
  assert.throws(() => cancelStep("again")(cancelStep("once")(event(3))), { message: "This event is already cancelled" });
});

test("A1: a cancel saves once, and the server's copy and the live view carry the reason", async () => {
  const p = await phone(started(event(4)));
  const before = p.fake.saves().length;
  assert.deepEqual(await p.event.apply(cancelStep("Hall double-booked")), { ok: true });
  await p.sync.flushAll();
  assert.equal(p.fake.saves().length, before + 1);
  assert.equal(serverCopy(p.fake, p.id).cancelled?.reason, "Hall double-booked");
  const pub = publishedCopy(p.fake, p.id) as { cancelled?: { reason: string } };
  assert.equal(pub.cancelled?.reason, "Hall double-booked", "players' live view shows it is cancelled, and why");
});

test("A1: the cancelled banner says what players see, with the reason in the web's quotes, and offers Reopen", () => {
  const t = event(3);
  assert.equal(cancelledBanner(t), null);
  assert.deepEqual(cancelledBanner(cancelStep("Hall double-booked")(t)), {
    title: "Cancelled",
    text: "Players see that it's cancelled: \u201cHall double-booked\u201d. Sign-ups are closed and play is paused until you reopen it.",
    reopen: "Reopen the event",
  });
  assert.equal(cancelledBanner(cancelStep("")(t))?.text, "Players see that it's cancelled. Sign-ups are closed and play is paused until you reopen it.");
});

test("A1: while cancelled, play is blocked with the engine's words and nothing saves", async () => {
  const setup = await phone(event(3));
  await setup.event.apply(cancelStep("Hall double-booked"));
  await setup.sync.flushAll();
  const saves = setup.fake.saves().length;
  assert.deepEqual(await setup.event.apply((x) => addPlayer(x, { name: "Zed", rating: 500 }, seeded(4))), { ok: false, message: CANCELLED });
  assert.deepEqual(await setup.event.apply((x) => start(x, seeded(4))), { ok: false, message: CANCELLED });
  assert.equal(setup.fake.saves().length, saves);

  const running = await phone(play(started(event(4)), 1));
  await running.event.apply(cancelStep(""));
  const m = currentMatches(held(running)).find((x) => !x.winner && x.table != null);
  assert.ok(m);
  assert.deepEqual(await running.event.apply((x) => reportWinner(x, m.id, m.a, seeded(5))), { ok: false, message: CANCELLED });
});

test("A1: Reopen puts the event back as it was and play goes on", async () => {
  const p = await phone(play(started(event(4)), 1));
  const before = held(p);
  await p.event.apply(cancelStep("Power cut"));
  assert.deepEqual(await p.event.apply(reopenStep()), { ok: true });
  await p.sync.flushAll();
  const after = held(p);
  assert.equal(after.cancelled, undefined);
  assert.equal(cancelledBanner(after), null);
  assert.deepEqual(without(after), without(before));
  assert.equal(serverCopy(p.fake, p.id).cancelled, undefined);
  const m = currentMatches(after).find((x) => !x.winner && x.table != null);
  assert.ok(m);
  assert.equal((await p.event.apply((x) => reportWinner(x, m.id, m.a, seeded(6)))).ok, true);
  assert.throws(() => reopenStep()(event(3)), { message: "This event is not cancelled" });
});

test("A1: cancel and reopen are saves like any other: offline they wait and go on reconnect, once each", async () => {
  const p = await phone(event(3));
  p.fake.state.mode = "down";
  assert.equal((await p.event.apply(cancelStep("Snow"))).ok, true);
  await p.sync.flushAll();
  assert.equal(p.sync.state(p.id).status, "offline");
  assert.equal(serverCopy(p.fake, p.id).cancelled, undefined, "nothing reached the server yet");
  p.fake.state.mode = "up";
  await p.sync.flushAll();
  assert.equal(p.sync.state(p.id).status, "saved");
  assert.equal(serverCopy(p.fake, p.id).cancelled?.reason, "Snow");
  const keys = p.fake.writes.filter((w) => w.id === p.id).map((w) => w.saveId);
  assert.equal(new Set(keys).size, keys.length, "no save id was applied twice");
});

test("A1: Undo takes a cancel back, as the web's apply does", async () => {
  const p = await phone(event(3));
  await p.event.apply(cancelStep("Mistake"));
  assert.equal(await p.event.undo(), true);
  assert.equal(held(p).cancelled, undefined);
});
