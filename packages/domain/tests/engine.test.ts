import test from "node:test";
import assert from "node:assert/strict";
import {
  addPlayer,
  adjustLives,
  alive,
  createTournament,
  currentDraw,
  currentMatches,
  livesForRating,
  matchesOnTables,
  payouts,
  publicCopy,
  removePlayer,
  reportWinner,
  standings,
  start,
  toPublic,
  updateSettings,
  upgrade,
  type Tournament,
} from "../src/engine.ts";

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
    let lastRound = 0;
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
      const draw = currentDraw(t);
      assert.ok(draw, `seed ${seed}: round ${t.round} has no recorded draw`);
      if (draw.bye) seen.set(draw.bye, (seen.get(draw.bye) ?? 0) + 1);
      for (const [id, count] of seen) assert.equal(count, 1, `seed ${seed} player ${id} drawn ${count} times`);
      // The recorded draw is exactly what was played: pairs come off the shuffled order two at a time.
      assert.deepEqual(draw.order, cur.flatMap((m) => [m.a, m.b]), `seed ${seed}: draw record differs from the matches`);
      assert.equal(draw.order.length % 2, 0);
      // At the moment a round is drawn, it includes every living player, with a bye only for an odd one out.
      if (t.round !== lastRound) {
        lastRound = t.round;
        assert.equal(seen.size, alive(t).length, `seed ${seed}: round ${t.round} left someone out`);
        assert.equal(draw.bye !== null, alive(t).length % 2 === 1);
      }
      const m = playing[Math.floor(rng() * playing.length)];
      t = reportWinner(t, m.id, rng() < 0.5 ? m.a : m.b, rng);
      games++;
      assert.ok(games < 2000, "runaway tournament");
    }
    assert.equal(alive(t).length, 1, `seed ${seed}`);
    // One life is lost per game, and the winner keeps at least one.
    assert.equal(games, totalLives - alive(t)[0].lives, `seed ${seed}`);
    assert.deepEqual(t.draws.map((d) => d.round), t.draws.map((_, i) => i + 1), "one draw per round, in order");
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

test("a new tournament starts on a $5 cut and a 70/30 split", () => {
  let t = createTournament({}, rngFrom(2));
  assert.equal(t.houseFee, 5);
  assert.equal(t.firstPct, 70);
  assert.equal(t.entryFee, 30);
  // Each $30 entry puts $25 in the pool.
  t = addPlayer(t, { name: "A" }, rngFrom(3));
  assert.equal(payouts(t).prize, 25);
  for (let i = 0; i < 15; i++) t = addPlayer(t, { name: `P${i}` }, rngFrom(4 + i));
  const p = payouts(t);
  assert.equal(p.house, 80);
  assert.equal(p.prize, 400);
  assert.equal(p.first, 280);
  assert.equal(p.second, 120);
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

test("the draw is random: every pairing is equally likely", () => {
  const counts = new Map<string, number>();
  const runs = 6000;
  for (let seed = 1; seed <= runs; seed++) {
    const rng = rngFrom(seed * 7919);
    let t = createTournament({ tables: 1 }, rng);
    for (const name of ["A", "B", "C", "D"]) t = addPlayer(t, { name, lives: 3 }, rng);
    t = start(t, rng);
    const m = currentMatches(t)[0];
    const key = [m.a, m.b].map((id) => t.players.find((p) => p.id === id)?.name).sort().join("");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  assert.equal(counts.size, 6, "all six pairings of four players come up");
  for (const [pair, count] of counts) {
    // Expected 1000 each. Five standard deviations is about 145.
    assert.ok(Math.abs(count - runs / 6) < 150, `pair ${pair} came up ${count} times`);
  }
});

test("a new round is drawn only when every match of the round is played", () => {
  const rng = rngFrom(31);
  let t = createTournament({ tables: 2 }, rng);
  for (let i = 0; i < 8; i++) t = addPlayer(t, { name: `P${i}`, lives: 3 }, rng);
  t = start(t, rng);
  assert.equal(currentMatches(t).length, 4);
  for (let i = 0; i < 3; i++) {
    const m = currentMatches(t).find((x) => !x.winner && x.table != null);
    assert.ok(m);
    t = reportWinner(t, m.id, m.a, rng);
    assert.equal(t.round, 1, "still round 1 while a match is unplayed");
    assert.equal(t.draws.length, 1);
  }
  const last = currentMatches(t).find((x) => !x.winner);
  assert.ok(last);
  t = reportWinner(t, last.id, last.a, rng);
  assert.equal(t.round, 2);
  assert.equal(t.draws.length, 2);
  assert.equal(t.draws[1].order.length, 8, "everyone alive is reshuffled");
});

test("a late player sits out the round in play and is in the next draw", () => {
  const rng = rngFrom(9);
  let t = createTournament({ tables: 2 }, rng);
  for (const name of ["A", "B", "C", "D", "E"]) t = addPlayer(t, { name, lives: 3 }, rng);
  t = removePlayer(t, t.players[4].id);
  assert.equal(t.players.length, 4);
  t = start(t, rng);
  assert.throws(() => removePlayer(t, t.players[0].id), /cannot be removed/);

  const roundOne = structuredClone(currentMatches(t));
  t = addPlayer(t, { name: "Late", lives: 2, paid: true }, rng);
  const late = t.players[4];
  assert.equal(late.name, "Late");
  assert.equal(late.lives, 2);
  // Nothing about the round in play changes.
  assert.equal(t.round, 1);
  assert.equal(t.draws.length, 1);
  assert.deepEqual(currentMatches(t), roundOne);
  assert.ok(!t.draws[0].order.includes(late.id));

  for (const m of roundOne) t = reportWinner(t, m.id, m.a, rng);
  assert.equal(t.round, 2);
  const drawn = [...t.draws[1].order, t.draws[1].bye];
  assert.ok(drawn.includes(late.id), "the late player is in the round 2 draw");
  assert.equal(drawn.length, 5);
});

test("a late player starts level on byes, so arriving late neither earns nor costs one", () => {
  const rng = rngFrom(4);
  let t = createTournament({ tables: 2 }, rng);
  for (const name of ["A", "B", "C"]) t = addPlayer(t, { name, lives: 5 }, rng);
  t = start(t, rng);
  // Three players: one has had a bye, two have not.
  assert.deepEqual(t.players.map((p) => p.byes).sort(), [0, 0, 1]);
  t = addPlayer(t, { name: "Late" }, rng);
  assert.equal(t.players[3].byes, 0);
});

/** Reports every match left in the round in play, player A winning each. */
function playRound(t: Tournament, rng: () => number): Tournament {
  const round = t.round;
  while (t.round === round && t.status === "running") {
    const [m] = matchesOnTables(t);
    t = reportWinner(t, m.id, m.a, rng);
  }
  return t;
}

test("a late player who arrives once everyone has had a bye starts on one bye too", () => {
  const rng = rngFrom(5);
  let t = createTournament({ tables: 2 }, rng);
  for (const name of ["A", "B", "C"]) t = addPlayer(t, { name, lives: 9 }, rng);
  t = start(t, rng);
  t = playRound(t, rng);
  t = playRound(t, rng);
  // Round 3 is drawn: each of the three has sat out once.
  assert.equal(t.round, 3);
  assert.deepEqual(t.players.map((p) => p.byes), [1, 1, 1]);
  t = addPlayer(t, { name: "Late" }, rng);
  assert.equal(t.players[3].byes, 1);
});

test("a player knocked out before their bye does not pull a late player's byes down", () => {
  const rng = rngFrom(6);
  let t = createTournament({ tables: 2 }, rng);
  for (const name of ["A", "B", "C"]) t = addPlayer(t, { name, lives: 9 }, rng);
  t = addPlayer(t, { name: "D", lives: 1 }, rng);
  const [a, b, c, d] = t.players.map((p) => p.id);
  t = start(t, rng);
  // Four players, so no bye in round 1. D loses and is out on 0 byes.
  const dMatch = currentMatches(t).find((m) => m.a === d || m.b === d);
  assert.ok(dMatch);
  t = reportWinner(t, dMatch.id, dMatch.a === d ? dMatch.b : dMatch.a, rng);
  t = playRound(t, rng);
  t = playRound(t, rng);
  t = playRound(t, rng);
  // Round 4 is drawn: the three still alive have each sat out once.
  assert.equal(t.round, 4);
  const byes = new Map(t.players.map((p) => [p.id, p.byes]));
  assert.deepEqual([a, b, c, d].map((id) => byes.get(id)), [1, 1, 1, 0]);
  assert.equal(t.players[3].lives, 0);
  t = addPlayer(t, { name: "Late" }, rng);
  assert.equal(t.players[4].byes, 1);
});

test("nobody can be added to a finished tournament", () => {
  const rng = rngFrom(2);
  let t = createTournament({}, rng);
  for (const name of ["A", "B"]) t = addPlayer(t, { name, lives: 1 }, rng);
  t = start(t, rng);
  const [m] = currentMatches(t);
  t = reportWinner(t, m.id, m.a, rng);
  assert.equal(t.status, "done");
  assert.throws(() => addPlayer(t, { name: "Late" }, rng), /finished/);
});

test("tournaments saved before draws were recorded get their history rebuilt", () => {
  const player = (id: string, lives: number) => ({ id, name: id.toUpperCase(), rating: null, lives, startLives: 3, paid: true, byes: 0, out: null });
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
    players: [player("a", 3), player("b", 2), player("c", 2), player("d", 2), { ...player("e", 3), byes: 1 }],
    matches: [
      { id: "m1", round: 1, a: "a", b: "b", table: 1, winner: "a" },
      { id: "m2", round: 1, a: "c", b: "d", table: 2, winner: "d" },
      { id: "m3", round: 2, a: "d", b: "a", table: 1, winner: null },
      { id: "m4", round: 2, a: "b", b: "c", table: 2, winner: null },
    ],
    byes: ["e"],
    outSeq: 0,
    updatedAt: 1000,
  };
  const t = upgrade(legacy);
  assert.equal(t.v, 3);
  assert.equal(t.seed, "legacy-legacy01");
  assert.ok(!("byes" in t));
  assert.deepEqual(t.draws.map((d) => d.order), [["a", "b", "c", "d"], ["d", "a", "b", "c"]]);
  assert.deepEqual(t.draws.map((d) => d.bye), [null, "e"]);
  assert.equal(upgrade(t), t, "an up-to-date tournament is returned untouched");
  // And it plays on.
  const next = reportWinner(t, "m3", "a", rngFrom(1));
  assert.equal(next.players.find((p) => p.id === "d")?.lives, 1);
});

test("a round's draw cannot be re-rolled: undoing and re-entering a result gives the same draw", () => {
  const rng = rngFrom(41);
  let t = createTournament({ tables: 4 }, rng);
  for (let i = 0; i < 9; i++) t = addPlayer(t, { name: `P${i}`, lives: 3 }, rng);

  // Starting again from the same sign-up list deals the same round 1, whatever else is random.
  const first = start(t, rngFrom(1));
  const again = start(t, rngFrom(999));
  assert.deepEqual(again.draws[0].order, first.draws[0].order);
  assert.equal(again.draws[0].bye, first.draws[0].bye);

  // Play round 1 down to its last match, then report that match twice from the same position.
  t = first;
  while (currentMatches(t).filter((m) => !m.winner).length > 1) {
    const m = currentMatches(t).find((x) => !x.winner && x.table != null);
    assert.ok(m);
    t = reportWinner(t, m.id, m.a, rngFrom(games(t)));
  }
  const last = currentMatches(t).find((m) => !m.winner);
  assert.ok(last);
  const once = reportWinner(t, last.id, last.a, rngFrom(5));
  const twice = reportWinner(t, last.id, last.a, rngFrom(77777));
  assert.equal(once.round, 2);
  assert.deepEqual(twice.draws[1].order, once.draws[1].order);
  assert.equal(twice.draws[1].bye, once.draws[1].bye);

  // A different tournament with the same players gets a different draw.
  let other = createTournament({ tables: 4 }, rngFrom(4242));
  for (let i = 0; i < 9; i++) other = addPlayer(other, { name: `P${i}`, lives: 3 }, rngFrom(41 + i));
  assert.notEqual(other.seed, t.seed);
});

const games = (t: Tournament) => t.matches.filter((m) => m.winner).length + 1;

test("each match keeps when it was called to a table and when its result came in, in the order results came in", (ctx) => {
  ctx.mock.timers.enable({ apis: ["Date"], now: 1_765_000_000_000 });
  let t = field(9, rngFrom(83));
  t = start(t, rngFrom(84));
  const onTable = currentMatches(t).filter((m) => m.table != null);
  assert.ok(onTable.length > 0);
  assert.ok(onTable.every((m) => m.startedAt === 1_765_000_000_000));
  assert.ok(currentMatches(t).filter((m) => m.table == null).every((m) => m.startedAt === undefined), "a match waiting for a table has not started");

  // Results entered within the same millisecond, and one after the clock steps back, still come out in order.
  const order: string[] = [];
  for (let i = 0; t.status === "running" && i < 200; i++) {
    const m = currentMatches(t).find((x) => !x.winner && x.table != null);
    assert.ok(m);
    if (i === 3) ctx.mock.timers.setTime(1_764_000_000_000);
    if (i === 6) ctx.mock.timers.tick(60_000);
    t = reportWinner(t, m.id, m.b, rngFrom(i));
    order.push(m.id);
  }
  assert.equal(t.status, "done");
  const finished = order.map((id) => t.matches.find((m) => m.id === id)?.finishedAt ?? 0);
  finished.forEach((at, i) => assert.ok(i === 0 || at > finished[i - 1], `result ${i + 1} is later than the one before`));
  for (const m of t.matches) assert.ok((m.finishedAt ?? 0) >= (m.startedAt ?? 0), "a result is never before its match started");
  // Who went out first is the order of their last results.
  const outs = t.players.filter((p) => p.out != null).sort((a, b) => (a.out ?? 0) - (b.out ?? 0));
  const lastLoss = (id: string) => Math.max(...t.matches.filter((m) => m.winner && m.winner !== id && (m.a === id || m.b === id)).map((m) => m.finishedAt ?? 0));
  const byLastLoss = [...outs].sort((a, b) => lastLoss(a.id) - lastLoss(b.id));
  assert.deepEqual(byLastLoss.map((p) => p.id), outs.map((p) => p.id));
});

test("the deposit-to-hold flag is off until the director turns it on, and is only stored", () => {
  const t0 = createTournament({}, rngFrom(53));
  // A new tournament does not carry the field at all, so it reads as off.
  assert.ok(!("depositToHold" in t0));
  // Saves from before the flag existed, at either older version, upgrade to off.
  const { seed, draws, ...rest } = t0;
  assert.ok(seed && draws);
  const v1 = { ...rest, v: 1 as const, byes: [] };
  const v2 = { ...rest, draws, v: 2 as const };
  for (const old of [v1, v2]) {
    const t = upgrade(old);
    assert.equal(t.v, 3);
    assert.equal(t.depositToHold === true, false, `v${old.v} save reads as off`);
  }

  const on = updateSettings(t0, { depositToHold: true });
  assert.equal(on.depositToHold, true);
  assert.equal(t0.depositToHold, undefined, "the original is not changed");
  // Changing another setting keeps it.
  assert.equal(updateSettings(on, { tables: 4 }).depositToHold, true);
  // Turning it on touches nothing about money: the entry fee and payouts are the same.
  assert.equal(on.entryFee, t0.entryFee);
  assert.deepEqual(payouts(on), payouts(t0));

  assert.equal(updateSettings(on, { depositToHold: false }).depositToHold, false);
  // Anything but a plain true, as from a hand-edited save, counts as off.
  assert.equal(updateSettings(on, { depositToHold: "yes" as unknown as boolean }).depositToHold, false);
});

test("the public copy holds only what the public may see", () => {
  const rng = rngFrom(51);
  let t = createTournament({ houseFee: 7, firstPct: 65 }, rng);
  t = updateSettings(t, { depositToHold: true });
  t = addPlayer(t, { name: "A", rating: 512, paid: true }, rng);
  t = addPlayer(t, { name: "B", rating: 431, paid: false }, rng);
  t = addPlayer(t, { name: "C", paid: true }, rng);
  t = start(t, rng);
  const first = currentMatches(t).find((m) => m.table != null);
  assert.ok(first);
  t = reportWinner(t, first.id, first.a, rng);
  // A field a match picks up later stays out of the public copy until it is listed.
  const judged = { ...t, matches: t.matches.map((m) => ({ ...m, refereeNote: "private-note" })) };
  const pub = toPublic(judged);

  // The exact lists are the point: a field added to a tournament or a player
  // fails here until someone decides it is public.
  assert.deepEqual(Object.keys(pub).sort(), ["date", "draws", "entryFee", "id", "matches", "name", "players", "round", "status", "tables", "updatedAt", "v"]);
  for (const p of pub.players) assert.deepEqual(Object.keys(p).sort(), ["id", "lives", "name", "out"]);
  const finished = pub.matches.find((m) => m.id === first.id);
  assert.deepEqual(Object.keys(finished ?? {}).sort(), ["a", "b", "finishedAt", "id", "round", "startedAt", "table", "winner"]);
  // A match from before times were kept has neither, rather than empty ones.
  const old = toPublic({ ...t, matches: t.matches.map((m) => ({ id: m.id, round: m.round, a: m.a, b: m.b, table: m.table, winner: m.winner })) });
  for (const m of old.matches) assert.deepEqual(Object.keys(m).sort(), ["a", "b", "id", "round", "table", "winner"]);

  const text = JSON.stringify(pub);
  for (const secret of [t.seed, "seed", "paid", "houseFee", "firstPct", "rating", "deposit", "refereeNote", "private-note"]) {
    assert.ok(!text.includes(secret), `public copy leaks ${secret}`);
  }
  // Ratings are numbers, so look for them as whole values anywhere in the copy.
  // Matching their digits in the JSON text would also hit timestamps by chance.
  const values: unknown[] = [];
  JSON.parse(text, (_key, value: unknown) => {
    values.push(value);
    return value;
  });
  for (const rating of [512, 431]) {
    assert.ok(!values.includes(rating) && !values.includes(String(rating)), `public copy leaks rating ${rating}`);
  }
  // Everything the live view shows is still there.
  assert.deepEqual(pub.draws, t.draws);
  assert.deepEqual(pub.matches, t.matches);
  assert.deepEqual(standings(pub).map((s) => s.player.name), standings(t).map((s) => s.player.name));
});

test("tournaments saved before seeds get a stable one", () => {
  const rng = rngFrom(61);
  let t = createTournament({}, rng);
  for (const name of ["A", "B", "C", "D"]) t = addPlayer(t, { name }, rng);
  t = start(t, rng);
  const { seed, ...rest } = t;
  assert.ok(seed);
  const v2 = { ...rest, v: 2 as const };
  const a = upgrade(v2);
  const b = upgrade(v2);
  assert.equal(a.v, 3);
  assert.equal(a.seed, b.seed, "every device derives the same seed");
  assert.deepEqual(a.draws, t.draws);
});

test("any stored copy reads as the same public copy", () => {
  const rng = rngFrom(71);
  let t = createTournament({ houseFee: 4 }, rng);
  for (const name of ["A", "B", "C"]) t = addPlayer(t, { name, rating: 500, paid: true }, rng);
  t = start(t, rng);
  const pub = toPublic(t);

  assert.equal(publicCopy(pub), pub, "a published copy is used as it is");
  assert.deepEqual(publicCopy(t), pub, "a director's full copy is stripped");
  assert.ok(!JSON.stringify(publicCopy(t)).includes(t.seed));
  const { seed, ...rest } = t;
  assert.ok(seed);
  const fromV2 = publicCopy({ ...rest, v: 2 as const });
  assert.ok(!("seed" in fromV2), "an older copy is brought up to date without gaining a seed");
  assert.deepEqual(fromV2.players, pub.players);
});
