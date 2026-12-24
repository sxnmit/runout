// Event times read the same everywhere: the hall's own clock, written "7:30 PM" (design review 1,
// Dec 24: the phone showed a Toronto 7:30 PM event as "7:30 AM" from a UTC clock, the hall page
// as "2:30 a.m.").
import test from "node:test";
import assert from "node:assert/strict";
import { clockTime, dayAndTime, dayLabel, isTimeZone, localDay, wallClock } from "../src/clock.ts";

// 7:30 PM in Toronto on Dec 24, 2026 (EST, UTC-5) is 00:30 UTC on Dec 25.
const TORONTO_EVENING = "2026-12-25T00:30:00Z";

test("a time is the hall's clock time, written 7:30 PM, whatever the device's or server's zone", () => {
  assert.equal(clockTime(TORONTO_EVENING, "America/Toronto"), "7:30 PM");
  assert.equal(clockTime(Date.parse(TORONTO_EVENING), "America/Toronto"), "7:30 PM");
  assert.equal(clockTime(new Date(TORONTO_EVENING), "America/Toronto"), "7:30 PM");
  // The same moment at a hall in Tokyo (UTC+9, no summer time) and one in UTC.
  assert.equal(clockTime(TORONTO_EVENING, "Asia/Tokyo"), "9:30 AM");
  assert.equal(clockTime(TORONTO_EVENING, "UTC"), "12:30 AM");
  // No "a.m.", no 24-hour clock, no narrow no-break space from newer ICU data.
  assert.match(clockTime(TORONTO_EVENING, "America/Toronto"), /^\d{1,2}:\d{2} (AM|PM)$/);
});

test("summer time moves with the hall's zone", () => {
  // 7:00 PM in Toronto in July (EDT, UTC-4) is 23:00 UTC.
  assert.equal(clockTime("2026-07-10T23:00:00Z", "America/Toronto"), "7:00 PM");
});

test("noon and midnight read 12:00 PM and 12:00 AM", () => {
  assert.equal(clockTime("2026-12-24T17:00:00Z", "America/Toronto"), "12:00 PM");
  assert.equal(clockTime("2026-12-24T05:00:00Z", "America/Toronto"), "12:00 AM");
});

test("the day is the hall's day, not UTC's", () => {
  assert.equal(dayLabel(TORONTO_EVENING, "America/Toronto"), "Thu, Dec 24");
  assert.equal(dayLabel(TORONTO_EVENING, "UTC"), "Fri, Dec 25");
  assert.equal(localDay(TORONTO_EVENING, "America/Toronto"), "2026-12-24");
  assert.equal(dayAndTime(TORONTO_EVENING, "America/Toronto"), "Thu, Dec 24, 7:30 PM");
});

test("a bad time or zone never throws on a screen", () => {
  assert.equal(clockTime("not a time", "America/Toronto"), "");
  assert.equal(dayAndTime("not a time", "America/Toronto"), "");
  assert.equal(clockTime(TORONTO_EVENING, "Not/AZone"), "12:30 AM");
  assert.equal(isTimeZone("America/Toronto"), true);
  assert.equal(isTimeZone("Not/AZone"), false);
});

test("posted hours read as a wall clock", () => {
  assert.equal(wallClock("18:00"), "6:00 PM");
  assert.equal(wallClock("02:00"), "2:00 AM");
  assert.equal(wallClock("00:00"), "12:00 AM");
  assert.equal(wallClock("12:30"), "12:30 PM");
  assert.equal(wallClock("24:00"), "12:00 AM");
  assert.equal(wallClock("7pm"), "");
});
