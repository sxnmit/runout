// Acceptance tests for the rankings rating engine (Team C, written before the
// code). The contract is /tmp/team/rankings-contract.md, copied into
// docs/specs/rankings-journeys.md. The module is loaded with a dynamic import
// so these tests SKIP (TODO) until packages/domain/src/rating.ts exists, and
// turn on by themselves when it lands.

import test from "node:test";
import assert from "node:assert/strict";

type GameType = string;
type RatedMatch = {
  id: string;
  playedAt: number;
  venueId: string | null;
  gameType: GameType;
  a: string;
  b: string;
  winner: string;
  scoreA?: number;
  scoreB?: number;
  voided?: boolean;
  corrected?: boolean;
};
type RatingState = { playerId: string; rating: number; games: number; provisional: boolean };
type HistoryPoint = { matchId: string; at: number; opponent: string; won: boolean; before: number; after: number; corrected: boolean };
type Ratings = { players: Record<string, RatingState>; history: Record<string, HistoryPoint[]> };
type Correction = { kind: "change-winner"; matchId: string; winner: string; reason: string } | { kind: "void"; matchId: string; reason: string };
type Appeal = {
  id: string;
  matchId: string;
  playerId: string;
  reason: string;
  openedAt: number;
  status: "open" | "upheld" | "rejected";
  decidedAt?: number;
  decidedBy?: string;
  note?: string;
};
type LeaderRow = { rank: number; playerId: string; rating: number; games: number; provisional: boolean };
type Profile = {
  playerId: string;
  rating: number;
  provisional: boolean;
  games: number;
  played: number;
  won: number;
  lost: number;
  winRate: number | null;
  bestRating: number;
  streak: { kind: "W" | "L"; length: number } | null;
  recent: ("W" | "L")[];
  byGameType: Record<string, { played: number; won: number; lost: number }>;
  history: HistoryPoint[];
};

/** The contract the builder implements in packages/domain/src/rating.ts. */
type RatingModule = {
  RATING_START: number;
  RATING_MIN: number;
  RATING_MAX: number;
  PROVISIONAL_GAMES: number;
  GAME_TYPES: readonly string[];
  isGameType(x: unknown): x is GameType;
  APPEAL_WINDOW_MS: number;
  MAX_REASON: number;
  HIDDEN_NAME: string;
  CORRECTION_REFUSALS: Record<"noMatch" | "notInMatch" | "sameWinner" | "alreadyVoided" | "noReason", string>;
  APPEAL_REFUSALS: Record<"notInMatch" | "windowClosed" | "alreadyAppealed" | "voided" | "noReason" | "alreadyDecided", string>;
  gameWinChance(rA: number, rB: number): number;
  matchWinChance(rA: number, rB: number, raceA: number, raceB?: number): number;
  rateMatch(a: RatingState, b: RatingState, m: RatedMatch): { a: RatingState; b: RatingState };
  replay(matches: readonly RatedMatch[], seeds?: Record<string, number>): Ratings;
  ratingsFor(matches: readonly RatedMatch[], scope: { gameType?: string; venueId?: string }, seeds?: Record<string, number>): Ratings;
  leaderboard(
    matches: readonly RatedMatch[],
    opts?: { venueId?: string; gameType?: string; hidden?: ReadonlySet<string>; includeProvisional?: boolean; limit?: number; seeds?: Record<string, number> },
  ): LeaderRow[];
  profileStats(matches: readonly RatedMatch[], playerId: string, opts?: { gameType?: string; seeds?: Record<string, number> }): Profile;
  correctionRefusal(matches: readonly RatedMatch[], c: Correction): keyof RatingModule["CORRECTION_REFUSALS"] | null;
  applyCorrection(matches: readonly RatedMatch[], c: Correction): RatedMatch[];
  appealRefusal(match: RatedMatch | null, appeals: readonly Appeal[], playerId: string, reason: string, now: number): keyof RatingModule["APPEAL_REFUSALS"] | null;
  decisionRefusal(appeal: Appeal): "alreadyDecided" | null;
};

const SPEC = "../src/rating.ts";
const loaded = (await import(SPEC).catch(() => null)) as RatingModule | null;
const TODO = "TODO(rankings): packages/domain/src/rating.ts not built yet (contract: /tmp/team/rankings-contract.md)";
/** A test that runs once the rating module exists. */
const rt = (name: string, fn: (r: RatingModule) => void | Promise<void>) => test(name, { skip: loaded ? false : TODO }, () => fn(loaded!));

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse("2026-12-01T20:00:00Z");
const VENUE = "venue-shy";
const OTHER_VENUE = "venue-other";

let seq = 0;
function m(a: string, b: string, winner: string, extra: Partial<RatedMatch> = {}): RatedMatch {
  seq += 1;
  return { id: `m${String(seq).padStart(4, "0")}`, playedAt: T0 + seq * 60_000, venueId: VENUE, gameType: "9-ball", a, b, winner, ...extra };
}
const state = (r: RatingModule, playerId: string, rating: number, games: number): RatingState => ({
  playerId,
  rating,
  games,
  provisional: games < r.PROVISIONAL_GAMES,
});
const delta = (before: RatingState, after: RatingState) => after.rating - before.rating;
/** A player who has played enough to be established, at `rating`. */
const est = (r: RatingModule, id: string, rating: number) => state(r, id, rating, r.PROVISIONAL_GAMES + 50);
/** Enough matches between two players to make both established. */
function many(r: RatingModule, a: string, b: string, n = r.PROVISIONAL_GAMES + 5, extra: Partial<RatedMatch> = {}): RatedMatch[] {
  return Array.from({ length: n }, (_, i) => m(a, b, i % 2 === 0 ? a : b, extra));
}

// ---- constants and the Fargo-style scale ----

rt("constants: the start, the clamp, the game types and the provisional period", (r) => {
  assert.equal(r.RATING_START, 500);
  assert.equal(r.RATING_MIN, 100);
  assert.equal(r.RATING_MAX, 1000);
  assert.ok(Number.isInteger(r.PROVISIONAL_GAMES) && r.PROVISIONAL_GAMES > 0);
  for (const g of ["8-ball", "9-ball", "10-ball"]) assert.ok(r.isGameType(g), g);
  for (const bad of ["darts", "", "9 ball", null, 9, undefined]) assert.equal(r.isGameType(bad), false, String(bad));
  assert.equal(r.APPEAL_WINDOW_MS, 14 * DAY);
  assert.ok(r.MAX_REASON >= 200);
  assert.equal(r.HIDDEN_NAME, "Hidden player");
});

rt("gameWinChance: 100 points is 2 to 1 per game, equal ratings are even, and the two sides add to 1", (r) => {
  assert.equal(r.gameWinChance(500, 500), 0.5);
  assert.ok(Math.abs(r.gameWinChance(600, 500) - 2 / 3) < 1e-12);
  assert.ok(Math.abs(r.gameWinChance(700, 500) - 4 / 5) < 1e-12);
  assert.ok(Math.abs(r.gameWinChance(400, 500) - 1 / 3) < 1e-12);
  for (const [x, y] of [
    [512, 377],
    [800, 801],
    [100, 1000],
  ]) {
    assert.ok(Math.abs(r.gameWinChance(x, y) + r.gameWinChance(y, x) - 1) < 1e-12);
  }
});

rt("matchWinChance: race to 1 is one game, longer races favour the stronger player more, equal races are symmetric", (r) => {
  assert.ok(Math.abs(r.matchWinChance(600, 500, 1) - r.gameWinChance(600, 500)) < 1e-12);
  assert.equal(r.matchWinChance(550, 550, 7), 0.5);
  const p3 = r.matchWinChance(600, 500, 3);
  const p7 = r.matchWinChance(600, 500, 7);
  assert.ok(p3 > 2 / 3 && p7 > p3 && p7 < 1, `${p3} ${p7}`);
  assert.ok(Math.abs(r.matchWinChance(600, 500, 5) + r.matchWinChance(500, 600, 5) - 1) < 1e-9);
  // Race to 2 at p = 2/3 per game: p^2 + 2 p^2 (1-p) = 4/9 + 8/27 = 20/27.
  assert.ok(Math.abs(r.matchWinChance(600, 500, 2) - 20 / 27) < 1e-9);
  // Uneven race (a handicap): needing fewer games helps.
  assert.ok(r.matchWinChance(500, 600, 3, 5) > r.matchWinChance(500, 600, 5, 5));
});

// ---- one match ----

rt("rateMatch: the winner goes up, the loser goes down, and between established players it is zero-sum", (r) => {
  const a = est(r, "ann", 520);
  const b = est(r, "bob", 480);
  const out = r.rateMatch(a, b, m("ann", "bob", "ann"));
  assert.ok(delta(a, out.a) > 0 && delta(b, out.b) < 0);
  assert.ok(Math.abs(delta(a, out.a) + delta(b, out.b)) < 1e-9, "zero-sum");
  assert.equal(out.a.playerId, "ann");
  assert.equal(out.b.playerId, "bob");
});

rt("rateMatch: an upset moves more than an expected win", (r) => {
  const fav = est(r, "fav", 650);
  const dog = est(r, "dog", 450);
  const expected = r.rateMatch(fav, dog, m("fav", "dog", "fav"));
  const upset = r.rateMatch(fav, dog, m("fav", "dog", "dog"));
  assert.ok(delta(dog, upset.b) > delta(fav, expected.a), `${delta(dog, upset.b)} > ${delta(fav, expected.a)}`);
});

rt("rateMatch: a provisional player moves more than an established one for the same result", (r) => {
  const opp = est(r, "opp", 500);
  const newbie = state(r, "new", 500, 0);
  const vet = est(r, "vet", 500);
  const n = r.rateMatch(newbie, opp, m("new", "opp", "new"));
  const v = r.rateMatch(vet, opp, m("vet", "opp", "vet"));
  assert.ok(delta(newbie, n.a) > delta(vet, v.a));
  assert.equal(n.a.provisional, true);
});

rt("rateMatch: an established player loses at most half as much to a provisional player as to an established one", (r) => {
  const vet = est(r, "vet", 600);
  const vsNew = r.rateMatch(vet, state(r, "new", 600, 0), m("vet", "new", "new"));
  const vsVet = r.rateMatch(vet, est(r, "vet2", 600), m("vet", "vet2", "vet2"));
  assert.ok(delta(vet, vsVet.a) < 0);
  assert.ok(Math.abs(delta(vet, vsNew.a)) <= Math.abs(delta(vet, vsVet.a)) / 2 + 1e-9);
});

rt("rateMatch: with scores, 7-0 moves more than 7-6, and games count every game played", (r) => {
  const a = est(r, "ann", 500);
  const b = est(r, "bob", 500);
  const shutout = r.rateMatch(a, b, m("ann", "bob", "ann", { scoreA: 7, scoreB: 0 }));
  const hill = r.rateMatch(a, b, m("ann", "bob", "ann", { scoreA: 7, scoreB: 6 }));
  assert.ok(delta(a, shutout.a) > delta(a, hill.a));
  assert.equal(hill.a.games, a.games + 13);
  assert.equal(hill.b.games, b.games + 13);
  const noScore = r.rateMatch(a, b, m("ann", "bob", "ann"));
  assert.equal(noScore.a.games, a.games + 1);
});

rt("rateMatch: the same match with the sides swapped gives the same result for each player", (r) => {
  const cases: [RatingState, RatingState][] = [
    [est(r, "vet", 600), state(r, "new", 450, 3)],
    [state(r, "new", 520, 0), est(r, "vet", 480)],
    [state(r, "p1", 500, 10), state(r, "p2", 700, 1)],
  ];
  for (const [x, y] of cases) {
    for (const winner of [x.playerId, y.playerId]) {
      const one = r.rateMatch(x, y, m(x.playerId, y.playerId, winner, { scoreA: winner === x.playerId ? 5 : 2, scoreB: winner === x.playerId ? 2 : 5 }));
      const two = r.rateMatch(y, x, m(y.playerId, x.playerId, winner, { scoreA: winner === y.playerId ? 5 : 2, scoreB: winner === y.playerId ? 2 : 5 }));
      assert.ok(Math.abs(one.a.rating - two.b.rating) < 1e-9 && Math.abs(one.b.rating - two.a.rating) < 1e-9, `${x.playerId} v ${y.playerId}, ${winner} won`);
      assert.equal(one.a.games, two.b.games);
    }
  }
});

rt("rateMatch: pure, never NaN, and clamped to RATING_MIN..RATING_MAX", (r) => {
  const a = est(r, "ann", 500);
  const b = est(r, "bob", 500);
  const frozenA = JSON.stringify(a);
  r.rateMatch(a, b, m("ann", "bob", "ann"));
  assert.equal(JSON.stringify(a), frozenA, "inputs not changed");
  let lo = state(r, "lo", r.RATING_MIN + 5, 0);
  let hi = state(r, "hi", r.RATING_MAX - 5, 0);
  for (let i = 0; i < 300; i++) {
    const out = r.rateMatch(lo, hi, m("lo", "hi", "hi", { scoreA: 0, scoreB: 9 }));
    lo = out.a;
    hi = out.b;
    assert.ok(Number.isFinite(lo.rating) && Number.isFinite(hi.rating));
  }
  assert.ok(lo.rating >= r.RATING_MIN && hi.rating <= r.RATING_MAX, `${lo.rating} ${hi.rating}`);
});

rt("rateMatch: the provisional flag ends exactly at PROVISIONAL_GAMES", (r) => {
  let a = state(r, "ann", 500, r.PROVISIONAL_GAMES - 1);
  const b = est(r, "bob", 500);
  assert.equal(a.provisional, true);
  a = r.rateMatch(a, b, m("ann", "bob", "ann")).a;
  assert.equal(a.games, r.PROVISIONAL_GAMES);
  assert.equal(a.provisional, false);
});

// ---- replay, history and seeds ----

rt("replay: ratings come from recorded matches in time order, whatever order they arrive in", (r) => {
  const list = [...many(r, "ann", "bob", 12), m("ann", "cal", "cal"), m("bob", "cal", "bob")];
  const forward = r.replay(list);
  const shuffled = r.replay([...list].reverse());
  assert.deepEqual(shuffled, forward);
  assert.equal(forward.history.ann.length, 13);
  const h = forward.history.ann;
  for (let i = 1; i < h.length; i++) {
    assert.ok(h[i].at >= h[i - 1].at, "oldest first");
    assert.equal(h[i].before, h[i - 1].after, "each match starts where the last ended");
  }
  assert.equal(h[0].before, r.RATING_START);
  // History points may be whole numbers (shown as is); the state keeps the exact rating.
  assert.equal(Math.round(forward.players.ann.rating), Math.round(h[h.length - 1].after));
});

rt("replay: two matches at the same moment are taken in id order", (r) => {
  const x: RatedMatch = { id: "b-second", playedAt: T0, venueId: VENUE, gameType: "9-ball", a: "ann", b: "bob", winner: "ann" };
  const y: RatedMatch = { ...x, id: "a-first", winner: "bob" };
  const ratings = r.replay([x, y]);
  assert.deepEqual(
    ratings.history.ann.map((p) => p.matchId),
    ["a-first", "b-second"],
  );
});

rt("replay: a seeded player (an entered Fargo rating) starts at the seed and is still provisional", (r) => {
  const ratings = r.replay([m("pro", "ann", "pro")], { pro: 720 });
  assert.equal(ratings.history.pro[0].before, 720);
  assert.equal(ratings.players.pro.provisional, true);
  assert.equal(ratings.history.ann[0].before, r.RATING_START);
});

rt("replay: voided matches don't count", (r) => {
  const ratings = r.replay([m("ann", "bob", "ann", { voided: true })]);
  assert.equal(ratings.players.ann?.games ?? 0, 0);
  assert.equal(ratings.history.ann?.length ?? 0, 0);
});

rt("ratingsFor: each game type is rated on its own matches", (r) => {
  const list = [...many(r, "ann", "bob", 6, { gameType: "8-ball" }), m("ann", "bob", "bob", { gameType: "9-ball" })];
  const eight = r.ratingsFor(list, { gameType: "8-ball" });
  const nine = r.ratingsFor(list, { gameType: "9-ball" });
  assert.equal(eight.players.ann.games, 6);
  assert.equal(nine.players.ann.games, 1);
  assert.ok(nine.players.bob.rating > nine.players.ann.rating);
});

// ---- leaderboards ----

function league(r: RatingModule): RatedMatch[] {
  // ann beats everyone most of the time, dee only plays at the other venue, new has 1 match.
  const out: RatedMatch[] = [];
  const n = r.PROVISIONAL_GAMES + 2;
  for (let i = 0; i < n; i++) {
    out.push(m("ann", "bob", i % 4 === 0 ? "bob" : "ann"));
    out.push(m("bob", "cal", i % 3 === 0 ? "cal" : "bob"));
    out.push(m("cal", "ann", i % 5 === 0 ? "cal" : "ann"));
    out.push(m("dee", "cal", i % 2 === 0 ? "dee" : "cal", { venueId: OTHER_VENUE }));
  }
  out.push(m("new", "bob", "new"));
  return out;
}

rt("leaderboard (overall): highest first, integer ratings, provisional players left out by default", (r) => {
  const rows = r.leaderboard(league(r));
  assert.deepEqual(
    rows.map((x) => x.playerId).slice(0, 1),
    ["ann"],
  );
  assert.ok(!rows.some((x) => x.playerId === "new"), "provisional left out");
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].rating >= rows[i].rating);
  for (const row of rows) {
    assert.ok(Number.isInteger(row.rating));
    assert.equal(row.provisional, false);
  }
  const all = r.leaderboard(league(r), { includeProvisional: true });
  const newbie = all.find((x) => x.playerId === "new");
  assert.ok(newbie && newbie.provisional);
});

rt("leaderboard (per venue): only players who played there, on their rating", (r) => {
  const list = league(r);
  const shy = r.leaderboard(list, { venueId: VENUE }).map((x) => x.playerId);
  const other = r.leaderboard(list, { venueId: OTHER_VENUE }).map((x) => x.playerId);
  assert.ok(!shy.includes("dee"));
  assert.deepEqual([...other].sort(), ["cal", "dee"]);
  const overallCal = r.leaderboard(list).find((x) => x.playerId === "cal")!.rating;
  const venueCal = r.leaderboard(list, { venueId: OTHER_VENUE }).find((x) => x.playerId === "cal")!.rating;
  assert.equal(venueCal, overallCal, "per venue is the same rating, filtered by who played there");
});

rt("leaderboard (per game type): rated on that game type only", (r) => {
  const list = [...league(r), ...many(r, "eve", "fay", r.PROVISIONAL_GAMES + 1, { gameType: "8-ball" })];
  const eight = r.leaderboard(list, { gameType: "8-ball" }).map((x) => x.playerId);
  assert.deepEqual([...eight].sort(), ["eve", "fay"]);
  assert.ok(!r.leaderboard(list, { gameType: "9-ball" }).some((x) => x.playerId === "eve"));
});

rt("leaderboard: hidden players are never listed, and shared ratings share a rank (1, 2, 2, 4)", (r) => {
  const list = league(r);
  const rows = r.leaderboard(list, { hidden: new Set(["ann"]) });
  assert.ok(!rows.some((x) => x.playerId === "ann"));
  assert.equal(rows[0].rank, 1);
  // Two identical histories give the same rating and so the same rank.
  const twins = [...many(r, "p1", "x1", r.PROVISIONAL_GAMES + 1), ...many(r, "p2", "x2", r.PROVISIONAL_GAMES + 1)];
  const t = r.leaderboard(twins);
  const p1 = t.find((x) => x.playerId === "p1")!;
  const p2 = t.find((x) => x.playerId === "p2")!;
  assert.equal(p1.rating, p2.rating);
  assert.equal(p1.rank, p2.rank);
  for (let i = 1; i < t.length; i++) {
    if (t[i].rating === t[i - 1].rating) assert.equal(t[i].rank, t[i - 1].rank);
    else assert.equal(t[i].rank, i + 1, "competition ranking skips after a tie");
  }
});

rt("leaderboard: limit cuts the list, default 100", (r) => {
  const list: RatedMatch[] = [];
  for (let p = 0; p < 120; p++) list.push(...many(r, `p${p}`, `q${p}`, r.PROVISIONAL_GAMES));
  assert.equal(r.leaderboard(list).length, 100);
  assert.equal(r.leaderboard(list, { limit: 5 }).length, 5);
});

// ---- profile stats ----

rt("profileStats: record, win rate, best rating, streak, the last 10 and each game type", (r) => {
  const list = [
    m("ann", "bob", "ann", { gameType: "8-ball" }),
    m("ann", "bob", "bob"),
    m("ann", "cal", "ann"),
    m("ann", "cal", "ann"),
    m("ann", "bob", "ann", { voided: true }),
    m("bob", "cal", "cal"),
  ];
  const p = r.profileStats(list, "ann");
  assert.equal(p.played, 4);
  assert.equal(p.won, 3);
  assert.equal(p.lost, 1);
  assert.equal(p.winRate, 0.75);
  assert.deepEqual(p.streak, { kind: "W", length: 2 });
  assert.deepEqual(p.recent, ["W", "W", "L", "W"]);
  assert.deepEqual(p.byGameType["8-ball"], { played: 1, won: 1, lost: 0 });
  assert.deepEqual(p.byGameType["9-ball"], { played: 3, won: 2, lost: 1 });
  assert.ok(Number.isInteger(p.rating) && Number.isInteger(p.bestRating));
  assert.ok(p.bestRating >= p.rating);
  assert.equal(p.history.length, 4);
  assert.ok(p.history[0].at > p.history[3].at, "newest first");
  assert.equal(p.provisional, true);
});

rt("profileStats: a player with no matches has an empty record and the start rating", (r) => {
  const p = r.profileStats([], "nobody");
  assert.equal(p.played, 0);
  assert.equal(p.winRate, null);
  assert.equal(p.streak, null);
  assert.deepEqual(p.recent, []);
  assert.equal(p.rating, r.RATING_START);
  assert.equal(p.provisional, true);
});

rt("profileStats: recent keeps the last 10 only", (r) => {
  const list = many(r, "ann", "bob", 15);
  assert.equal(r.profileStats(list, "ann").recent.length, 10);
});

// ---- director corrections ----

rt("correctionRefusal: names each reason a correction can't go ahead", (r) => {
  const x = m("ann", "bob", "ann");
  const v = m("ann", "bob", "bob", { voided: true });
  const list = [x, v];
  assert.equal(r.correctionRefusal(list, { kind: "change-winner", matchId: "nope", winner: "ann", reason: "typo" }), "noMatch");
  assert.equal(r.correctionRefusal(list, { kind: "change-winner", matchId: x.id, winner: "cal", reason: "typo" }), "notInMatch");
  assert.equal(r.correctionRefusal(list, { kind: "change-winner", matchId: x.id, winner: "ann", reason: "typo" }), "sameWinner");
  assert.equal(r.correctionRefusal(list, { kind: "void", matchId: v.id, reason: "typo" }), "alreadyVoided");
  assert.equal(r.correctionRefusal(list, { kind: "change-winner", matchId: v.id, winner: "ann", reason: "typo" }), "alreadyVoided");
  for (const reason of ["", "   ", "x".repeat(r.MAX_REASON + 1)]) {
    assert.equal(r.correctionRefusal(list, { kind: "void", matchId: x.id, reason }), "noReason", JSON.stringify(reason.slice(0, 5)));
  }
  assert.equal(r.correctionRefusal(list, { kind: "change-winner", matchId: x.id, winner: "bob", reason: "wrong button" }), null);
  for (const k of Object.keys(r.CORRECTION_REFUSALS)) assert.ok(r.CORRECTION_REFUSALS[k as "noMatch"].length > 0);
});

rt("applyCorrection: a changed winner reruns every later rating, leaves the input alone, and marks the match corrected", (r) => {
  const first = m("ann", "bob", "ann");
  const list = [first, ...many(r, "ann", "bob", 6), m("ann", "cal", "ann")];
  const before = JSON.stringify(list);
  const fixed = r.applyCorrection(list, { kind: "change-winner", matchId: first.id, winner: "bob", reason: "scored the wrong way" });
  assert.equal(JSON.stringify(list), before, "input untouched");
  const changed = fixed.find((x) => x.id === first.id)!;
  assert.equal(changed.winner, "bob");
  assert.equal(changed.corrected, true);
  const old = r.replay(list);
  const now = r.replay(fixed);
  assert.ok(now.players.bob.rating > old.players.bob.rating);
  assert.notEqual(now.history.ann[1].before, old.history.ann[1].before, "later matches start from the corrected rating");
  assert.equal(now.history.ann[0].corrected, true);
  // The other player in a later match (cal) moves too: the ripple reaches everyone downstream.
  assert.notEqual(now.players.cal.rating, old.players.cal.rating);
});

rt("applyCorrection: a new winner on a scored match swaps the score, so every game still counts", (r) => {
  const x = m("ann", "bob", "ann", { scoreA: 7, scoreB: 5 });
  const [fixed] = r.applyCorrection([x], { kind: "change-winner", matchId: x.id, winner: "bob", reason: "Scores were entered backwards" });
  assert.equal(fixed.winner, "bob");
  assert.equal(fixed.scoreA, 5);
  assert.equal(fixed.scoreB, 7);
  assert.equal(r.replay([fixed]).players.bob.games, 12);
});

rt("applyCorrection: a void takes the match out of every rating and stat", (r) => {
  const x = m("ann", "bob", "ann");
  const fixed = r.applyCorrection([x], { kind: "void", matchId: x.id, reason: "not a real match" });
  assert.equal(fixed[0].voided, true);
  assert.equal(r.profileStats(fixed, "ann").played, 0);
});

rt("applyCorrection: throws on a refused correction", (r) => {
  const x = m("ann", "bob", "ann");
  assert.throws(() => r.applyCorrection([x], { kind: "change-winner", matchId: x.id, winner: "ann", reason: "same" }));
  assert.throws(() => r.applyCorrection([x], { kind: "void", matchId: "nope", reason: "gone" }));
});

// ---- appeals ----

rt("appealRefusal: only a player in the match, within 14 days, once, with a reason, and not on a voided match", (r) => {
  const x = m("ann", "bob", "ann");
  const open: Appeal = { id: "ap1", matchId: x.id, playerId: "bob", reason: "I won 7-5", openedAt: x.playedAt + DAY, status: "open" };
  const soon = x.playedAt + DAY;
  assert.equal(r.appealRefusal(x, [], "bob", "I won", soon), null);
  assert.equal(r.appealRefusal(x, [], "ann", "rerack was wrong", soon), null, "the winner may appeal too");
  assert.equal(r.appealRefusal(x, [], "cal", "I saw it", soon), "notInMatch");
  assert.equal(r.appealRefusal(null, [], "bob", "I won", soon), "notInMatch");
  assert.equal(r.appealRefusal(x, [], "bob", "I won", x.playedAt + r.APPEAL_WINDOW_MS), null, "the last moment counts");
  assert.equal(r.appealRefusal(x, [], "bob", "I won", x.playedAt + r.APPEAL_WINDOW_MS + 1), "windowClosed");
  assert.equal(r.appealRefusal(x, [open], "bob", "again", soon), "alreadyAppealed");
  assert.equal(r.appealRefusal(x, [{ ...open, status: "rejected" }], "bob", "again", soon), "alreadyAppealed");
  assert.equal(r.appealRefusal(x, [open], "ann", "me too", soon), null, "one player's appeal doesn't block the other's");
  assert.equal(r.appealRefusal({ ...x, voided: true }, [], "bob", "I won", soon), "voided");
  for (const reason of ["", " \n ", "x".repeat(r.MAX_REASON + 1)]) assert.equal(r.appealRefusal(x, [], "bob", reason, soon), "noReason");
});

rt("decisionRefusal: an appeal is decided once", (r) => {
  const a: Appeal = { id: "ap1", matchId: "m", playerId: "bob", reason: "r", openedAt: T0, status: "open" };
  assert.equal(r.decisionRefusal(a), null);
  assert.equal(r.decisionRefusal({ ...a, status: "upheld", decidedAt: T0 + 1, decidedBy: "dir" }), "alreadyDecided");
  assert.equal(r.decisionRefusal({ ...a, status: "rejected", decidedAt: T0 + 1, decidedBy: "dir" }), "alreadyDecided");
});
