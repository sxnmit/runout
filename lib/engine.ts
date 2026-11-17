// Runout lives-tournament engine. Pure functions, no I/O, so the rules can be
// tested on their own and reused by a native app later.
//
// The format: every living player is shuffled and paired off for the round. With
// an odd number, one player sits out with a bye. When every match of the round
// has been played, the survivors are shuffled again for the next round. Losing
// costs a life, and the last player with a life wins.

export type Player = {
  id: string;
  name: string;
  rating: number | null;
  lives: number;
  startLives: number;
  paid: boolean;
  byes: number;
  /** Elimination order (1 = first out). null while still alive. */
  out: number | null;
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
  v: 2;
  id: string;
  name: string;
  date: string;
  entryFee: number;
  houseFee: number;
  firstPct: number;
  tables: number;
  status: "setup" | "running" | "done";
  round: number;
  players: Player[];
  matches: Match[];
  /** One entry per round, oldest first. */
  draws: Draw[];
  outSeq: number;
  updatedAt: number;
};

export type Rng = () => number;

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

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
  init: Partial<Pick<Tournament, "name" | "date" | "entryFee" | "houseFee" | "firstPct" | "tables">> = {},
  rng: Rng = Math.random,
): Tournament {
  return {
    v: 2,
    id: uid(8, rng),
    name: init.name?.trim() || "9-Ball Lives",
    date: init.date ?? "",
    entryFee: init.entryFee ?? 30,
    houseFee: init.houseFee ?? 0,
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

export const alive = (t: Tournament) => t.players.filter((p) => p.lives > 0);
export const currentMatches = (t: Tournament) => t.matches.filter((m) => m.round === t.round);
export const currentDraw = (t: Tournament): Draw | null => t.draws.find((d) => d.round === t.round) ?? null;
export const playerById = (t: Tournament, id: string) => t.players.find((p) => p.id === id);

function inOpenMatch(t: Tournament, playerId: string): boolean {
  return currentMatches(t).some((m) => !m.winner && (m.a === playerId || m.b === playerId));
}

export function addPlayer(
  t0: Tournament,
  input: { name: string; rating?: number | null; lives?: number; paid?: boolean },
  rng: Rng = Math.random,
): Tournament {
  const name = input.name.trim();
  if (!name) throw new Error("Player needs a name");
  if (t0.status !== "setup") throw new Error("The player list is locked once the tournament starts");
  const t = clone(t0);
  const rating = input.rating ?? null;
  const lives = Math.max(1, input.lives ?? livesForRating(rating));
  t.players.push({
    id: uid(6, rng),
    name,
    rating,
    lives,
    startLives: lives,
    paid: input.paid ?? false,
    byes: 0,
    out: null,
  });
  return touch(t);
}

export function removePlayer(t0: Tournament, id: string): Tournament {
  if (t0.status !== "setup") throw new Error("The player list is locked once the tournament starts");
  const t = clone(t0);
  t.players = t.players.filter((p) => p.id !== id);
  return touch(t);
}

export function setPaid(t0: Tournament, id: string, paid: boolean): Tournament {
  const t = clone(t0);
  const p = playerById(t, id);
  if (!p) throw new Error("No such player");
  p.paid = paid;
  return touch(t);
}

/** Manual lives change: corrections, rebuys, withdrawals. */
export function adjustLives(t0: Tournament, id: string, delta: number): Tournament {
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

/**
 * Draws the next round in place. Ends the tournament if one player is left.
 * The draw is one plain shuffle, recorded as it happened, so it can be shown.
 */
function drawRound(t: Tournament, rng: Rng): void {
  const pool = alive(t);
  if (pool.length < 2) {
    t.status = "done";
    return;
  }
  t.round += 1;

  let bye: Player | null = null;
  if (pool.length % 2 === 1) {
    // The bye goes to someone with the fewest byes so far, picked at random,
    // so nobody sits out twice before everyone has sat out once.
    const fewest = Math.min(...pool.map((p) => p.byes));
    const candidates = pool.filter((p) => p.byes === fewest);
    bye = candidates[Math.floor(rng() * candidates.length)];
    bye.byes += 1;
  }

  const order = shuffle(
    pool.filter((p) => p !== bye).map((p) => p.id),
    rng,
  );
  t.draws.push({ round: t.round, at: Date.now(), order, bye: bye?.id ?? null });
  for (let i = 0; i < order.length; i += 2) {
    t.matches.push({ id: uid(6, rng), round: t.round, a: order[i], b: order[i + 1], table: null, winner: null });
  }
  assignTables(t);
}

export function start(t0: Tournament, rng: Rng = Math.random): Tournament {
  if (t0.status !== "setup") throw new Error("Already started");
  if (t0.players.length < 2) throw new Error("Need at least 2 players");
  const t = clone(t0);
  t.status = "running";
  drawRound(t, rng);
  return touch(t);
}

export function reportWinner(t0: Tournament, matchId: string, winnerId: string, rng: Rng = Math.random): Tournament {
  if (t0.status !== "running") throw new Error("Tournament is not running");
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

export type Standing = { player: Player; place: number | null };

/** Alive players first (most lives on top), then eliminated, latest out first. */
export function standings(t: Tournament): Standing[] {
  const live = alive(t).sort((a, b) => b.lives - a.lives || a.name.localeCompare(b.name));
  const dead = t.players.filter((p) => p.lives === 0).sort((a, b) => (b.out ?? 0) - (a.out ?? 0));
  const done = t.status === "done";
  return [
    ...live.map((player, i) => ({ player, place: done && i === 0 ? 1 : null })),
    ...dead.map((player, i) => ({ player, place: live.length + i + 1 })),
  ];
}

export type Payouts = {
  entrants: number;
  paidCount: number;
  collected: number;
  expected: number;
  house: number;
  prize: number;
  first: number;
  second: number;
  unpaid: Player[];
};

export function payouts(t: Tournament): Payouts {
  const entrants = t.players.length;
  const paidCount = t.players.filter((p) => p.paid).length;
  const expected = entrants * t.entryFee;
  const house = Math.min(expected, entrants * t.houseFee);
  const prize = expected - house;
  const first = Math.round((prize * t.firstPct) / 100);
  return {
    entrants,
    paidCount,
    collected: paidCount * t.entryFee,
    expected,
    house,
    prize,
    first,
    second: prize - first,
    unpaid: t.players.filter((p) => !p.paid),
  };
}

export function updateSettings(
  t0: Tournament,
  patch: Partial<Pick<Tournament, "name" | "date" | "entryFee" | "houseFee" | "firstPct" | "tables">>,
): Tournament {
  const t = { ...clone(t0), ...patch };
  t.entryFee = Math.max(0, Math.round(t.entryFee) || 0);
  t.houseFee = Math.max(0, Math.round(t.houseFee) || 0);
  t.firstPct = Math.min(100, Math.max(50, Math.round(t.firstPct) || 70));
  t.tables = Math.max(1, Math.round(t.tables) || 1);
  if (t.status === "running") assignTables(t);
  return touch(t);
}

type LegacyTournament = Omit<Tournament, "v" | "draws"> & { v: 1; byes: string[] };

/**
 * Tournaments saved before draws were recorded (v 1) get their draw history
 * rebuilt from the matches. Byes of earlier rounds were not kept, so only the
 * current round's bye is known.
 */
export function upgrade(raw: Tournament | LegacyTournament): Tournament {
  if (raw.v === 2) return raw;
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
  return { ...rest, v: 2, draws };
}
