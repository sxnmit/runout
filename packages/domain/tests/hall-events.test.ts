// A hall's one upcoming list (@runout/domain/venue-finder hallEvents): the Runout events put
// at the hall appear by themselves, posted events stay for what Runout doesn't run, a post of
// a Runout event at the hall folds into that event's row, days are read in the hall's own
// time zone, and the order is start order.

import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_TIMEZONE,
  eventSpan,
  hallEvents,
  hallZone,
  isCalendarDay,
  localDay,
  MAX_UPCOMING_EVENTS,
  nextDay,
  RUNOUT_ROW_PREFIX,
  runoutFromDay,
  runoutPlace,
  zonedInstant,
  type RunoutAtHall,
  type VenueEventDoc,
} from "../src/venue-finder.ts";

const TO = "America/Toronto";
// Friday 2026-12-18 20:00 in Toronto.
const NOW = Date.parse("2026-12-19T01:00:00Z");

const lives = (eventId: string, over: Partial<RunoutAtHall> = {}): RunoutAtHall => ({
  eventId,
  name: "Friday 9-Ball",
  date: "2026-12-20",
  startTime: null,
  status: "setup",
  cancelled: false,
  ...over,
});
const post = (id: string, over: Partial<VenueEventDoc> = {}): VenueEventDoc & { id: string } => ({
  id,
  title: "League night",
  startsAt: "2026-12-19T23:00:00.000Z",
  endsAt: null,
  eventId: null,
  note: "",
  ...over,
});

test("days and times in a hall's own zone: local day, calendar days, wall-clock instants across a clock change", () => {
  // 01:00 UTC on the 19th is still the 18th in Toronto and in Regina (UTC-6 all year), the 19th in Tokyo.
  assert.equal(localDay(NOW, TO), "2026-12-18");
  assert.equal(localDay(NOW, "America/Regina"), "2026-12-18");
  assert.equal(localDay(NOW, "Asia/Tokyo"), "2026-12-19");
  assert.equal(isCalendarDay("2026-12-20"), true);
  for (const bad of ["2026-02-30", "2026-13-01", "Dec 20", "2026-12-2", "", null, 20261220]) assert.equal(isCalendarDay(bad), false, String(bad));
  assert.equal(nextDay("2026-12-31"), "2027-01-01");
  assert.equal(nextDay("2028-02-28"), "2028-02-29");
  assert.equal(new Date(zonedInstant("2026-12-20", "19:00", TO)).toISOString(), "2026-12-21T00:00:00.000Z");
  assert.equal(new Date(zonedInstant("2026-12-20", "00:00", "America/Regina")).toISOString(), "2026-12-20T06:00:00.000Z");
  // Summer time in Toronto (UTC-4), and the morning the clocks go forward.
  assert.equal(new Date(zonedInstant("2027-07-01", "19:00", TO)).toISOString(), "2027-07-01T23:00:00.000Z");
  assert.equal(new Date(zonedInstant("2027-03-14", "12:00", TO)).toISOString(), "2027-03-14T16:00:00.000Z");
  // The store's lower bound is early enough for the zones furthest ahead and behind.
  assert.equal(runoutFromDay(NOW), "2026-12-17");
  assert.ok(runoutFromDay(NOW) <= localDay(NOW, "Pacific/Kiritimati") && runoutFromDay(NOW) <= localDay(NOW, "Etc/GMT+12"));
});

test("runoutPlace: listed through its own day at the hall; called off, finished, past or undated never listed", () => {
  // A lives event has a day, no time: the row shows the day, starting at the hall's midnight.
  assert.deepEqual(runoutPlace(lives("a"), TO, NOW), { startsAt: "2026-12-20T05:00:00.000Z", day: "2026-12-20" });
  // A team event's start time makes it an exact instant.
  assert.deepEqual(runoutPlace(lives("a", { startTime: "19:30" }), TO, NOW), { startsAt: "2026-12-21T00:30:00.000Z", day: null });
  // A start time that isn't a time is ignored, not guessed at.
  assert.deepEqual(runoutPlace(lives("a", { startTime: "7pm" }), TO, NOW), { startsAt: "2026-12-20T05:00:00.000Z", day: "2026-12-20" });
  // Today at the hall (the 18th in Toronto) is still listed, even running; yesterday isn't.
  assert.notEqual(runoutPlace(lives("a", { date: "2026-12-18", status: "running" }), TO, NOW), "over");
  assert.equal(runoutPlace(lives("a", { date: "2026-12-17" }), TO, NOW), "over");
  // The same moment is already the 19th in Tokyo: an event dated the 18th there is over.
  assert.equal(runoutPlace(lives("a", { date: "2026-12-18" }), "Asia/Tokyo", NOW), "over");
  assert.equal(runoutPlace(lives("a", { cancelled: true }), TO, NOW), "over");
  assert.equal(runoutPlace(lives("a", { status: "done" }), TO, NOW), "over");
  for (const date of [null, "", "Saturday", "2026-02-30"]) assert.equal(runoutPlace(lives("a", { date }), TO, NOW), "undated", String(date));
  // Called off beats no date: it is neither listed nor counted as waiting for a date.
  assert.equal(runoutPlace(lives("a", { date: null, cancelled: true }), TO, NOW), "over");
});

test("hallEvents: one list in start order, Runout rows by themselves, posts kept for what Runout doesn't run", () => {
  const { events, undated } = hallEvents(
    [post("p-sun", { title: "Jackpot", startsAt: "2026-12-20T20:00:00.000Z" }), post("p-sat")],
    [lives("evtsun01"), lives("evtmon01", { name: "Monday Scotch", date: "2026-12-21", startTime: "19:00" }), lives("nodate01", { date: "" }), lives("gone0001", { status: "done" })],
    TO,
    NOW,
  );
  assert.equal(undated, 1);
  assert.deepEqual(
    events.map((e) => [e.kind, e.id, e.title, e.startsAt, e.day]),
    [
      ["posted", "p-sat", "League night", "2026-12-19T23:00:00.000Z", null],
      ["runout", `${RUNOUT_ROW_PREFIX}evtsun01`, "Friday 9-Ball", "2026-12-20T05:00:00.000Z", "2026-12-20"],
      ["posted", "p-sun", "Jackpot", "2026-12-20T20:00:00.000Z", null],
      ["runout", `${RUNOUT_ROW_PREFIX}evtmon01`, "Monday Scotch", "2026-12-22T00:00:00.000Z", null],
    ],
  );
  const sun = events.find((e) => e.eventId === "evtsun01")!;
  assert.deepEqual([sun.endsAt, sun.note, sun.postedIds], [null, "", []]);
  assert.deepEqual(events.find((e) => e.id === "p-sat")!.postedIds, ["p-sat"]);
  // A Runout row's id can never be a posted event's (uuids), so it can't be removed by it.
  assert.ok(events.filter((e) => e.kind === "runout").every((e) => e.id.startsWith(RUNOUT_ROW_PREFIX)));
});

test("hallEvents: a post of a Runout event at the hall folds into its row (name and day from Runout, note from the post); nothing shows twice", () => {
  const { events } = hallEvents(
    [
      post("p-late", { title: "9-ball (typed by staff)", startsAt: "2026-12-21T00:00:00.000Z", eventId: "evtsun01", note: "" }),
      post("p-early", { title: "Old title", startsAt: "2026-12-20T23:00:00.000Z", eventId: "evtsun01", note: "Cash only, $20" }),
      // A post linking a Runout event that isn't at this hall stays a post.
      post("p-else", { title: "Their open", startsAt: "2026-12-22T00:00:00.000Z", eventId: "elsewhr1" }),
    ],
    [lives("evtsun01"), lives("evtsun01", { name: "Duplicate read" })],
    TO,
    NOW,
  );
  assert.equal(events.length, 2);
  const row = events[0];
  assert.deepEqual([row.kind, row.title, row.day, row.note], ["runout", "Friday 9-Ball", "2026-12-20", "Cash only, $20"]);
  assert.deepEqual(row.postedIds, ["p-early", "p-late"]);
  assert.deepEqual([events[1].kind, events[1].id, events[1].eventId], ["posted", "p-else", "elsewhr1"]);
  // A post of a Runout event that is at the hall but no longer listed (finished) stays the hall's post.
  const done = hallEvents([post("p-x", { eventId: "evtsun01" })], [lives("evtsun01", { status: "done" })], TO, NOW).events;
  assert.deepEqual(done.map((e) => [e.kind, e.id]), [["posted", "p-x"]]);
});

test("hallEvents: a blank name reads Runout event; at most 50 Runout rows, the soonest; an empty hall is an empty list", () => {
  assert.equal(hallEvents([], [lives("blank001", { name: "   " })], TO, NOW).events[0].title, "Runout event");
  const many = Array.from({ length: MAX_UPCOMING_EVENTS + 5 }, (_, i) => lives(`many${String(i).padStart(4, "0")}`, { date: nextDays("2026-12-19", i) }));
  const { events } = hallEvents([], many.reverse(), TO, NOW);
  assert.equal(events.length, MAX_UPCOMING_EVENTS);
  assert.equal(events[0].day, "2026-12-19");
  assert.equal(events.at(-1)!.day, nextDays("2026-12-19", MAX_UPCOMING_EVENTS - 1));
  assert.deepEqual(hallEvents([], [], TO, NOW), { events: [], undated: 0 });
});

test("eventSpan: a post without an end runs 6 hours, a day-only Runout row to the end of its day at the hall", () => {
  const p = eventSpan({ startsAt: "2026-12-19T23:00:00.000Z", endsAt: null }, TO);
  assert.equal(p.end - p.start, 6 * 60 * 60 * 1000);
  const ended = eventSpan({ startsAt: "2026-12-19T23:00:00.000Z", endsAt: "2026-12-20T03:00:00.000Z" }, TO);
  assert.equal(new Date(ended.end).toISOString(), "2026-12-20T03:00:00.000Z");
  const day = eventSpan({ startsAt: "2026-12-20T05:00:00.000Z", endsAt: null, day: "2026-12-20" }, TO);
  assert.equal(new Date(day.end + 1).toISOString(), "2026-12-21T05:00:00.000Z");
});

function nextDays(day: string, n: number): string {
  let d = day;
  for (let i = 0; i < n; i++) d = nextDay(d);
  return d;
}

test("a lives night still running past the hall's midnight stays listed, marked live, and counts until now", () => {
  // Saturday 01:30 in Toronto: the 18th's lives night is still going.
  const late = Date.parse("2026-12-19T06:30:00Z");
  assert.equal(localDay(late, TO), "2026-12-19");
  const running = runoutPlace(lives("a", { date: "2026-12-18", status: "running" }), TO, late);
  assert.deepEqual(running, { startsAt: "2026-12-18T05:00:00.000Z", day: "2026-12-18", live: true });
  // Not running (set up, never started): over at the hall's midnight, as before.
  assert.equal(runoutPlace(lives("a", { date: "2026-12-18" }), TO, late), "over");
  // Called off or finished still wins over running.
  assert.equal(runoutPlace(lives("a", { date: "2026-12-18", status: "running", cancelled: true }), TO, late), "over");
  const { events } = hallEvents([], [lives("livenite", { date: "2026-12-18", status: "running" }), lives("setupold", { date: "2026-12-18" })], TO, late);
  assert.deepEqual(events.map((e) => [e.eventId, e.live]), [["livenite", true]]);
  // Only a running row carries live.
  assert.equal("live" in hallEvents([], [lives("sun")], TO, late).events[0], false);
  // Its span reaches now (so the upcoming page and the phone's Home keep it), and only with now given.
  const row = events[0];
  assert.ok(eventSpan(row, TO, late).end >= late);
  assert.ok(eventSpan(row, TO).end < late);
  assert.ok(eventSpan({ ...row, live: undefined }, TO, late).end < late);
});

test("a hall's stored zone that isn't one reads as the default, never a RangeError", () => {
  for (const bad of ["Mars/Olympus_Mons", "not a zone", ""]) {
    assert.equal(hallZone(bad), DEFAULT_TIMEZONE, bad);
    assert.equal(localDay(NOW, bad), localDay(NOW, DEFAULT_TIMEZONE));
    assert.equal(zonedInstant("2026-12-20", "19:00", bad), zonedInstant("2026-12-20", "19:00", DEFAULT_TIMEZONE));
    assert.deepEqual(runoutPlace(lives("a"), bad, NOW), runoutPlace(lives("a"), DEFAULT_TIMEZONE, NOW));
    const list = hallEvents([post("p-sat")], [lives("evtsun01"), lives("evtmon01", { date: "2026-12-21", startTime: "19:00" })], bad, NOW);
    assert.deepEqual(list, hallEvents([post("p-sat")], [lives("evtsun01"), lives("evtmon01", { date: "2026-12-21", startTime: "19:00" })], DEFAULT_TIMEZONE, NOW));
    assert.deepEqual(eventSpan(list.events[1], bad), eventSpan(list.events[1], DEFAULT_TIMEZONE));
  }
  // A real zone is kept as it is.
  assert.equal(hallZone("Asia/Tokyo"), "Asia/Tokyo");
});

test("hallEvents: a hall's old post of a Runout event at the hall that was called off is hidden with it", () => {
  const { events, undated } = hallEvents(
    [post("p-off", { title: "Sunday nine ball", eventId: "evtoff01", note: "Cash only" }), post("p-keep"), post("p-else", { eventId: "elsewhr1" })],
    [lives("evtoff01", { cancelled: true }), lives("nodate01", { date: null, cancelled: true }), lives("evtsun01")],
    TO,
    NOW,
  );
  assert.deepEqual(events.map((e) => [e.kind, e.id]), [
    ["posted", "p-else"],
    ["posted", "p-keep"],
    ["runout", `${RUNOUT_ROW_PREFIX}evtsun01`],
  ]);
  // A called-off event with no date isn't counted as waiting for one.
  assert.equal(undated, 0);
  // A duplicate read of the same event, one called off: called off wins, nothing listed.
  assert.deepEqual(hallEvents([post("p-dup", { eventId: "dup00001" })], [lives("dup00001"), lives("dup00001", { cancelled: true })], TO, NOW).events, []);
});
