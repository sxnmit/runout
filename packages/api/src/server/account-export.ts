// The rating history part of Download my data (GET /api/v1/account/export).
// Ratings are never stored: the rankings rule (@runout/domain/rating) works
// them out again from every rated match, so the database's export (migration
// 0231) can't hold them. This works out, for each player record linked to the
// account, the rating now and before and after each of its matches, the same
// numbers the rankings profile shows the player. Only the account's own
// records, and no opponent: the export's rankings.matches says who each match
// was against, under the leaderboard choice rule.

import { isGameType, profileStats, type RatedMatch } from "@runout/domain/rating";
import type { RankingsStore, VenueFinderStore, VenueStaffStore } from "@runout/db/server";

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

// The venues part of Download my data: the account's links to halls, read through the same
// server functions the staff and "my halls" screens use (0102's server_my_venues, 0190's
// server_venue_profiles_owned), each checking the caller itself. Only the link (which hall, what
// role) is the account's data; the hall's own address, hours and photos are the hall's, so they
// stay out. Each part is null on a database without its reads.

/** A hall's staff the account is on, and its role there (owner, manager, staff). */
export type VenueStaffLink = { venueId: string; name: string; role: string };
/** A hall page (the finder's listing) the account owns; venueId is the venue account it's linked to, if any. */
export type HallPageLink = { hallPageId: string; name: string; hidden: boolean; venueId: string | null };
export type VenueLinks = { staff: VenueStaffLink[] | null; hallPages: HallPageLink[] | null };

export type VenueLinksSource = (userId: string) => Promise<VenueLinks>;

export function venueLinksOf(staff: VenueStaffStore | undefined, pages: VenueFinderStore | undefined): VenueLinksSource {
  return async (userId) => {
    const [mine, owned] = await Promise.all([staff ? staff.myVenues(userId) : null, pages ? pages.owned(userId) : null]);
    return {
      staff: mine ? mine.map((v) => ({ venueId: v.venueId, name: v.name, role: v.role })) : null,
      hallPages: owned ? owned.map((p) => ({ hallPageId: p.id, name: p.name, hidden: p.hidden, venueId: p.venueId })) : null,
    };
  };
}
