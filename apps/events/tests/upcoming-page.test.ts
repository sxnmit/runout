// The web's upcoming events page (/events, audit gap 4): the phone Events tab's list on the web.
// - its words and grouping (lib/upcoming-view.ts); rows open the sign-up page or the live view,
//   never the director view (#346), or the hall when the event isn't on Runout;
// - its address holds a city and a window only, never a location, and is read on the server;
// - Near me reads the location only on a tap, rounds it, and never stores it or puts it in the
//   address; only a typed city is remembered;
// - it is linked from the site nav, the home page, the hall finder and each hall's page.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { UpcomingEvent } from "@runout/api/upcoming-contract";
import {
  byDay,
  countText,
  dayHeading,
  eventTime,
  feeText,
  LAST_CITY_KEY,
  lastCity,
  LOCATION_REFUSED,
  LOCATION_SLOW,
  MAX_CITY,
  NO_LOCATION,
  nearMeProblem,
  noEventsHint,
  pagePath,
  pageQuery,
  pageTitle,
  rememberCity,
  rowHref,
  rowLabel,
  spotsText,
  whereLine,
  whereText,
} from "../lib/upcoming-view.ts";
import { SITE_LINKS, isHere } from "../lib/site-links.ts";

const root = new URL("..", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(root, p), "utf8");

// Friday 2026-12-18 20:00 in Toronto.
const NOW = Date.parse("2026-12-19T01:00:00Z");
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const hall = (over: Partial<UpcomingEvent["hall"]> = {}): UpcomingEvent["hall"] => ({
  id: "hall-1",
  name: "Shy Lounge",
  addressLine: "1 King St W",
  city: "Toronto",
  region: "ON",
  timezone: "America/Toronto",
  distanceKm: null,
  ...over,
});
const event = (over: Partial<UpcomingEvent> = {}): UpcomingEvent => ({
  id: "ve-1",
  title: "Friday 9-ball",
  startsAt: new Date(NOW + 2 * HOUR).toISOString(),
  endsAt: null,
  note: "",
  eventId: null,
  hall: hall(),
  runout: null,
  kind: "posted",
  day: null,
  ...over,
});
const runout = (over: Partial<NonNullable<UpcomingEvent["runout"]>> = {}): NonNullable<UpcomingEvent["runout"]> => ({
  name: "Friday 9-ball",
  date: "2026-12-18",
  entryFee: 25,
  open: true,
  started: false,
  cap: 16,
  confirmed: 3,
  waitlisted: 0,
  spotsLeft: 13,
  ...over,
} as NonNullable<UpcomingEvent["runout"]>);

test("days are grouped in the hall's own time zone: today, tomorrow, then dates", () => {
  const events = [
    event({ id: "a", title: "Running now", startsAt: new Date(NOW - 3 * HOUR).toISOString() }),
    event({ id: "b", title: "Tonight", startsAt: new Date(NOW + 2 * HOUR).toISOString() }),
    // 23:30 UTC on the 19th is 6:30 PM on Saturday in Toronto, not Sunday.
    event({ id: "c", title: "Saturday", startsAt: "2026-12-19T23:30:00Z" }),
    event({ id: "d", title: "Monday", startsAt: new Date(NOW + 3 * DAY).toISOString() }),
  ];
  const days = byDay(events, NOW);
  assert.deepEqual(
    days.map((d) => [d.title, d.events.map((e) => e.title)]),
    [
      ["Today", ["Running now", "Tonight"]],
      ["Tomorrow", ["Saturday"]],
      ["Mon, Dec 21", ["Monday"]],
    ],
  );
  // Started last night and still running: it stays under Today, not under yesterday's date.
  assert.deepEqual(
    byDay([event({ id: "z", title: "Since last night", startsAt: new Date(NOW - 22 * HOUR).toISOString() })], NOW).map((d) => d.title),
    ["Today"],
  );
  assert.equal(dayHeading("2026-12-25", NOW, "America/Toronto"), "Fri, Dec 25");
  assert.match(eventTime("2026-12-19T00:00:00Z", "America/Toronto"), /^7:00/);
  // A hall in Regina (UTC-6 all year) keeps its own clock.
  assert.match(eventTime("2026-12-19T01:00:00Z", "America/Regina"), /^7:00/);
});

test("a row's words: the phone's fee and spots, and where it is", () => {
  assert.equal(feeText(25), "$25 entry");
  assert.equal(feeText(0), "Free entry");
  assert.equal(feeText(12.5), "$12.50 entry");
  assert.deepEqual(spotsText(runout()), { text: "13 spots left", tone: "ok" });
  assert.deepEqual(spotsText(runout({ confirmed: 15 })), { text: "1 spot left", tone: "caution" });
  assert.deepEqual(spotsText(runout({ confirmed: 16, waitlisted: 2 })), { text: "Full, 2 waiting", tone: "caution" });
  assert.deepEqual(spotsText(runout({ confirmed: 16 })), { text: "Full, waiting list open", tone: "caution" });
  assert.deepEqual(spotsText(runout({ cap: null })), { text: "No limit on spots", tone: "ok" });
  assert.deepEqual(spotsText(runout({ open: false })), { text: "Sign-ups closed", tone: "muted" });
  assert.deepEqual(spotsText(runout({ started: true })), { text: "Started", tone: "muted" });
  assert.equal(whereLine(event()), "Shy Lounge · Toronto");
  assert.equal(whereLine(event({ hall: hall({ distanceKm: 2.43 }) })), "Shy Lounge · 2.4 km away");
  const label = rowLabel(event({ eventId: "ev1", runout: runout() }));
  assert.match(label, /^Friday 9-ball, 10:00 p\.m\.|^Friday 9-ball, 10:00 PM/);
  assert.match(label, /Shy Lounge · Toronto, \$25 entry, 13 spots left$/);
  assert.equal(whereText({ mode: "city", city: "Toronto" }, null), "in Toronto");
  assert.equal(whereText({ mode: "near", city: null }, 10), "within 10 km of you");
  assert.equal(countText({ mode: "city", city: "Toronto", events: [1], truncated: false }, null), "1 event in Toronto");
  assert.equal(countText({ mode: "near", city: null, events: [1, 2], truncated: true }, 25), "2 events within 25 km of you, the soonest shown");
  assert.match(noEventsHint("city"), /nearby city/);
  assert.doesNotMatch(noEventsHint("city"), /distance/);
  assert.match(noEventsHint("near"), /wider distance/);
});

test("a row opens the sign-up page, the live view once started, or the hall; never the director view (#346)", () => {
  assert.equal(rowHref(event({ eventId: "ev1", runout: runout() })), "/join/ev1");
  assert.equal(rowHref(event({ eventId: "ev1", runout: runout({ started: true }) })), "/live/ev1");
  // No sign-ups on it (or the link points at nothing): the sign-up page says what there is.
  assert.equal(rowHref(event({ eventId: "ev1", runout: null })), "/join/ev1");
  assert.equal(rowHref(event()), "/venues/hall-1");
  assert.equal(rowHref(event({ eventId: "../t/x", runout: runout() })), "/join/..%2Ft%2Fx");
  assert.equal(rowHref(event({ hall: hall({ id: "a/b?c" }) })), "/venues/a%2Fb%3Fc");
  const src = read("components/upcoming.tsx");
  assert.doesNotMatch(src, /href=\{`\/t\//);
  assert.match(src, /href=\{rowHref\(e\)\}/);
});

test("the address holds a city and a window only; anything else is ignored", () => {
  assert.deepEqual(pageQuery({ city: "  Toronto  ", days: "7" }), { city: "Toronto", days: 7 });
  assert.deepEqual(pageQuery({ city: ["Hamilton", "Toronto"], days: ["60"] }), { city: "Hamilton", days: 60 });
  assert.deepEqual(pageQuery({ latitude: "43.65", longitude: "-79.38", days: "365" }), { city: null, days: 30 });
  assert.deepEqual(pageQuery({ city: "   " }), { city: null, days: 30 });
  assert.equal(pageQuery({ city: "x".repeat(200) }).city?.length, MAX_CITY);
  assert.equal(pagePath("Toronto", 30), "/events?city=Toronto");
  assert.equal(pagePath(" St.  John's ", 7), "/events?city=St.+John%27s&days=7");
  assert.equal(pagePath(null, 30), "/events");
  assert.equal(pagePath(null, 60), "/events?days=60");
  assert.equal(pageTitle("Toronto"), "Pool events in Toronto · Runout");
  assert.equal(pageTitle(null), "Upcoming pool events · Runout");
});

test("only a typed city is remembered, on this browser, and broken storage is harmless", () => {
  const kept = new Map<string, string>();
  const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
  assert.equal(lastCity(storage), null);
  rememberCity(storage, "  Toronto ");
  assert.deepEqual([...kept.entries()], [[LAST_CITY_KEY, "Toronto"]]);
  assert.equal(lastCity(storage), "Toronto");
  rememberCity(storage, "   ");
  assert.equal(lastCity(storage), "Toronto");
  const broken = {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("full");
    },
  };
  assert.equal(lastCity(broken), null);
  assert.doesNotThrow(() => rememberCity(broken, "Toronto"));
  assert.equal(lastCity(null), null);
});

test("Near me's words for a browser that gives no location", () => {
  assert.equal(nearMeProblem(1), LOCATION_REFUSED);
  assert.equal(nearMeProblem(3), LOCATION_SLOW);
  assert.equal(nearMeProblem(2), NO_LOCATION);
  assert.match(LOCATION_REFUSED, /nothing was searched/);
});

test("privacy: the location is read only on the tap, rounded, never stored and never in the address", () => {
  const src = read("components/upcoming.tsx");
  // One read of the location, inside the Use my location handler.
  assert.equal(src.match(/navigator\.geolocation/g)?.length, 1);
  assert.match(src, /const nearMe = \(\) => \{[\s\S]*navigator\.geolocation\.getCurrentPosition/);
  assert.match(src, /latitude: roundCoordinate\(pos\.coords\.latitude\), longitude: roundCoordinate\(pos\.coords\.longitude\)/);
  // The exact spot is touched only inside those two roundCoordinate calls (the behaviour is pinned
  // by tests/upcoming-near-me.test.ts, which runs the component and logs every write).
  assert.equal(src.match(/(?<![&\w])pos\b/g)?.length, 3, "pos is the callback's argument and the two rounded reads, nothing else");
  assert.equal(src.match(/roundCoordinate\(pos\.coords\.(latitude|longitude)\)/g)?.length, 2);
  assert.equal(src.match(/replaceState/g)?.length, 1);
  // Nothing written to storage but the typed city, and never through the location's names.
  assert.doesNotMatch(src, /(local|session)Storage\.setItem|\.setItem\(/);
  assert.equal(src.match(/rememberCity\(/g)?.length, 1);
  assert.match(src, /rememberCity\(storage\(\), typed\)/);
  // The address after a Near me search drops the city and holds no location.
  assert.match(src, /window\.history\.replaceState\(null, "", pagePath\(null, d\)\)/);
  assert.doesNotMatch(src, /router\.(push|replace)\([^)]*latitude/);
  // The browser's read carries no sign-in: no token is fetched on this page.
  assert.doesNotMatch(src, /accessToken|authClient|authorization/i);
  // The server render takes a city only, through the route handler itself.
  const page = read("app/events/page.tsx");
  assert.match(page, /city \? await upcomingForPage\(city, days, now, await headers\(\)\) : null/);
  assert.doesNotMatch(page, /latitude|longitude|geolocation/);
  const deps = read("app/api/v1/server-deps.ts");
  assert.match(deps, /handleUpcoming\(visitorRequest\(city, days, now, incoming\), upcomingDeps\(\)\)/);
  // The route and the page share one set of dependencies (one store, the same limits).
  assert.match(read("app/api/v1/[...path]/route.ts"), /const upcoming: UpcomingDeps = upcomingDeps\(\);[\s\S]*handleUpcoming\(request, upcoming\)/);
});

test("the count is said out loud from a live region that stays mounted", () => {
  const src = read("components/upcoming.tsx");
  assert.match(src, /<p className="venues-sr" role="status" aria-live="polite">\s*\{status\}\s*<\/p>/);
  assert.match(src, /<SiteHeader \/>/);
});

test("/events is linked from the site nav, the home page, the hall finder and every hall's page", () => {
  const events = SITE_LINKS.find((l) => l.href === "/events");
  assert.ok(events, "no Events link in the site nav");
  assert.equal(events.label, "Events");
  assert.ok(isHere("/events", "/events"));
  assert.ok(!isHere("/eventsx", "/events"));
  assert.match(read("app/page.tsx"), /href="\/events"/);
  const venues = read("components/venues.tsx");
  assert.match(venues, /<Link href="\/events">See upcoming events<\/Link>/);
  assert.match(venues, /href=\{pagePath\(v\.city, DEFAULT_WINDOW_DAYS\)\}[\s\S]{0,40}More events in \{v\.city\}/);
});
