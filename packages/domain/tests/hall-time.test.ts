import test from "node:test";
import assert from "node:assert/strict";
import { clockText, hallDay, hallDayKey, hallHour, hallTime, hallWhen, hallZone, HOME_ZONE, usesTwelveHour } from "../src/hall-time.ts";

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
