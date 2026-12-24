import test from "node:test";
import assert from "node:assert/strict";
import { clockText, hallDay, hallDayKey, hallHour, hallTime, hallWhen, hallZone, HOME_ZONE, isTimeZone, usesTwelveHour, wallClock } from "../src/hall-time.ts";

// 00:30 UTC on Dec 27 is 7:30 PM on Dec 26 in Toronto (EST, UTC-5) and 1:30 AM Dec 27 in Berlin.
const AT = "2026-12-27T00:30:00Z";

test("an event time is the hall's clock, written the city's way", () => {
  assert.equal(hallTime(AT, "America/Toronto"), "7:30 PM");
  assert.equal(hallTime(AT, "America/Chicago"), "6:30 PM");
  assert.equal(hallTime(AT, "Europe/Berlin"), "01:30");
  assert.equal(hallTime("2026-07-01T23:00:00Z", "America/Toronto"), "7:00 PM", "summer time moves the offset to UTC-4");
  assert.equal(hallTime("2026-12-26T17:05:00Z", "America/Toronto"), "12:05 PM");
  assert.equal(hallTime("2026-12-26T05:00:00Z", "America/Toronto"), "12:00 AM");
});

test("the time never follows the device's zone or UTC", () => {
  const before = process.env.TZ;
  for (const zone of ["UTC", "Asia/Tokyo", "America/Los_Angeles"]) {
    process.env.TZ = zone;
    assert.equal(hallTime(AT, "America/Toronto"), "7:30 PM", zone);
    assert.equal(hallDay(AT, "America/Toronto"), "Sat, Dec 26", zone);
  }
  process.env.TZ = before;
  // UTC would say 12:30 AM on Dec 27: the hall's own day is Dec 26.
  assert.notEqual(hallTime(AT, "America/Toronto"), "12:30 AM");
});

test("the day is the hall's calendar day", () => {
  assert.equal(hallDay(AT, "America/Toronto"), "Sat, Dec 26");
  assert.equal(hallDay(AT, "Europe/Berlin"), "Sun, Dec 27");
  assert.equal(hallDayKey(AT, "America/Toronto"), "2026-12-26");
  assert.equal(hallWhen(AT, "America/Toronto"), "Sat, Dec 26, 7:30 PM");
});

test("text is plain characters: no p.m., no narrow no-break space", () => {
  const text = hallWhen(AT, "America/Toronto");
  assert.doesNotMatch(text, /[a-z]\.m\./);
  assert.match(text, /^[\x20-\x7e]+$/);
});

test("a missing or unknown zone reads as Runout's home zone, never UTC", () => {
  assert.equal(hallZone(undefined), HOME_ZONE);
  assert.equal(hallZone("Not/AZone"), HOME_ZONE);
  assert.equal(hallTime(AT, "Not/AZone"), "7:30 PM");
  assert.equal(hallTime("not a time", "America/Toronto"), "");
  assert.equal(hallWhen("not a time", "America/Toronto"), "");
});

test("12 or 24 hours follows the city", () => {
  assert.equal(usesTwelveHour("America/Toronto"), true);
  assert.equal(usesTwelveHour("Australia/Sydney"), true);
  assert.equal(usesTwelveHour("Europe/London"), false);
  assert.equal(clockText(0, 5, true), "12:05 AM");
  assert.equal(clockText(23, 0, false), "23:00");
  assert.equal(hallHour("18:00", "America/Toronto"), "6:00 PM");
  assert.equal(hallHour("02:00", "America/Toronto"), "2:00 AM");
  assert.equal(hallHour("18:00", "Europe/Paris"), "18:00");
});

// From the web's clock helper (r1b, design review 1, Dec 24: the phone showed a Toronto 7:30 PM
// event as "7:30 AM" from a UTC clock, the hall page as "2:30 a.m."), merged into this one.

// 7:30 PM in Toronto on Dec 24, 2026 (EST, UTC-5) is 00:30 UTC on Dec 25.
const TORONTO_EVENING = "2026-12-25T00:30:00Z";

test("a time is the hall's clock time, written 7:30 PM, whatever the device's or server's zone", () => {
  assert.equal(hallTime(TORONTO_EVENING, "America/Toronto"), "7:30 PM");
  assert.equal(hallTime(Date.parse(TORONTO_EVENING), "America/Toronto"), "7:30 PM");
  assert.equal(hallTime(new Date(TORONTO_EVENING), "America/Toronto"), "7:30 PM");
  // The same moment at a hall in Tokyo (UTC+9, no summer time) and one in UTC: both cities
  // read a 24 hour clock (the merged helper's rule, see "12 or 24 hours follows the city").
  assert.equal(hallTime(TORONTO_EVENING, "Asia/Tokyo"), "09:30");
  assert.equal(hallTime(TORONTO_EVENING, "UTC"), "00:30");
  // In Toronto: no "a.m.", no 24-hour clock, no narrow no-break space from newer ICU data.
  assert.match(hallTime(TORONTO_EVENING, "America/Toronto"), /^\d{1,2}:\d{2} (AM|PM)$/);
});

test("summer time moves with the hall's zone", () => {
  // 7:00 PM in Toronto in July (EDT, UTC-4) is 23:00 UTC.
  assert.equal(hallTime("2026-07-10T23:00:00Z", "America/Toronto"), "7:00 PM");
});

test("noon and midnight read 12:00 PM and 12:00 AM", () => {
  assert.equal(hallTime("2026-12-24T17:00:00Z", "America/Toronto"), "12:00 PM");
  assert.equal(hallTime("2026-12-24T05:00:00Z", "America/Toronto"), "12:00 AM");
});

test("the day is the hall's day, not UTC's", () => {
  assert.equal(hallDay(TORONTO_EVENING, "America/Toronto"), "Thu, Dec 24");
  assert.equal(hallDay(TORONTO_EVENING, "UTC"), "Fri, Dec 25");
  assert.equal(hallDayKey(TORONTO_EVENING, "America/Toronto"), "2026-12-24");
  assert.equal(hallWhen(TORONTO_EVENING, "America/Toronto"), "Thu, Dec 24, 7:30 PM");
});

test("a bad time or zone never throws on a screen", () => {
  assert.equal(hallTime("not a time", "America/Toronto"), "");
  assert.equal(hallWhen("not a time", "America/Toronto"), "");
  // An unknown zone reads as Runout's home zone (Toronto), never UTC.
  assert.equal(hallTime(TORONTO_EVENING, "Not/AZone"), "7:30 PM");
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
  // The hall's own version reads the same parts the city's way.
  assert.equal(hallHour("24:00", "America/Toronto"), "12:00 AM");
  assert.equal(hallHour("24:00", "Europe/Paris"), "00:00");
  assert.equal(hallHour("7pm", "America/Toronto"), "");
  assert.equal(hallHour("25:00", "America/Toronto"), "");
});
