import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  BUSINESS_DAY_CUTOFF_HOUR,
  businessDayBounds,
  businessDayOf,
  checkoutTotals,
  isPeak,
  tableTimeCents,
  taxCents,
  type PeakSchedule,
  type TableRate,
} from "../src/venue.ts";

const TZ = "America/Toronto";
const HOUR = 3_600_000;
const at = (iso: string) => Date.parse(iso);
const RATE: TableRate = { hourlyCents: 1500, peakHourlyCents: 2000 };
const bill = (start: string, end: string, rate: TableRate = RATE) =>
  tableTimeCents({ startMs: at(start), endMs: at(end), rate, tz: TZ });

// 2026: clocks go forward at 02:00 on Sunday March 8 and back at 02:00 on
// Sunday November 1. Fridays used below: Dec 11; Wednesday: Dec 9.

test("default peak runs Friday 20:00 to Sunday 03:00 on the venue's clock", () => {
  assert.equal(isPeak(at("2026-12-11T19:59:00-05:00"), TZ), false);
  assert.equal(isPeak(at("2026-12-11T20:00:00-05:00"), TZ), true);
  assert.equal(isPeak(at("2026-12-12T12:00:00-05:00"), TZ), true);
  assert.equal(isPeak(at("2026-12-13T02:59:00-05:00"), TZ), true);
  assert.equal(isPeak(at("2026-12-13T03:00:00-05:00"), TZ), false);
  assert.equal(isPeak(at("2026-12-09T21:00:00-05:00"), TZ), false);
  // The same instant is Friday 20:30 in Toronto but Friday 17:30 in Vancouver.
  assert.equal(isPeak(at("2026-12-11T20:30:00-05:00"), "America/Vancouver"), false);
});

test("a venue's own schedule replaces the default, and an empty one has no peak", () => {
  const mondayNights = [{ startDay: 1, startHour: 17, endDay: 1, endHour: 23 }] as const;
  assert.equal(isPeak(at("2026-12-07T18:00:00-05:00"), TZ, mondayNights), true);
  assert.equal(isPeak(at("2026-12-11T21:00:00-05:00"), TZ, mondayNights), false);
  assert.equal(isPeak(at("2026-12-11T21:00:00-05:00"), TZ, []), false);
  assert.throws(
    () => isPeak(0, TZ, [{ startDay: 1, startHour: 25, endDay: 2, endHour: 0 }]),
    /whole hour from 0 to 23/,
  );
});

test("a schedule with two windows is peak in either and not between them", () => {
  const twoNights: PeakSchedule = [
    { startDay: 2, startHour: 19, endDay: 2, endHour: 23 },
    { startDay: 5, startHour: 20, endDay: 0, endHour: 3 },
  ];
  assert.equal(isPeak(at("2026-12-08T20:00:00-05:00"), TZ, twoNights), true); // Tuesday
  assert.equal(isPeak(at("2026-12-08T23:00:00-05:00"), TZ, twoNights), false);
  assert.equal(isPeak(at("2026-12-09T20:00:00-05:00"), TZ, twoNights), false); // Wednesday
  assert.equal(isPeak(at("2026-12-12T23:00:00-05:00"), TZ, twoNights), true); // Saturday
  // Tuesday 22:30 to Wednesday 00:30: one block in the first window, one after it.
  const cents = (start: string, end: string) =>
    tableTimeCents({ startMs: at(start), endMs: at(end), rate: RATE, tz: TZ, schedule: twoNights });
  assert.equal(cents("2026-12-08T22:30:00-05:00", "2026-12-09T00:30:00-05:00"), 2000 + 1500);
});

// Each schedule is wrong in one place, and the error says where. The bad
// window comes second, after one that already matches Friday 21:00, so a
// check that stopped at the first match would let it through.
const FRIDAY_NIGHT = { startDay: 5, startHour: 20, endDay: 0, endHour: 3 } as const;
const BAD_SCHEDULES: [string, Record<string, number>, RegExp][] = [
  ["a start day past Saturday", { startDay: 7 }, /Peak window 2's start day must be a whole day from 0 \(Sunday\) to 6 \(Saturday\)/],
  ["a negative end day", { endDay: -1 }, /Peak window 2's end day must be a whole day/],
  ["a part day", { startDay: 1.5 }, /Peak window 2's start day must be a whole day/],
  ["a start hour of 24", { startHour: 24 }, /Peak window 2's start hour must be a whole hour from 0 to 23/],
  ["a part hour", { endHour: 22.5 }, /Peak window 2's end hour must be a whole hour/],
  ["a window that starts where it ends", { endDay: 1, endHour: 17 }, /Peak window 2 must start and end at different times/],
];
for (const [what, change, message] of BAD_SCHEDULES) {
  test(`a peak schedule with ${what} is refused, even in a later window`, () => {
    const schedule = [FRIDAY_NIGHT, { startDay: 1, startHour: 17, endDay: 1, endHour: 23, ...change }] as PeakSchedule;
    const friday = at("2026-12-11T21:00:00-05:00");
    assert.throws(() => isPeak(friday, TZ, schedule), message);
    assert.throws(
      () => tableTimeCents({ startMs: friday, endMs: friday + HOUR, rate: RATE, tz: TZ, schedule }),
      message,
    );
    // Refused even when no block would read the schedule.
    assert.throws(() => tableTimeCents({ startMs: friday, endMs: friday, rate: RATE, tz: TZ, schedule }), message);
    assert.throws(
      () => tableTimeCents({ startMs: friday, endMs: friday + HOUR, rate: { hourlyCents: 1500 }, tz: TZ, schedule }),
      message,
    );
  });
}

test("a single bad window is named as the peak window", () => {
  assert.throws(
    () => isPeak(0, TZ, [{ startDay: 5, startHour: 20, endDay: 5, endHour: 20 }]),
    /^Error: The peak window must start and end at different times\.$/,
  );
});

test("a time zone the venue's clock can't read is refused in plain words", () => {
  const message = /^Error: The venue's time zone "Mars\/Olympus" isn't recognised\.$/;
  assert.throws(() => isPeak(0, "Mars/Olympus"), message);
  assert.throws(() => businessDayOf(0, "Mars/Olympus"), message);
  assert.throws(() => businessDayBounds("2026-12-10", "Mars/Olympus"), message);
  const friday = at("2026-12-11T21:00:00-05:00");
  assert.throws(() => tableTimeCents({ startMs: friday, endMs: friday + HOUR, rate: RATE, tz: "Mars/Olympus" }), message);
  assert.throws(() => tableTimeCents({ startMs: friday, endMs: friday, rate: RATE, tz: "Mars/Olympus" }), message);
});

test("table time bills whole-hour blocks from the start, a short last block by its share", () => {
  assert.equal(bill("2026-12-09T18:00:00-05:00", "2026-12-09T19:00:00-05:00"), 1500);
  assert.equal(bill("2026-12-09T18:00:00-05:00", "2026-12-09T19:30:00-05:00"), 2250);
  assert.equal(bill("2026-12-09T18:00:00-05:00", "2026-12-09T18:01:00-05:00"), 25);
});

test("an hour that begins before peak bills normal, the next one begins in peak and bills peak", () => {
  // Blocks start 19:30 (normal) and 20:30 (peak).
  assert.equal(bill("2026-12-11T19:30:00-05:00", "2026-12-11T21:30:00-05:00"), 1500 + 2000);
  // One block starting 19:59: 59 of its minutes are in peak, but it began before.
  assert.equal(bill("2026-12-11T19:59:00-05:00", "2026-12-11T20:59:00-05:00"), 1500);
});

test("a short last block that begins in peak bills its share of the peak price", () => {
  // Friday 21:00 to 22:20: an hour at 2000, then 20 minutes at 2000 / 3 = 666.67.
  assert.equal(bill("2026-12-11T21:00:00-05:00", "2026-12-11T22:20:00-05:00"), 2667);
});

test("an hour that begins in peak bills peak in full, even past the window's end", () => {
  // Blocks start 02:30 Sunday (peak, runs to 03:30) and 03:30 (normal, half an hour).
  assert.equal(bill("2026-12-13T02:30:00-05:00", "2026-12-13T04:00:00-05:00"), 2000 + 750);
});

test("a rate with no peak price bills the normal price all week", () => {
  for (const rate of [{ hourlyCents: 1500 }, { hourlyCents: 1500, peakHourlyCents: null }]) {
    assert.equal(bill("2026-12-11T20:00:00-05:00", "2026-12-11T22:00:00-05:00", rate), 3000);
  }
});

test("zero length bills nothing and a session that ends before it starts is refused", () => {
  assert.equal(bill("2026-12-11T20:00:00-05:00", "2026-12-11T20:00:00-05:00"), 0);
  assert.throws(() => bill("2026-12-11T20:00:00-05:00", "2026-12-11T19:59:59-05:00"), /ends before it starts/);
  const start = at("2026-12-11T20:00:00-05:00");
  assert.throws(
    () => tableTimeCents({ startMs: start, endMs: start - 1, rate: RATE, tz: TZ }),
    /^Error: This session ends before it starts\. Check the start and end times\.$/,
  );
});

test("table time rounds once, to the nearest cent, halves up", () => {
  // 3 cents an hour for 10 minutes is half a cent: rounds up.
  assert.equal(bill("2026-12-09T18:00:00-05:00", "2026-12-09T18:10:00-05:00", { hourlyCents: 3 }), 1);
  // 1499 an hour for 25 minutes is 624.58 cents.
  assert.equal(bill("2026-12-09T18:00:00-05:00", "2026-12-09T18:25:00-05:00", { hourlyCents: 1499 }), 625);
  // 1499 an hour for 1 minute is 24.98 cents.
  assert.equal(bill("2026-12-09T18:00:00-05:00", "2026-12-09T18:01:00-05:00", { hourlyCents: 1499 }), 25);
});

test("prices must be whole cents, zero or more", () => {
  assert.throws(() => bill("2026-12-09T18:00:00-05:00", "2026-12-09T19:00:00-05:00", { hourlyCents: 15.5 }), /whole number of cents/);
  assert.throws(
    () => bill("2026-12-09T18:00:00-05:00", "2026-12-09T19:00:00-05:00", { hourlyCents: 1500, peakHourlyCents: -1 }),
    /peak hourly price/,
  );
});

test("spring-forward night bills the real time played and reads peak on the new clock", () => {
  // Saturday 23:30 EST to Sunday 04:30 EDT is four real hours, not five.
  const start = "2026-03-07T23:30:00-05:00";
  const end = "2026-03-08T04:30:00-04:00";
  assert.equal(at(end) - at(start), 4 * HOUR);
  // Blocks start 23:30, 00:30, 01:30 (peak) and 03:30 EDT (after peak).
  assert.equal(bill(start, end), 3 * 2000 + 1500);
});

test("fall-back night bills the repeated hour and keeps it in peak", () => {
  // Sunday 00:30 EDT to 03:30 EST is four real hours, not three.
  const start = "2026-11-01T00:30:00-04:00";
  const end = "2026-11-01T03:30:00-05:00";
  assert.equal(at(end) - at(start), 4 * HOUR);
  // Blocks start 00:30 EDT, 01:30 EDT, 01:30 EST, 02:30 EST: all before 03:00.
  assert.equal(bill(start, end), 4 * 2000);
  // From the first 01:30 to the second is one hour.
  assert.equal(bill("2026-11-01T01:30:00-04:00", "2026-11-01T01:30:00-05:00"), 2000);
});

test("the business day turns over at 03:00 local", () => {
  assert.equal(BUSINESS_DAY_CUTOFF_HOUR, 3);
  assert.equal(businessDayOf(at("2026-12-10T02:59:59-05:00"), TZ), "2026-12-09");
  assert.equal(businessDayOf(at("2026-12-10T03:00:00-05:00"), TZ), "2026-12-10");
  assert.equal(businessDayOf(at("2026-12-10T23:59:00-05:00"), TZ), "2026-12-10");
  // The same instant belongs to another day at a venue in another zone.
  assert.equal(businessDayOf(at("2026-12-10T04:00:00-05:00"), "America/Vancouver"), "2026-12-09");
});

test("an ordinary business day is 24 hours from 03:00 to 03:00", () => {
  const { startMs, endMs } = businessDayBounds("2026-06-10", TZ);
  assert.equal(startMs, at("2026-06-10T03:00:00-04:00"));
  assert.equal(endMs, at("2026-06-11T03:00:00-04:00"));
  assert.equal(businessDayOf(startMs, TZ), "2026-06-10");
  assert.equal(businessDayOf(endMs - 1, TZ), "2026-06-10");
  assert.equal(businessDayOf(endMs, TZ), "2026-06-11");
});

test("the business day holding spring-forward is 23 hours", () => {
  const { startMs, endMs } = businessDayBounds("2026-03-07", TZ);
  assert.equal(startMs, at("2026-03-07T03:00:00-05:00"));
  assert.equal(endMs, at("2026-03-08T03:00:00-04:00"));
  assert.equal(endMs - startMs, 23 * HOUR);
  assert.equal(businessDayOf(at("2026-03-08T01:59:00-05:00"), TZ), "2026-03-07");
  assert.equal(businessDayOf(at("2026-03-08T03:00:00-04:00"), TZ), "2026-03-08");
  // A 02:00 cutoff does not exist that morning: the day starts when the clock jumps.
  assert.equal(businessDayBounds("2026-03-08", TZ, 2).startMs, at("2026-03-08T03:00:00-04:00"));
  assert.equal(businessDayBounds("2026-03-07", TZ, 2).endMs, at("2026-03-08T03:00:00-04:00"));
});

test("the business day holding fall-back is 25 hours, and both 01:30s belong to it", () => {
  const { startMs, endMs } = businessDayBounds("2026-10-31", TZ);
  assert.equal(startMs, at("2026-10-31T03:00:00-04:00"));
  assert.equal(endMs, at("2026-11-01T03:00:00-05:00"));
  assert.equal(endMs - startMs, 25 * HOUR);
  assert.equal(businessDayOf(at("2026-11-01T01:30:00-04:00"), TZ), "2026-10-31");
  assert.equal(businessDayOf(at("2026-11-01T01:30:00-05:00"), TZ), "2026-10-31");
  // A 01:00 cutoff happens twice that morning: the day starts at the first one.
  assert.equal(businessDayBounds("2026-11-01", TZ, 1).startMs, at("2026-11-01T01:00:00-04:00"));
});

test("a business day must be a real date and the cutoff a whole hour", () => {
  assert.throws(() => businessDayBounds("2026-02-30", TZ), /not a date/);
  assert.throws(() => businessDayBounds("Dec 10", TZ), /not a date/);
  assert.throws(() => businessDayOf(0, TZ, 24), /whole hour from 0 to 23/);
});

test("13% tax rounds odd cents to the nearest cent, halves up", () => {
  assert.equal(taxCents(0, 1300), 0);
  assert.equal(taxCents(3, 1300), 0); // 0.39
  assert.equal(taxCents(50, 1300), 7); // 6.5
  assert.equal(taxCents(1150, 1300), 150); // 149.5
  assert.equal(taxCents(1999, 1300), 260); // 259.87
  assert.equal(taxCents(1001, 1300), 130); // 130.13
  assert.throws(() => taxCents(-1, 1300), /whole number of cents/);
  assert.throws(() => taxCents(100, 13.5), /basis points/);
});

test("checkout taxes table time and items, not the tip", () => {
  const withTip = checkoutTotals({ tableCents: 2750, itemsCents: 1150, taxRateBp: 1300, tipCents: 500 });
  assert.deepEqual(withTip, { subtotalCents: 3900, taxCents: 507, tipCents: 500, totalCents: 4907 });
  const noTip = checkoutTotals({ tableCents: 2750, itemsCents: 1150, taxRateBp: 1300, tipCents: 0 });
  assert.equal(noTip.taxCents, withTip.taxCents);
});

test("checkout rounds tax once on the whole subtotal", () => {
  // Taxed apart, 50 and 50 would each round 6.5 up to 7, for 14.
  const t = checkoutTotals({ tableCents: 50, itemsCents: 50, taxRateBp: 1300, tipCents: 0 });
  assert.equal(t.taxCents, 13);
});

test("a tab with no table time is items plus their tax", () => {
  const t = checkoutTotals({ tableCents: 0, itemsCents: 1150, taxRateBp: 1300, tipCents: 200 });
  assert.deepEqual(t, { subtotalCents: 1150, taxCents: 150, tipCents: 200, totalCents: 1500 });
  assert.throws(() => checkoutTotals({ tableCents: 0, itemsCents: 1150, taxRateBp: 1300, tipCents: -1 }), /tip/);
});

test("the venue rules import nothing: no UI, storage or network", () => {
  const source = readFileSync(new URL("../src/venue.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /^\s*import\s/m);
  assert.doesNotMatch(source, /\b(fetch|localStorage|indexedDB|require)\s*\(/);
});
