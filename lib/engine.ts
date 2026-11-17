// Runout lives-tournament engine. Pure functions, no I/O, so the rules can be
// tested on their own and reused by a native app later.
//
// The format is a continuous random draw. There are no rounds and no byes:
// whenever a table is free and two living players are not playing, two of them
// are drawn at random and called to it. Losing a match costs a life, and the
// last player with a life wins. Nobody is promised an equal number of games.

export type Player = {
  id: string;
  name: string;
  rating: number | null;
  lives: number;
  startLives: number;
  paid: boolean;
  /** Elimination order (1 = first out). null while still alive. */
  out: number | null;
};

export type Match = {
  id: string;
  /** Order the match was called in, starting at 1. */
  seq: number;
  a: string;
  b: string;
  table: number;
  winner: string | null;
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
  players: Player[];
  matches: Match[];
  /**
   * The pair drawn for the next table to come free, so players can get ready.
   * Drawn from whoever is not playing at the time. null when fewer than two are free.
   */
  onDeck: [string, string] | null;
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
    players: [],
    matches: [],
    onDeck: null,
    outSeq: 0,
    updatedAt: Date.now(),
  };
}

const touch = (t: Tournament): Tournament => {
  t.updatedAt = Date.now();
  return t;
};

export const alive = (t: Tournament) => t.players.filter((p) => p.lives > 0);
export const openMatches = (t: Tournament) => t.matches.filter((m) => !m.winner);
export const playerById = (t: Tournament, id: string) => t.players.find((p) => p.id === id);

const isPlaying = (t: Tournament, id: string) => openMatches(t).some((m) => m.a === id || m.b === id);

/** Living players who are not on a table right now, on deck or not. */
export const waiting = (t: Tournament) => alive(t).filter((p) => !isPlaying(t, p.id));

function drawTwo(pool: Player[], rng: Rng): [string, string] {
  const i = Math.floor(rng() * pool.length);
  let j = Math.floor(rng() * (pool.length - 1));
  if (j >= i) j += 1;
  return [pool[i].id, pool[j].id];
}

/**
 * Brings the tournament to rest: ends it if one player is left, otherwise
 * fills every free table and draws the next pair on deck.
 */
function settle(t: Tournament, rng: Rng): void {
  if (t.status !== "running") return;
  if (t.onDeck && !t.onDeck.every((id) => waiting(t).some((p) => p.id === id))) t.onDeck = null;

  if (alive(t).length < 2 && openMatches(t).length === 0) {
    t.status = "done";
    t.onDeck = null;
    return;
  }

  const busy = new Set(openMatches(t).map((m) => m.table));
  for (let table = 1; table <= t.tables; table++) {
    if (busy.has(table)) continue;
    // The pair on deck goes first. Otherwise draw from everyone who is free.
    const pair = t.onDeck ?? (waiting(t).length >= 2 ? drawTwo(waiting(t), rng) : null);
    if (!pair) break;
    t.onDeck = null;
    t.matches.push({ id: uid(6, rng), seq: t.matches.length + 1, a: pair[0], b: pair[1], table, winner: null });
  }

  if (!t.onDeck && waiting(t).length >= 2) t.onDeck = drawTwo(waiting(t), rng);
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
  t.players.push({ id: uid(6, rng), name, rating, lives, startLives: lives, paid: input.paid ?? false, out: null });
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
export function adjustLives(t0: Tournament, id: string, delta: number, rng: Rng = Math.random): Tournament {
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
  if (next === 0 && isPlaying(t, id)) throw new Error("Finish this player's current match first");
  if (next === 0 && p.lives > 0) p.out = ++t.outSeq;
  if (next > 0 && p.lives === 0) p.out = null;
  p.lives = next;
  settle(t, rng);
  return touch(t);
}

export function start(t0: Tournament, rng: Rng = Math.random): Tournament {
  if (t0.status !== "setup") throw new Error("Already started");
  if (t0.players.length < 2) throw new Error("Need at least 2 players");
  const t = clone(t0);
  t.status = "running";
  settle(t, rng);
  return touch(t);
}

export function reportWinner(t0: Tournament, matchId: string, winnerId: string, rng: Rng = Math.random): Tournament {
  if (t0.status !== "running") throw new Error("Tournament is not running");
  const t = clone(t0);
  const m = t.matches.find((x) => x.id === matchId);
  if (!m) throw new Error("No such match");
  if (m.winner) throw new Error("Match already reported");
  if (winnerId !== m.a && winnerId !== m.b) throw new Error("Winner is not in this match");
  const loser = playerById(t, winnerId === m.a ? m.b : m.a);
  if (!loser) throw new Error("Match refers to a player who is not in the tournament");
  m.winner = winnerId;
  loser.lives -= 1;
  if (loser.lives === 0) loser.out = ++t.outSeq;
  settle(t, rng);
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
  rng: Rng = Math.random,
): Tournament {
  const t = { ...clone(t0), ...patch };
  t.entryFee = Math.max(0, Math.round(t.entryFee) || 0);
  t.houseFee = Math.max(0, Math.round(t.houseFee) || 0);
  t.firstPct = Math.min(100, Math.max(50, Math.round(t.firstPct) || 70));
  t.tables = Math.max(1, Math.round(t.tables) || 1);
  // An added table gets a match straight away. A removed one finishes its match first.
  settle(t, rng);
  return touch(t);
}

/**
 * Tournaments saved before the continuous draw were stored in rounds (v 1).
 * Matches already on a table carry on, queued ones and byes are dropped, and
 * the draw picks up from there.
 */
export function upgrade(raw: Tournament | LegacyTournament, rng: Rng = Math.random): Tournament {
  if (raw.v === 2) return raw;
  const called = raw.matches.filter((m) => m.table != null);
  const t: Tournament = {
    v: 2,
    id: raw.id,
    name: raw.name,
    date: raw.date,
    entryFee: raw.entryFee,
    houseFee: raw.houseFee,
    firstPct: raw.firstPct,
    tables: raw.tables,
    status: raw.status,
    players: raw.players.map(({ id, name, rating, lives, startLives, paid, out }) => ({ id, name, rating, lives, startLives, paid, out })),
    matches: called.map((m, i) => ({ id: m.id, seq: i + 1, a: m.a, b: m.b, table: m.table as number, winner: m.winner })),
    onDeck: null,
    outSeq: raw.outSeq,
    updatedAt: raw.updatedAt,
  };
  settle(t, rng);
  return t;
}

type LegacyTournament = Omit<Tournament, "v" | "matches" | "onDeck" | "players"> & {
  v: 1;
  players: (Player & { byes?: number })[];
  matches: { id: string; a: string; b: string; table: number | null; winner: string | null }[];
};
