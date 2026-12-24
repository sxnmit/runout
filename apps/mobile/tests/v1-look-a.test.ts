// The v1 look's helpers for Home and the rankings screens (preview/v1-look-a): the time column
// on Home's lists, a player's avatar initials and the rating's last move on their page.
import assert from "node:assert/strict";
import test from "node:test";
import type { ProfileHistoryPoint } from "@runout/api/rankings";
import { timeParts } from "../components/home/model.ts";
import { initials, lastChange } from "../components/rankings/model.ts";

test("timeParts splits a start time into the clock time and a short day", () => {
  const now = new Date(2026, 11, 24, 12, 0); // Thu Dec 24, local time
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).toISOString();
  assert.deepEqual(timeParts(at(24, 19), now, "en-US"), { time: "7:00 PM", day: "Today" });
  assert.deepEqual(timeParts(at(25, 20, 30), now, "en-US"), { time: "8:30 PM", day: "Tomorrow" });
  assert.deepEqual(timeParts(at(27, 18), now, "en-US"), { time: "6:00 PM", day: "Sun" });
  assert.deepEqual(timeParts(new Date(2027, 0, 9, 19).toISOString(), now, "en-US"), { time: "7:00 PM", day: "Jan 9" });
  assert.equal(timeParts("not a time", now, "en-US"), null);
});

test("initials take the first and last word, in capitals", () => {
  assert.equal(initials("Marco Diaz"), "MD");
  assert.equal(initials("  ana  "), "A");
  assert.equal(initials("Jean Luc Picard"), "JP");
  assert.equal(initials("Hidden player"), "HP");
  assert.equal(initials(""), "-");
});

const point = (before: number, after: number): ProfileHistoryPoint => ({
  matchId: `m${before}-${after}`,
  at: 0,
  opponent: { id: null, name: "" },
  won: after >= before,
  before,
  after,
  corrected: false,
  gameType: "9-ball",
  appealUntil: 0,
});

test("lastChange reads the newest match (history is newest first)", () => {
  assert.deepEqual(lastChange([point(500, 512), point(520, 500)]), { change: 12, text: "+12", up: true });
  assert.deepEqual(lastChange([point(512, 504)]), { change: -8, text: "-8", up: false });
  assert.deepEqual(lastChange([point(504, 504)]), { change: 0, text: "0", up: true });
  assert.equal(lastChange([]), null);
});
