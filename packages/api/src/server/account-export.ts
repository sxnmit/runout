// The rating history part of Download my data (GET /api/v1/account/export).
// Ratings are never stored: the rankings rule (@runout/domain/rating) works
// them out again from every rated match, so the database's export (migration
// 0231) can't hold them. This works out, for each player record linked to the
// account, the rating now and before and after each of its matches, the same
// numbers the rankings profile shows the player. Only the account's own
// records, and no opponent: the export's rankings.matches says who each match
// was against, under the leaderboard choice rule.

import { isGameType, profileStats, type RatedMatch } from "@runout/domain/rating";
import type { RankingsStore } from "@runout/db/server";

export type RatingHistoryEntry = {
  matchId: string;
  /** When the match was played, ISO 8601 (UTC), like the rest of the export. */
  at: string;
  won: boolean;
  before: number;
  after: number;
  corrected: boolean;
};

export type PlayerRatingHistory = {
  playerId: string;
  rating: number;
  provisional: boolean;
  games: number;
  /** Oldest first. */
  history: RatingHistoryEntry[];
};

/** Works out the account's rating history from the rankings store, in one transaction. */
export type RatingHistorySource = (userId: string) => Promise<PlayerRatingHistory[]>;

export function ratingHistoryOf(store: RankingsStore): RatingHistorySource {
  return (userId) =>
    store.run(async (tx) => {
      const playerIds = await tx.playersOfAccount(userId);
      if (playerIds.length === 0) return [];
      const [rows, seeds] = await Promise.all([tx.matches(), tx.seeds()]);
      const matches: RatedMatch[] = rows.map((m) => ({ ...m, gameType: isGameType(m.gameType) ? m.gameType : "other" }));
      return playerIds.map((playerId) => {
        const stats = profileStats(matches, playerId, { seeds });
        return {
          playerId,
          rating: stats.rating,
          provisional: stats.provisional,
          games: stats.games,
          history: stats.history
            .slice()
            .reverse()
            .map((h) => ({ matchId: h.matchId, at: new Date(h.at).toISOString(), won: h.won, before: h.before, after: h.after, corrected: h.corrected })),
        };
      });
    });
}
