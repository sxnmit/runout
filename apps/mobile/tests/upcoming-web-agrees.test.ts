// The phone's Events tab and the web's /events page (audit gap 4) show the same list: they ask
// the route for the same address and say the same words for the same values. The web keeps
// its own copy (apps/events/lib/upcoming-view.ts, @runout/api/upcoming-client) because the
// phone app and the web app can't import each other's screens; this test keeps them in step.

import assert from "node:assert/strict";
import test from "node:test";
import type { UpcomingEvent } from "@runout/api/upcoming-contract";
import * as webClient from "@runout/api/upcoming-client";
import * as web from "../../events/lib/upcoming-view.ts";
import { RADIUS_CHOICES, upcomingPath, WINDOWS, type Search } from "../components/finder/data.ts";
import { byDay, feeText, noEventsHint, roundCoordinate, spotsText } from "../components/finder/format.ts";

const NOW = Date.parse("2026-12-19T01:00:00Z");
const HOUR = 60 * 60 * 1000;

test("both ask the route for the same address, with the same choices", () => {
  const searches: Search[] = [
    { kind: "city", city: " Toronto " },
    { kind: "near", latitude: 43.653226, longitude: -79.383184, radiusKm: 10 },
    { kind: "near", latitude: -33.86882, longitude: 151.20929, radiusKm: 100 },
  ];
  for (const s of searches) {
    for (const days of [7, 30, 60]) {
      for (const now of [NOW, NOW + 1234, NOW + 59 * 60 * 1000]) {
        assert.equal(`/events/upcoming?${webClient.upcomingQuery(s, days, now)}`, upcomingPath(s, days, now), `${JSON.stringify(s)} ${days} ${now}`);
      }
    }
  }
  assert.deepEqual(webClient.UPCOMING_WINDOWS.map((w) => [w.days, w.label]), WINDOWS.map((w) => [w.days, w.label]));
  assert.deepEqual([...webClient.UPCOMING_RADIUS_KM], [...RADIUS_CHOICES]);
  for (const x of [43.651234, -79.385, 0.005, -0.004]) assert.equal(webClient.roundCoordinate(x), roundCoordinate(x));
});

test("both say the same about fees, spots and an empty list", () => {
  for (const fee of [0, 25, 12.5, -1, Number.NaN]) assert.equal(web.feeText(fee), feeText(fee), String(fee));
  const spots = [
    { open: true, started: false, cap: 16, confirmed: 3, waitlisted: 0 },
    { open: true, started: false, cap: 16, confirmed: 15, waitlisted: 0 },
    { open: true, started: false, cap: 2, confirmed: 2, waitlisted: 2 },
    { open: true, started: false, cap: 2, confirmed: 2, waitlisted: 0 },
    { open: true, started: false, cap: null, confirmed: 9, waitlisted: 0 },
    { open: false, started: false, cap: 16, confirmed: 3, waitlisted: 0 },
    { open: true, started: true, cap: 16, confirmed: 3, waitlisted: 0 },
  ];
  for (const s of spots) assert.deepEqual(web.spotsText(s), spotsText(s), JSON.stringify(s));
  for (const kind of ["city", "near", null] as const) assert.equal(web.noEventsHint(kind), noEventsHint(kind));
});

test("for halls in the reader's own zone, both put the same events under the same day headings", () => {
  const hall = { id: "h", name: "Shy Lounge", addressLine: "1 King St W", city: "Toronto", region: "ON", timezone: "America/Toronto", distanceKm: null };
  const at = (ms: number, id: string): UpcomingEvent => ({ id, title: id, startsAt: new Date(ms).toISOString(), endsAt: null, note: "", eventId: null, hall, runout: null, kind: "posted", day: null });
  const events = [at(NOW - 3 * HOUR, "running"), at(NOW + 2 * HOUR, "tonight"), at(NOW + 23 * HOUR, "tomorrow"), at(NOW + 80 * HOUR, "later")];
  const phone = byDay(events, NOW, "America/Toronto").map((d) => [d.title, d.data.map((e) => e.id)]);
  const site = web.byDay(events, NOW).map((d) => [d.title, d.events.map((e) => e.id)]);
  assert.deepEqual(site, phone);
});
