// Design review 1 fixes (preview/v1-look-r1a): every event time on the phone is the hall's own
// clock, written the city's way ("7:30 PM"), never the phone's zone or UTC; Home's Near you
// carries the hall's zone and the nearest halls from the same finder answer.
import assert from "node:assert/strict";
import test from "node:test";
import type { FinderResult, VenueDetailReply, VenueEvent } from "@runout/api/venue-finder-contract";
import { createApi } from "../lib/api.ts";
import { loadNearYou } from "../components/home/load.ts";
import { DEFAULT_CITY, hallStartLabel, nearHalls, nearYou, timeParts } from "../components/home/model.ts";
import { eventDay, eventTime, eventWhen, hoursText } from "../components/finder/format.ts";
import { TABS } from "../components/live/model.ts";

// 00:30 UTC on Dec 27 is 7:30 PM on Saturday Dec 26 in Toronto.
const AT = "2026-12-27T00:30:00.000Z";
const TORONTO = "America/Toronto";

test("event rows show the hall's clock as 7:30 PM, whatever zone the phone is in", () => {
  const before = process.env.TZ;
  for (const zone of ["UTC", "Europe/London", "America/Vancouver"]) {
    process.env.TZ = zone;
    assert.equal(eventTime(AT, TORONTO), "7:30 PM", zone);
    assert.equal(eventDay(AT, TORONTO), "Sat, Dec 26", zone);
    assert.equal(eventWhen(AT, TORONTO), "Sat, Dec 26, 7:30 PM", zone);
  }
  process.env.TZ = before;
  assert.doesNotMatch(eventWhen(AT, TORONTO), /[ap]\.m\./);
  assert.equal(hoursText({ open: "18:00", close: "02:00" }, TORONTO), "6:00 PM to 2:00 AM");
  assert.equal(hoursText(null, TORONTO), "Closed");
});

test("Home's time column reads the hall's clock and day", () => {
  const now = new Date("2026-12-26T17:00:00.000Z"); // noon Saturday in Toronto
  assert.deepEqual(timeParts(AT, now, undefined, TORONTO), { time: "7:30 PM", day: "Today" });
  assert.deepEqual(timeParts("2026-12-28T00:30:00.000Z", now, undefined, TORONTO), { time: "7:30 PM", day: "Tomorrow" });
  assert.deepEqual(timeParts("2026-12-30T00:00:00.000Z", now, undefined, TORONTO), { time: "7:00 PM", day: "Tue" });
  assert.deepEqual(timeParts("2027-01-10T00:00:00.000Z", now, undefined, TORONTO), { time: "7:00 PM", day: "Jan 9" });
  // A phone on UTC would call the 7:30 PM start "12:30 AM tomorrow": the hall's clock wins.
  assert.equal(hallStartLabel(AT, now, TORONTO), "Tonight, 7:30 PM");
  assert.equal(hallStartLabel("2026-12-28T00:30:00.000Z", now, TORONTO), "Tomorrow, 7:30 PM");
  assert.equal(hallStartLabel("2026-12-26T18:00:00.000Z", now, TORONTO), "Today, 1:00 PM");
  assert.equal(hallStartLabel("not a time", now, TORONTO), null);
});

const venue = (id: string, over: Partial<FinderResult> = {}): FinderResult =>
  ({ id, name: `Hall ${id}`, city: "Toronto", timezone: TORONTO, distanceKm: 2.4, upcomingEvents: 1, openNow: true, ...over }) as FinderResult;
const vEvent = (id: string, startsAt: string): VenueEvent => ({ id, title: `Event ${id}`, startsAt, endsAt: null, eventId: null, note: "" });

test("Near you items carry the hall's time zone", () => {
  const a = venue("a");
  const details = new Map([["a", { ok: true as const, status: 200, data: { venue: a, events: [vEvent("e", AT)], openNow: true, canEdit: false } as VenueDetailReply }]]);
  const items = nearYou([a], details, new Date("2026-12-26T17:00:00.000Z"));
  assert.equal(items[0].timezone, TORONTO);
});

test("Home looks at Toronto when nothing is saved, and lists the nearest halls from the same answer", async () => {
  assert.equal(DEFAULT_CITY, "Toronto");
  assert.deepEqual(
    nearHalls([venue("a"), venue("b"), venue("c")]).map((h) => h.id),
    ["a", "b"],
  );
  const seen: string[] = [];
  const api = createApi({
    baseUrl: "https://runout.test",
    fetch: (async (url: string) => {
      seen.push(String(url));
      const body = String(url).includes("/finder")
        ? { data: { mode: "city", city: "Toronto", results: [venue("a", { upcomingEvents: 0 }), venue("b", { upcomingEvents: 0 })] } }
        : { data: null };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch,
  });
  const got = await loadNearYou(api, { kind: "city", city: DEFAULT_CITY }, new Date("2026-12-26T17:00:00.000Z"));
  assert.equal(got.ok, true);
  assert.deepEqual(got.ok && got.data.halls?.map((h) => h.id), ["a", "b"]);
  assert.equal(seen.length, 1, "the halls come from the finder answer, with no extra request");
});

test("the live event's tabs start with Tables", () => {
  assert.deepEqual(
    TABS.map((t) => t.id),
    ["tables", "standings", "draw", "payouts"],
  );
});
