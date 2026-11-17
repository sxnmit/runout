import test from "node:test";
import assert from "node:assert/strict";
import {
  addPlayer,
  adjustLives,
  alive,
  createTournament,
  livesForRating,
  openMatches,
  payouts,
  removePlayer,
  reportWinner,
  standings,
  start,
  updateSettings,
  upgrade,
  waiting,
  type Tournament,
} from "../lib/engine.ts";

function rngFrom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function field(n: number, rng: () => number, tables = 2): Tournament {
  let t = createTournament({ entryFee: 30, houseFee: 5, tables }, rng);
  for (let i = 0; i < n; i++) {
    const rating = 350 + Math.floor(rng() * 320);
    t = addPlayer(t, { name: `P${i + 1}`, rating, paid: i % 5 !== 0 }, rng);
  }
  return t;
}

/** Everything that must hold whenever a running tournament is at rest. */
function assertAtRest(t: Tournament, label: string) {
  const open = openMatches(t);
  const playing = open.flatMap((m) => [m.a, m.b]);
  // Nobody is on two tables, no table holds two matches, and only the living play.
  assert.equal(new Set(playing).size, playing.length, `${label}: a player is on two tables`);
  assert.equal(new Set(open.map((m) => m.table)).size, open.length, `${label}: a table is double booked`);
  for (const id of playing) assert.ok(alive(t).some((p) => p.id === id), `${label}: an eliminated player is playing`);
  assert.ok(open.every((m) => m.table >= 1 && m.table <= t.tables), `${label}: match on a table that does not exist`);
  // No table sits empty while two players are free.
  const free = waiting(t);
  if (open.length < t.tables) assert.ok(free.length < 2, `${label}: a table is empty with ${free.length} players free`);
  // The pair on deck exists exactly when two players are free, and both are free.
  assert.equal(t.onDeck !== null, free.length >= 2, `${label}: on deck is wrong for ${free.length} free players`);
  if (t.onDeck) {
    assert.notEqual(t.onDeck[0], t.onDeck[1]);
    for (const id of t.onDeck) assert.ok(free.some((p) => p.id === id), `${label}: on-deck player is not free`);
  }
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
    let t = field(n, rng, 1 + Math.floor(rng() * 4));
    const totalLives = t.players.reduce((s, p) => s + p.lives, 0);
    t = start(t, rng);
    let games = 0;
    while (t.status === "running") {
      assertAtRest(t, `seed ${seed} game ${games}`);
      const open = openMatches(t);
      const m = open[Math.floor(rng() * open.length)];
      const onDeck = t.onDeck;
      t = reportWinner(t, m.id, rng() < 0.5 ? m.a : m.b, rng);
      games++;
      // The pair that was on deck takes the table that just came free.
      if (onDeck && t.status === "running") {
        const next = openMatches(t).find((x) => x.table === m.table);
        assert.deepEqual(next && [next.a, next.b], onDeck, `seed ${seed}: on-deck pair did not get the free table`);
      }
      assert.ok(games < 2000, "runaway tournament");
    }
    assert.equal(alive(t).length, 1, `seed ${seed}`);
    assert.equal(t.onDeck, null);
    // One life is lost per game, and the winner keeps at least one.
    assert.equal(games, totalLives - alive(t)[0].lives, `seed ${seed}`);
    assert.deepEqual(t.matches.map((m) => m.seq), t.matches.map((_, i) => i + 1));
    const table = standings(t);
    assert.equal(table[0].place, 1);
    assert.deepEqual(table.map((s) => s.place), table.map((_, i) => i + 1));
    assert.equal(table[1].player.out, t.outSeq, "runner-up is the last player out");
  }
});

test("the draw is random: every pairing is equally likely", () => {
  const counts = new Map<string, number>();
  const runs = 6000;
  for (let seed = 1; seed <= runs; seed++) {
    const rng = rngFrom(seed * 7919);
    let t = createTournament({ tables: 1 }, rng);
    for (const name of ["A", "B", "C", "D"]) t = addPlayer(t, { name, lives: 3 }, rng);
    t = start(t, rng);
    const m = openMatches(t)[0];
    const key = [m.a, m.b].map((id) => t.players.find((p) => p.id === id)?.name).sort().join("");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  assert.equal(counts.size, 6, "all six pairings of four players come up");
  for (const [pair, count] of counts) {
    // Expected 1000 each. Five standard deviations is about 145.
    assert.ok(Math.abs(count - runs / 6) < 150, `pair ${pair} came up ${count} times`);
  }
});

test("there are no rounds: a free table is refilled at once from whoever is free", () => {
  const rng = rngFrom(21);
  let t = createTournament({ tables: 2 }, rng);
  for (const name of ["A", "B", "C", "D", "E", "F", "G"]) t = addPlayer(t, { name, lives: 5 }, rng);
  t = start(t, rng);
  assert.equal(openMatches(t).length, 2);
  assert.equal(waiting(t).length, 3);
  for (let i = 0; i < 12; i++) {
    const m = openMatches(t)[0];
    t = reportWinner(t, m.id, m.a, rng);
    // Two tables are always in play. The other table's match was never disturbed.
    assert.equal(openMatches(t).length, 2);
  }
  // Nobody is promised equal play: game counts are allowed to differ.
  assert.equal(t.matches.length, 14);
});

test("a table waits only when fewer than two players are free", () => {
  const rng = rngFrom(5);
  let t = createTournament({ tables: 2 }, rng);
  for (const name of ["A", "B", "C"]) t = addPlayer(t, { name, lives: 2 }, rng);
  t = start(t, rng);
  assert.equal(openMatches(t).length, 1, "three players fill one table, the third waits");
  assert.equal(t.onDeck, null);
  assertAtRest(t, "three players");
});

test("the player list locks at the start", () => {
  const rng = rngFrom(9);
  let t = createTournament({}, rng);
  t = addPlayer(t, { name: "A" }, rng);
  t = addPlayer(t, { name: "B" }, rng);
  t = addPlayer(t, { name: "C" }, rng);
  t = removePlayer(t, t.players[2].id);
  assert.equal(t.players.length, 2);
  t = start(t, rng);
  assert.throws(() => addPlayer(t, { name: "Late" }, rng), /locked/);
  assert.throws(() => removePlayer(t, t.players[0].id), /locked/);
});

test("manual life changes keep the tournament consistent", () => {
  const rng = rngFrom(13);
  let t = createTournament({ tables: 1 }, rng);
  for (const name of ["A", "B", "C", "D"]) t = addPlayer(t, { name, lives: 2 }, rng);
  t = start(t, rng);
  const m = openMatches(t)[0];
  assert.throws(() => adjustLives(t, m.a, -9, rng), /current match/);

  // Withdrawing a player who is on deck clears the pair and nobody else is drawn.
  assert.ok(t.onDeck, "two of the four are on deck");
  const [deckA, deckB] = t.onDeck;
  t = adjustLives(t, deckA, -9, rng);
  assert.equal(t.onDeck, null);
  assert.equal(t.players.find((p) => p.id === deckA)?.out, 1);
  assertAtRest(t, "after withdrawal");

  // A rebuy brings them back, and with two free players a pair goes on deck again.
  t = adjustLives(t, deckA, 1, rng);
  assert.equal(t.players.find((p) => p.id === deckA)?.out, null);
  assert.deepEqual([...(t.onDeck ?? [])].sort(), [deckA, deckB].sort());

  // Knocking everyone else out by hand ends the tournament once the match is done.
  t = adjustLives(t, deckA, -9, rng);
  t = adjustLives(t, deckB, -9, rng);
  assert.equal(t.status, "running");
  t = reportWinner(t, m.id, m.a, rng);
  t = reportWinner(t, openMatches(t)[0].id, m.a, rng);
  assert.equal(t.status, "done");
  assert.equal(standings(t)[0].player.id, m.a);
});

test("adding a table puts a match on it straight away", () => {
  const rng = rngFrom(17);
  let t = createTournament({ tables: 1 }, rng);
  for (const name of ["A", "B", "C", "D", "E"]) t = addPlayer(t, { name, lives: 3 }, rng);
  t = start(t, rng);
  const onDeck = t.onDeck;
  t = updateSettings(t, { tables: 2 }, rng);
  const second = openMatches(t).find((m) => m.table === 2);
  assert.deepEqual(second && [second.a, second.b], onDeck);
  assertAtRest(t, "after adding a table");
  // Dropping back to one table lets the match on table 2 finish.
  t = updateSettings(t, { tables: 1 }, rng);
  assert.equal(openMatches(t).length, 2);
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
  const m = openMatches(t)[0];
  assert.throws(() => reportWinner(t, m.id, "nobody", rng));
  assert.throws(() => reportWinner(t, "no-such-match", m.a, rng));
  const after = reportWinner(t, m.id, m.a, rng);
  assert.throws(() => reportWinner(after, m.id, m.a, rng), /already reported/);
});

test("tournaments saved in the old round format carry on", () => {
  const rng = rngFrom(23);
  const player = (id: string, lives: number, out: number | null = null) => ({
    id, name: id.toUpperCase(), rating: null, lives, startLives: 3, paid: true, byes: 1, out,
  });
  const legacy = {
    v: 1 as const,
    id: "legacy01",
    name: "Old night",
    date: "2026-11-16",
    entryFee: 30,
    houseFee: 0,
    firstPct: 70,
    tables: 2,
    status: "running" as const,
    round: 2,
    players: [player("a", 3), player("b", 2), player("c", 1), player("d", 2), player("e", 0, 1)],
    matches: [
      { id: "m1", round: 1, a: "a", b: "e", table: 1, winner: "a" },
      { id: "m2", round: 2, a: "a", b: "b", table: 1, winner: null },
      { id: "m3", round: 2, a: "c", b: "d", table: null, winner: null },
    ],
    byes: [],
    outSeq: 1,
    updatedAt: 1000,
  };
  const t = upgrade(legacy, rng);
  assert.equal(t.v, 2);
  // The match already on a table carries on. The queued one is redrawn onto the free table.
  assert.deepEqual(openMatches(t).map((m) => m.table).sort(), [1, 2]);
  assert.ok(openMatches(t).some((m) => m.id === "m2"));
  assert.ok(!("byes" in t.players[0]));
  assertAtRest(t, "upgraded");
  assert.equal(upgrade(t, rng), t, "an up-to-date tournament is returned untouched");
});
