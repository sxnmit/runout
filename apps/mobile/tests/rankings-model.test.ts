// The rankings screens' words and numbers (components/rankings/model.ts).
import assert from "node:assert/strict";
import test from "node:test";
import type { LeaderboardReply, ProfileHistoryPoint, ProfileReply } from "@runout/api/rankings";
import { APPEAL_REFUSALS, GAME_TYPES } from "@runout/domain/rating";
import type { ApiCall } from "../lib/api.ts";
import {
  boardView,
  canAppeal,
  chartOf,
  filterFromParams,
  filterKey,
  filterParams,
  GAME_FILTERS,
  leaderboardPath,
  matchLine,
  myPlayerId,
  OFF,
  privacyText,
  profileView,
  reasonProblem,
  scopeTitle,
  signed,
  streakText,
} from "../components/rankings/model.ts";

const VENUE = "6f1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e5f";
const ALL = { gameType: null, venueId: null, provisional: false } as const;
const ok = <T>(data: T): ApiCall<T> => ({ ok: true, data, status: 200 });
const fail = (code: string, message = "words from the server", status = 500): ApiCall<never> =>
  ({ ok: false, code, message, field: null, status }) as ApiCall<never>;

const point = (over: Partial<ProfileHistoryPoint> = {}): ProfileHistoryPoint => ({
  matchId: "m1",
  at: Date.UTC(2026, 11, 12, 20),
  opponent: { id: "p2", name: "Ann Lee" },
  won: true,
  before: 500,
  after: 512,
  corrected: false,
  gameType: "9-ball",
  appealUntil: Date.UTC(2026, 11, 26, 20),
  ...over,
});

test("the filters come from the address and drop anything that isn't one", () => {
  assert.deepEqual(filterFromParams({}), ALL);
  assert.deepEqual(filterFromParams({ game: "9-ball", venueId: VENUE.toUpperCase(), provisional: "1" }), { gameType: "9-ball", venueId: VENUE, provisional: true });
  assert.deepEqual(filterFromParams({ game: "snooker", venueId: "../../admin", provisional: "yes" }), ALL);
  assert.deepEqual(filterFromParams({ game: ["8-ball", "9-ball"] }), { ...ALL, gameType: "8-ball" });
});

test("a filter goes back to the address, and empty strings clear it", () => {
  const f = { gameType: "banks", venueId: VENUE, provisional: true } as const;
  assert.deepEqual(filterParams(f), { game: "banks", venueId: VENUE, provisional: "1" });
  assert.deepEqual(filterFromParams(filterParams(f)), f);
  assert.deepEqual(filterParams(ALL), { game: "", venueId: "", provisional: "" });
});

test("each filter has its own key, so an old reply is never shown for a new filter", () => {
  const keys = new Set([ALL, { ...ALL, provisional: true }, { ...ALL, gameType: "8-ball" as const }, { ...ALL, venueId: VENUE }].map(filterKey));
  assert.equal(keys.size, 4);
});

test("the leaderboard path asks the server for exactly the filter", () => {
  assert.equal(leaderboardPath(ALL), "/rankings/leaderboard?limit=100");
  assert.equal(
    leaderboardPath({ gameType: "straight-pool", venueId: VENUE, provisional: true }),
    `/rankings/leaderboard?venueId=${VENUE}&gameType=straight-pool&includeProvisional=true&limit=100`,
  );
});

test("the game filter offers All games and every game type", () => {
  assert.equal(GAME_FILTERS[0].value, null);
  assert.deepEqual(GAME_FILTERS.slice(1).map((g) => g.value), [...GAME_TYPES]);
});

test("the board's title names the hall and the game", () => {
  assert.equal(scopeTitle(ALL, null), "All players");
  assert.equal(scopeTitle({ ...ALL, gameType: "one-pocket" }, "Shy Lounge"), "Shy Lounge · One pocket");
});

const board = (rows: LeaderboardReply["rows"], venueName: string | null = null): LeaderboardReply => ({ rows, scope: { venueId: null, gameType: null }, venueName });

test("leaderboard states: loading, off, unknown hall, offline, empty and rows", () => {
  assert.deepEqual(boardView(ALL, null), { kind: "loading" });
  assert.deepEqual(boardView(ALL, fail("use-legacy", "x", 404)), { kind: "error", title: "Not here yet", message: OFF, retry: false });
  const hall = boardView({ ...ALL, venueId: VENUE }, fail("not-found", "x", 404));
  assert.equal(hall.kind === "error" && hall.retry, false);
  const offline = boardView(ALL, fail("offline", "Couldn't reach Runout."));
  assert.deepEqual(offline, { kind: "error", title: "Couldn't load the leaderboard", message: "Couldn't reach Runout.", retry: true });
  const timeout = boardView(ALL, fail("timeout"));
  assert.equal(timeout.kind === "error" && timeout.retry, true);
  const empty = boardView(ALL, ok(board([])));
  const emptyProvisional = boardView({ ...ALL, provisional: true }, ok(board([])));
  assert.equal(empty.kind, "empty");
  assert.equal(emptyProvisional.kind, "empty");
  assert.notEqual(empty.kind === "empty" && empty.message, emptyProvisional.kind === "empty" && emptyProvisional.message);
  const row = { rank: 1, playerId: "p1", name: "Ann Lee", rating: 612, games: 30, provisional: false };
  assert.deepEqual(boardView(ALL, ok(board([row], "Shy Lounge"))), { kind: "rows", rows: [row], scope: "Shy Lounge" });
});

const profile = (over: Partial<ProfileReply> = {}): ProfileReply => ({
  player: { id: "p1", name: "Sam Ho" },
  public: false,
  mine: false,
  rating: 512,
  provisional: true,
  games: 1,
  stats: { played: 1, won: 1, lost: 0, winRate: 1, bestRating: 512, streak: { kind: "W", length: 1 }, recent: ["W"], byGameType: {} },
  history: [point()],
  ...over,
});

test("player page states: a hidden or unknown player reads as No rankings here", () => {
  assert.deepEqual(profileView(null), { kind: "loading" });
  const missing = profileView(fail("not-found", "There is no such player.", 404));
  assert.equal(missing.kind, "missing");
  assert.equal(missing.kind === "missing" && missing.title, "No rankings here");
  assert.equal(profileView(fail("use-legacy")).kind, "error");
  const p = profile();
  assert.deepEqual(profileView(ok(p)), { kind: "ok", profile: p });
});

test("a match row's words, with Hidden player never linked", () => {
  const won = matchLine(point());
  assert.equal(won.result, "Won");
  assert.equal(won.change, "+12");
  assert.equal(won.up, true);
  assert.equal(won.opponentId, "p2");
  assert.match(won.detail, /9-ball · 500 to 512$/);
  const lost = matchLine(point({ won: false, before: 520, after: 509, opponent: { id: null, name: "Hidden player" }, corrected: true }));
  assert.equal(lost.change, "-11");
  assert.equal(lost.up, false);
  assert.equal(lost.opponentId, null);
  assert.match(lost.spoken, /^Lost against Hidden player, .* corrected by the venue$/);
  assert.equal(matchLine(point({ opponent: { id: null, name: "" } })).opponent, "Hidden player");
});

test("signs and streaks", () => {
  assert.equal(signed(0), "0");
  assert.equal(signed(7), "+7");
  assert.equal(signed(-3), "-3");
  assert.equal(streakText(null), "-");
  assert.equal(streakText({ kind: "L", length: 3 }), "3 lost");
});

test("only the player themself may appeal, and only until appealUntil", () => {
  const h = point();
  assert.equal(canAppeal(h, true, h.appealUntil - 1), true);
  assert.equal(canAppeal(h, true, h.appealUntil), true);
  assert.equal(canAppeal(h, true, h.appealUntil + 1), false);
  assert.equal(canAppeal(h, false, h.at), false);
});

test("a reason is checked with the server's own rule and words", () => {
  assert.equal(reasonProblem(""), APPEAL_REFUSALS.noReason);
  assert.equal(reasonProblem("  ab \n "), APPEAL_REFUSALS.noReason);
  assert.equal(reasonProblem("x".repeat(501)), APPEAL_REFUSALS.noReason);
  assert.equal(reasonProblem("I won 7 to 5"), null);
  assert.equal(reasonProblem("x".repeat(500)), null);
});

test("the privacy card says where the player stands and offers the opposite", () => {
  assert.match(privacyText(false).body, /not on public leaderboards/);
  assert.equal(privacyText(false).action, "Show me on public rankings");
  assert.equal(privacyText(true).action, "Hide me from public rankings");
});

test("the chart runs oldest to newest, inside the box, with a spoken summary", () => {
  assert.equal(chartOf([point()], 300, 140), null);
  assert.equal(chartOf([point(), point()], 0, 140), null);
  // Newest first, as the server sends it.
  const history = [point({ matchId: "m3", before: 530, after: 521 }), point({ matchId: "m2", before: 512, after: 530 }), point({ matchId: "m1", before: 500, after: 512 })];
  const c = chartOf(history, 300, 140)!;
  assert.equal(c.points.length, 4);
  assert.deepEqual(
    c.points.map((p) => p.x),
    [...c.points.map((p) => p.x)].sort((a, b) => a - b),
  );
  assert.equal(c.points[0].x, c.left);
  assert.equal(c.points[3].x, c.right);
  for (const p of c.points) assert.ok(p.y >= 0 && p.y <= 140);
  // 500 is the lowest point, 530 the highest: lower ratings sit lower on screen.
  assert.equal(c.points[0].y, c.yLo);
  assert.equal(c.points[2].y, c.yHi);
  assert.ok(c.yLo > c.yHi);
  assert.equal(c.label, "Rating from 500 to 521 over 3 matches, lowest 500, highest 530");
  assert.equal(c.polyline.split(" ").length, 4);
});

test("a flat rating still draws a line inside the box", () => {
  const c = chartOf([point({ before: 500, after: 500 }), point({ before: 500, after: 500 })], 200, 100)!;
  for (const p of c.points) assert.ok(Number.isFinite(p.y) && p.y >= 0 && p.y <= 100);
});

test("my player is the account's oldest link", () => {
  assert.equal(myPlayerId(null), null);
  assert.equal(myPlayerId([]), null);
  assert.equal(
    myPlayerId([
      { playerId: "new", linkedAt: "2026-12-20T10:00:00.000Z" },
      { playerId: "old", linkedAt: "2026-12-01T10:00:00.000Z" },
    ]),
    "old",
  );
});
