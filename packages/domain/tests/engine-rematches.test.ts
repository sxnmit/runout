// Players said they met the same opponent several times in one night. These
// tests pin the draw rule that answers it: on a field of up to EXACT_MAX
// players nobody repeats an opponent while a draw without a rematch exists;
// bigger fields get far fewer rematches; when one can't be avoided, the draw
// keeps them few, and a back-to-back rematch counts most. Round 1, the byes
// rule, late players and the fixed seed work as before.
import test from "node:test";
import assert from "node:assert/strict";
import {
  addPlayer,
  createTournament,
  currentMatches,
  EXACT_MAX,
  fewerRematches,
  matchesOnTables,
  reportWinner,
  start,
  type Match,
  type Tournament,
} from "../src/engine.ts";

function rngFrom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const roundPairs = (t: Tournament, round: number) =>
  t.matches.filter((m) => m.round === round).map((m) => pairKey(m.a, m.b));

/**
 * The rule written out on its own: drawing a pair again costs 2 for every
 * time they have met, plus 1 if they met in the round just played.
 */
function drawCost(before: Tournament, pairs: string[]): number {
  let cost = 0;
  for (const pair of pairs) {
    for (const m of before.matches) {
      if (pairKey(m.a, m.b) === pair) cost += 2 + (m.round === before.round ? 1 : 0);
    }
  }
  return cost;
}

/** Every way to pair off `ids`. */
function pairings(ids: string[]): string[][] {
  if (ids.length === 0) return [[]];
  const [first, ...rest] = ids;
  return rest.flatMap((other, i) =>
    pairings(rest.filter((_, j) => j !== i)).map((more) => [pairKey(first, other), ...more]),
  );
}

type Drawn = { before: Tournament; after: Tournament; pool: string[]; bye: string | null };

/** The cheapest draw the rules allow, found by trying every bye and every pairing. */
function cheapest({ before, pool }: Drawn): number {
  const byes = new Map(before.players.map((p) => [p.id, p.byes]));
  const fewest = Math.min(...pool.map((id) => byes.get(id)!));
  const sitOut = pool.length % 2 === 1 ? pool.filter((id) => byes.get(id) === fewest) : [null];
  let best = Infinity;
  for (const bye of sitOut) {
    for (const pairs of pairings(pool.filter((id) => id !== bye))) best = Math.min(best, drawCost(before, pairs));
  }
  return best;
}

/**
 * Plays whole tournaments with random winners, sometimes adding a late player
 * mid-round, and returns every draw after the first with the state just
 * before it.
 */
function playMany(seeds: number, maxPool: number): Drawn[] {
  const drawn: Drawn[] = [];
  for (let seed = 1; seed <= seeds; seed++) {
    const rng = rngFrom(seed * 131);
    let t = createTournament({ tables: 3 }, rng);
    for (let i = 0; i < 4 + (seed % 7); i++) t = addPlayer(t, { name: `P${i}`, lives: 2 + (seed % 4) }, rng);
    t = start(t, rng);
    let late = seed % 3;
    while (t.status === "running") {
      if (late > 0 && rng() < 0.15) {
        t = addPlayer(t, { name: `Late${late}`, lives: 2 }, rng);
        late -= 1;
      }
      const [m] = matchesOnTables(t);
      const before = t;
      t = reportWinner(t, m.id, rng() < 0.5 ? m.a : m.b, rng);
      if (t.round > before.round && t.status === "running") {
        const d = t.draws.at(-1)!;
        const pool = d.bye ? [...d.order, d.bye] : d.order;
        if (pool.length <= maxPool) drawn.push({ before, after: t, pool, bye: d.bye });
      }
    }
  }
  return drawn;
}

const DRAWN = playMany(250, 10);
const costOf = (d: Drawn) => drawCost(d.before, roundPairs(d.after, d.after.round));

test("nobody meets the same player twice while a draw without a rematch exists", () => {
  let free = 0;
  for (const d of DRAWN) {
    if (cheapest(d) > 0) continue;
    free += 1;
    assert.equal(costOf(d), 0, `round ${d.after.round}: a rematch was drawn though none was needed`);
  }
  assert.ok(free > 500, `only ${free} rematch-free rounds were checked`);
});

test("on a big field nobody repeats an opponent in the early rounds", () => {
  for (const [players, rounds] of [
    [16, 5],
    [64, 8],
  ]) {
    for (let seed = 1; seed <= 10; seed++) {
      const rng = rngFrom(seed * 53 + players);
      let t = createTournament({ tables: 8 }, rng);
      for (let i = 0; i < players; i++) t = addPlayer(t, { name: `P${i}`, lives: 9 }, rng);
      t = start(t, rng);
      while (t.round <= rounds) {
        const [m] = matchesOnTables(t);
        t = reportWinner(t, m.id, rng() < 0.5 ? m.a : m.b, rng);
      }
      const early = t.matches.filter((m) => m.round <= rounds).map((m) => pairKey(m.a, m.b));
      assert.equal(new Set(early).size, early.length, `${players} players, seed ${seed}: a rematch by round ${rounds}`);
    }
  }
});

test("when a rematch can't be avoided, the draw has the fewest the rules allow", () => {
  let forced = 0;
  for (const d of DRAWN) {
    const best = cheapest(d);
    if (best > 0) forced += 1;
    assert.equal(costOf(d), best, `round ${d.after.round} of ${d.pool.length}: more rematches than needed`);
  }
  assert.ok(forced > 300, `only ${forced} rounds with a forced rematch were checked`);
});

test("back-to-back rematches count most: four players never replay last round's pairs", () => {
  for (let seed = 1; seed <= 200; seed++) {
    const rng = rngFrom(seed * 97);
    let t = createTournament({ tables: 2 }, rng);
    for (const name of ["A", "B", "C", "D"]) t = addPlayer(t, { name, lives: 9 }, rng);
    t = start(t, rng);
    for (let round = 2; round <= 8; round++) {
      while (t.round < round) {
        const [m] = matchesOnTables(t);
        // Every match goes the distance so all four stay in.
        t = reportWinner(t, m.id, t.players.find((p) => p.id === m.a)!.lives >= t.players.find((p) => p.id === m.b)!.lives ? m.a : m.b, rng);
      }
      const now = roundPairs(t, round);
      const last = new Set(roundPairs(t, round - 1));
      assert.ok(now.every((p) => !last.has(p)), `seed ${seed} round ${round}: back-to-back rematch`);
      if (round <= 3) {
        const earlier = new Set([...roundPairs(t, 1), ...(round === 3 ? roundPairs(t, 2) : [])]);
        assert.ok(now.every((p) => !earlier.has(p)), `seed ${seed} round ${round}: rematch while a fresh pairing was left`);
      }
    }
  }
});

/**
 * A running tournament whose round in play has one match left, `last`, and
 * whose history is `met` (all in that same round, so all back-to-back).
 * Everyone has lives to spare, so reporting `last` draws the next round.
 */
function midway(n: number, met: Array<[number, number]>, last: [number, number], byes: (i: number) => number = () => 0) {
  const rng = rngFrom(n * 7 + met.length);
  let t = createTournament({ tables: 1 }, rng);
  for (let i = 0; i < n; i++) t = addPlayer(t, { name: `P${i}`, lives: 99 }, rng);
  const id = (i: number) => t.players[i].id;
  const played = (a: number, b: number, k: number): Match => ({ id: `h${k}`, round: 1, a: id(a), b: id(b), table: 1, winner: id(a) });
  const matches = met.map(([a, b], k) => played(a, b, k));
  matches.push({ ...played(...last, met.length), table: 1, winner: null });
  t = {
    ...t,
    status: "running",
    round: 1,
    matches,
    draws: [{ round: 1, at: 0, order: [], bye: null }],
    players: t.players.map((p, i) => ({ ...p, byes: byes(i) })),
  };
  return { t, id, finish: () => reportWinner(t, `h${met.length}`, id(last[0]), rng) };
}

/** Every pair of 0..n-1 except the ones in `keep`. */
function allPairsBut(n: number, keep: Array<[number, number]>): Array<[number, number]> {
  const skip = new Set(keep.map(([a, b]) => pairKey(String(a), String(b))));
  const out: Array<[number, number]> = [];
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) if (!skip.has(pairKey(String(a), String(b)))) out.push([a, b]);
  return out;
}

test("when one rematch-free draw is left on a big field, it is found", () => {
  // 40 players who have met everyone except one partner each: exactly one
  // draw has no rematch, and a plain shuffle almost never lands on it.
  const n = 40;
  const fresh: Array<[number, number]> = Array.from({ length: n / 2 }, (_, i) => [2 * i, 2 * i + 1]);
  const { t: before, id, finish } = midway(n, allPairsBut(n, fresh), [0, 2]);
  const t = finish();
  assert.equal(t.round, 2);
  assert.deepEqual(new Set(roundPairs(t, 2)), new Set(fresh.map(([a, b]) => pairKey(id(a), id(b)))));
  assert.equal(drawCost(before, roundPairs(t, 2)), 0);
});

test("with an odd field, the bye moves to whoever makes the draw rematch-free", () => {
  // 21 players. P20 has met everyone; the other 20 have one fresh partner
  // each. The only rematch-free draw gives P20 the bye.
  const n = 21;
  const fresh: Array<[number, number]> = Array.from({ length: 10 }, (_, i) => [2 * i, 2 * i + 1]);
  const { id, finish } = midway(n, allPairsBut(n, fresh), [0, 2]);
  const t = finish();
  assert.equal(t.draws.at(-1)!.bye, id(20));
  assert.deepEqual(new Set(roundPairs(t, 2)), new Set(fresh.map(([a, b]) => pairKey(id(a), id(b)))));
  assert.equal(t.players[20].byes, 1);
});

test("the bye still goes to someone with the fewest byes, even when another bye would mean fewer rematches", () => {
  // Same as above, but P20 has already sat out once, so P20 must play.
  const n = 21;
  const fresh: Array<[number, number]> = Array.from({ length: 10 }, (_, i) => [2 * i, 2 * i + 1]);
  const { t: before, id, finish } = midway(n, allPairsBut(n, fresh), [0, 2], (i) => (i === 20 ? 1 : 0));
  const t = finish();
  const bye = t.draws.at(-1)!.bye;
  assert.ok(bye && bye !== id(20), "P20 has had a bye, so someone else sits out");
  assert.equal(t.players.find((p) => p.id === bye)!.byes, 1);
  assert.equal(t.players[20].byes, 1);
  // The cheapest legal draw: P20 plays the bye's fresh partner, a rematch
  // from the round just played (cost 3), and everyone else is fresh.
  assert.equal(drawCost(before, roundPairs(t, 2)), 3);
});

test("byes still go to someone with the fewest byes so far", () => {
  let odd = 0;
  for (const d of DRAWN) {
    if (!d.bye) continue;
    odd += 1;
    const byes = new Map(d.before.players.map((p) => [p.id, p.byes]));
    const fewest = Math.min(...d.pool.map((id) => byes.get(id)!));
    assert.equal(byes.get(d.bye), fewest, `round ${d.after.round}: the bye went to someone with more byes`);
    assert.equal(d.after.players.find((p) => p.id === d.bye)!.byes, fewest + 1);
  }
  assert.ok(odd > 300);
});

test("a late player joins the next draw on a fresh opponent and nobody is forced into an extra rematch", () => {
  for (let seed = 1; seed <= 50; seed++) {
    const rng = rngFrom(seed * 211);
    let t = createTournament({ tables: 2 }, rng);
    for (const name of ["A", "B", "C", "D"]) t = addPlayer(t, { name, lives: 9 }, rng);
    t = start(t, rng);
    // Three rounds: with four players everyone has now played everyone.
    for (let round = 1; round <= 3; round++) {
      if (round === 3) t = addPlayer(t, { name: "Late", lives: 2 }, rng);
      for (const m of currentMatches(t).filter((x) => !x.winner)) t = reportWinner(t, m.id, m.a, rng);
    }
    const late = t.players.find((p) => p.name === "Late")!;
    assert.equal(t.round, 4);
    assert.ok(!t.matches.some((m) => m.round < 4 && (m.a === late.id || m.b === late.id)), "the late player sat out round 3");
    const d = t.draws.at(-1)!;
    assert.ok([...d.order, d.bye].includes(late.id), "the late player is in the round 4 draw");
    const round4 = t.matches.filter((m) => m.round === 4);
    // Five players, two matches: the late player's is fresh, and the other,
    // among A-D, can't be. Giving the late player the bye would mean two.
    const met = (m: Match) => t.matches.some((x) => x.round < 4 && pairKey(x.a, x.b) === pairKey(m.a, m.b));
    assert.notEqual(d.bye, late.id, `seed ${seed}: the late player sat out a second round`);
    assert.ok(round4.some((m) => (m.a === late.id || m.b === late.id) && !met(m)));
    const repeats = round4.filter(met);
    assert.equal(repeats.length, 1, `seed ${seed}: more rematches than needed`);
    const round3 = new Set(roundPairs(t, 3));
    assert.ok(repeats.every((m) => !round3.has(pairKey(m.a, m.b))), `seed ${seed}: a back-to-back rematch`);
    // Nobody has had a bye yet, and the late player started level on none.
    assert.equal(t.players.find((p) => p.id === d.bye)!.byes, 1);
  }
});

test("round 1 is drawn exactly as before", () => {
  // Recorded from the engine before rematches were avoided.
  const before: Record<number, { order: string[]; bye: string }> = {
    3: { order: ["P2", "P6", "P7", "P0", "P1", "P5", "P4", "P8"], bye: "P3" },
    17: { order: ["P7", "P2", "P8", "P0", "P5", "P4", "P6", "P1"], bye: "P3" },
    2026: { order: ["P8", "P1", "P7", "P2", "P5", "P3", "P6", "P4"], bye: "P0" },
  };
  for (const [seed, want] of Object.entries(before)) {
    const rng = rngFrom(Number(seed));
    let t = createTournament({ tables: 4 }, rng);
    for (let i = 0; i < 9; i++) t = addPlayer(t, { name: `P${i}`, lives: 3 }, rng);
    t = start(t, rng);
    const name = (id: string | null) => t.players.find((p) => p.id === id)!.name;
    assert.deepEqual({ order: t.draws[0].order.map(name), bye: name(t.draws[0].bye) }, want, `seed ${seed}`);
  }
});

test("the same seed and results give the same draw, even when rematches can't be avoided", () => {
  const play = (idSeed: number) => {
    const rng = rngFrom(77);
    let t = createTournament({ tables: 2 }, rng);
    for (let i = 0; i < 7; i++) t = addPlayer(t, { name: `P${i}`, lives: 6 }, rng);
    t = start(t, rng);
    const ids = rngFrom(idSeed);
    const name = (id: string | null) => (id ? t.players.find((p) => p.id === id)!.name : null);
    while (t.status === "running") {
      const [m] = matchesOnTables(t);
      t = reportWinner(t, m.id, name(m.a)! < name(m.b)! ? m.a : m.b, ids);
    }
    return t.draws.map((d) => ({ order: d.order.map(name), bye: name(d.bye) }));
  };
  const first = play(1);
  assert.ok(first.length > 10, "long enough to need rematches");
  // Match ids come from a different source; the draws can't change.
  assert.deepEqual(play(999), first);
  assert.deepEqual(play(1), first);

  // Undoing the result that closes a round with forced rematches and
  // entering it again deals the same next round.
  const n = 21;
  const fresh: Array<[number, number]> = Array.from({ length: 10 }, (_, i) => [2 * i, 2 * i + 1]);
  const { t, id } = midway(n, allPairsBut(n, fresh), [0, 2], (i) => (i === 20 ? 1 : 0));
  const once = reportWinner(t, `h${allPairsBut(n, fresh).length}`, id(0), rngFrom(5));
  const twice = reportWinner(t, `h${allPairsBut(n, fresh).length}`, id(0), rngFrom(55555));
  assert.deepEqual({ ...twice.draws.at(-1)!, at: 0 }, { ...once.draws.at(-1)!, at: 0 });
});

test("a 64-player draw where everyone has met everyone stays quick and valid", () => {
  const n = 64;
  const { t: before, finish } = midway(n, allPairsBut(n, []).filter(([a, b]) => !(a === 0 && b === 1)), [0, 1]);
  const t0 = performance.now();
  const t = finish();
  const ms = performance.now() - t0;
  assert.ok(ms < 3000, `the draw took ${Math.round(ms)} ms`);
  const d = t.draws.at(-1)!;
  assert.equal(d.order.length, 64);
  assert.equal(new Set(d.order).size, 64);
  assert.equal(d.bye, null);
  // Every pair has met once, in the round just played, so any draw costs 3 a match.
  assert.equal(drawCost(before, roundPairs(t, 2)), 32 * 3);
});

test("three recorded tournaments with forced rematches are drawn exactly as recorded", async () => {
  const { createHash } = await import("node:crypto");
  // Every draw of a whole tournament, by name, fingerprinted. A change here
  // means the same seed and results would now deal different rounds.
  const fingerprint = (players: number, lives: number, seed = players * 1000 + lives) => {
    const rng = rngFrom(seed);
    let t = createTournament({ tables: 4 }, rng);
    for (let i = 0; i < players; i++) t = addPlayer(t, { name: `P${i}`, lives }, rng);
    t = start(t, rng);
    while (t.status === "running") {
      const [m] = matchesOnTables(t);
      t = reportWinner(t, m.id, rng() < 0.5 ? m.a : m.b, rng);
    }
    const name = (id: string | null) => (id ? t.players.find((p) => p.id === id)!.name : "-");
    const text = t.draws.map((d) => `${name(d.bye)}:${d.order.map(name).join(",")}`).join("/");
    return createHash("sha256").update(text).digest("hex").slice(0, 16);
  };
  assert.deepEqual([fingerprint(7, 6), fingerprint(24, 9), fingerprint(16, 12, 1)], ["a25de318e3eadb0c", "7c70477bec9d75e1", "63e86210cbbd4b00"]);
});

/**
 * A running tournament on a crowded made-up history: about `density` of all
 * pairs have met, some two or three times, across earlier rounds, and with an
 * odd field some players have already sat out. Reporting `last` draws the
 * next round.
 */
function crowded(n: number, seed: number, density: number) {
  const rounds = 6;
  const rng = rngFrom(seed);
  let t = createTournament({ tables: 1 }, rng);
  for (let i = 0; i < n; i++) t = addPlayer(t, { name: `P${i}`, lives: 99 }, rng);
  const id = (i: number) => t.players[i].id;
  const matches: Match[] = [];
  let k = 0;
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      if (rng() >= density) continue;
      const times = 1 + (rng() < 0.3 ? 1 : 0) + (rng() < 0.1 ? 1 : 0);
      for (let r = 0; r < times; r++) {
        matches.push({ id: `h${k++}`, round: 1 + Math.floor(rng() * rounds), a: id(a), b: id(b), table: 1, winner: id(a) });
      }
    }
  }
  matches.push({ id: "last", round: rounds, a: id(0), b: id(1), table: 1, winner: null });
  const byes = t.players.map(() => (n % 2 === 1 && rng() < 0.4 ? 1 : 0));
  t = {
    ...t,
    status: "running",
    round: rounds,
    matches,
    draws: [{ round: rounds, at: 0, order: [], bye: null }],
    players: t.players.map((p, i) => ({ ...p, byes: byes[i] })),
  };
  return { t, finish: () => reportWinner(t, "last", id(0), rng) };
}

/** The cheapest draw the rules allow, by an exact search over every set of seats. */
function cheapestExact(before: Tournament): number {
  const ids = before.players.map((p) => p.id);
  const fewest = Math.min(...before.players.map((p) => p.byes));
  const sitOut = ids.length % 2 === 1 ? ids.filter((_, i) => before.players[i].byes === fewest) : [null];
  const paid = new Map<string, number>();
  for (const m of before.matches) {
    const pair = pairKey(m.a, m.b);
    paid.set(pair, (paid.get(pair) ?? 0) + 2 + (m.round === before.round ? 1 : 0));
  }
  let best = Infinity;
  for (const bye of sitOut) {
    const seats = ids.filter((x) => x !== bye);
    const cost = seats.map((a) => seats.map((b) => paid.get(pairKey(a, b)) ?? 0));
    const k = seats.length;
    const dp = new Float64Array(1 << k).fill(Infinity);
    dp[0] = 0;
    for (let mask = 0; mask < (1 << k) - 1; mask++) {
      if (dp[mask] === Infinity) continue;
      let i = 0;
      while (mask & (1 << i)) i++;
      for (let j = i + 1; j < k; j++) {
        if (mask & (1 << j)) continue;
        const next = mask | (1 << i) | (1 << j);
        dp[next] = Math.min(dp[next], dp[mask] + cost[i][j]);
      }
    }
    best = Math.min(best, dp[(1 << k) - 1]);
  }
  return best;
}

test("on crowded histories of 9 to 18 players, a rematch-free draw is always found when there is one", () => {
  // The Reviewer's hard cases: 50 to 92% of pairs already met, some pairs two
  // or three times, mixed byes. The shuffles and the swap step alone missed a
  // rematch-free draw in 112 of these 1,125.
  let free = 0;
  let forced = 0;
  for (const n of [9, 11, 12, 13, 14, 15, 16, 17, 18]) {
    for (const density of [0.5, 0.65, 0.75, 0.85, 0.92]) {
      for (let seed = 1; seed <= 25; seed++) {
        const { t: before, finish } = crowded(n, seed * 7919 + n * 31 + Math.round(density * 100), density);
        const after = finish();
        const d = after.draws.at(-1)!;
        const got = drawCost(before, roundPairs(after, after.round));
        const where = `${n} players, ${density}, seed ${seed}`;
        assert.equal(new Set([...d.order, ...(d.bye ? [d.bye] : [])]).size, n, `${where}: someone drawn twice or left out`);
        if (d.bye) {
          const fewest = Math.min(...before.players.map((p) => p.byes));
          assert.equal(before.players.find((p) => p.id === d.bye)!.byes, fewest, `${where}: bye to someone with more byes`);
        }
        if (cheapestExact(before) === 0) {
          free += 1;
          assert.equal(got, 0, `${where}: a rematch was drawn though a draw without one exists`);
        } else forced += 1;
      }
    }
  }
  assert.ok(free > 400 && forced > 100, `${free} free and ${forced} forced cases`);
});

test("the exact search stays quick on the biggest field it covers, even with no rematch-free draw", () => {
  // The field split into odd groups whose players have met everyone outside
  // their own group: even the bye can't make every group even, so no
  // rematch-free draw exists and the search has to rule out every branch.
  for (const sizes of [[9, 11], [5, 7, 7], [1, 19], [1, 1, 17]]) {
    const n = sizes.reduce((x, y) => x + y);
    assert.ok(n === EXACT_MAX || n === EXACT_MAX - 1);
    const groupOf = (i: number) => sizes.findIndex((_, g) => i < sizes.slice(0, g + 1).reduce((x, y) => x + y));
    const met: Array<[number, number]> = [];
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) if (groupOf(a) !== groupOf(b)) met.push([a, b]);
    const { t: before, finish } = midway(n, met.filter(([a, b]) => !(a === 0 && b === n - 1)), [0, n - 1]);
    const t0 = performance.now();
    const t = finish();
    const ms = performance.now() - t0;
    assert.ok(ms < 1000, `${n} players: the draw took ${Math.round(ms)} ms`);
    const d = t.draws.at(-1)!;
    assert.equal(new Set([...d.order, ...(d.bye ? [d.bye] : [])]).size, n);
    assert.ok(drawCost(before, roundPairs(t, 2)) > 0, `${n} players: the groups should force a rematch`);
  }
});

test("the swap step breaks a tie the same way every time: a-x and b-y before a-y and b-x", () => {
  // Matches a-b and x-y have both met (cost 2 each). Crossing to a-x, b-y and
  // swapping to a-y, b-x both cost 2, so they tie; the first is kept.
  const [a, b, x, y] = [0, 1, 2, 3];
  const n = 4;
  const costs = new Int32Array(n * n);
  const met = (p: number, q: number) => {
    costs[p * n + q] = 2;
    costs[q * n + p] = 2;
  };
  met(a, b);
  met(x, y);
  met(b, y);
  met(a, y);
  const order = [a, b, x, y];
  assert.equal(fewerRematches(order, null, [false, false, false, false], costs, n), null);
  assert.deepEqual(order, [a, x, b, y]);

  // The other way round: when only a-y, b-x is cheaper, it is taken.
  const costs2 = new Int32Array(n * n);
  const met2 = (p: number, q: number) => {
    costs2[p * n + q] = 2;
    costs2[q * n + p] = 2;
  };
  met2(a, b);
  met2(x, y);
  met2(a, x);
  const order2 = [a, b, x, y];
  fewerRematches(order2, null, [false, false, false, false], costs2, n);
  assert.deepEqual(order2, [a, y, x, b]);
});
