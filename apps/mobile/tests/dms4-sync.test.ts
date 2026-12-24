// DMS4 test-first (tests/dms4-contract.md): results through DMS1's save path. Acceptance 3
// (undo of a result gives the same draw again, on this phone and after the laptop's change),
// 4 (a result entered offline is kept and saved once) and a web save that got there first.
// Uses DMS1's real store, sync and controller; the fake server decides with the real decideSave.
import test from "node:test";
import assert from "node:assert/strict";
import { CONFLICT, saveStateLabel } from "@runout/domain/director/save-state";
import { matchesWaiting, reportWinner, start, type Tournament } from "@runout/domain/engine";
import { roundView, startStep, winnerStep } from "../components/director/round/round-view.ts";
import { drawsOf, event, held, onTable, phone, serverCopy } from "./dms4-fixtures.ts";

const lives = (t: Tournament, id: string) => t.players.find((p) => p.id === id)?.lives;
const winnerOf = (t: Tournament, matchId: string) => t.matches.find((m) => m.id === matchId)?.winner ?? null;

/** Plays round 1 of a 4-player, 2-table event on the phone up to its last result. */
async function lastResultOfRound1() {
  const p = await phone(event(4, 2));
  await p.event.apply(startStep);
  const m1 = onTable(held(p), 1);
  await p.event.apply(winnerStep(m1.id, m1.a));
  const m2 = onTable(held(p), 2);
  return { p, m2 };
}

test("A3: undo of the result that drew round 2, then the same result again, gives the same round 2 draw", async () => {
  const { p, m2 } = await lastResultOfRound1();
  await p.event.apply(winnerStep(m2.id, m2.b));
  const first = held(p);
  assert.equal(first.round, 2, "the last result of round 1 drew round 2");
  const round2 = drawsOf(first);

  assert.equal(await p.event.undo(), true);
  const undone = held(p);
  assert.equal(undone.round, 1);
  assert.equal(winnerOf(undone, m2.id), null, "the match is open again");
  assert.equal(roundView(undone).tables[1].match?.id, m2.id, "back on its table");
  assert.equal(lives(undone, m2.a), (lives(first, m2.a) ?? 0) + 1, "the loser's life is back");
  assert.equal(serverCopy(p.fake, p.id).round, 1, "the undo saved");

  await p.event.apply(winnerStep(m2.id, m2.b));
  assert.deepEqual(drawsOf(held(p)), round2, "seeded: the same draw again");
  assert.deepEqual(drawsOf(serverCopy(p.fake, p.id)), round2);
});

test("A3: after the laptop entered the result, undo on the phone and entering it again gives the laptop's draw", async () => {
  const { p, m2 } = await lastResultOfRound1();
  // The laptop's director enters the last result of round 1 and saves first.
  const laptop = reportWinner(serverCopy(p.fake, p.id), m2.id, m2.a);
  p.fake.laptopSaves(laptop);
  await p.event.refresh();
  assert.equal(held(p).round, 2, "the phone shows the laptop's round 2");
  assert.deepEqual(drawsOf(held(p)), drawsOf(laptop));

  assert.equal(await p.event.undo(), true, "undo takes back the laptop's change");
  assert.equal(held(p).round, 1);
  assert.equal(winnerOf(held(p), m2.id), null);
  await p.event.apply(winnerStep(m2.id, m2.a));
  assert.deepEqual(drawsOf(held(p)), drawsOf(laptop), "the same round 2 draw the laptop made");
  assert.equal(p.sync.state(p.id).status, "saved");
});

test("A4: a result entered offline is kept, shows Saved offline, and moves the next match on the phone", async () => {
  const p = await phone(start(event(6, 2)));
  const m1 = onTable(held(p), 1);
  const next = matchesWaiting(held(p))[0];
  p.fake.state.mode = "down";
  assert.deepEqual(await p.event.apply(winnerStep(m1.id, m1.a)), { ok: true });
  assert.equal(p.sync.state(p.id).status, "offline");
  assert.equal(saveStateLabel(p.sync.state(p.id).status), "Saved offline");
  assert.equal(winnerOf(held(p), m1.id), m1.a);
  assert.equal(roundView(held(p)).tables[0].match?.id, next.id, "the next match is called on the phone");
  assert.equal(p.fake.writes.length, 0, "nothing reached the server");
});

test("A4: the offline result survives killing the app and saves once when the connection returns", async () => {
  const p = await phone(start(event(6, 2)));
  const m1 = onTable(held(p), 1);
  p.fake.state.mode = "down";
  await p.event.apply(winnerStep(m1.id, m1.b));

  const again = await p.restart();
  const reopened = await again.event.open();
  assert.ok(reopened);
  assert.equal(winnerOf(reopened.t, m1.id), m1.b, "kept on the phone through the restart");
  assert.equal(reopened.unsent, true);

  p.fake.state.mode = "up";
  await again.sync.flushAll();
  assert.equal(again.sync.state(p.id).status, "saved");
  assert.equal(saveStateLabel(again.sync.state(p.id).status), "Saved");
  assert.equal(winnerOf(serverCopy(p.fake, p.id), m1.id), m1.b);
  assert.equal(lives(serverCopy(p.fake, p.id), m1.a), 2, "the loser lost one life, once");
  // One change, one Idempotency-Key, one write: the server's table call (PH8) sees it once.
  assert.equal(p.fake.writes.length, 1);
  assert.equal(new Set(p.fake.saves().map((c) => c.saveId)).size, 1, "every try carried the same save id");
  await again.sync.flushAll();
  await again.event.refresh();
  assert.equal(p.fake.writes.length, 1, "nothing sent twice");
});

test("conflict: the laptop entered the same match first; the phone takes the laptop's result, says so, and no life is lost twice", async () => {
  const p = await phone(start(event(6, 2)));
  const before = held(p);
  const m1 = onTable(before, 1);
  p.fake.state.mode = "down";
  await p.event.apply(winnerStep(m1.id, m1.a));

  const laptop = reportWinner(serverCopy(p.fake, p.id), m1.id, m1.b);
  p.fake.laptopSaves(laptop);
  p.fake.state.mode = "up";
  await p.sync.flushAll();
  await p.event.reread();

  assert.deepEqual(p.sync.state(p.id), { status: "stale", message: CONFLICT });
  assert.equal(saveStateLabel("stale"), "Saved");
  const now = held(p);
  assert.equal(winnerOf(now, m1.id), m1.b, "the laptop's result stands");
  assert.equal(lives(now, m1.a), (lives(before, m1.a) ?? 0) - 1, "the phone's pick never landed");
  assert.equal(lives(now, m1.b), lives(before, m1.b), "nobody lost two lives");
  assert.equal(p.fake.writes.length, 1, "only the laptop's save is on the server");
  assert.equal(p.event.current()?.unsent, false, "nothing is left to send");
  // Tapping that match again gets the engine's words, not a second result.
  assert.deepEqual(await p.event.apply(winnerStep(m1.id, m1.a)), { ok: false, message: "Match already reported" });
});

test("conflict: the laptop entered another match first; the phone's result is dropped with CONFLICT and can be entered again", async () => {
  const p = await phone(start(event(6, 2)));
  const m1 = onTable(held(p), 1);
  const m2 = onTable(held(p), 2);
  p.fake.state.mode = "down";
  await p.event.apply(winnerStep(m1.id, m1.a));

  p.fake.laptopSaves(reportWinner(serverCopy(p.fake, p.id), m2.id, m2.a));
  p.fake.state.mode = "up";
  await p.sync.flushAll();
  await p.event.reread();
  assert.equal(p.sync.state(p.id).message, CONFLICT);
  assert.equal(winnerOf(held(p), m2.id), m2.a, "the laptop's result is shown");
  assert.equal(winnerOf(held(p), m1.id), null, "the phone's result was not applied on top");

  // The director redoes it, as CONFLICT asks.
  assert.deepEqual(await p.event.apply(winnerStep(m1.id, m1.a)), { ok: true });
  assert.equal(p.sync.state(p.id).status, "saved");
  const onServer = serverCopy(p.fake, p.id);
  assert.equal(winnerOf(onServer, m1.id), m1.a);
  assert.equal(winnerOf(onServer, m2.id), m2.a);
  assert.equal(lives(onServer, m1.b), 2);
  assert.equal(lives(onServer, m2.b), 2);
});
