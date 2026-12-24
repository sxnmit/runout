// The Events tab's and hall finder's pure parts: the calls they make through lib/api.ts, the
// words on each row and on the hall page (checked against the web venue page's own helpers,
// so the two pages say the same thing for the same hall), the location seam and the
// remembered city.
import assert from "node:assert/strict";
import test from "node:test";
import type { UpcomingEvent } from "@runout/api/upcoming-contract";
import { createApi } from "../lib/api.ts";
import type { KeyStore } from "../lib/session-store.ts";
import * as web from "../../events/lib/venue-form.ts";
import { fetchHall, fetchHalls, fetchSpots, fetchUpcoming, finderPath, problemOf, spotsCache, upcomingPath } from "../components/finder/data.ts";
import {
  byDay,
  listContentStyle,
  noEventsHint,
  dayHeading,
  eventDay,
  eventTime,
  eventWhen,
  feeText,
  hoursText,
  rowTarget,
  roundCoordinate,
  safeWebsite,
  spotsText,
  tablesText,
  telHref,
  venueErrorView,
  weekdayIndexIn,
} from "../components/finder/format.ts";
import { LAST_CITY_KEY, lastCity, rememberCity } from "../components/finder/last-city.ts";
import { LOCATION_BLOCKED, LOCATION_REFUSED, LOCATION_SLOW, nearMeProblem, NO_LOCATION } from "../components/finder/location.ts";

const BASE = "https://runout-dev.vercel.app";
// Friday 2026-12-18 20:00 in Toronto.
const NOW = Date.parse("2026-12-19T01:00:00Z");

type Seen = { url: string; init: RequestInit };
function fakeFetch(answer: (seen: Seen) => Response) {
  const seen: Seen[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const s = { url: String(url), init };
    seen.push(s);
    return answer(s);
  }) as unknown as typeof globalThis.fetch;
  return { fetch, seen };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const headersOf = (s: Seen) => s.init.headers as Record<string, string>;

const event = (over: Partial<UpcomingEvent> = {}): UpcomingEvent => ({
  id: "e1",
  title: "Friday 9-ball",
  startsAt: "2026-12-19T00:00:00.000Z",
  endsAt: null,
  note: "",
  eventId: null,
  hall: { id: "h1", name: "Shy Lounge", addressLine: "1 King St W", city: "Toronto", region: "ON", timezone: "America/Toronto", distanceKm: null },
  runout: null,
  ...over,
});

test("the upcoming call: a city or a rounded location, a window to the hour, no game, no sign-in token", async () => {
  const city = upcomingPath({ kind: "city", city: "  Toronto " }, 30, NOW);
  assert.equal(city, `/events/upcoming?city=Toronto&to=${encodeURIComponent("2027-01-18T01:00:00.000Z")}`);
  // Rounded up to the hour, so the address stays the same for an hour (one edge cache entry).
  assert.equal(upcomingPath({ kind: "city", city: "Toronto" }, 30, NOW + 59 * 60 * 1000), upcomingPath({ kind: "city", city: "Toronto" }, 30, NOW + 1));
  const near = new URLSearchParams(upcomingPath({ kind: "near", latitude: 43.648712, longitude: -79.377434, radiusKm: 10 }, 7, NOW).split("?")[1]);
  assert.equal(near.get("latitude"), "43.65");
  assert.equal(near.get("longitude"), "-79.38");
  assert.equal(near.get("radiusKm"), "10");
  assert.equal(near.get("city"), null);
  assert.equal(near.get("game"), null);
  assert.equal(finderPath({ kind: "near", latitude: 43.6487, longitude: -79.3774, radiusKm: 25 }), "/finder?latitude=43.65&longitude=-79.38&radiusKm=25");
  assert.equal(roundCoordinate(-0.004), -0);

  const { fetch, seen } = fakeFetch(() => json(200, { data: { mode: "city", city: "Toronto", events: [] } }));
  const api = createApi({ baseUrl: BASE, fetch, getToken: async () => "a-token" });
  const r = await fetchUpcoming(api, { kind: "city", city: "Toronto" }, 30, NOW);
  assert.equal(r.ok, true);
  assert.ok(seen[0].url.startsWith(`${BASE}/api/v1/events/upcoming?city=Toronto&to=`));
  assert.equal(headersOf(seen[0]).authorization, undefined);
  await fetchHalls(api, { kind: "city", city: "Hamilton" });
  assert.equal(seen[1].url, `${BASE}/api/v1/finder?city=Hamilton`);
  assert.equal(headersOf(seen[1]).authorization, undefined);
  // The hall page sends the token when signed in, so an owner sees a hidden hall; ids are encoded.
  await fetchHall(api, "a/b");
  assert.equal(seen[2].url, `${BASE}/api/v1/venue-profiles/a%2Fb`);
  assert.equal(headersOf(seen[2]).authorization, "Bearer a-token");
});

test("spots for a row on screen come from /signup, and a failed or empty read keeps the list's", async () => {
  const { fetch, seen } = fakeFetch((s) =>
    s.url.includes("full") ? json(200, { data: null }) : s.url.includes("down") ? json(503, { error: { code: "unavailable", message: "Down", fields: [] } }) : json(200, { data: { open: true, cap: 16, name: "F", date: "2026-12-20", entryFee: 25, started: false, confirmed: ["A", "B", "C"], waitlisted: 1 } }),
  );
  const api = createApi({ baseUrl: BASE, fetch, getToken: async () => "a-token" });
  assert.deepEqual(await fetchSpots(api, "fri9ball01"), { open: true, started: false, cap: 16, confirmed: 3, waitlisted: 1 });
  assert.equal(seen[0].url, `${BASE}/api/v1/events/fri9ball01/signup`);
  assert.equal(headersOf(seen[0]).authorization, undefined);
  assert.equal(await fetchSpots(api, "full000001"), null);
  assert.equal(await fetchSpots(api, "down000001"), null);

  const cache = spotsCache(30_000);
  assert.deepEqual(cache.wanted(["a", "b", "a"], 0), ["a", "b"]);
  assert.deepEqual(cache.wanted(["a", "c"], 10_000), ["c"]);
  assert.deepEqual(cache.wanted(["a", "b", "c"], 30_000), ["a", "b"]);
  cache.forget();
  assert.deepEqual(cache.wanted(["c"], 30_001), ["c"]);
});

test("problems in plain words: a switched-off server, else the server's own", () => {
  const off = { ok: false as const, code: "use-legacy" as const, message: "x", field: null, status: 404 };
  assert.equal(problemOf(off, "events"), "Upcoming events aren't switched on here yet.");
  assert.equal(problemOf(off, "halls"), "The hall finder isn't switched on here yet.");
  assert.equal(problemOf({ ...off, code: "invalid", message: "Type a city, or share your location to find venues near you." }, "halls"), "Type a city, or share your location to find venues near you.");
});

test("a row: entry fee, spots left, and where a tap goes", () => {
  assert.equal(feeText(25), "$25 entry");
  assert.equal(feeText(0), "Free entry");
  assert.equal(feeText(12.5), "$12.50 entry");
  const base = { open: true, started: false, cap: 16, confirmed: 3, waitlisted: 0 };
  assert.deepEqual(spotsText(base), { text: "13 spots left", tone: "ok" });
  assert.deepEqual(spotsText({ ...base, confirmed: 15 }), { text: "1 spot left", tone: "caution" });
  assert.deepEqual(spotsText({ ...base, confirmed: 16, waitlisted: 2 }), { text: "Full, 2 waiting", tone: "caution" });
  assert.deepEqual(spotsText({ ...base, confirmed: 18 }), { text: "Full, waiting list open", tone: "caution" });
  assert.deepEqual(spotsText({ ...base, cap: null }), { text: "No limit on spots", tone: "ok" });
  assert.deepEqual(spotsText({ ...base, open: false }), { text: "Sign-ups closed", tone: "muted" });
  assert.deepEqual(spotsText({ ...base, started: true }), { text: "Started", tone: "muted" });
  assert.equal(rowTarget(event({ eventId: "fri9ball01" })), "/event/fri9ball01");
  assert.equal(rowTarget(event()), "/venues/h1");
});

test("the list by day, in the phone's time zone, with Today and Tomorrow", () => {
  const zone = "America/Toronto";
  const sections = byDay(
    [
      event({ id: "a", startsAt: "2026-12-18T23:00:00.000Z" }), // running now: under Today
      event({ id: "b", startsAt: "2026-12-19T03:00:00.000Z" }), // 10 PM Friday
      event({ id: "c", startsAt: "2026-12-19T15:00:00.000Z" }), // Saturday
      event({ id: "d", startsAt: "2026-12-21T00:30:00.000Z" }), // Sunday 7:30 PM
    ],
    NOW,
    zone,
  );
  assert.deepEqual(
    sections.map((s) => [s.title, s.data.map((e) => e.id).join("")]),
    [
      ["Today", "ab"],
      ["Tomorrow", "c"],
      [dayHeading("2026-12-20", NOW, zone), "d"],
    ],
  );
  assert.match(dayHeading("2026-12-20", NOW, zone), /Sun/);
});

test("the hall page says what the web venue page says for the same hall", () => {
  const hours = [null, { open: "12:00", close: "23:00" }, { open: "18:00", close: "02:00" }, { open: "00:00", close: "23:59" }];
  for (const h of hours) assert.equal(hoursText(h), web.hoursText(h));
  for (const [at, tz] of [
    ["2026-12-19T01:00:00.000Z", "America/Toronto"],
    ["2027-07-04T23:30:00.000Z", "America/Vancouver"],
  ]) {
    assert.equal(eventWhen(at, tz), web.eventWhen(at, tz));
    // The v1 hall page leads each event row with its time: the same day and time on both.
    assert.deepEqual({ day: eventDay(at, tz), time: eventTime(at, tz) }, web.eventWhenParts(at, tz));
  }
  // Today's row in the hours: the hall's own weekday, not the phone's (01:00 UTC Saturday is Friday evening in Toronto).
  const fridayNight = new Date("2026-12-19T01:00:00.000Z");
  assert.equal(weekdayIndexIn("America/Toronto", fridayNight), 4);
  assert.equal(weekdayIndexIn("Europe/Berlin", fridayNight), 5);
  assert.equal(weekdayIndexIn("America/Toronto", fridayNight), web.weekdayIndexIn("America/Toronto", fridayNight));
  for (const t of [{ "9ft": 0, "8ft": 0, "7ft": 0, bar_box: 0 }, { "9ft": 1, "8ft": 0, "7ft": 0, bar_box: 0 }, { "9ft": 6, "8ft": 0, "7ft": 2, bar_box: 1 }]) {
    assert.equal(tablesText(t), web.tablesText(t));
  }
  for (const status of [404, 500, 0]) assert.equal(venueErrorView(status).retry, web.venueErrorView(status).retry);
  assert.equal(telHref("416 555 0100"), "tel:4165550100");
  assert.equal(telHref("+1 (416) 555-0100"), "tel:+14165550100");
  assert.equal(safeWebsite("https://example.com/x"), "https://example.com/x");
  assert.equal(safeWebsite("http://example.com"), null);
  assert.equal(safeWebsite("javascript:alert(1)"), null);
  assert.equal(safeWebsite("not a url"), null);
});

test("near me: each failed read has its own words (the read itself is tests/location.test.ts)", () => {
  assert.equal(nearMeProblem({ ok: false, reason: "unavailable" }), NO_LOCATION);
  assert.equal(nearMeProblem({ ok: false, reason: "denied", canAskAgain: true }), LOCATION_REFUSED);
  assert.equal(nearMeProblem({ ok: false, reason: "denied", canAskAgain: false }), LOCATION_BLOCKED);
  assert.equal(nearMeProblem({ ok: false, reason: "timeout" }), LOCATION_SLOW);
});

test("the last city is remembered (a typed city only), and a broken store is harmless", async () => {
  const kept = new Map<string, string>();
  const store: KeyStore = {
    getItemAsync: async (k) => kept.get(k) ?? null,
    setItemAsync: async (k, v) => void kept.set(k, v),
    deleteItemAsync: async (k) => void kept.delete(k),
  };
  assert.equal(await lastCity(store), "");
  await rememberCity(store, "  Hamilton   ON ");
  assert.equal(kept.get(LAST_CITY_KEY), "Hamilton ON");
  await rememberCity(store, "   ");
  assert.equal(await lastCity(store), "Hamilton ON");
  const broken: KeyStore = {
    getItemAsync: async () => {
      throw new Error("locked");
    },
    setItemAsync: async () => {
      throw new Error("locked");
    },
    deleteItemAsync: async () => undefined,
  };
  assert.equal(await lastCity(broken), "");
  await rememberCity(broken, "Toronto");
});

// ---------------------------------------------------------------- QA PH6-1, PH6-2

test("QA PH6-1: the Events tab's list keeps the 16 px side margin as a style, not a dropped className", async () => {
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const style = listContentStyle(20);
  assert.equal(style.paddingHorizontal, 16, "the kit's edge, as components/screen.tsx's px-4");
  assert.equal(style.paddingTop, 36, "below the status bar");
  // NativeWind wraps ScrollView, FlatList and VirtualizedList but not SectionList, so a class
  // prop on a SectionList never reaches the screen; the padding must be in contentContainerStyle.
  const { dirname, join } = await import("node:path");
  const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "app", "(tabs)", "events.tsx"), "utf8");
  const start = source.indexOf("<SectionList");
  assert.ok(start >= 0, "the Events tab draws a SectionList");
  // The list's own props, up to its first prop that draws something.
  const list = source.slice(start, source.indexOf("ListHeaderComponent", start));
  assert.doesNotMatch(list, /ClassName=|className=/, "no className props on the SectionList itself");
  assert.match(list, /contentContainerStyle=\{listContentStyle\(/);
});

test("QA PH6-2: a city search with no events never suggests a wider distance", () => {
  assert.doesNotMatch(noEventsHint("city"), /distance/);
  assert.doesNotMatch(noEventsHint(null), /distance/);
  assert.match(noEventsHint("near"), /wider distance/);
});
