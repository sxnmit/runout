// Runout lives-tournament engine. Pure functions, no I/O, so the rules can be
// tested on their own and reused by a native app later.
//
// The format: every living player is shuffled and paired off for the round. With
// an odd number, one player sits out with a bye. When every match of the round
// has been played, the survivors are shuffled again for the next round, keeping
// rematches as few as it can (none at all while a field of up to EXACT_MAX has
// a draw without one). Losing costs a life, and the last player with a life wins.

import { CANCELLED, cancelEvent, cleanReason, refuseIfCancelled, type Cancelled } from "./lifecycle.ts";
import { isWholeDollars, MAX_ENTRY } from "./money.ts";
import { startTimeProblem } from "./start-time.ts";
export type Player = {
  id: string;
  name: string;
  rating: number | null;
  lives: number;
  startLives: number;
  paid: boolean;
  /**
   * What they paid, in whole dollars: the entry fee at the moment they were
   * marked paid. A later change to the entry fee applies to new payments only,
   * so money already taken stays as it was recorded. Missing on unpaid
   * players, and on players marked paid before it was kept, who count at the
   * current entry fee until the fee changes; then the fee before the change is
   * recorded for them. Private: never published.
   */
  paidAmount?: number;
  byes: number;
  /** Elimination order (1 = first out). null while still alive. */
  out: number | null;
  /** The registration this player came from, if any. Private: never published. */
  registrationId?: string;
};

export type Match = {
  id: string;
  round: number;
  a: string;
  b: string;
  /** Table number while playing or after finishing, null while queued. */
  table: number | null;
  winner: string | null;
};

/** The record of one round's draw, kept so anyone can see how it was made. */
export type Draw = {
  round: number;
  /** When the draw was made, in milliseconds since 1970. */
  at: number;
  /** The shuffled order. Players are paired off two at a time from the top. */
  order: string[];
  /** Who sat out, when the number of players was odd. */
  bye: string | null;
};

export type Tournament = {
  v: 3;
  /**
   * Fixed when the tournament is created. Each round's shuffle is worked out
   * from this and the round number, so undoing a result and entering it again
   * gives the same draw. It cannot be re-rolled. Private: it is never published,
   * because it would let someone work out future draws.
   */
  seed: string;
  id: string;
  name: string;
  date: string;
  /**
   * When play starts on `date`, on the hall's clock, as "HH:MM" on 24 hours
   * (start-time.ts). Missing or "" means not set: tournaments saved before it
   * existed have none. Public.
   */
  startTime?: string;
  entryFee: number;
  houseFee: number;
  firstPct: number;
  tables: number;
  /**
   * The director's choice of whether a player must pay a deposit to hold a
   * spot. Stored only: nothing takes, refunds or checks a deposit yet. Missing
   * on tournaments saved before it existed, which means off. Private.
   */
  depositToHold?: boolean;
  status: "setup" | "running" | "done";
  /** Set while the director has called the tournament off. Public. */
  cancelled?: Cancelled;
  /**
   * Set when the director stopped play before one player was left. The
   * tournament is "done" and the players still alive split the prize. Public.
   */
  ended?: Ended;
  /**
   * Set when the director finished the tournament by naming the result, after
   * play ended at the hall without the last results entered. The tournament
   * is "done", and the places are the ones named. Public.
   */
  finished?: Finished;
  round: number;
  players: Player[];
  matches: Match[];
  /** One entry per round, oldest first. */
  draws: Draw[];
  outSeq: number;
  updatedAt: number;
};

/** How a tournament stopped early. */
export type Ended = {
  /** When play was stopped, in milliseconds since 1970. */
  at: number;
  /** What the director typed, "" when nothing. Shown to players. */
  reason: string;
};

/** The result a director named when finishing a tournament by hand. */
export type Finished = {
  /** When it was finished, in milliseconds since 1970. */
  at: number;
  /** The winner's player id: first place. */
  winner: string;
  /** The runner-up's player id, second place, or null when 2nd place pays nothing or nobody else was still in. */
  runnerUp: string | null;
  /** What the director typed, "" when nothing. Shown to players. */
  note: string;
};

export type Rng = () => number;

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** Refuses a start time in any shape but "HH:MM" (or none), with the words the form shows. */
function checkStartTime(x: string | undefined): string {
  const problem = startTimeProblem(x);
  if (problem) throw new Error(problem);
  return x ?? "";
}

/** Refuses an entry fee or cut that is not a whole number of dollars, instead of saving it as some other amount. */
function checkFee(n: number, what: string): number {
  if (!isWholeDollars(n)) throw new Error(`The ${what} must be a whole number of dollars, $0 or more`);
  if (n > MAX_ENTRY) throw new Error(`The ${what} can be at most $${MAX_ENTRY}`);
  return n;
}

export function uid(len = 8, rng: Rng = Math.random): string {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  let s = "";
  for (let i = 0; i < len; i++) s += chars[Math.floor(rng() * chars.length)];
  return s;
}

/** Lives chart from the poster: 600+ 1, U600 2, U530 3, U460 4, U400 5. */
export function livesForRating(rating: number | null): number {
  if (rating == null || Number.isNaN(rating)) return 3;
  if (rating >= 600) return 1;
  if (rating >= 530) return 2;
  if (rating >= 460) return 3;
  if (rating >= 400) return 4;
  return 5;
}

export function createTournament(
  init: Partial<Pick<Tournament, "name" | "date" | "startTime" | "entryFee" | "houseFee" | "firstPct" | "tables">> = {},
  rng: Rng = Math.random,
): Tournament {
  const startTime = checkStartTime(init.startTime);
  return {
    v: 3,
    seed: uid(16, rng),
    id: uid(8, rng),
    name: init.name?.trim() || "9-Ball Lives",
    date: init.date ?? "",
    ...(startTime ? { startTime } : {}),
    entryFee: checkFee(init.entryFee ?? 30, "entry fee"),
    houseFee: checkFee(init.houseFee ?? 5, "cut"),
    firstPct: init.firstPct ?? 70,
    tables: Math.max(1, init.tables ?? 2),
    status: "setup",
    round: 0,
    players: [],
    matches: [],
    draws: [],
    outSeq: 0,
    updatedAt: Date.now(),
  };
}

const touch = (t: Tournament): Tournament => {
  t.updatedAt = Date.now();
  return t;
};

/** A player as the public sees them. No rating, no paid flag. */
type PublicPlayer = Pick<Player, "id" | "name" | "lives" | "out">;

/**
 * What anyone with the live link may see. Like `toPublic` for teams, this is
 * a list of what is public, not of what to hide: a new field stays private
 * until it is added here. The cut, the split, who has paid and the seed are
 * never in it.
 */
export type PublicTournament = Pick<
  Tournament,
  "v" | "id" | "name" | "date" | "startTime" | "entryFee" | "tables" | "status" | "cancelled" | "ended" | "finished" | "round" | "matches" | "draws" | "updatedAt"
> & {
  players: PublicPlayer[];
};

export function toPublic(t: Tournament): PublicTournament {
  return {
    v: t.v,
    id: t.id,
    name: t.name,
    date: t.date,
    // Only a time that can be shown is published, so a bad stored one never reaches a page.
    ...(t.startTime && startTimeProblem(t.startTime) === null ? { startTime: t.startTime } : {}),
    entryFee: t.entryFee,
    tables: t.tables,
    status: t.status,
    ...(t.cancelled ? { cancelled: { at: t.cancelled.at, reason: t.cancelled.reason } } : {}),
    ...(t.ended ? { ended: { at: t.ended.at, reason: t.ended.reason } } : {}),
    ...(t.finished ? { finished: { at: t.finished.at, winner: t.finished.winner, runnerUp: t.finished.runnerUp, note: t.finished.note } } : {}),
    round: t.round,
    players: t.players.map((p) => ({ id: p.id, name: p.name, lives: p.lives, out: p.out })),
    matches: t.matches,
    draws: t.draws,
    updatedAt: t.updatedAt,
  };
}

// These read helpers work on the full tournament and on the public copy alike.
type WithPlayers<P extends PublicPlayer> = { players: P[] };

export const alive = <P extends PublicPlayer>(t: WithPlayers<P>): P[] => t.players.filter((p) => p.lives > 0);
export const currentMatches = (t: Pick<Tournament, "matches" | "round">) => t.matches.filter((m) => m.round === t.round);
/** Matches of the current round that are on a table now, lowest table first. */
export const matchesOnTables = (t: Pick<Tournament, "matches" | "round">) =>
  currentMatches(t)
    .filter((m) => !m.winner && m.table != null)
    .sort((a, b) => (a.table ?? 0) - (b.table ?? 0));
/** Matches of the current round still waiting for a table, in the order they will be called. */
export const matchesWaiting = (t: Pick<Tournament, "matches" | "round">) =>
  currentMatches(t).filter((m) => !m.winner && m.table == null);
export const currentDraw = (t: Pick<Tournament, "draws" | "round">): Draw | null =>
  t.draws.find((d) => d.round === t.round) ?? null;
export const playerById = <P extends PublicPlayer>(t: WithPlayers<P>, id: string): P | undefined =>
  t.players.find((p) => p.id === id);

function inOpenMatch(t: Tournament, playerId: string): boolean {
  return currentMatches(t).some((m) => !m.winner && (m.a === playerId || m.b === playerId));
}

export function addPlayer(
  t0: Tournament,
  input: { name: string; rating?: number | null; lives?: number; paid?: boolean; registrationId?: string },
  rng: Rng = Math.random,
): Tournament {
  const name = input.name.trim();
  if (!name) throw new Error("Player needs a name");
  if (t0.status === "done") throw new Error("This tournament is finished");
  refuseIfCancelled(t0);
  const t = clone(t0);
  const rating = input.rating ?? null;
  const lives = Math.max(1, input.lives ?? livesForRating(rating));
  // A late player sits out the round in play and is in the next draw. They start
  // level with whoever has had the fewest byes, so arriving late neither earns
  // nor costs them one.
  const byes = t.status === "running" ? Math.min(...alive(t).map((p) => p.byes)) : 0;
  t.players.push({
    id: uid(6, rng),
    name,
    rating,
    lives,
    startLives: lives,
    paid: input.paid ?? false,
    ...(input.paid ? { paidAmount: t.entryFee } : {}),
    byes,
    out: null,
    ...(input.registrationId ? { registrationId: input.registrationId } : {}),
  });
  return touch(t);
}

export function removePlayer(t0: Tournament, id: string): Tournament {
  if (t0.status !== "setup") throw new Error("Players cannot be removed once the tournament starts");
  refuseIfCancelled(t0);
  const t = clone(t0);
  t.players = t.players.filter((p) => p.id !== id);
  return touch(t);
}

export function setPaid(t0: Tournament, id: string, paid: boolean): Tournament {
  const t = clone(t0);
  const p = playerById(t, id);
  if (!p) throw new Error("No such player");
  // Marking someone paid who already is keeps what they paid the first time.
  if (paid && !p.paid) p.paidAmount = t.entryFee;
  if (!paid) delete p.paidAmount;
  p.paid = paid;
  return touch(t);
}

/** Manual lives change: corrections, rebuys, withdrawals. */
export function adjustLives(t0: Tournament, id: string, delta: number): Tournament {
  refuseIfCancelled(t0);
  const t = clone(t0);
  const p = playerById(t, id);
  if (!p) throw new Error("No such player");
  if (t.status === "done") throw new Error("Tournament is finished");
  const next = Math.max(0, p.lives + delta);
  if (t.status === "setup") {
    p.lives = Math.max(1, next);
    p.startLives = p.lives;
    return touch(t);
  }
  if (next === 0 && inOpenMatch(t, id)) {
    throw new Error("Finish this player's current match first");
  }
  if (next === 0 && p.lives > 0) p.out = ++t.outSeq;
  if (next > 0 && p.lives === 0) p.out = null;
  p.lives = next;
  return touch(t);
}

/**
 * A repeatable random source for one round's draw. The same seed and round
 * always give the same sequence (cyrb128 to mix the text, sfc32 to generate).
 */
function drawRng(seed: string, round: number): Rng {
  const text = `${seed}:${round}`;
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < text.length; i++) {
    const k = text.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  let a = Math.imul(h3 ^ (h1 >>> 18), 597399067) >>> 0;
  let b = Math.imul(h4 ^ (h2 >>> 22), 2869860233) >>> 0;
  let c = Math.imul(h1 ^ (h3 >>> 17), 951274213) >>> 0;
  let d = Math.imul(h2 ^ (h4 >>> 19), 2716044179) >>> 0;
  const next = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  // The first few outputs of a freshly seeded generator are weakly mixed.
  for (let i = 0; i < 12; i++) next();
  return next;
}

function shuffle<T>(xs: T[], rng: Rng): T[] {
  const a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function assignTables(t: Tournament): void {
  const cur = currentMatches(t);
  const busy = new Set(cur.filter((m) => !m.winner && m.table != null).map((m) => m.table));
  for (let table = 1; table <= t.tables; table++) {
    if (busy.has(table)) continue;
    const next = cur.find((m) => !m.winner && m.table == null);
    if (!next) break;
    next.table = table;
  }
}

/** How many shuffles a draw tries while looking for one with no rematch. */
const MAX_SHUFFLES = 5000;

/**
 * Up to this many players, a draw whose shuffles all had a rematch is checked
 * by an exact search for one without (see rematchFreeDraw). Bigger fields only
 * get the shuffles and the swap step, which keep rematches far fewer but can
 * miss a rematch-free draw on a crowded history.
 */
export const EXACT_MAX = 20;

/**
 * What drawing each pair of `pool` again would cost, by their place in the
 * pool: 2 for every time they have met, plus 1 more if they met in the round
 * just played. Pairs who never met cost nothing. So a draw with fewer earlier
 * meetings always costs less (one pair who met twice costs the same as two
 * pairs who met once), and a back-to-back rematch costs more than an older
 * one. A late player has met nobody, so every pair with them is free.
 */
function rematchCosts(t: Tournament, pool: Player[]): Int32Array {
  const n = pool.length;
  const at = new Map(pool.map((p, i) => [p.id, i]));
  const costs = new Int32Array(n * n);
  for (const m of t.matches) {
    const a = at.get(m.a);
    const b = at.get(m.b);
    if (a === undefined || b === undefined) continue;
    const add = 2 + (m.round === t.round ? 1 : 0);
    costs[a * n + b] += add;
    costs[b * n + a] += add;
  }
  return costs;
}

/** The cost of pairing `order` off two at a time from the top. */
function drawCost(order: number[], costs: Int32Array, n: number): number {
  let cost = 0;
  for (let i = 0; i + 1 < order.length; i += 2) cost += costs[order[i] * n + order[i + 1]];
  return cost;
}

/**
 * An exact search for a draw with no rematch at all, or null when there is
 * none. `seq` is everyone in the pool, in the order of the best shuffle, so
 * the search starts from that shuffle and the draw keeps its randomness. With
 * an odd field one player pairs with an empty seat, the bye, and only those in
 * `mayTakeBye` may. Depth first, always pairing the first unpaired seat, and
 * remembering every set of seats already shown to have no way out, so it ends
 * fast even when no rematch-free draw exists. Uses no randomness.
 */
function rematchFreeDraw(seq: number[], mayTakeBye: boolean[], costs: Int32Array, n: number): { order: number[]; bye: number | null } | null {
  const seats = seq.length % 2 === 1 ? [...seq, -1] : seq;
  const m = seats.length;
  const full = (1 << m) - 1;
  const deadEnd = new Uint8Array(1 << m);
  const pairs: number[] = [];
  const free = (a: number, b: number) => (a < 0 ? mayTakeBye[b] : b < 0 ? mayTakeBye[a] : costs[a * n + b] === 0);
  const pairOff = (taken: number): boolean => {
    if (taken === full) return true;
    if (deadEnd[taken]) return false;
    let i = 0;
    while (taken & (1 << i)) i++;
    for (let j = i + 1; j < m; j++) {
      if (taken & (1 << j) || !free(seats[i], seats[j])) continue;
      pairs.push(seats[i], seats[j]);
      if (pairOff(taken | (1 << i) | (1 << j))) return true;
      pairs.length -= 2;
    }
    deadEnd[taken] = 1;
    return false;
  };
  if (!pairOff(0)) return null;
  const order: number[] = [];
  let bye: number | null = null;
  for (let k = 0; k < pairs.length; k += 2) {
    const [a, b] = [pairs[k], pairs[k + 1]];
    if (a < 0 || b < 0) bye = a < 0 ? b : a;
    else order.push(a, b);
  }
  return { order, bye };
}

/**
 * Lowers the cost of a draw that still has rematches by swapping players
 * between two matches, or swapping the bye with someone who may also take
 * it, while that makes the draw cheaper. For matches a-b and x-y it tries a-x
 * with b-y, then a-y with b-x; when both are cheaper by the same amount, a-x
 * with b-y is kept. Changes `order` in place and returns the bye. Uses no
 * randomness, so the draw stays fixed by the seed. Exported for tests only.
 */
export function fewerRematches(order: number[], bye: number | null, mayTakeBye: boolean[], costs: Int32Array, n: number): number | null {
  const c = (x: number, y: number) => costs[x * n + y];
  for (let better = true; better; ) {
    better = false;
    for (let i = 0; i < order.length; i += 2) {
      for (let j = i + 2; j < order.length; j += 2) {
        const [a, b, x, y] = [order[i], order[i + 1], order[j], order[j + 1]];
        const now = c(a, b) + c(x, y);
        const crossed = c(a, x) + c(b, y);
        const swapped = c(a, y) + c(b, x);
        if (crossed < now && crossed <= swapped) {
          order[i + 1] = x;
          order[j] = b;
          better = true;
        } else if (swapped < now) {
          order[i + 1] = y;
          order[j + 1] = b;
          better = true;
        }
      }
    }
    if (bye === null) continue;
    for (let k = 0; k < order.length; k++) {
      const partner = order[k ^ 1];
      if (mayTakeBye[order[k]] && c(bye, partner) < c(order[k], partner)) {
        [bye, order[k]] = [order[k], bye];
        better = true;
      }
    }
  }
  return bye;
}

/**
 * Draws the next round in place. Ends the tournament if one player is left.
 * The bye and the order are shuffled until nobody meets someone they have
 * already played, trying up to MAX_SHUFFLES times. The first shuffle is the
 * plain one, so a round that has no rematch anyway is drawn exactly as before.
 * When no shuffle is free of rematches and the field has up to EXACT_MAX
 * players, an exact search looks for a draw that is, starting from the
 * cheapest shuffle. If there is still a rematch, the cheapest shuffle (see
 * rematchCosts) is made cheaper by swapping players, and kept. The draw is
 * recorded as it happened, so it can be shown. It depends only on the seed,
 * the round, who is alive and who has met, never on `rng`, which is used for
 * match ids alone.
 */
function drawRound(t: Tournament, rng: Rng): void {
  const random = drawRng(t.seed, t.round + 1);
  const pool = alive(t);
  if (pool.length < 2) {
    t.status = "done";
    return;
  }
  const n = pool.length;
  const costs = rematchCosts(t, pool);
  t.round += 1;

  // With an odd number, the bye goes to someone with the fewest byes so far,
  // picked at random, so nobody sits out twice before everyone has sat out once.
  // A late player starts level with the fewest (see addPlayer), so they may
  // take it too.
  const fewest = Math.min(...pool.map((p) => p.byes));
  const mayTakeBye = pool.map((p) => n % 2 === 1 && p.byes === fewest);
  const candidates = pool.flatMap((_, i) => (mayTakeBye[i] ? [i] : []));
  const everyone = pool.map((_, i) => i);

  let bye: number | null = null;
  let order: number[] = [];
  let best = Infinity;
  for (let tries = 0; tries < MAX_SHUFFLES && best > 0; tries++) {
    const sitsOut = candidates.length ? candidates[Math.floor(random() * candidates.length)] : null;
    const dealt = shuffle(
      everyone.filter((i) => i !== sitsOut),
      random,
    );
    const cost = drawCost(dealt, costs, n);
    if (cost < best) {
      best = cost;
      bye = sitsOut;
      order = dealt;
    }
  }
  if (best > 0 && n <= EXACT_MAX) {
    const exact = rematchFreeDraw(bye === null ? order : [bye, ...order], mayTakeBye, costs, n);
    if (exact) {
      ({ order, bye } = exact);
      best = 0;
    }
  }
  if (best > 0) bye = fewerRematches(order, bye, mayTakeBye, costs, n);

  if (bye !== null) pool[bye].byes += 1;
  const ids = order.map((i) => pool[i].id);
  t.draws.push({ round: t.round, at: Date.now(), order: ids, bye: bye === null ? null : pool[bye].id });
  for (let i = 0; i < ids.length; i += 2) {
    t.matches.push({ id: uid(6, rng), round: t.round, a: ids[i], b: ids[i + 1], table: null, winner: null });
  }
  assignTables(t);
}

export function start(t0: Tournament, rng: Rng = Math.random): Tournament {
  if (t0.status !== "setup") throw new Error("Already started");
  refuseIfCancelled(t0);
  if (t0.players.length < 2) throw new Error("Need at least 2 players");
  const t = clone(t0);
  t.status = "running";
  drawRound(t, rng);
  return touch(t);
}

export function reportWinner(t0: Tournament, matchId: string, winnerId: string, rng: Rng = Math.random): Tournament {
  if (t0.status === "done") throw new Error(FINISHED);
  if (t0.status !== "running") throw new Error("Tournament is not running");
  refuseIfCancelled(t0);
  const t = clone(t0);
  const m = currentMatches(t).find((x) => x.id === matchId);
  if (!m) throw new Error("No such match in this round");
  if (m.winner) throw new Error("Match already reported");
  if (m.table == null) throw new Error("Match has not been called to a table yet");
  if (winnerId !== m.a && winnerId !== m.b) throw new Error("Winner is not in this match");
  const loser = playerById(t, winnerId === m.a ? m.b : m.a);
  if (!loser) throw new Error("Match refers to a player who is not in the tournament");
  m.winner = winnerId;
  loser.lives -= 1;
  if (loser.lives === 0) loser.out = ++t.outSeq;
  assignTables(t);
  if (currentMatches(t).every((x) => x.winner)) drawRound(t, rng);
  return touch(t);
}

type Standing<P extends PublicPlayer = Player> = { player: P; place: number | null };

/**
 * Alive players first (most lives on top), then eliminated, latest out first.
 * When play was stopped early, everyone still alive shares first place. When
 * the director finished it by naming the result, the winner is first and the
 * runner-up second; anyone else still in gets no place (null), and those out
 * keep theirs, counted after everyone still in, as in a played-out event.
 */
export function standings<P extends PublicPlayer>(t: WithPlayers<P> & Pick<Tournament, "status" | "ended" | "finished">): Standing<P>[] {
  const byLives = alive(t).sort((a, b) => b.lives - a.lives || a.name.localeCompare(b.name));
  const dead = t.players.filter((p) => p.lives === 0).sort((a, b) => (b.out ?? 0) - (a.out ?? 0));
  const deadRows = dead.map((player, i) => ({ player, place: byLives.length + i + 1 }));
  const done = t.status === "done";
  const finished = done && !t.ended ? t.finished : undefined;
  if (finished) {
    const named = [finished.winner, finished.runnerUp].flatMap((id) => byLives.filter((p) => p.id === id));
    const rest = byLives.filter((p) => !named.includes(p));
    return [...named.map((player, i) => ({ player, place: i + 1 })), ...rest.map((player) => ({ player, place: null })), ...deadRows];
  }
  return [...byLives.map((player, i) => ({ player, place: done && (i === 0 || t.ended != null) ? 1 : null })), ...deadRows];
}

export type Payouts = {
  entrants: number;
  paidCount: number;
  /** The sum of what each paid player paid. */
  collected: number;
  /** What is collected, plus the current entry fee for each player still owing. */
  expected: number;
  /** Paid players whose payment differs from the current entry fee, because the fee changed after they paid. */
  paidOtherFee: number;
  house: number;
  prize: number;
  first: number;
  second: number;
  unpaid: Player[];
  /**
   * Only when play was stopped early: the prize split evenly between the
   * players still alive, in whole dollars. Dollars that don't divide evenly
   * are left over for the director to settle by hand.
   */
  split: { players: Player[]; each: number; leftover: number } | null;
};

/** What a paid player paid. One marked paid before amounts were kept counts at the current fee, which `updateSettings` records before it changes. */
const amountPaid = (t: Tournament, p: Player) => p.paidAmount ?? t.entryFee;

export function payouts(t: Tournament): Payouts {
  const entrants = t.players.length;
  const paid = t.players.filter((p) => p.paid);
  const paidCount = paid.length;
  const collected = paid.reduce((sum, p) => sum + amountPaid(t, p), 0);
  const expected = collected + (entrants - paidCount) * t.entryFee;
  const house = Math.min(expected, entrants * t.houseFee);
  const prize = expected - house;
  const first = Math.round((prize * t.firstPct) / 100);
  return {
    entrants,
    paidCount,
    collected,
    expected,
    paidOtherFee: paid.filter((p) => amountPaid(t, p) !== t.entryFee).length,
    house,
    prize,
    first,
    second: prize - first,
    unpaid: t.players.filter((p) => !p.paid),
    split: t.ended ? splitPrize(prize, alive(t)) : null,
  };
}

/** `prize` whole dollars shared evenly between `players`. */
export function splitPrize(prize: number, players: Player[]): { players: Player[]; each: number; leftover: number } {
  const n = players.length;
  const each = n > 0 ? Math.floor(prize / n) : 0;
  return { players, each, leftover: prize - each * n };
}

/**
 * Stops a running tournament now: the matches still on a table or waiting are
 * not played, nobody loses a life for them, and everyone still alive shares
 * first place. Undo takes it back.
 */
export function endEarly(t0: Tournament, reason: string, now = Date.now()): Tournament {
  if (t0.status !== "running") throw new Error(t0.status === "setup" ? "The tournament hasn't started" : "This tournament is finished");
  refuseIfCancelled(t0);
  const t = clone(t0);
  t.status = "done";
  t.ended = { at: now, reason: cleanReason(reason) };
  t.updatedAt = now;
  return t;
}

/** What a result entered after the finish is told. */
export const FINISHED = "This tournament is finished";

/** Whether the payout has a 2nd place, so a finish names a runner-up. */
export const paysSecond = (t: Tournament): boolean => payouts(t).second > 0;

/**
 * Why a finish with this winner and runner-up can't go ahead, in words for the
 * director, or null when it can. `runnerUpId` is null when none was picked.
 */
export function finishRefusal(t: Tournament, winnerId: string | null, runnerUpId: string | null): string | null {
  if (t.status === "setup") return "The tournament hasn't started. Cancel or delete it instead";
  if (t.status === "done") return FINISHED;
  if (t.cancelled) return CANCELLED;
  const live = alive(t);
  const isLive = (id: string | null) => id != null && live.some((p) => p.id === id);
  if (!isLive(winnerId)) return "Pick a winner who is still in";
  // With one player left there is nobody to pick: the last one out is 2nd, as in a played-out final.
  const needsRunnerUp = paysSecond(t) && live.length > 1;
  if (!needsRunnerUp) return runnerUpId == null ? null : "There's no runner-up to pick";
  if (runnerUpId == null) return "Pick the runner-up";
  if (runnerUpId === winnerId) return "The runner-up has to be someone other than the winner";
  if (!isLive(runnerUpId)) return "Pick a runner-up who is still in";
  return null;
}

/**
 * Finishes a running tournament with the result the director names, when play
 * ended at the hall but the last results weren't entered. The winner takes
 * first place and the runner-up second, so payouts() pays them exactly as a
 * played-out final does. Matches still on a table or waiting are dropped, and
 * nobody loses a life for them. Undo takes it back.
 */
export function finishWith(t0: Tournament, winnerId: string, runnerUpId: string | null, note = "", now = Date.now()): Tournament {
  const refusal = finishRefusal(t0, winnerId, runnerUpId);
  if (refusal) throw new Error(refusal);
  const t = clone(t0);
  t.status = "done";
  t.finished = { at: now, winner: winnerId, runnerUp: runnerUpId, note: cleanReason(note) };
  t.matches = t.matches.filter((m) => m.winner != null);
  t.updatedAt = now;
  return t;
}

/** Calls the tournament off. A finished tournament has nothing left to call off. */
export function cancelTournament(t0: Tournament, reason: string, now = Date.now()): Tournament {
  if (t0.status === "done") throw new Error("This tournament is finished. Delete it instead if it should go");
  return cancelEvent(t0, reason, now);
}

export function updateSettings(
  t0: Tournament,
  patch: Partial<Pick<Tournament, "name" | "date" | "startTime" | "entryFee" | "houseFee" | "firstPct" | "tables" | "depositToHold">>,
): Tournament {
  // A finished event's payouts are the record of what was handed out, so the
  // settings they come from stay as they were. Undoing the last result reopens them.
  const moneyChanged = (["entryFee", "houseFee", "firstPct"] as const).some((k) => k in patch && patch[k] !== t0[k]);
  if (t0.status === "done" && moneyChanged) {
    throw new Error("This event is finished, so the entry, your cut and the split are locked. Undo the last result to change them");
  }
  const t = { ...clone(t0), ...patch };
  if ("depositToHold" in patch) t.depositToHold = patch.depositToHold === true;
  // A start time is only a note on when to come: it can change at any stage, finished included.
  if ("startTime" in patch) {
    const startTime = checkStartTime(patch.startTime);
    if (startTime) t.startTime = startTime;
    else delete t.startTime;
  }
  // Only what changed is checked, so a deposit or tables change never trips on an old save.
  if ("entryFee" in patch) {
    t.entryFee = checkFee(t.entryFee, "entry fee");
    // A player marked paid before amounts were kept paid the fee as it stood
    // until now, so that is recorded before the new fee takes over.
    if (t.entryFee !== t0.entryFee && isWholeDollars(t0.entryFee)) {
      for (const p of t.players) if (p.paid) p.paidAmount ??= t0.entryFee;
    }
  }
  if ("houseFee" in patch) t.houseFee = checkFee(t.houseFee, "cut");
  t.firstPct = Math.min(100, Math.max(50, Math.round(t.firstPct) || 70));
  t.tables = Math.max(1, Math.round(t.tables) || 1);
  if (t.status === "running") assignTables(t);
  return touch(t);
}

type V1 = Omit<Tournament, "v" | "seed" | "draws"> & { v: 1; byes: string[] };
type V2 = Omit<Tournament, "v" | "seed"> & { v: 2 };

/**
 * Brings a tournament saved by an older version up to date.
 * v1 had no draw history: it is rebuilt from the matches (byes of earlier
 * rounds were not kept, so only the current round's is known).
 * v2 had no seed: it gets one derived from its id, so every device agrees.
 */
export function upgrade(raw: Tournament | V2 | V1): Tournament {
  if (raw.v === 3) return raw;
  const seed = `legacy-${raw.id}`;
  if (raw.v === 2) return { ...raw, v: 3, seed };
  const { byes, ...rest } = raw;
  const draws: Draw[] = [];
  for (let round = 1; round <= raw.round; round++) {
    draws.push({
      round,
      at: raw.updatedAt,
      order: raw.matches.filter((m) => m.round === round).flatMap((m) => [m.a, m.b]),
      bye: round === raw.round ? (byes[0] ?? null) : null,
    });
  }
  return { ...rest, v: 3, seed, draws };
}

/**
 * The public copy of a lives tournament, whatever version stored it. A copy
 * published by an older version, or a director's full local copy, is brought
 * up to date and stripped the same way the published copy is.
 */
export function publicCopy(raw: Tournament | PublicTournament | V2 | V1): PublicTournament {
  return raw.v === 3 && !("seed" in raw) ? raw : toPublic(upgrade(raw as Tournament | V2 | V1));
}
