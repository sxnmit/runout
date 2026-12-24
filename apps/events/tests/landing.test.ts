// The web home page's landing (design review 1, Dec 24): a live event first, tonight's events on
// the hall's own clock, halls open now first, and nothing on the page in "a.m." or UTC.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { UpcomingEvent } from "@runout/api/upcoming-contract";
import type { FinderResult } from "@runout/api/venue-finder-contract";
import { entryText, eventHref, eventTime, fetchUpcoming, hallsToShow, isLive, spotsText, splitEvents, upcomingPath } from "../lib/landing.ts";

const HALL = { id: "h1", name: "Break Room", addressLine: "200 Queen St W", city: "Toronto", region: "ON", timezone: "America/Toronto", distanceKm: null };
// 6:00 PM Toronto on Dec 24 (23:00 UTC).
const NOW = Date.parse("2026-12-24T23:00:00Z");

function ev(id: string, startsAt: string, runout: Partial<NonNullable<UpcomingEvent["runout"]>> | null = null, eventId: string | null = runout ? `ev${id}` : null): UpcomingEvent {
  return {
    id,
    title: `Event ${id}`,
    startsAt,
    endsAt: null,
    note: "",
    eventId,
    hall: HALL,
    runout: runout
      ? { open: true, cap: 16, name: `Event ${id}`, date: "2026-12-24", entryFee: 20, started: false, waitlisted: 0, confirmed: 4, spotsLeft: 12, ...runout }
      : null,
  };
}

test("tonight is the hall's tonight: 7:30 PM Toronto counts, though it is Dec 25 in UTC", () => {
  const live = ev("a", "2026-12-24T22:00:00Z", { started: true });
  const tonight = ev("b", "2026-12-25T00:30:00Z", {});
  const later = ev("c", "2026-12-27T00:30:00Z", {});
  const split = splitEvents([live, tonight, later], NOW);
  assert.deepEqual(split.live.map((e) => e.id), ["a"]);
  assert.deepEqual(split.tonight.map((e) => e.id), ["b"]);
  assert.deepEqual(split.later.map((e) => e.id), ["c"]);
  assert.equal(eventTime(tonight), "7:30 PM");
});

test("an event is live once it has started and hasn't ended; its row opens the live view", () => {
  const running = ev("a", "2026-12-24T22:00:00Z", { started: true });
  assert.equal(isLive(running, NOW), true);
  assert.equal(eventHref(running, NOW), "/live/eva");
  assert.equal(isLive({ ...running, endsAt: "2026-12-24T22:30:00Z" }, NOW), false);
  const signups = ev("b", "2026-12-25T00:30:00Z", {});
  assert.equal(isLive(signups, NOW), false);
  assert.equal(eventHref(signups, NOW), "/join/evb");
  // A hall's night with no Runout event opens the hall page.
  assert.equal(eventHref(ev("c", "2026-12-25T00:30:00Z"), NOW), "/venues/h1");
});

test("sign-up state and entry in a few words", () => {
  const base = ev("a", "2026-12-25T00:30:00Z", {}).runout!;
  assert.equal(spotsText(base), "12 spots left");
  assert.equal(spotsText({ ...base, spotsLeft: 1 }), "1 spot left");
  assert.equal(spotsText({ ...base, spotsLeft: 0 }), "Full");
  assert.equal(spotsText({ ...base, spotsLeft: 0, waitlisted: 3 }), "Full · waiting list");
  assert.equal(spotsText({ ...base, cap: null, spotsLeft: null }), "4 signed up");
  assert.equal(spotsText({ ...base, started: true, confirmed: 9 }), "9 players");
  assert.equal(spotsText(null), null);
  assert.equal(entryText(base), "$20 entry");
  assert.equal(entryText({ ...base, entryFee: 0 }), "Free");
});

test("halls open now come first, then those with events, at most three", () => {
  const hall = (id: string, openNow: boolean, upcomingEvents: number) => ({ id, openNow, upcomingEvents }) as unknown as FinderResult;
  const shown = hallsToShow([hall("a", false, 0), hall("b", true, 0), hall("c", false, 2), hall("d", true, 1)]);
  assert.deepEqual(shown.map((h) => h.id), ["d", "b", "c"]);
});

test("the upcoming read asks for the city with an hour-rounded end, and a failure never throws", async () => {
  const path = upcomingPath("Toronto", 14, NOW);
  assert.match(path, /^\/api\/v1\/events\/upcoming\?city=Toronto&to=2027-01-07T23%3A00%3A00\.000Z$/);
  const ok = await fetchUpcoming("Toronto", NOW, { fetch: (async () => new Response(JSON.stringify({ data: { events: [] } }), { status: 200 })) as typeof fetch });
  assert.equal(ok.status, "ready");
  const down = await fetchUpcoming("Toronto", NOW, { fetch: (async () => { throw new Error("offline"); }) as typeof fetch });
  assert.equal(down.status, "failed");
  const legacy = await fetchUpcoming("Toronto", NOW, { fetch: (async () => new Response(JSON.stringify({ error: { code: "use-legacy" } }), { status: 503 })) as typeof fetch });
  assert.equal(legacy.status, "failed");
});

test("the home page keeps its new event form (every e2e flow starts there) under a landing", () => {
  const page = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.match(page, /<LandingHero /);
  assert.match(page, /<WhatsOn \/>/);
  assert.match(page, /Create and add players/);
  assert.match(page, /New event\s*<\/h2>/);
});

test("no web screen formats a clock time with the device's locale: event times go through @runout/domain/hall-time", () => {
  for (const f of ["../components/landing.tsx", "../lib/landing.ts", "../lib/venue-form.ts"]) {
    const src = readFileSync(new URL(f, import.meta.url), "utf8");
    assert.doesNotMatch(src, /toLocaleTimeString|toLocaleString\(/, f);
  }
});
