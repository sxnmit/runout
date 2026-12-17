import test from "node:test";
import assert from "node:assert/strict";
import {
  addPlayer,
  adjustLives,
  alive,
  cancelTournament,
  createTournament,
  currentMatches,
  endEarly,
  payouts,
  removePlayer,
  reportWinner,
  setPaid,
  standings,
  start,
  toPublic,
  updateSettings,
  type Tournament,
} from "../src/engine.ts";
import { addTeam, createTeamEvent, recordPayment, toPublic as toPublicTeam, updateEvent } from "../src/teams.ts";
import { CANCELLED, REASON_MAX, cancelEvent, cleanReason, confirmsDelete, isCancelled, reopenEvent } from "../src/lifecycle.ts";
import { livesBoard } from "../src/board.ts";

function rngFrom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function field(names: string[], lives = 2): Tournament {
  const rng = rngFrom(11);
  let t = createTournament({ name: "Thursday Lives", entryFee: 30, houseFee: 5 }, rng);
  for (const name of names) t = addPlayer(t, { name, lives, paid: true }, rng);
  return t;
}

const throwsMessage = (run: () => unknown, message: string | RegExp) =>
  assert.throws(run, (e: Error) => (typeof message === "string" ? e.message === message : message.test(e.message)));

test("a lives tournament can be cancelled before or during play, and reopened as it was", () => {
  const setup = field(["Ann", "Bo", "Cy"]);
  const cancelled = cancelTournament(setup, "  Venue lost   power ", 1000);
  assert.deepEqual(cancelled.cancelled, { at: 1000, reason: "Venue lost power" });
  assert.equal(cancelled.status, "setup", "cancelling keeps where play had got to");
  assert.equal(setup.cancelled, undefined, "the rule does not change its input");

  const back = reopenEvent(cancelled, 2000);
  assert.equal(isCancelled(back), false);
  assert.equal("cancelled" in back, false);
  assert.deepEqual(back.players, setup.players);

  const running = start(field(["Ann", "Bo", "Cy", "Di"]), rngFrom(3));
  const stopped = cancelTournament(running, "");
  assert.equal(stopped.status, "running");
  assert.equal(stopped.cancelled?.reason, "");
  assert.deepEqual(reopenEvent(stopped).matches, running.matches);
});

test("while cancelled, nothing about play can change, but money can still be settled", () => {
  const running = start(field(["Ann", "Bo", "Cy", "Di"]), rngFrom(3));
  const t = cancelTournament(running, "");
  const m = currentMatches(t).find((x) => x.table != null)!;
  throwsMessage(() => reportWinner(t, m.id, m.a), CANCELLED);
  throwsMessage(() => addPlayer(t, { name: "Late" }), CANCELLED);
  throwsMessage(() => adjustLives(t, t.players[0].id, -1), CANCELLED);
  throwsMessage(() => endEarly(t, ""), CANCELLED);

  const setup = cancelTournament(field(["Ann", "Bo"]), "");
  throwsMessage(() => start(setup), CANCELLED);
  throwsMessage(() => removePlayer(setup, setup.players[0].id), CANCELLED);
  // Refunds are recorded by marking someone unpaid, and settings stay editable.
  assert.equal(setPaid(setup, setup.players[0].id, false).players[0].paid, false);
  assert.equal(updateSettings(setup, { name: "Renamed" }).name, "Renamed");
});

test("a cancel needs something to cancel, and a reason stays short", () => {
  const t = field(["Ann", "Bo"]);
  throwsMessage(() => reopenEvent(t), "This event is not cancelled");
  throwsMessage(() => cancelTournament(cancelTournament(t, ""), ""), "This event is already cancelled");
  throwsMessage(() => cancelTournament(t, "x".repeat(REASON_MAX + 1)), `Keep the reason to ${REASON_MAX} characters`);
  assert.equal(cleanReason("x".repeat(REASON_MAX)).length, REASON_MAX);
  assert.equal(cleanReason("two\nlines"), "two lines");
});

test("a finished tournament cannot be cancelled", () => {
  let t = start(field(["Ann", "Bo"], 1), rngFrom(2));
  const m = currentMatches(t)[0];
  t = reportWinner(t, m.id, m.a);
  assert.equal(t.status, "done");
  throwsMessage(() => cancelTournament(t, ""), /finished/);
});

test("ending early stops play: open matches are not played, survivors share first and split the prize", () => {
  let t = start(field(["Ann", "Bo", "Cy", "Di", "Ed"], 1), rngFrom(9));
  // One result in: the loser of a one-life match is out.
  const first = currentMatches(t).find((x) => x.table != null)!;
  t = reportWinner(t, first.id, first.a);
  const before = alive(t).map((p) => p.name).sort();
  assert.equal(before.length, 4);

  const ended = endEarly(t, "Bar closing", 5000);
  assert.equal(ended.status, "done");
  assert.deepEqual(ended.ended, { at: 5000, reason: "Bar closing" });
  // Nobody lost a life for the matches that were never finished.
  assert.deepEqual(alive(ended).map((p) => p.name).sort(), before);
  assert.deepEqual(ended.matches, t.matches);

  const rows = standings(ended);
  assert.deepEqual(rows.filter((r) => r.place === 1).map((r) => r.player.name).sort(), before);
  assert.equal(rows.find((r) => r.player.lives === 0)?.place, 5, "the one already out is placed after everyone sharing first");

  // 5 players x $30, $5 each to the house: $125 prize. Four ways is $31 each, $1 over.
  const split = payouts(ended).split;
  assert.ok(split);
  assert.deepEqual([split.each, split.leftover, split.players.length], [31, 1, 4]);
  assert.equal(payouts(t).split, null, "no split while play goes on");

  // Once ended, it is finished: no more results, no cancel.
  throwsMessage(() => reportWinner(ended, first.id, first.a), "This tournament is finished");
  throwsMessage(() => endEarly(ended, ""), "This tournament is finished");
  throwsMessage(() => endEarly(field(["Ann", "Bo"]), ""), "The tournament hasn't started");
});

test("the public copy says it was cancelled or ended early, and still carries nothing private", () => {
  const t = cancelTournament(field(["Ann", "Bo"]), "Snowstorm", 42);
  const pub = toPublic(t);
  assert.deepEqual(pub.cancelled, { at: 42, reason: "Snowstorm" });
  const text = JSON.stringify(pub);
  for (const secret of [t.seed, "paid", "houseFee", "firstPct", "rating"]) assert.ok(!text.includes(secret), secret);
  assert.equal("cancelled" in toPublic(field(["Ann", "Bo"])), false, "an event that was never cancelled has no field at all");

  const ended = toPublic(endEarly(start(field(["Ann", "Bo", "Cy"]), rngFrom(1)), "Last call", 7));
  assert.deepEqual(ended.ended, { at: 7, reason: "Last call" });
});

test("the board shows a cancelled event as cancelled, and an early end as a split", () => {
  const cancelled = livesBoard(toPublic(cancelTournament(start(field(["Ann", "Bo", "Cy", "Di"]), rngFrom(4)), "Power cut")));
  assert.equal(cancelled.stage, "cancelled");
  assert.equal(cancelled.title, "Cancelled");
  assert.equal(cancelled.reason, "Power cut");
  assert.deepEqual(cancelled.tables, [], "no tables are called on a cancelled night");
  assert.deepEqual(cancelled.next, []);

  const ended = livesBoard(toPublic(endEarly(start(field(["Ann", "Bo", "Cy"]), rngFrom(4)), "")));
  assert.equal(ended.title, "Ended early");
  assert.deepEqual([...ended.split].sort(), ["Ann", "Bo", "Cy"]);
  assert.equal(ended.winner, null);
});

test("a team event can be cancelled and reopened; no team can be added while it is", () => {
  let e = createTeamEvent({ name: "Triple Threat" }, rngFrom(1));
  e = addTeam(e, { name: "Breakers", captain: "Pat", contact: "416-555-0100", players: [{ name: "A", sl: 5 }, { name: "B", sl: 5 }, { name: "C", sl: 5 }] }, 100, rngFrom(2));
  const off = cancelEvent(e, "Not enough teams", 10);
  throwsMessage(() => addTeam(off, { name: "Late", players: [{ name: "D", sl: 3 }, { name: "E", sl: 3 }, { name: "F", sl: 3 }] }), CANCELLED);
  // A refund can still be written down, and settings changed.
  assert.equal(recordPayment(off, off.teams[0].id, -100).teams[0].paid, 0);
  assert.equal(updateEvent(off, { venue: "Elsewhere" }).cancelled?.reason, "Not enough teams");

  const pub = toPublicTeam(off);
  assert.deepEqual(pub.cancelled, { at: 10, reason: "Not enough teams" });
  assert.ok(!JSON.stringify(pub).includes("416-555-0100"), "the captain's contact stays private");
  assert.equal(isCancelled(reopenEvent(off)), false);
});

test("a delete is confirmed only by the event's own name", () => {
  assert.equal(confirmsDelete("Thursday 9-Ball", "thursday 9-ball "), true);
  assert.equal(confirmsDelete("Thursday 9-Ball", "Thursday 9 Ball"), false);
  assert.equal(confirmsDelete("Thursday 9-Ball", ""), false);
  assert.equal(confirmsDelete("   ", "   "), false, "a blank name never confirms");
});
