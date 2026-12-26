// Finishing a lives tournament with the result the director names (#197),
// and telling a tournament left running from one still being played.

import test from "node:test";
import assert from "node:assert/strict";
import {
  addPlayer,
  alive,
  cancelTournament,
  createTournament,
  currentMatches,
  endEarly,
  finishRefusal,
  finishWith,
  payouts,
  paysSecond,
  reportWinner,
  setPaid,
  standings,
  start,
  toPublic,
  updateSettings,
  type Tournament,
} from "../src/engine.ts";
import { CANCELLED, QUIET_MS, leftRunning, reopenEvent } from "../src/lifecycle.ts";
import { livesBoard } from "../src/board.ts";

function rngFrom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 5 players x $30, $5 each to the house: a $125 prize, 70% to first ($88) and $37 to second. */
function field(names: string[], lives = 2): Tournament {
  const rng = rngFrom(11);
  let t = createTournament({ name: "Thursday Lives", entryFee: 30, houseFee: 5 }, rng);
  for (const name of names) t = addPlayer(t, { name, lives, paid: true }, rng);
  return t;
}

const byName = (t: Tournament, name: string) => t.players.find((p) => p.name === name)!.id;
const throwsMessage = (run: () => unknown, message: string | RegExp) =>
  assert.throws(run, (e: Error) => (typeof message === "string" ? e.message === message : message.test(e.message)));

test("all finishes keep the settled entries while allowing a current-price collection and correction", () => {
  for (const newFee of [0, 10, 40]) {
    const t = field(["Ann", "Bo", "Cy", "Dee"], 1);
    const [ann, bo] = t.players;
    const running = start(updateSettings(setPaid(t, bo.id, false), { entryFee: newFee }), rngFrom(2));
    assert.equal(setPaid(running, ann.id, false).players[0].paid, false);
    for (const done of [playOut(running), endEarly(running, ""), finishWith(running, ann.id, bo.id)]) {
      const settled = payouts(done);
      assert.throws(() => setPaid(done, ann.id, false), /locked/i);
      assert.equal(setPaid(done, ann.id, true).players[0].paidAmount, 30);
      const collected = setPaid(done, bo.id, true);
      assert.equal(payouts(collected).collected, settled.collected + newFee);
      const corrected = setPaid(collected, bo.id, false);
      for (const copy of [done, collected, corrected]) {
        const { expected, first, second, split } = payouts(copy);
        assert.deepEqual([expected, first, second, split?.each, split?.leftover],
          [settled.expected, settled.first, settled.second, settled.split?.each, settled.split?.leftover]);
      }
      assert.deepEqual(payouts(corrected), settled);
    }
  }
});

test("a finished event keeps a zero-dollar receipt even when the cut absorbs every entry", () => {
  const t = updateSettings(field(["Ann", "Bo"]), { entryFee: 0, houseFee: 50 });
  const id = t.players[0].id;
  const free = setPaid(setPaid(t, id, false), id, true);
  const done = endEarly(start(updateSettings(free, { entryFee: 20 })), "");
  assert.equal(payouts(done).prize, 0);
  assert.throws(() => setPaid(done, id, false), /locked/i);
  assert.equal(payouts(done).collected, 30);
});

/** Plays results until one player is left: the normal way a tournament finishes. */
function playOut(t0: Tournament): Tournament {
  let t = t0;
  while (t.status === "running") {
    const m = currentMatches(t).find((x) => x.table != null && !x.winner)!;
    t = reportWinner(t, m.id, m.a, rngFrom(5));
  }
  return t;
}

/** A running five-player tournament with one result in, so one player has lost a life. */
function midRound(): Tournament {
  const t = start(field(["Ann", "Bo", "Cy", "Di", "Ed"]), rngFrom(9));
  const m = currentMatches(t).find((x) => x.table != null)!;
  return reportWinner(t, m.id, m.a);
}

test("AC1: a running tournament finishes with the chosen winner and runner-up: done, places 1 and 2, open matches gone, results refused", () => {
  const t = midRound();
  assert.ok(currentMatches(t).some((m) => !m.winner), "matches are still open");
  const winner = byName(t, "Cy");
  const runnerUp = byName(t, "Ann");

  const done = finishWith(t, winner, runnerUp, "  Final played at the bar  ", 9000);
  assert.equal(done.status, "done");
  assert.deepEqual(done.finished, { at: 9000, winner, runnerUp, note: "Final played at the bar" });
  assert.equal(done.updatedAt, 9000);
  assert.ok(done.matches.every((m) => m.winner != null), "no open match is left");
  assert.deepEqual(
    done.matches,
    t.matches.filter((m) => m.winner),
    "played matches stay as they were",
  );
  assert.deepEqual(done.players, t.players, "nobody loses a life for matches that weren't entered");

  const rows = standings(done);
  assert.deepEqual(
    rows.slice(0, 2).map((r) => [r.player.name, r.place]),
    [
      ["Cy", 1],
      ["Ann", 2],
    ],
  );
  assert.ok(
    rows.slice(2).every((r) => r.place !== 1 && r.place !== 2),
    "nobody else holds a paid place",
  );

  const open = currentMatches(t).find((m) => !m.winner && m.table != null)!;
  throwsMessage(() => reportWinner(done, open.id, open.a), "This tournament is finished");
  throwsMessage(() => finishWith(done, winner, runnerUp), "This tournament is finished");
  throwsMessage(() => endEarly(done, ""), "This tournament is finished");
});

test("AC2: the winner must still be in, and the runner-up must be someone else still in", () => {
  let t = start(field(["Ann", "Bo", "Cy", "Di"], 1), rngFrom(3));
  const m = currentMatches(t).find((x) => x.table != null)!;
  t = reportWinner(t, m.id, m.a);
  const out = m.b;
  const [x, y] = alive(t).map((p) => p.id);

  assert.equal(finishRefusal(t, null, y), "Pick a winner who is still in");
  assert.equal(finishRefusal(t, out, y), "Pick a winner who is still in");
  assert.equal(finishRefusal(t, "nobody", y), "Pick a winner who is still in");
  assert.equal(finishRefusal(t, x, null), "Pick the runner-up");
  assert.equal(finishRefusal(t, x, x), "The runner-up has to be someone other than the winner");
  assert.equal(finishRefusal(t, x, out), "Pick a runner-up who is still in");
  assert.equal(finishRefusal(t, x, y), null);
  throwsMessage(() => finishWith(t, out, y), "Pick a winner who is still in");
  throwsMessage(() => finishWith(t, x, x), "The runner-up has to be someone other than the winner");
});

test("AC2 edge cases: setup, cancelled, no 2nd place, and one player left", () => {
  const setup = field(["Ann", "Bo"]);
  assert.match(finishRefusal(setup, setup.players[0].id, setup.players[1].id) ?? "", /hasn't started/);

  const running = start(field(["Ann", "Bo", "Cy"]), rngFrom(2));
  const [a, b] = alive(running).map((p) => p.id);
  const cancelled = cancelTournament(running, "");
  assert.equal(finishRefusal(cancelled, a, b), CANCELLED);
  assert.equal(finishRefusal(reopenEvent(cancelled), a, b), null, "reopened, it can be finished");

  // 100% to first: there is no 2nd place, so no runner-up is picked.
  const winnerTakesAll = updateSettings(running, { firstPct: 100 });
  assert.equal(paysSecond(winnerTakesAll), false);
  assert.equal(paysSecond(running), true);
  assert.equal(finishRefusal(winnerTakesAll, a, null), null);
  assert.equal(finishRefusal(winnerTakesAll, a, b), "There's no runner-up to pick");
  const solo = finishWith(winnerTakesAll, a, null);
  assert.deepEqual(
    standings(solo).filter((r) => r.place === 1 || r.place === 2).map((r) => r.player.id),
    [a],
    "only the winner is placed",
  );
  assert.equal(livesBoard(toPublic(solo)).runnerUp, null);

  // One player left but the round not redrawn (a life taken back by hand): that player wins, no picker.
  let one = start(field(["Ann", "Bo", "Cy"], 1), rngFrom(4));
  const m = currentMatches(one).find((x) => x.table != null)!;
  one = reportWinner(one, m.id, m.a);
  const survivor = m.a;
  const other = alive(one).find((p) => p.id !== survivor)!;
  // Take the other survivor's only life by hand, so one is left mid-round.
  one = { ...one, players: one.players.map((p) => (p.id === other.id ? { ...p, lives: 0, out: ++one.outSeq } : p)) };
  assert.equal(one.status, "running");
  assert.equal(finishRefusal(one, survivor, null), null);
  const won = finishWith(one, survivor, null);
  const rows = standings(won);
  assert.equal(rows[0].player.id, survivor);
  assert.equal(rows[0].place, 1);
  assert.equal(rows[1].player.id, other.id, "the last one out is runner-up, as in a played-out final");
  assert.equal(rows[1].place, 2);
});

test("AC3: payouts after a finish equal payouts() for the same field played out; an early end still splits", () => {
  const t = midRound();
  const finished = finishWith(t, byName(t, "Bo"), byName(t, "Di"));
  const played = playOut(t);
  assert.equal(played.status, "done");
  assert.deepEqual(payouts(finished), payouts(played));
  const p = payouts(finished);
  assert.deepEqual([p.prize, p.first, p.second, p.split], [125, 88, 37, null]);

  const ended = endEarly(t, "", 1);
  assert.notEqual(payouts(ended).split, null);
  assert.equal(payouts(ended).split?.players.length, alive(t).length);
});

test("AC4: a finish leaves the tournament it came from untouched, so Undo restores the running state exactly", () => {
  const t = midRound();
  const before = JSON.stringify(t);
  finishWith(t, byName(t, "Cy"), byName(t, "Ann"));
  assert.equal(JSON.stringify(t), before);
});

test("AC5: left running means running with no change for 12 hours; Still playing counts the 12 hours from then", () => {
  const t = { status: "running", updatedAt: 1_000_000 };
  assert.equal(leftRunning(t, t.updatedAt + QUIET_MS - 1), false);
  assert.equal(leftRunning(t, t.updatedAt + QUIET_MS), true);
  assert.equal(leftRunning({ ...t, status: "setup" }, t.updatedAt + 2 * QUIET_MS), false);
  assert.equal(leftRunning({ ...t, status: "done" }, t.updatedAt + 2 * QUIET_MS), false);
  assert.equal(leftRunning({ ...t, cancelled: { at: 1, reason: "" } }, t.updatedAt + 2 * QUIET_MS), false);
  const still = t.updatedAt + QUIET_MS + 5;
  assert.equal(leftRunning(t, still + 1, still), false, "hidden after Still playing");
  assert.equal(leftRunning(t, still + QUIET_MS, still), true, "back after the next 12 quiet hours");
  assert.equal(leftRunning(t, t.updatedAt + QUIET_MS, t.updatedAt - 10), true, "an older Still playing doesn't hide it");
});

test("AC7 and AC8: the public copy carries the result and nothing private; the board shows the winner", () => {
  const t = midRound();
  const winner = byName(t, "Cy");
  const runnerUp = byName(t, "Ann");
  const done = finishWith(t, winner, runnerUp, "Called at 2am", 77);
  const pub = toPublic(done);
  assert.deepEqual(pub.finished, { at: 77, winner, runnerUp, note: "Called at 2am" });
  assert.deepEqual(Object.keys(pub.finished!).sort(), ["at", "note", "runnerUp", "winner"]);
  const text = JSON.stringify(pub);
  for (const secret of [done.seed, "paid", "houseFee", "firstPct", "rating", "registrationId"]) assert.ok(!text.includes(secret), secret);
  assert.equal("finished" in toPublic(t), false, "a tournament not finished by hand has no field at all");

  // Extra fields slipped into the director's copy stay out of the public one.
  const sneaky = { ...done, finished: { ...done.finished!, secret: "x" } } as Tournament;
  assert.equal("secret" in toPublic(sneaky).finished!, false);

  const board = livesBoard(pub);
  assert.equal(board.stage, "done");
  assert.equal(board.title, "Final");
  assert.equal(board.winner, "Cy");
  assert.equal(board.runnerUp, "Ann");
  assert.equal(board.reason, "Called at 2am");
  assert.deepEqual(board.tables, [], "no tables in play");
  // The standings read from the public copy, as the live view does.
  assert.deepEqual(
    standings(pub)
      .slice(0, 2)
      .map((r) => r.player.name),
    ["Cy", "Ann"],
  );
});

test("a normal finish is placed exactly as before: the last player in wins, the last one out is 2nd", () => {
  const played = playOut(midRound());
  const rows = standings(played);
  assert.equal(rows[0].place, 1);
  assert.equal(rows[0].player.lives > 0, true);
  assert.equal(rows[1].place, 2);
  assert.equal(rows[1].player.lives, 0);
  assert.equal(played.finished, undefined);
});
