// The HTTP contract of the practice routes (issue #293): drills, practice
// sessions, progress and sharing a drill by link. Shapes only; the rules
// (lengths, ranges, which drills a player may log) are in
// @runout/domain/drills, so a body that fits here can still be refused there
// with a plain reason. Safe for browsers.

import { z } from "zod";
import type { DrillFields, DrillProgress, LibraryDrill, ScoreSource } from "@runout/domain/drills";

/** A drill a player writes. Loose bounds here, the real ones in checkDrill. */
export const DrillBody = z.strictObject({
  name: z.string().max(400),
  setup: z.string().max(4_000),
  goal: z.string().max(1_200),
  skill: z.string().max(40),
  level: z.string().max(40),
  scoreKind: z.string().max(40),
  outOf: z.number().nullable(),
});
export type DrillBody = z.infer<typeof DrillBody>;

/** A practice session: the day, notes, and one score per drill tried. */
export const SessionBody = z.strictObject({
  practisedOn: z.string().max(20),
  notes: z.string().max(2_000),
  scores: z.array(z.strictObject({ drillId: z.string().max(100), value: z.number() })).max(100),
});
export type SessionBody = z.infer<typeof SessionBody>;

/** Turns a drill's share link on (keeping the link it has) or off; `newLink` replaces the link, so the old one stops working. */
export const ShareBody = z.strictObject({ shared: z.boolean(), newLink: z.boolean().optional() });
export type ShareBody = z.infer<typeof ShareBody>;

/** GET /api/v1/practice/drills: built-in drills, then the player's own. */
export type LibraryReply = { drills: LibraryDrill[]; limit: number };

/** A drill the player owns, as created, edited or copied. */
export type DrillReply = LibraryDrill;

/** A shared drill as anyone with the link sees it: its text and scoring, nothing about its owner. */
export type SharedDrillReply = DrillFields;

/** The share state after a change: the link's token while shared, otherwise null. */
export type ShareReply = { token: string | null };

export type ScoreReply = { drillId: string; drillName: string; scoreKind: DrillFields["scoreKind"]; outOf: number | null; value: number; source: ScoreSource };

export type SessionReply = { id: string; practisedOn: string; notes: string; updatedAt: string; scores: ScoreReply[] };

/** GET /api/v1/practice/sessions: newest day first. */
export type SessionsReply = { sessions: SessionReply[] };

/** GET /api/v1/practice/progress: per drill, most recently practised first. */
export type ProgressReply = { drills: DrillProgress[] };

/** GET /api/v1/practice/export: every practice row the player has, for their own copy. */
export type PracticeExportReply = { exportedAt: string; drills: (LibraryDrill & { shareToken: string | null; createdAt: string })[]; sessions: SessionReply[] };

/** DELETE /api/v1/practice: what was deleted. */
export type ForgetReply = { drills: number; sessions: number };
