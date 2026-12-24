// The rankings routes' request bodies and replies (/api/v1/rankings, Team C;
// decision record 0033). Shared by the server and the browser client, so no
// server code here. Ratings in replies are always whole numbers.

import { z } from "zod";
import { GAME_TYPES, MAX_REASON, type GameType } from "@runout/domain/rating";

const GameTypeSchema = z.enum(GAME_TYPES as unknown as [GameType, ...GameType[]]);
const UuidSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const Reason = z.string().max(MAX_REASON * 2);

/** PATCH /api/v1/rankings/me: show or hide yourself on public leaderboards. */
export const PrivacyBody = z.strictObject({ public: z.boolean() });

/** POST /api/v1/rankings/matches/:matchId/corrections (owner or manager of the match's venue). */
export const CorrectionBody = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("change-winner"), winner: UuidSchema, reason: Reason }),
  z.strictObject({ kind: z.literal("void"), reason: Reason }),
]);

/** POST /api/v1/rankings/matches/:matchId/appeals (a player in the match). */
export const AppealBody = z.strictObject({ reason: Reason });

/**
 * POST /api/v1/rankings/appeals/:appealId/decision (owner or manager of the
 * match's venue). Upheld with a winner changes the winner; upheld without one
 * takes the match out of the ratings (ASSUMED medium). The note is the reason
 * kept with the correction.
 */
export const DecisionBody = z.strictObject({
  decision: z.enum(["upheld", "rejected"]),
  winner: UuidSchema.optional(),
  note: Reason,
});

/** POST /api/v1/rankings/events/:eventId/results (venue staff holding the event's director key). */
export const ResultsBody = z.strictObject({
  directorKey: z.string().min(16).max(200),
  venueId: UuidSchema,
  gameType: GameTypeSchema,
});

export type LeaderboardRow = { rank: number; playerId: string; name: string; rating: number; games: number; provisional: boolean };
export type LeaderboardReply = { rows: LeaderboardRow[]; scope: { venueId: string | null; gameType: GameType | null }; venueName: string | null };

/**
 * A player as a signed-in viewer may see them. Rankings are opt-in: someone off
 * public rankings (and not one of the viewer's own records) is Hidden player
 * with no id, so nothing in the reply can identify them.
 */
export type PlayerRef = { id: string | null; name: string };

export type ProfileHistoryPoint = {
  matchId: string;
  at: number;
  opponent: PlayerRef;
  won: boolean;
  before: number;
  after: number;
  corrected: boolean;
  gameType: GameType;
  /** Until when a player in the match can appeal it, in milliseconds since 1970. */
  appealUntil: number;
};

export type ProfileReply = {
  player: { id: string; name: string };
  public: boolean;
  /** True when the caller is this player (they may hide or show themself). */
  mine: boolean;
  rating: number;
  provisional: boolean;
  games: number;
  stats: {
    played: number;
    won: number;
    lost: number;
    winRate: number | null;
    bestRating: number;
    streak: { kind: "W" | "L"; length: number } | null;
    recent: ("W" | "L")[];
    byGameType: Record<string, { played: number; won: number; lost: number }>;
  };
  history: ProfileHistoryPoint[];
};

export type RatedMatchReply = {
  id: string;
  playedAt: number;
  venueId: string;
  gameType: GameType;
  a: { id: string; name: string };
  b: { id: string; name: string };
  winner: string;
  voided: boolean;
  corrected: boolean;
};

/**
 * One appeal. GET /api/v1/rankings/appeals (a venue's open ones, for its owner
 * or a manager). `note` is the director's reason once it is decided.
 */
export type AppealReply = {
  id: string;
  matchId: string;
  status: "open" | "upheld" | "rejected";
  reason: string;
  openedAt: number;
  player: { id: string; name: string };
  decidedAt?: number;
  note?: string;
  match?: RatedMatchReply;
};

/**
 * A rated match as a player sees it on their own appeals: each side is a
 * PlayerRef, and the winner is a side, not an id, so a hidden winner stays
 * unidentified.
 */
export type PlayerMatchReply = Omit<RatedMatchReply, "a" | "b" | "winner"> & {
  a: PlayerRef;
  b: PlayerRef;
  winnerSide: "a" | "b";
};

/**
 * One of the signed-in player's own appeals: GET /api/v1/rankings/me/appeals,
 * open or decided, newest first. Same as AppealReply but the match is the
 * player's view of it (an opponent off public rankings is Hidden player, no id).
 */
export type MyAppealReply = Omit<AppealReply, "match"> & { match?: PlayerMatchReply };
