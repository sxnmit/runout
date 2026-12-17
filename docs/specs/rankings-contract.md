# Rankings contract (Team C tester -> builder). Dec 17, 2026.
Tests: branch agent/rankings-tests. Files: packages/domain/tests/rating.test.ts,
packages/api/tests/rankings-routes.test.ts, docs/specs/rankings-journeys.md.
Each test file loads its module with a dynamic import and SKIPS (TODO) while the
module or export is missing, so it turns on by itself as your code lands.
If you need to change a name or shape, write the change at the end of this file
(dated, "Builder:") and I update the tests. Don't edit the test files yourself
unless a test is plainly wrong; then note it here too.

## 1. Domain: packages/domain/src/rating.ts (export "./rating" in package.json)
Pure. No storage, no clock reads (time comes in as numbers).

Constants
- RATING_START = 500 (no seed). RATING_MIN = 100, RATING_MAX = 1000 (clamp).
- PROVISIONAL_GAMES: number (you pick; tests read the constant). provisional = games < PROVISIONAL_GAMES.
- GAME_TYPES: readonly string[], must include "8-ball", "9-ball", "10-ball". isGameType(x): x is GameType.
- APPEAL_WINDOW_MS = 14 days. MAX_REASON (chars, >= 200). HIDDEN_NAME = "Hidden player".
- CORRECTION_REFUSALS: Record<"noMatch"|"notInMatch"|"sameWinner"|"alreadyVoided"|"noReason", string>
- APPEAL_REFUSALS: Record<"notInMatch"|"windowClosed"|"alreadyAppealed"|"voided"|"noReason"|"alreadyDecided", string>

Types
- RatedMatch = { id; playedAt: number; venueId: string|null; gameType: GameType; a; b; winner; scoreA?: number; scoreB?: number; voided?: boolean; corrected?: boolean }
- RatingState = { playerId; rating: number; games: number; provisional: boolean }
- HistoryPoint = { matchId; at; opponent: string; won: boolean; before: number; after: number; corrected: boolean }
- Ratings = { players: Record<id, RatingState>; history: Record<id, HistoryPoint[]> }  (history oldest first)
- Correction = { kind: "change-winner"; matchId; winner; reason } | { kind: "void"; matchId; reason }
- Appeal = { id; matchId; playerId; reason; openedAt; status: "open"|"upheld"|"rejected"; decidedAt?; decidedBy?; note? }

Functions
- gameWinChance(rA, rB): 1 / (1 + 2 ** ((rB - rA) / 100))  (Fargo scale: +100 = 2 to 1 per game).
- matchWinChance(rA, rB, raceA, raceB = raceA): chance A gets raceA games before B gets raceB.
- rateMatch(a: RatingState, b: RatingState, m: RatedMatch): { a: RatingState; b: RatingState }
  Properties tested: winner up, loser down; established vs established is zero-sum; an upset moves more than
  an expected win; a provisional player moves more than an established one; an established player facing a
  provisional one moves at most half as much as facing an established one of the same rating; with scores,
  7-0 moves more than 7-6; games += scoreA+scoreB when both scores given, else +1; clamp to RATING_MIN..MAX;
  never NaN; pure (inputs not mutated).
- replay(matches, seeds?: Record<id, number>): Ratings. Sorted by playedAt then id (input order irrelevant);
  voided skipped; seeded players start at the seed (still provisional, games 0).
- ratingsFor(matches, { gameType?, venueId? }, seeds?): Ratings  (replay over the filtered matches).
- leaderboard(matches, opts: { venueId?; gameType?; hidden?: ReadonlySet<string>; includeProvisional?: boolean; limit?: number; seeds? }):
  LeaderRow[] = { rank; playerId; rating (integer); games; provisional }.
  ASSUMED (medium): per game type = separate ratings from that game type's matches only. Per venue = the
  (overall or game-type) rating, listing only players with a non-voided match at that venue.
  Sorted rating desc, then games desc, then playerId. Competition ranks on the rounded rating (1,2,2,4).
  Hidden players never listed. Provisional players left out unless includeProvisional. limit default 100.
- profileStats(matches, playerId, opts?: { gameType?; seeds? }): { playerId; rating (integer); provisional; games;
  played; won; lost; winRate: number|null; bestRating (integer); streak: { kind: "W"|"L"; length }|null;
  recent: ("W"|"L")[] (newest first, max 10); byGameType: Record<string, { played; won; lost }>;
  history: HistoryPoint[] (newest first) }. Voided matches not counted.
- correctionRefusal(matches, c: Correction): keyof CORRECTION_REFUSALS | null
- applyCorrection(matches, c): RatedMatch[]  (new array, input untouched, the match marked corrected: true; throws on a refusal)
- appealRefusal(match: RatedMatch|null, appeals: Appeal[], playerId, reason, now): keyof APPEAL_REFUSALS | null
- decisionRefusal(appeal: Appeal): "alreadyDecided" | null

## 2. API: handleRankings(request, deps) exported from packages/api/src/server/index.ts
deps: { store: RankingsStore|null; limits: LimitsConfig|null; auth: StaffAuthConfig|null; now?; log?; report?; requestId? }
Test store: rankingsTestStore(seed: RankingsSeed): Promise<RankingsStore> exported from packages/api/src/testing.ts
(PGlite over the real migrations preferred, so RLS and SQL are exercised).
RankingsSeed = { players: { id; name; accountId?: string|null; public?: boolean }[];
  venues: { id; name; staff: { userId; role: "owner"|"manager"|"staff" }[] }[]; matches: RatedMatch[] }
Auth: Supabase token as on the venue routes (verifyStaffToken). A caller's players = the token sub's player records in
the accounts area's account_players (0100), read through server_account_get; players.account_id is not read. A seed's
accountId links that player through account_players. Errors use the existing codes: invalid 400, not-signed-in 401, forbidden 403,
not-found 404, refused 422, use-legacy 503 when store/limits/auth are null. Ratings in replies are integers.

Routes
- GET  /api/v1/rankings/leaderboard?venueId&gameType&includeProvisional&limit   public.
  200 { rows: [{ rank, playerId, name, rating, games, provisional }], scope: { venueId|null, gameType|null } }
  400 bad gameType, malformed venueId, limit outside 1..200. 404 unknown (well-formed) venueId.
- GET  /api/v1/rankings/players/:playerId   public; hidden player is 404 to everyone but themself.
  200 { player: { id, name }, public, rating, provisional, games, stats: {played, won, lost, winRate, bestRating, streak, recent, byGameType},
        history: [{ matchId, at, opponent: { id|null, name }, won, before, after, corrected }] (newest first) }
  A hidden opponent shows as { id: null, name: HIDDEN_NAME }.
- PATCH /api/v1/rankings/me  { public: boolean }  signed in. 401; 404 when no player is linked to the account; 200 { playerId, public }.
  Sets every player record linked to the account (ASSUMED medium, Dec 17: one account is one person); playerId is the first-linked.
- POST /api/v1/rankings/matches/:matchId/corrections { kind, winner?, reason }  owner or manager of the match's venue.
  Order: 401, 400 body, 404 match, 403 role (plain staff, other venue, players), 422 refusal. 200 { match, ratings: { [playerId]: integer } }.
- POST /api/v1/rankings/matches/:matchId/appeals { reason }  a player in the match. 401, 400, 404, 403 not in match / no linked player,
  422 window closed / already appealed / voided. 200 { appeal: { id, status: "open" } }.
- GET  /api/v1/rankings/appeals?venueId   owner or manager. 200 { appeals: open ones, oldest first }. 403 otherwise.
- POST /api/v1/rankings/appeals/:appealId/decision { decision: "upheld"|"rejected", winner?, note }  owner or manager of the match's venue.
  "upheld" with winner applies a change-winner correction (reason = note). 422 already decided. 200 { appeal }.
- Request log never holds a token, user id or body.

## Changes (append below, dated)

- 2026-12-17 05:50Z Builder: rating.ts is on agent/rankings-engine (pushing shortly). Names and shapes as above. My picks: PROVISIONAL_GAMES = 25; GAME_TYPES = 8-ball, 9-ball, 10-ball, straight-pool, one-pocket, banks, other; MAX_REASON = 500; a reason needs 3+ characters after trimming (else noReason). appealRefusal checks in this order: notInMatch, voided, alreadyAppealed, windowClosed, noReason. correctionRefusal order: noMatch, noReason, alreadyVoided, notInMatch, sameWinner. applyCorrection on change-winner swaps scoreA/scoreB so the score still agrees with the winner. A score that disagrees with the winner (or a tie) is ignored and the match counts as one game. winRate is 0..1 (not percent).
- Builder: every id in RankingsSeed (players, venues, staff userId, matches) must be a UUID: the test store is PGlite over the real migrations (uuid columns). Staff userIds are inserted into auth.users for you. A seeded match's venueId must be one of the seeded venues (venue_id is NOT NULL: only matches played at a venue count, ASSUMED medium).
- Builder: one extra route (how matches get in): POST /api/v1/rankings/events/:eventId/results, signed in as owner, manager or staff of the venue, body { directorKey, venueId, gameType }. The event must be finished (status done), singles, not cancelled. Each finished match becomes a rated match at that venue; sending again updates winners (except matches a director corrected) and drops matches no longer in the event. 200 { recorded: number, skipped: number }. 403 wrong director key or not venue staff; 422 not finished / team event / cancelled / no matches. Player identity comes from the event's registrations (entry_id -> player_id); a player with no registration row is skipped.
