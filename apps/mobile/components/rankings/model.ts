// What the rankings screens show, worked out from the server's replies. Pure: no React, no
// phone APIs, so tests run it in Node. The screens in app/rankings only draw what this says.
// Every rule (who is listed, who may appeal, ratings) is the server's; this file only words
// the answers and checks a reason with the same rule the server uses, before sending it.

import type { LeaderboardReply, ProfileHistoryPoint, ProfileReply } from "@runout/api/rankings";
import { APPEAL_REFUSALS, GAME_TYPES, HIDDEN_NAME, isGameType, MAX_REASON, reasonOk, type GameType } from "@runout/domain/rating";
import type { ApiCall } from "../../lib/api.ts";

export { HIDDEN_NAME, MAX_REASON };

export const GAME_LABEL: Record<GameType, string> = {
  "8-ball": "8-ball",
  "9-ball": "9-ball",
  "10-ball": "10-ball",
  "straight-pool": "Straight pool",
  "one-pocket": "One pocket",
  banks: "Banks",
  other: "Other",
};

/** The game filter's choices, "All games" first. */
export const GAME_FILTERS: { value: GameType | null; label: string }[] = [{ value: null, label: "All games" }, ...GAME_TYPES.map((g) => ({ value: g, label: GAME_LABEL[g] }))];

export const gameLabel = (g: string) => (isGameType(g) ? GAME_LABEL[g] : g);

/** Runout's own rating is never to be mistaken for a FargoRate number (box 10). */
export const NOT_FARGO =
  "Runout ratings use the Fargo scale (100 points means 2 to 1 odds per game) but are worked out only from matches played on Runout. They aren't FargoRate ratings, and Runout isn't affiliated with FargoRate.";

export const PROVISIONAL_NOTE = "Provisional: fewer than 25 rated games, so the rating can still move a lot.";

export const OFF = "Rankings aren't switched on here yet.";

export const NOT_LISTED = "This player has no rated matches, or has chosen to stay off public rankings.";

export const APPEAL_SENT = "Appeal sent. The venue's manager will look at it.";

/** The leaderboard's filters, as the screen's address holds them. */
export type BoardFilter = { gameType: GameType | null; venueId: string | null; provisional: boolean };

/** Reads the filters from the screen's search params, dropping anything that isn't one. */
export function filterFromParams(params: { game?: string | string[]; venueId?: string | string[]; provisional?: string | string[] }): BoardFilter {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const game = one(params.game);
  const venue = one(params.venueId);
  return {
    gameType: isGameType(game) ? game : null,
    venueId: venue && /^[0-9a-f-]{36}$/i.test(venue) ? venue.toLowerCase() : null,
    provisional: one(params.provisional) === "1",
  };
}

/** A key for one filter, so a reply is only shown for the filter it was asked for. */
export const filterKey = (f: BoardFilter) => `${f.gameType ?? ""}|${f.venueId ?? ""}|${f.provisional ? 1 : 0}`;

/** The /api/v1 path of the leaderboard for one filter. */
export function leaderboardPath(f: BoardFilter, limit = 100): string {
  const q = new URLSearchParams();
  if (f.venueId) q.set("venueId", f.venueId);
  if (f.gameType) q.set("gameType", f.gameType);
  if (f.provisional) q.set("includeProvisional", "true");
  q.set("limit", String(limit));
  return `/rankings/leaderboard?${q}`;
}

/** The search params that lead back to a filter (for router.setParams). Empty strings clear. */
export function filterParams(f: BoardFilter): { game: string; venueId: string; provisional: string } {
  return { game: f.gameType ?? "", venueId: f.venueId ?? "", provisional: f.provisional ? "1" : "" };
}

export type BoardView =
  | { kind: "loading" }
  | { kind: "error"; title: string; message: string; retry: boolean }
  | { kind: "empty"; title: string; message: string; scope: string }
  | { kind: "rows"; rows: LeaderboardReply["rows"]; scope: string };

/** The screen title for a board: the hall and the game, or "All players". */
export function scopeTitle(f: BoardFilter, venueName: string | null): string {
  return [venueName, f.gameType ? GAME_LABEL[f.gameType] : null].filter(Boolean).join(" · ") || "All players";
}

/** Can trying again help? Not for a filter the server refused or a feature that's off. */
const retryable = (code: string) => !["use-legacy", "not-found", "invalid", "no-server"].includes(code);

export function boardView(f: BoardFilter, call: ApiCall<LeaderboardReply> | null): BoardView {
  if (call === null) return { kind: "loading" };
  if (!call.ok) {
    if (call.code === "use-legacy") return { kind: "error", title: "Not here yet", message: OFF, retry: false };
    if (call.code === "not-found") return { kind: "error", title: "No such hall", message: "There's no such venue.", retry: false };
    return { kind: "error", title: "Couldn't load the leaderboard", message: call.message, retry: retryable(call.code) };
  }
  const scope = scopeTitle(f, call.data.venueName);
  if (call.data.rows.length === 0) {
    return {
      kind: "empty",
      title: "No ranked players yet",
      message: f.provisional
        ? "Nobody here has chosen to be listed yet. Players show up once they have a rated match and turn on Show me on public rankings."
        : "Nobody listed has played 25 rated games yet. Turn on Include provisional to see everyone listed.",
      scope,
    };
  }
  return { kind: "rows", rows: call.data.rows, scope };
}

export type ProfileView =
  | { kind: "loading" }
  | { kind: "missing"; title: string; message: string }
  | { kind: "error"; title: string; message: string; retry: boolean }
  | { kind: "ok"; profile: ProfileReply };

export function profileView(call: ApiCall<ProfileReply> | null): ProfileView {
  if (call === null) return { kind: "loading" };
  if (call.ok) return { kind: "ok", profile: call.data };
  if (call.code === "not-found") return { kind: "missing", title: "No rankings here", message: NOT_LISTED };
  if (call.code === "use-legacy") return { kind: "error", title: "Not here yet", message: OFF, retry: false };
  return { kind: "error", title: "Couldn't load this player", message: call.message, retry: retryable(call.code) };
}

export const gamesText = (n: number) => `${n} rated ${n === 1 ? "game" : "games"}`;

export const pct = (rate: number | null) => (rate === null ? "-" : `${Math.round(rate * 100)}%`);

export function streakText(s: ProfileReply["stats"]["streak"]): string {
  if (!s) return "-";
  return `${s.length} ${s.kind === "W" ? "won" : "lost"}`;
}

/** A rating change with its sign: +12, -8, 0. */
export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `${n}` : "0");

/** A match's date, such as "Dec 12, 2026", in the phone's own language. */
export const dateText = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

/** One rated match as a row of words. */
export function matchLine(h: ProfileHistoryPoint) {
  const change = h.after - h.before;
  return {
    result: h.won ? "Won" : "Lost",
    opponent: h.opponent.name || HIDDEN_NAME,
    /** Null for Hidden player: nobody may open a hidden player's page. */
    opponentId: h.opponent.id,
    detail: `${dateText(h.at)} · ${gameLabel(h.gameType)} · ${h.before} to ${h.after}`,
    change: signed(change),
    up: change >= 0,
    spoken: `${h.won ? "Won" : "Lost"} against ${h.opponent.name || HIDDEN_NAME}, ${dateText(h.at)}, rating ${h.before} to ${h.after}${h.corrected ? ", corrected by the venue" : ""}`,
  };
}

/** Only the player themself may appeal, and only inside the match's window. */
export const canAppeal = (h: ProfileHistoryPoint, mine: boolean, now: number) => mine && now <= h.appealUntil;

/** What's wrong with a reason before it is sent, with the server's own words, or null. */
export const reasonProblem = (reason: string): string | null => (reasonOk(reason) ? null : APPEAL_REFUSALS.noReason);

export function privacyText(isPublic: boolean): { body: string; action: string } {
  return isPublic
    ? { body: "You're on public leaderboards. Anyone can see your name, rating and results.", action: "Hide me from public rankings" }
    : {
        body: "You're not on public leaderboards. Runout keeps you off them until you turn this on, and opponents see you as Hidden player. Your rating still counts.",
        action: "Show me on public rankings",
      };
}

export type ChartPoint = { x: number; y: number };

/**
 * The rating line, oldest on the left: the rating before the first match, then after each
 * one. Null with fewer than 2 matches, where a line says nothing. `width` and `height` are
 * the drawing's size; labels sit in the left gutter.
 */
export function chartOf(history: ProfileHistoryPoint[], width: number, height: number) {
  if (history.length < 2 || width <= 0 || height <= 0) return null;
  const oldestFirst = [...history].reverse();
  const values = [oldestFirst[0].before, ...oldestFirst.map((h) => h.after)];
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  // A flat run still gets some height, so a 2-point change doesn't fill the box.
  const span = Math.max(20, hi - lo);
  const left = 40;
  const right = 8;
  const top = 10;
  const bottom = 14;
  const x = (i: number) => left + (i / (values.length - 1)) * (width - left - right);
  const y = (v: number) => top + (1 - (v - lo) / span) * (height - top - bottom);
  const points: ChartPoint[] = values.map((v, i) => ({ x: round(x(i)), y: round(y(v)) }));
  return {
    points,
    polyline: points.map((p) => `${p.x},${p.y}`).join(" "),
    lo,
    hi,
    yHi: round(y(hi)),
    yLo: round(y(lo)),
    baseline: height - bottom,
    left,
    right: width - right,
    label: `Rating from ${values[0]} to ${values[values.length - 1]} over ${history.length} matches, lowest ${lo}, highest ${hi}`,
  };
}

const round = (n: number) => Math.round(n * 10) / 10;

/** The account's own player: the oldest link, as the server's rankings routes take it. */
export function myPlayerId(players: { playerId: string; linkedAt: string }[] | undefined | null): string | null {
  if (!players || players.length === 0) return null;
  return [...players].sort((a, b) => a.linkedAt.localeCompare(b.linkedAt))[0].playerId;
}

/** Up to two initials for a player's avatar: "Marco Diaz" is MD, "Hidden player" HP, "" a dash. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "-";
  const first = Array.from(words[0])[0] ?? "";
  const last = words.length > 1 ? (Array.from(words[words.length - 1])[0] ?? "") : "";
  return (first + last).toUpperCase();
}

/** How the rating moved in the newest rated match (history is newest first), or null with none. */
export function lastChange(history: ProfileHistoryPoint[]): { change: number; text: string; up: boolean } | null {
  const h = history[0];
  if (!h) return null;
  const change = h.after - h.before;
  return { change, text: signed(change), up: change >= 0 };
}
