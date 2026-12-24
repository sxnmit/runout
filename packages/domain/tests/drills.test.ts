// Issue #293: the pure rules for drills, practice sessions, scores and progress.

import test from "node:test";
import assert from "node:assert/strict";
import {
  BUILT_IN_DRILLS,
  LIMITS,
  addDays,
  checkDrill,
  checkSession,
  checkValue,
  cleanLine,
  cleanText,
  copyName,
  library,
  parseDay,
  parseDrillId,
  parseShareToken,
  percentOf,
  progress,
  type LibraryDrill,
  type LoggedScore,
} from "../src/drills.ts";

const good = { name: "  My   ladder ", setup: "Line up\r\n\r\n\r\n10 balls", goal: "", skill: "potting", level: "club", scoreKind: "count", outOf: 10 };

test("a custom drill is cleaned and kept", () => {
  const r = checkDrill(good);
  assert.deepEqual(r, { ok: true, value: { name: "My ladder", setup: "Line up\n\n10 balls", goal: "", skill: "potting", level: "club", scoreKind: "count", outOf: 10 } });
});

test("a drill is refused field by field with a plain reason", () => {
  const field = (input: object) => {
    const r = checkDrill({ ...good, ...input });
    return r.ok ? null : r.field;
  };
  assert.equal(field({ name: "\u200b \u200b" }), "name", "hidden characters alone are no name");
  assert.equal(field({ name: "x".repeat(LIMITS.nameChars + 1) }), "name");
  assert.equal(field({ name: "x".repeat(LIMITS.nameChars) }), null);
  assert.equal(field({ setup: "  " }), "setup");
  assert.equal(field({ setup: "x".repeat(LIMITS.setupChars + 1) }), "setup");
  assert.equal(field({ goal: "x".repeat(LIMITS.goalChars + 1) }), "goal");
  assert.equal(field({ skill: "8-ball" }), "skill", "no game formats as skills");
  assert.equal(field({ level: "pro" }), "level");
  assert.equal(field({ scoreKind: "percent" }), "scoreKind");
  for (const outOf of [0, -1, 1.5, LIMITS.tries + 1, "10", null]) assert.equal(field({ outOf }), "outOf", `count out of ${outOf}`);
  assert.equal(field({ scoreKind: "points", outOf: LIMITS.points }), null);
  assert.equal(field({ scoreKind: "points", outOf: LIMITS.points + 1 }), "outOf");
});

test("a time drill has no top score, whatever was sent", () => {
  const r = checkDrill({ ...good, scoreKind: "time", outOf: 99 });
  assert.ok(r.ok);
  assert.equal(r.value.outOf, null);
});

test("cleaning drops control and invisible characters and keeps paragraphs", () => {
  assert.equal(cleanLine("a\tb\nc\u0000d\u202ee"), "a b cde");
  assert.equal(cleanText("one  two\n\n\n\nthree\u200b"), "one two\n\nthree");
});

test("score values: count and points are whole numbers in range, time is seconds to a tenth", () => {
  const count = { scoreKind: "count" as const, outOf: 10 };
  assert.deepEqual(checkValue(7, count), { ok: true, value: 7 });
  assert.deepEqual(checkValue(0, count), { ok: true, value: 0 });
  for (const bad of [11, -1, 2.5, Number.NaN, Infinity, "7", null]) assert.equal(checkValue(bad, count).ok, false, `count ${String(bad)}`);
  const points = { scoreKind: "points" as const, outOf: 100 };
  assert.equal(checkValue(100, points).ok, true);
  assert.equal(checkValue(101, points).ok, false);
  const time = { scoreKind: "time" as const, outOf: null };
  assert.deepEqual(checkValue(83.26, time), { ok: true, value: 83.3 });
  assert.equal(checkValue(0, time).ok, false);
  assert.equal(checkValue(0.04, time).ok, false, "rounds to 0");
  assert.equal(checkValue(LIMITS.seconds + 1, time).ok, false);
});

const mine: LibraryDrill = { id: "custom:0b7d6a8e-2a51-4c1e-9a0f-4f2b9b1c0d11", kind: "custom", name: "Mine", setup: "s", goal: "", skill: "safety", level: "club", scoreKind: "points", outOf: 20, shared: false, updatedAt: null };
const lookup = (id: string) => library([mine]).find((d) => d.id === id) ?? null;

test("a session takes scores for built-in and own drills and copies each drill's name and scoring", () => {
  const r = checkSession({ practisedOn: "2026-12-17", notes: " felt good ", scores: [{ drillId: "builtin:straight-in-ladder", value: 8 }, { drillId: mine.id, value: 15 }] }, lookup, "2026-12-17");
  assert.ok(r.ok);
  assert.equal(r.value.notes, "felt good");
  assert.deepEqual(r.value.scores[1], { drillId: mine.id, drillName: "Mine", scoreKind: "points", outOf: 20, value: 15, source: "manual" });
});

test("a session is refused for a bad day, no scores, too many, someone else's drill or a bad value", () => {
  const field = (input: object, today = "2026-12-17") => {
    const r = checkSession({ practisedOn: "2026-12-17", notes: "", scores: [{ drillId: "builtin:rail-lag", value: 3 }], ...input }, lookup, today);
    return r.ok ? null : r.field;
  };
  assert.equal(field({ practisedOn: "2026-02-30" }), "practisedOn");
  assert.equal(field({ practisedOn: "2026-12-19" }), "practisedOn", "two days ahead");
  assert.equal(field({ practisedOn: "2026-12-18" }), null, "tomorrow is fine (time zones)");
  assert.equal(field({ practisedOn: "1999-12-31" }), "practisedOn");
  assert.equal(field({ scores: [] }), "scores");
  assert.equal(field({ scores: "x" }), "scores");
  assert.equal(field({ scores: Array(LIMITS.scoresPerSession + 1).fill({ drillId: "builtin:rail-lag", value: 1 }) }), "scores");
  assert.equal(field({ scores: [{ drillId: "custom:00000000-0000-4000-8000-000000000000", value: 1 }] }), "scores.0.drillId");
  assert.equal(field({ scores: [null] }), "scores.0.drillId");
  assert.equal(field({ scores: [{ drillId: "builtin:rail-lag", value: 31 }] }), "scores.0.value");
  assert.equal(field({ notes: "x".repeat(LIMITS.notesChars + 1) }), "notes");
});

test("days", () => {
  assert.equal(parseDay("2028-02-29"), "2028-02-29");
  assert.equal(parseDay("2027-02-29"), null);
  assert.equal(parseDay("2026-1-1"), null);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
});

test("library ids and share tokens", () => {
  assert.deepEqual(parseDrillId("builtin:rail-lag"), { kind: "builtin", slug: "rail-lag" });
  assert.equal(parseDrillId("builtin:nope"), null);
  assert.deepEqual(parseDrillId("custom:0B7D6A8E-2A51-4C1E-9A0F-4F2B9B1C0D11"), { kind: "custom", id: "0b7d6a8e-2a51-4c1e-9a0f-4f2b9b1c0d11" });
  assert.equal(parseDrillId("custom:1; drop table"), null);
  assert.equal(parseDrillId(7), null);
  assert.equal(parseShareToken("a".repeat(32)), "a".repeat(32));
  assert.equal(parseShareToken("a".repeat(31)), null);
  assert.equal(parseShareToken("a".repeat(31) + "/"), null);
});

test("the built-in library is valid, has unique slugs, and lists before the player's own drills", () => {
  const slugs = new Set(BUILT_IN_DRILLS.map((d) => d.slug));
  assert.equal(slugs.size, BUILT_IN_DRILLS.length);
  for (const d of BUILT_IN_DRILLS) {
    const r = checkDrill(d);
    assert.ok(r.ok, `${d.slug}: ${r.ok ? "" : r.message}`);
    assert.deepEqual({ ...r.value, slug: d.slug }, { ...d }, `${d.slug} is already clean`);
  }
  const lib = library([{ ...mine, name: "b" }, { ...mine, name: "A", id: "custom:x" }]);
  assert.equal(lib[0].id, `builtin:${BUILT_IN_DRILLS[0].slug}`);
  assert.deepEqual(lib.slice(-2).map((d) => d.name), ["A", "b"]);
});

test("a copied drill's name gets a number when it clashes", () => {
  assert.equal(copyName("Ladder", ["other"]), "Ladder");
  assert.equal(copyName("Ladder", ["ladder"]), "Ladder (2)");
  assert.equal(copyName("Ladder", ["ladder", "Ladder (2)"]), "Ladder (3)");
  const long = "x".repeat(LIMITS.nameChars);
  assert.equal([...copyName(long, [long])].length, LIMITS.nameChars);
});

const at = (n: number) => `2026-12-17T10:00:${String(n).padStart(2, "0")}Z`;
const logged = (day: string, value: number, extra: Partial<LoggedScore> = {}): LoggedScore => ({
  drillId: "builtin:straight-in-ladder",
  drillName: "Straight-in ladder",
  scoreKind: "count",
  outOf: 10,
  value,
  source: "manual",
  practisedOn: day,
  sessionId: "s",
  at: at(0),
  ...extra,
});

test("progress: one score is new, getting better is up, worse is down, close is steady", () => {
  assert.equal(progress([logged("2026-12-01", 5)])[0].trend, "new");
  const up = progress([logged("2026-12-01", 3), logged("2026-12-02", 4), logged("2026-12-03", 7), logged("2026-12-04", 8)])[0];
  assert.deepEqual([up.trend, up.earlierAverage, up.recentAverage, up.best, up.latest, up.tries], ["up", 35, 75, 8, 8, 4]);
  assert.equal(progress([logged("2026-12-01", 8), logged("2026-12-02", 3)])[0].trend, "down");
  assert.equal(progress([logged("2026-12-01", 5), logged("2026-12-02", 5)])[0].trend, "steady");
});

test("progress orders by day then by logging time, and compares the last five with the five before", () => {
  const scores = [...Array(12)].map((_, i) => logged(`2026-12-${String(12 - i).padStart(2, "0")}`, i < 6 ? 9 : 2, { at: at(i) }));
  const p = progress(scores)[0];
  assert.deepEqual(p.points.map((x) => x.value), [2, 2, 2, 2, 2, 2, 9, 9, 9, 9, 9, 9]);
  assert.equal(p.recentAverage, 90);
  assert.equal(p.earlierAverage, 34, "20, 20, 20, 20, 90");
  assert.equal(p.trend, "up");
  const sameDay = progress([logged("2026-12-01", 9, { at: at(2) }), logged("2026-12-01", 1, { at: at(1) })])[0];
  assert.equal(sameDay.latest, 9);
});

test("progress for time drills: lower is better", () => {
  const time = { drillId: "builtin:clear-the-table", drillName: "Clear", scoreKind: "time" as const, outOf: null };
  const p = progress([logged("2026-12-01", 300, time), logged("2026-12-02", 200, time)])[0];
  assert.deepEqual([p.trend, p.best, p.points[0].percent], ["up", 200, null]);
  assert.equal(progress([logged("2026-12-01", 200, time), logged("2026-12-02", 205, time)])[0].trend, "steady", "within 5%");
});

test("progress survives an edited drill (compared in percent) and keeps a deleted drill's scores under its name", () => {
  const p = progress([logged("2026-12-01", 5), logged("2026-12-02", 10, { outOf: 20 })])[0];
  assert.equal(p.trend, "steady", "5/10 and 10/20 are the same");
  assert.equal(p.outOf, 20, "the latest scoring");
  const gone = progress([logged("2026-12-01", 5, { drillId: "deleted", drillName: "Old" }), logged("2026-12-01", 5, { drillId: "deleted", drillName: "Other" })]);
  assert.equal(gone.length, 2);
  assert.equal(percentOf({ scoreKind: "count", outOf: 3, value: 1 }), 33.3);
});
