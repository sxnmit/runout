import test from "node:test";
import assert from "node:assert/strict";
import {
  addPlayer,
  adjustLives,
  alive,
  createTournament,
  currentMatches,
  livesForRating,
  payouts,
  reportWinner,
  standings,
  start,
  type Tournament,
} from "../lib/engine.ts";

function rngFrom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function field(n: number, rng: () => number): Tournament {
  let t = createTournament({ entryFee: 30, houseFee: 5 }, rng);
  for (let i = 0; i < n; i++) {
    const rating = 350 + Math.floor(rng() * 320);
    t = addPlayer(t, { name: `P${i + 1}`, rating, paid: i % 5 !== 0 }, rng);
  }
  return t;
}

test("lives chart matches the poster", () => {
  assert.equal(livesForRating(640), 1);
  assert.equal(livesForRating(600), 1);
  assert.equal(livesForRating(599), 2);
  assert.equal(livesForRating(530), 2);
  assert.equal(livesForRating(529), 3);
  assert.equal(livesForRating(460), 3);
  assert.equal(livesForRating(459), 4);
  assert.equal(livesForRating(400), 4);
  assert.equal(livesForRating(399), 5);
  assert.equal(livesForRating(null), 3);
});

test("full simulated tournaments keep every invariant", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const rng = rngFrom(seed);
    const n = 2 + Math.floor(rng() * 23);
    let t = field(n, rng);
    const totalLives = t.players.reduce((s, p) => s + p.lives, 0);
    t = start(t, rng);
    let games = 0;
    while (t.status === "running") {
      const cur = currentMatches(t);
      const open = cur.filter((m) => !m.winner);
      const playing = open.filter((m) => m.table != null);
      // Tables are full whenever there is a queue, and never double booked.
      assert.equal(playing.length, Math.min(t.tables, open.length), `seed ${seed}`);
      assert.equal(new Set(playing.map((m) => m.table)).size, playing.length);
      // Everyone alive is in exactly one match this round or has the bye.
      const seen = new Map<string, number>();
      for (const m of cur) for (const id of [m.a, m.b]) seen.set(id, (seen.get(id) ?? 0) + 1);
      for (const id of t.byes) seen.set(id, (seen.get(id) ?? 0) + 1);
      for (const [id, count] of seen) assert.equal(count, 1, `seed ${seed} player ${id} drawn ${count} times`);
      assert.ok(t.byes.length <= 1);
      const m = playing[Math.floor(rng() * playing.length)];
      t = reportWinner(t, m.id, rng() < 0.5 ? m.a : m.b, rng);
      games++;
      assert.ok(games < 2000, "runaway tournament");
    }
    assert.equal(alive(t).length, 1, `seed ${seed}`);
    // One life is lost per game, and the winner keeps at least one.
    assert.equal(games, totalLives - alive(t)[0].lives, `seed ${seed}`);
    const table = standings(t);
    assert.equal(table[0].place, 1);
    assert.deepEqual(table.map((s) => s.place), table.map((_, i) => i + 1));
    assert.equal(table[1].player.out, t.outSeq, "runner-up is the last player out");
  }
});

test("byes are shared before anyone gets a second one", () => {
  const rng = rngFrom(7);
  let t = createTournament({}, rng);
  for (let i = 0; i < 5; i++) t = addPlayer(t, { name: `P${i}`, lives: 9 }, rng);
  t = start(t, rng);
  for (let round = 1; round <= 5; round++) {
    while (t.round === round && t.status === "running") {
      const m = currentMatches(t).find((x) => !x.winner && x.table != null)!;
      t = reportWinner(t, m.id, m.a, rng);
    }
  }
  const byes = t.players.map((p) => p.byes);
  assert.ok(Math.max(...byes) - Math.min(...byes) <= 1, `byes ${byes}`);
});

test("payout maths", () => {
  const rng = rngFrom(3);
  let t = createTournament({ entryFee: 30, houseFee: 5, firstPct: 70 }, rng);
  for (let i = 0; i < 16; i++) t = addPlayer(t, { name: `P${i}`, paid: i < 14 }, rng);
  const p = payouts(t);
  assert.equal(p.expected, 480);
  assert.equal(p.collected, 420);
  assert.equal(p.house, 80);
  assert.equal(p.prize, 400);
  assert.equal(p.first, 280);
  assert.equal(p.second, 120);
  assert.equal(p.unpaid.length, 2);
});

test("guards against bad input", () => {
  const rng = rngFrom(11);
  let t = createTournament({}, rng);
  assert.throws(() => start(t, rng));
  assert.throws(() => addPlayer(t, { name: "  " }, rng));
  t = addPlayer(t, { name: "A", lives: 1 }, rng);
  t = addPlayer(t, { name: "B", lives: 2 }, rng);
  t = addPlayer(t, { name: "C", lives: 2 }, rng);
  t = start(t, rng);
  const m = currentMatches(t)[0];
  assert.throws(() => reportWinner(t, m.id, "nobody", rng));
  assert.throws(() => adjustLives(t, m.a, -9), /current match/);
  const after = reportWinner(t, m.id, m.a, rng);
  assert.throws(() => reportWinner(after, m.id, m.a, rng));
  // A rebuy brings an eliminated player back for the next draw.
  const loser = after.players.find((p) => p.lives === 0);
  if (loser) {
    const back = adjustLives(after, loser.id, 1);
    assert.equal(back.players.find((p) => p.id === loser.id)!.out, null);
  }
});
