// POS1 (logic migration slices 6 and 7): the floor's rules in TypeScript.
// Written test-first by the Team C Tester; packages/domain/src/venue-floor.ts
// holds stubs until the Builder fills them in. The SQL side of the same rules
// (tidy_label, the 60-character limit) is compared on PGlite in
// packages/db/tests/venue-floor-server.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  checkFloorLabel,
  FLOOR_ACTIONS,
  floorRefusal,
  MANAGERS_ONLY,
  NO_SUCH_VENUE,
  peakScheduleOf,
  tabTableCents,
  tableTimeSoFarCents,
  type FloorAction,
  type TableTimeSnapshot,
} from "../src/venue-floor.ts";
import { isPeak, tableTimeCents, type PeakSchedule } from "../src/venue.ts";

const TZ = "America/Toronto";
const at = (iso: string) => Date.parse(iso);
const HOUR = 3_600_000;
// December 2026 in Toronto is UTC-5. Friday Dec 11, Saturday Dec 12.
const FRI_1930 = at("2026-12-12T00:30:00Z");
const FRI_2115 = at("2026-12-12T02:15:00Z");
const FRI_PEAK = { peakDays: [5], peakStartHour: 20, peakEndHour: 2 };

const byStart = (s: PeakSchedule) => [...s].sort((a, b) => a.startDay - b.startDay || a.startHour - b.startHour);

const snapshot = (over: Partial<TableTimeSnapshot> = {}): TableTimeSnapshot => ({
  startedAtMs: FRI_1930,
  endedAtMs: null,
  hourlyCents: 1200,
  peakHourlyCents: 1800,
  timezone: TZ,
  ...FRI_PEAK,
  ...over,
});

// ---------------------------------------------------------------------------
// Peak hours as stored (0005) to the schedule tableTimeCents reads
// ---------------------------------------------------------------------------

test("peakScheduleOf: Friday 20 to 2 runs from Friday 20:00 to Saturday 02:00", () => {
  assert.deepEqual(byStart(peakScheduleOf(FRI_PEAK)), [{ startDay: 5, startHour: 20, endDay: 6, endHour: 2 }]);
});

test("peakScheduleOf: ISO Sunday (7) is weekday 0, and a window past midnight ends on Monday", () => {
  assert.deepEqual(byStart(peakScheduleOf({ peakDays: [7], peakStartHour: 22, peakEndHour: 1 })), [{ startDay: 0, startHour: 22, endDay: 1, endHour: 1 }]);
});

test("peakScheduleOf: an end after the start stays on the same day; each peak day is its own window", () => {
  assert.deepEqual(byStart(peakScheduleOf({ peakDays: [1, 3], peakStartHour: 17, peakEndHour: 23 })), [
    { startDay: 1, startHour: 17, endDay: 1, endHour: 23 },
    { startDay: 3, startHour: 17, endDay: 3, endHour: 23 },
  ]);
  assert.deepEqual(byStart(peakScheduleOf({ peakDays: [5, 6], peakStartHour: 20, peakEndHour: 2 })), [
    { startDay: 5, startHour: 20, endDay: 6, endHour: 2 },
    { startDay: 6, startHour: 20, endDay: 0, endHour: 2 },
  ]);
});

test("peakScheduleOf: no peak days, or no peak hours, is no peak at all (never the default schedule)", () => {
  assert.deepEqual([...peakScheduleOf({ peakDays: [], peakStartHour: 20, peakEndHour: 2 })], []);
  assert.deepEqual([...peakScheduleOf({ peakDays: [5, 6], peakStartHour: null, peakEndHour: null })], []);
  assert.deepEqual([...peakScheduleOf({ peakDays: [], peakStartHour: null, peakEndHour: null })], []);
});

test("peakScheduleOf: the schedule reads peak exactly where the venue's hours say, on its clock", () => {
  const s = peakScheduleOf(FRI_PEAK);
  assert.equal(isPeak(at("2026-12-12T00:59:00Z"), TZ, s), false, "Friday 19:59");
  assert.equal(isPeak(at("2026-12-12T01:00:00Z"), TZ, s), true, "Friday 20:00");
  assert.equal(isPeak(at("2026-12-12T06:59:00Z"), TZ, s), true, "Saturday 01:59");
  assert.equal(isPeak(at("2026-12-12T07:00:00Z"), TZ, s), false, "Saturday 02:00");
  assert.equal(isPeak(at("2026-12-13T01:00:00Z"), TZ, s), false, "Saturday 20:00: Saturday is not a peak day");
});

// ---------------------------------------------------------------------------
// The running total of table time
// ---------------------------------------------------------------------------

test("tableTimeSoFarCents: across the peak boundary it bills as tableTimeCents does (19:30 to 21:15 is $12.00 + $13.50)", () => {
  const cents = tableTimeSoFarCents(snapshot(), FRI_2115);
  assert.equal(cents, 1200 + 1350, "19:30-20:30 begins off peak; 20:30-21:15 begins in peak and bills 3/4 of $18");
  assert.equal(
    cents,
    tableTimeCents({ startMs: FRI_1930, endMs: FRI_2115, rate: { hourlyCents: 1200, peakHourlyCents: 1800 }, tz: TZ, schedule: peakScheduleOf(FRI_PEAK) }),
  );
});

test("tableTimeSoFarCents: a venue with no peak hours bills the normal price on a Friday night, even with a peak price on the rate", () => {
  const cents = tableTimeSoFarCents(snapshot({ peakDays: [], peakStartHour: null, peakEndHour: null }), FRI_2115);
  assert.equal(cents, Math.round(1.75 * 1200), "the default Friday-night schedule must not leak in");
});

test("tableTimeSoFarCents: ended table time bills to its end whatever the clock says now", () => {
  const ended = snapshot({ endedAtMs: FRI_1930 + HOUR });
  assert.equal(tableTimeSoFarCents(ended, FRI_2115), 1200);
  assert.equal(tableTimeSoFarCents(ended, FRI_2115 + 10 * HOUR), 1200);
});

test("tableTimeSoFarCents: a clock reading before the start bills nothing rather than throwing", () => {
  assert.equal(tableTimeSoFarCents(snapshot(), FRI_1930 - 5_000), 0);
  assert.equal(tableTimeSoFarCents(snapshot(), FRI_1930), 0);
});

test("tableTimeSoFarCents: the copied time zone decides peak, not the server's", () => {
  // America/Regina is UTC-6 all year with no daylight saving, so tzdata updates can't move it.
  // Friday 19:30 to 21:15 in Regina is 20:30 to 22:15 in Toronto. Read in Regina it is $12.00 + $13.50; read in Toronto it
  // would be all peak ($18.00 + $13.50).
  const regina = snapshot({ timezone: "America/Regina", startedAtMs: at("2026-12-12T01:30:00Z") });
  assert.equal(tableTimeSoFarCents(regina, at("2026-12-12T03:15:00Z")), 1200 + 1350);
});

test("tabTableCents: a tab's table time is the sum of its stretches, ended and running", () => {
  const first = snapshot({ startedAtMs: FRI_1930 - 2 * HOUR, endedAtMs: FRI_1930 - HOUR }); // 17:30-18:30, off peak
  const second = snapshot(); // 19:30-21:15 so far
  assert.equal(tabTableCents([first, second], FRI_2115), 1200 + 2550);
  assert.equal(tabTableCents([], FRI_2115), 0);
});

// ---------------------------------------------------------------------------
// Names staff type (0006's tidy_label and limits)
// ---------------------------------------------------------------------------

test("checkFloorLabel: trims spaces, tabs and line breaks at both ends and keeps the inside", () => {
  assert.deepEqual(checkFloorLabel("  Sam  ", "table-time"), { ok: true, label: "Sam" });
  assert.deepEqual(checkFloorLabel("\t\nSam  Lee\r\n", "tab"), { ok: true, label: "Sam  Lee" });
});

test("checkFloorLabel: table time needs no name; a tab does", () => {
  assert.deepEqual(checkFloorLabel(null, "table-time"), { ok: true, label: null });
  assert.deepEqual(checkFloorLabel(undefined, "table-time"), { ok: true, label: null });
  assert.deepEqual(checkFloorLabel("   ", "table-time"), { ok: true, label: null });
  for (const blank of [null, undefined, "", " \t\n "]) {
    const r = checkFloorLabel(blank, "tab");
    assert.equal(r.ok, false, JSON.stringify(blank));
    if (!r.ok) assert.equal(r.message, "Give the tab a name.");
  }
});

test("checkFloorLabel: at most 60 characters, counted as Postgres counts them", () => {
  assert.deepEqual(checkFloorLabel("a".repeat(60), "tab"), { ok: true, label: "a".repeat(60) });
  const long = checkFloorLabel("a".repeat(61), "tab");
  assert.equal(long.ok, false);
  if (!long.ok) assert.equal(long.message, "A name can be at most 60 characters.");
  // 60 pool balls are 60 characters to Postgres and 120 UTF-16 units to JavaScript.
  assert.deepEqual(checkFloorLabel("\u{1F3B1}".repeat(60), "tab"), { ok: true, label: "\u{1F3B1}".repeat(60) });
  assert.equal(checkFloorLabel("\u{1F3B1}".repeat(61), "tab").ok, false);
  // The limit is on the trimmed name.
  assert.equal(checkFloorLabel(`  ${"a".repeat(60)}  `, "tab").ok, true);
});

// ---------------------------------------------------------------------------
// Who may do what
// ---------------------------------------------------------------------------

const STAFF_MAY: FloorAction[] = ["read-floor", "read-tab", "start-table-time", "end-table-time", "move-table-time", "open-tab", "rename-tab"];

test("floorRefusal: owners and managers may do everything on the floor", () => {
  for (const role of ["owner", "manager"] as const) {
    for (const action of FLOOR_ACTIONS) assert.equal(floorRefusal(role, action), null, `${role} ${action}`);
  }
});

test("floorRefusal: staff run the floor and tabs but get forbidden on tables and rates", () => {
  for (const action of STAFF_MAY) assert.equal(floorRefusal("staff", action), null, action);
  for (const action of ["change-tables", "change-rates"] as const) {
    assert.deepEqual(floorRefusal("staff", action), { code: "forbidden", message: MANAGERS_ONLY }, action);
  }
});

test("floorRefusal: no role is not-found for every action, with one message, so nobody learns a venue exists", () => {
  for (const action of FLOOR_ACTIONS) assert.deepEqual(floorRefusal(null, action), { code: "not-found", message: NO_SUCH_VENUE }, action);
});

test("FLOOR_ACTIONS lists every action once", () => {
  assert.equal(new Set(FLOOR_ACTIONS).size, FLOOR_ACTIONS.length);
  assert.equal(FLOOR_ACTIONS.length, 9);
});

test("the floor rules import only the venue rules: no UI, storage or network", () => {
  const source = readFileSync(new URL("../src/venue-floor.ts", import.meta.url), "utf8");
  const imports = [...source.matchAll(/^\s*import\s[^;]*from\s+"([^"]+)"/gm)].map((m) => m[1]).sort();
  assert.deepEqual(imports, ["./venue-access.ts", "./venue.ts"]);
  assert.doesNotMatch(source, /\b(fetch|localStorage|indexedDB|require)\s*\(/);
});
