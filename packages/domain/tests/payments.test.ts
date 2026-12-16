import test from "node:test";
import assert from "node:assert/strict";
import {
  addPlayer,
  createTournament,
  currentMatches,
  payouts,
  reportWinner,
  setPaid,
  start,
  toPublic,
  updateSettings,
  type Tournament,
} from "../src/engine.ts";
import { checkSnapshot } from "../src/save.ts";

// What each player paid is a record (#163): changing the entry fee later
// applies to new payments only, and a finished event's money stays as it was.

function rngFrom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Six players on one life each, the first three paid at $20. */
function night(rng = rngFrom(7)): Tournament {
  let t = createTournament({ entryFee: 20, houseFee: 5, firstPct: 70 }, rng);
  for (let i = 0; i < 6; i++) t = addPlayer(t, { name: `P${i + 1}`, lives: 1, paid: i < 3 }, rng);
  return t;
}

function playToTheEnd(t0: Tournament, rng = rngFrom(9)): Tournament {
  let t = start(t0, rng);
  while (t.status === "running") {
    const m = currentMatches(t).find((x) => !x.winner && x.table != null);
    assert.ok(m, "a match is on a table");
    t = reportWinner(t, m.id, m.a, rng);
  }
  return t;
}

test("a player marked paid keeps what they paid when the entry fee changes", () => {
  const t = night();
  assert.deepEqual(
    t.players.map((p) => p.paidAmount),
    [20, 20, 20, undefined, undefined, undefined],
  );
  assert.equal(payouts(t).collected, 60);

  const raised = updateSettings(t, { entryFee: 50 });
  const p = payouts(raised);
  assert.equal(p.collected, 60, "money already taken stays as recorded");
  assert.equal(p.expected, 60 + 3 * 50, "players still owing owe the new fee");
  assert.equal(p.paidOtherFee, 3);

  // Someone who pays after the change pays the new fee.
  const later = setPaid(raised, raised.players[3].id, true);
  assert.equal(later.players[3].paidAmount, 50);
  assert.equal(payouts(later).collected, 110);
  assert.equal(payouts(later).paidOtherFee, 3);
});

test("marking paid again keeps the first amount; marking unpaid clears it", () => {
  let t = night();
  const id = t.players[0].id;
  t = updateSettings(t, { entryFee: 40 });
  t = setPaid(t, id, true);
  assert.equal(t.players[0].paidAmount, 20, "already paid: nothing changes");
  t = setPaid(t, id, false);
  assert.equal("paidAmount" in t.players[0], false);
  t = setPaid(t, id, true);
  assert.equal(t.players[0].paidAmount, 40, "paid again now, at the fee now");
});

test("prizes come from what was paid and what is still owed", () => {
  const t = updateSettings(night(), { entryFee: 50 });
  const p = payouts(t);
  // 3 × $20 paid + 3 × $50 owing = $210, less 6 × $5 cut.
  assert.equal(p.expected, 210);
  assert.equal(p.house, 30);
  assert.equal(p.prize, 180);
  assert.equal(p.first, 126);
  assert.equal(p.second, 54);
});

test("an event saved before amounts were kept counts its paid players at the current fee", () => {
  const t = night();
  // A save from before #163: paid players have no amount.
  const old: Tournament = JSON.parse(JSON.stringify(t));
  for (const p of old.players) delete p.paidAmount;
  assert.ok(old.players.every((p) => !("paidAmount" in p)));
  assert.equal(payouts(old).collected, 60);
  assert.equal(payouts(old).paidOtherFee, 0);
  // Until the fee changes, they count at the current fee, which is what they paid.
  assert.equal(payouts(updateSettings(old, { tables: 3 })).collected, 60);
  assert.ok(updateSettings(old, { entryFee: 20 }).players.every((p) => !("paidAmount" in p)), "saving the same fee records nothing");
  // A player marked paid from now on gets an amount, and the save reads back the same.
  const next = setPaid(old, old.players[4].id, true);
  assert.equal(next.players[4].paidAmount, 20);
  assert.deepEqual(JSON.parse(JSON.stringify(next)), next);
});

test("changing the fee on an event saved before amounts were kept records the old fee for those already paid", () => {
  // An event that is live while this version is deployed: three paid at $20, no amounts kept.
  const old: Tournament = JSON.parse(JSON.stringify(night()));
  for (const p of old.players) delete p.paidAmount;

  const raised = updateSettings(old, { entryFee: 50 });
  assert.deepEqual(
    raised.players.map((p) => p.paidAmount),
    [20, 20, 20, undefined, undefined, undefined],
  );
  const p = payouts(raised);
  assert.equal(p.collected, 60, "the $60 already taken stays $60");
  assert.equal(p.expected, 60 + 3 * 50);
  assert.equal(p.paidOtherFee, 3);
  assert.ok(!("paidAmount" in old.players[0]), "the event passed in is not changed");

  // An amount already recorded is kept, not overwritten with the fee before this change.
  const mixed: Tournament = JSON.parse(JSON.stringify(old));
  mixed.players[0].paidAmount = 15;
  assert.deepEqual(
    updateSettings(mixed, { entryFee: 50 }).players.map((x) => x.paidAmount),
    [15, 20, 20, undefined, undefined, undefined],
  );
  // A refused fee records nothing.
  assert.throws(() => updateSettings(old, { entryFee: Number.NaN }));
  assert.ok(old.players.every((x) => !("paidAmount" in x)));
});

test("a finished event's entry, cut and split are locked", () => {
  const done = playToTheEnd(night());
  assert.equal(done.status, "done");
  const before = payouts(done);
  for (const patch of [{ entryFee: 50 }, { houseFee: 10 }, { firstPct: 60 }]) {
    assert.throws(() => updateSettings(done, patch), /finished.*locked/);
  }
  assert.deepEqual(payouts(done), before);
  // Saving the same value, or a setting that is not money, is still fine.
  assert.equal(updateSettings(done, { entryFee: 20 }).entryFee, 20);
  assert.equal(updateSettings(done, { tables: 4 }).tables, 4);
  // Marking a late payment still records it at the fee of the night.
  const paidLate = setPaid(done, done.players[5].id, true);
  assert.equal(payouts(paidLate).collected, 80);
});

test("an entry fee or cut that is not whole dollars is refused, never saved as $0", () => {
  const t = night();
  for (const entryFee of [Number.NaN, -5, 2.5, Infinity]) {
    assert.throws(() => updateSettings(t, { entryFee }), /entry fee must be a whole number of dollars/, `entry ${entryFee}`);
  }
  assert.throws(() => updateSettings(t, { houseFee: Number.NaN }), /cut must be a whole number/);
  assert.throws(() => updateSettings(t, { entryFee: 10_001 }), /at most \$10000/);
  assert.throws(() => createTournament({ entryFee: Number.NaN }), /entry fee/);
  assert.equal(updateSettings(t, { entryFee: 0 }).entryFee, 0, "a free event is typed as 0");
});

test("what a player paid stays private", () => {
  const t = start(night(), rngFrom(3));
  const text = JSON.stringify(toPublic(t));
  assert.ok(!text.includes("paidAmount"));
});

test("on the server's save path, what a player paid is kept in the director's copy and left out of the public one", () => {
  const t = updateSettings(night(), { entryFee: 50 });
  const checked = checkSnapshot(t.id, JSON.parse(JSON.stringify(t)));
  assert.ok(checked.ok);
  assert.deepEqual(
    (checked.event as Tournament).players.filter((p) => p.paid).map((p) => p.paidAmount),
    [20, 20, 20],
  );
  assert.equal(payouts(checked.event as Tournament).collected, 60);
  assert.ok(!JSON.stringify(checked.publicCopy).includes("paidAmount"));
});
