// Runout's own player rating (decision record 0033, ASSUMED medium): a
// Fargo-style number worked out from the matches recorded in Runout. Pure
// functions, no I/O and no clock reads: the server reads the matches, hands
// them here, and answers with what comes back.
//
// The scale is Fargo's: a 100-point gap means the higher player is expected to
// win two games for every one the lower player wins. It is not a FargoRate
// rating and is never shown as one. A player who typed their Fargo rating on a
// sign-up can start from it (a seed); everyone else starts at 500.
//
// Ratings are always worked out again from the first match (replay), in the
// order the matches were played, so a correction to an old match moves every
// rating after it the way it should, and the same matches always give the
// same numbers.

export const GAME_TYPES = ["8-ball", "9-ball", "10-ball", "straight-pool", "one-pocket", "banks", "other"] as const;
export type GameType = (typeof GAME_TYPES)[number];
export const isGameType = (x: unknown): x is GameType => typeof x === "string" && (GAME_TYPES as readonly string[]).includes(x);

/** Where a player without a seed starts. */
export const RATING_START = 500;
/** Ratings never leave this range. */
export const RATING_MIN = 100;
export const RATING_MAX = 1000;
/** A player is provisional until this many rated games. */
export const PROVISIONAL_GAMES = 25;
/** How far one game moves an established player, and the most a brand-new player's first game moves them. */
export const K_ESTABLISHED = 10;
export const K_NEW = 40;

/** A player can appeal a match for this long after it was played. */
export const APPEAL_WINDOW_MS = 14 * 86_400_000;
/** The longest reason a director or a player can give. */
export const MAX_REASON = 500;
/** What a player who opted out of public leaderboards is called to everyone else. */
export const HIDDEN_NAME = "Hidden player";

export const CORRECTION_REFUSALS = {
  noMatch: "There is no such match.",
  notInMatch: "The winner has to be one of the two players in the match.",
  sameWinner: "That player is already the winner.",
  alreadyVoided: "That match is already left out of the ratings.",
  noReason: "Say why, in a few words.",
} as const;

export const APPEAL_REFUSALS = {
  notInMatch: "Only a player in the match can appeal it.",
  windowClosed: "Matches can be appealed for 14 days after they're played.",
  alreadyAppealed: "You already appealed this match.",
  voided: "That match no longer counts, so there is nothing to appeal.",
  noReason: "Say what's wrong, in a few words.",
  alreadyDecided: "That appeal has already been decided.",
} as const;

export type RatedMatch = {
  id: string;
  /** When it was played, in milliseconds since 1970. */
  playedAt: number;
  venueId: string | null;
  gameType: GameType;
  a: string;
  b: string;
  winner: string;
  /** Games each side won, when the race is known. A lives match has none (one game). */
  scoreA?: number;
  scoreB?: number;
  voided?: boolean;
  /** A director changed its winner. */
  corrected?: boolean;
  /** When the server recorded it. The appeal window runs from the later of this and playedAt. */
  recordedAt?: number;
};

export type RatingState = { playerId: string; rating: number; games: number; provisional: boolean };

export type HistoryPoint = { matchId: string; at: number; opponent: string; won: boolean; before: number; after: number; corrected: boolean };

export type Ratings = { players: Record<string, RatingState>; history: Record<string, HistoryPoint[]> };

export type Correction =
  | { kind: "change-winner"; matchId: string; winner: string; reason: string }
  | { kind: "void"; matchId: string; reason: string };

export type Appeal = {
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

// ---------------------------------------------------------------------------
// The rating
// ---------------------------------------------------------------------------

/** The chance A wins one game against B. */
export function gameWinChance(rA: number, rB: number): number {
  return 1 / (1 + 2 ** ((rB - rA) / 100));
}

/** The chance A wins `raceA` games before B wins `raceB`. */
export function matchWinChance(rA: number, rB: number, raceA: number, raceB = raceA): number {
  const p = gameWinChance(rA, rB);
  const q = 1 - p;
  const a = Math.max(1, Math.floor(raceA));
  const b = Math.max(1, Math.floor(raceB));
  // A wins the last game, after k of B's games (k < b): C(a-1+k, k) p^a q^k.
  let total = 0;
  let ways = 1;
  for (let k = 0; k < b; k++) {
    if (k > 0) ways = (ways * (a - 1 + k)) / k;
    total += ways * p ** a * q ** k;
  }
  return Math.min(1, Math.max(0, total));
}

const clamp = (r: number) => Math.min(RATING_MAX, Math.max(RATING_MIN, r));
const isProvisional = (games: number) => games < PROVISIONAL_GAMES;

/** How far one game moves a player with `games` before it, against an opponent who is or isn't provisional. */
export function kFactor(games: number, opponentProvisional: boolean): number {
  const own = K_ESTABLISHED + (K_NEW - K_ESTABLISHED) * Math.max(0, 1 - games / PROVISIONAL_GAMES);
  // An established rating is worth more than a new one's guess: a result
  // against a provisional player moves an established one half as much.
  return !isProvisional(games) && opponentProvisional ? own / 2 : own;
}

/** The games each side won, when the match's score is usable (whole, and the winner has more). */
function scoreOf(m: RatedMatch): { a: number; b: number } | null {
  const { scoreA, scoreB } = m;
  if (typeof scoreA !== "number" || typeof scoreB !== "number") return null;
  if (!Number.isInteger(scoreA) || !Number.isInteger(scoreB) || scoreA < 0 || scoreB < 0 || scoreA + scoreB === 0 || scoreA + scoreB > 199) return null;
  if (scoreA === scoreB || (scoreA > scoreB) !== (m.winner === m.a)) return null;
  return { a: scoreA, b: scoreB };
}

/** Both players after one match. Each move uses the ratings from before it; the inputs are not changed. */
export function rateMatch(a: RatingState, b: RatingState, m: RatedMatch): { a: RatingState; b: RatingState } {
  const score = scoreOf(m) ?? (m.winner === m.a ? { a: 1, b: 0 } : { a: 0, b: 1 });
  const n = score.a + score.b;
  const rA = Number.isFinite(a.rating) ? a.rating : RATING_START;
  const rB = Number.isFinite(b.rating) ? b.rating : RATING_START;
  const expectA = gameWinChance(rA, rB) * n;
  const kA = kFactor(a.games, isProvisional(b.games));
  const kB = kFactor(b.games, isProvisional(a.games));
  const nextA = clamp(rA + kA * (score.a - expectA));
  const nextB = clamp(rB + kB * (score.b - (n - expectA)));
  return {
    a: { playerId: a.playerId, rating: nextA, games: a.games + n, provisional: isProvisional(a.games + n) },
    b: { playerId: b.playerId, rating: nextB, games: b.games + n, provisional: isProvisional(b.games + n) },
  };
}

/** The order matches are rated in: when played, then by id. */
export function byPlayed(x: RatedMatch, y: RatedMatch): number {
  return x.playedAt - y.playedAt || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
}

const counts = (m: RatedMatch) => !m.voided && m.a !== m.b && (m.winner === m.a || m.winner === m.b);

/** Every player's rating and history from these matches, in played order. Voided ones are skipped. */
export function replay(matches: readonly RatedMatch[], seeds: Readonly<Record<string, number>> = {}): Ratings {
  const players: Record<string, RatingState> = {};
  const history: Record<string, HistoryPoint[]> = {};
  const state = (id: string): RatingState => {
    if (!players[id]) {
      const seed = seeds[id];
      players[id] = { playerId: id, rating: typeof seed === "number" && Number.isFinite(seed) ? clamp(seed) : RATING_START, games: 0, provisional: true };
      history[id] = [];
    }
    return players[id];
  };
  for (const m of [...matches].sort(byPlayed)) {
    if (!counts(m)) continue;
    const a = state(m.a);
    const b = state(m.b);
    const next = rateMatch(a, b, m);
    const corrected = m.corrected === true;
    history[m.a].push({ matchId: m.id, at: m.playedAt, opponent: m.b, won: m.winner === m.a, before: Math.round(a.rating), after: Math.round(next.a.rating), corrected });
    history[m.b].push({ matchId: m.id, at: m.playedAt, opponent: m.a, won: m.winner === m.b, before: Math.round(b.rating), after: Math.round(next.b.rating), corrected });
    players[m.a] = next.a;
    players[m.b] = next.b;
  }
  return { players, history };
}

export type Scope = { gameType?: GameType | null; venueId?: string | null };

/** Ratings from the matches in one scope (a game type, a venue, or both). */
export function ratingsFor(matches: readonly RatedMatch[], scope: Scope = {}, seeds: Readonly<Record<string, number>> = {}): Ratings {
  return replay(
    matches.filter((m) => (!scope.gameType || m.gameType === scope.gameType) && (!scope.venueId || m.venueId === scope.venueId)),
    seeds,
  );
}

// ---------------------------------------------------------------------------
// Leaderboards and profiles
// ---------------------------------------------------------------------------

export type LeaderRow = { rank: number; playerId: string; rating: number; games: number; provisional: boolean };

export type LeaderboardOptions = {
  venueId?: string | null;
  gameType?: GameType | null;
  hidden?: ReadonlySet<string>;
  includeProvisional?: boolean;
  limit?: number;
  seeds?: Readonly<Record<string, number>>;
};

/**
 * A leaderboard (ASSUMED medium). Per game type: separate ratings from that
 * game type's matches only. Per venue: the overall (or game-type) rating,
 * listing only players with a match that counts at that venue. Highest first,
 * then more games, then player id; competition ranks on the rounded rating
 * (1, 2, 2, 4). Hidden players are never listed; provisional ones only when
 * asked for.
 */
export function leaderboard(matches: readonly RatedMatch[], opts: LeaderboardOptions = {}): LeaderRow[] {
  const { venueId = null, gameType = null, hidden = new Set<string>(), includeProvisional = false, limit = 100, seeds = {} } = opts;
  const { players } = ratingsFor(matches, { gameType }, seeds);
  let ids = Object.keys(players);
  if (venueId) {
    const here = new Set<string>();
    for (const m of matches) if (counts(m) && m.venueId === venueId && (!gameType || m.gameType === gameType)) here.add(m.a).add(m.b);
    ids = ids.filter((id) => here.has(id));
  }
  const rows = ids
    .map((id) => players[id])
    .filter((p) => p.games > 0 && !hidden.has(p.playerId) && (includeProvisional || !p.provisional))
    .map((p) => ({ playerId: p.playerId, rating: Math.round(p.rating), games: p.games, provisional: p.provisional }))
    .sort((x, y) => y.rating - x.rating || y.games - x.games || (x.playerId < y.playerId ? -1 : x.playerId > y.playerId ? 1 : 0));
  const out: LeaderRow[] = [];
  for (const [i, r] of rows.entries()) out.push({ rank: i > 0 && r.rating === rows[i - 1].rating ? out[i - 1].rank : i + 1, ...r });
  const max = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 100;
  return out.slice(0, max);
}

export type ProfileStats = {
  playerId: string;
  rating: number;
  provisional: boolean;
  games: number;
  played: number;
  won: number;
  lost: number;
  /** Matches won out of played, 0 to 1; null before any. */
  winRate: number | null;
  bestRating: number;
  streak: { kind: "W" | "L"; length: number } | null;
  /** Newest first, at most 10. */
  recent: ("W" | "L")[];
  byGameType: Record<string, { played: number; won: number; lost: number }>;
  /** Newest first. */
  history: HistoryPoint[];
};

/** One player's numbers from the matches that count (all game types, or one). */
export function profileStats(matches: readonly RatedMatch[], playerId: string, opts: { gameType?: GameType | null; seeds?: Readonly<Record<string, number>> } = {}): ProfileStats {
  const { players, history } = ratingsFor(matches, { gameType: opts.gameType ?? null }, opts.seeds ?? {});
  const state = players[playerId];
  const seed = opts.seeds?.[playerId];
  const start = typeof seed === "number" && Number.isFinite(seed) ? clamp(seed) : RATING_START;
  const mine = (history[playerId] ?? []).slice().reverse();
  const won = mine.filter((h) => h.won).length;
  const recent = mine.slice(0, 10).map((h) => (h.won ? "W" : "L") as "W" | "L");
  let streak: ProfileStats["streak"] = null;
  if (recent.length) {
    let length = 0;
    while (length < mine.length && mine[length].won === mine[0].won) length++;
    streak = { kind: mine[0].won ? "W" : "L", length };
  }
  const byGameType: ProfileStats["byGameType"] = {};
  const own = new Map(matches.filter((m) => counts(m) && (m.a === playerId || m.b === playerId)).map((m) => [m.id, m]));
  for (const h of mine) {
    const type = own.get(h.matchId)?.gameType ?? "other";
    const row = (byGameType[type] ??= { played: 0, won: 0, lost: 0 });
    row.played++;
    if (h.won) row.won++;
    else row.lost++;
  }
  const rating = Math.round(state?.rating ?? start);
  return {
    playerId,
    rating,
    provisional: state?.provisional ?? true,
    games: state?.games ?? 0,
    played: mine.length,
    won,
    lost: mine.length - won,
    winRate: mine.length ? won / mine.length : null,
    bestRating: Math.max(rating, Math.round(start), ...mine.map((h) => h.after)),
    streak,
    recent,
    byGameType,
    history: mine,
  };
}

// ---------------------------------------------------------------------------
// Corrections and appeals
// ---------------------------------------------------------------------------

/** A reason as stored: control characters out, runs of space made one, trimmed. */
export function cleanReason(text: unknown): string {
  if (typeof text !== "string") return "";
  return text.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
}

/** A usable reason: 3 to MAX_REASON characters once cleaned. */
export const reasonOk = (text: unknown) => {
  const n = cleanReason(text).length;
  return n >= 3 && n <= MAX_REASON;
};

/** Why a director's correction can't be made, or null when it can. */
export function correctionRefusal(matches: readonly RatedMatch[], c: Correction): keyof typeof CORRECTION_REFUSALS | null {
  const m = matches.find((x) => x.id === c.matchId);
  if (!m) return "noMatch";
  if (!reasonOk(c.reason)) return "noReason";
  if (m.voided) return "alreadyVoided";
  if (c.kind === "void") return null;
  if (c.winner !== m.a && c.winner !== m.b) return "notInMatch";
  if (c.winner === m.winner) return "sameWinner";
  return null;
}

/** The matches with the correction made: a new array, the match marked corrected. Throws when it is refused. */
export function applyCorrection(matches: readonly RatedMatch[], c: Correction): RatedMatch[] {
  const refusal = correctionRefusal(matches, c);
  if (refusal) throw new Error(CORRECTION_REFUSALS[refusal]);
  return matches.map((m) => {
    if (m.id !== c.matchId) return m;
    if (c.kind === "void") return { ...m, voided: true, corrected: true };
    // A new winner makes any stored score the wrong way round: swap it.
    const swapped = m.scoreA !== undefined || m.scoreB !== undefined ? { scoreA: m.scoreB, scoreB: m.scoreA } : {};
    return { ...m, ...swapped, winner: c.winner, corrected: true };
  });
}

/** Why a player can't appeal this match now, or null when they can. */
export function appealRefusal(match: RatedMatch | null, appeals: readonly Appeal[], playerId: string, reason: string, now: number): keyof typeof APPEAL_REFUSALS | null {
  if (!match || (match.a !== playerId && match.b !== playerId)) return "notInMatch";
  if (match.voided) return "voided";
  if (appeals.some((x) => x.matchId === match.id && x.playerId === playerId)) return "alreadyAppealed";
  if (now - Math.max(match.playedAt, match.recordedAt ?? 0) > APPEAL_WINDOW_MS) return "windowClosed";
  if (!reasonOk(reason)) return "noReason";
  return null;
}

/** Why an appeal can't be decided, or null while it is open. */
export function decisionRefusal(appeal: Appeal): "alreadyDecided" | null {
  return appeal.status === "open" ? null : "alreadyDecided";
}

// ---------------------------------------------------------------------------
// From a finished event to matches that count
// ---------------------------------------------------------------------------

/** The parts of a saved event the rankings read. */
export type EventForResults = { kind?: unknown; status?: unknown; cancelled?: unknown; date?: unknown; updatedAt?: unknown; players?: unknown; matches?: unknown; draws?: unknown };

/** A match of the event, with the event's own player ids and when it was played. */
export type EventResult = { eventMatchId: string; a: string; b: string; winner: string; playedAt: number };

export const EVENT_REFUSALS = {
  team: "Team events don't count toward player ratings yet.",
  cancelled: "A cancelled event can't be sent to the rankings.",
  notFinished: "Finish the event first, then send its results to the rankings.",
  noMatches: "This event has no finished matches to rate.",
} as const;

/**
 * The matches of a finished singles event that count: each with a winner who
 * is one of its two players, both on the event's list. A match is taken as
 * played when its round was drawn (the draw's time), one millisecond apart in
 * list order so the order stays fixed; an event with no draw times uses its
 * last save. Refused, with the reason, for a team, cancelled or unfinished event.
 */
export function eventResults(event: EventForResults): { ok: true; results: EventResult[] } | { ok: false; refusal: keyof typeof EVENT_REFUSALS } {
  if (event.kind === "team") return { ok: false, refusal: "team" };
  if (event.cancelled) return { ok: false, refusal: "cancelled" };
  if (event.status !== "done") return { ok: false, refusal: "notFinished" };
  const ids = (Array.isArray(event.players) ? event.players : []).map((p) => (p && typeof p === "object" ? (p as { id?: unknown }).id : null));
  const listed = new Set(ids.filter((id): id is string => typeof id === "string" && id !== ""));
  const drawn = new Map<number, number>();
  for (const d of Array.isArray(event.draws) ? event.draws : []) {
    const { round, at } = (d ?? {}) as { round?: unknown; at?: unknown };
    if (typeof round === "number" && typeof at === "number" && Number.isFinite(at)) drawn.set(round, at);
  }
  const fallback = typeof event.updatedAt === "number" && Number.isFinite(event.updatedAt) ? event.updatedAt : 0;
  const results: EventResult[] = [];
  const seen = new Set<string>();
  (Array.isArray(event.matches) ? event.matches : []).forEach((raw, i) => {
    const m = (raw ?? {}) as { id?: unknown; round?: unknown; a?: unknown; b?: unknown; winner?: unknown };
    if (typeof m.id !== "string" || m.id === "" || seen.has(m.id)) return;
    if (typeof m.a !== "string" || typeof m.b !== "string" || m.a === m.b || !listed.has(m.a) || !listed.has(m.b)) return;
    if (m.winner !== m.a && m.winner !== m.b) return;
    seen.add(m.id);
    const at = (typeof m.round === "number" ? drawn.get(m.round) : undefined) ?? fallback;
    results.push({ eventMatchId: m.id, a: m.a, b: m.b, winner: m.winner, playedAt: at + i });
  });
  if (results.length === 0) return { ok: false, refusal: "noMatches" };
  return { ok: true, results };
}
