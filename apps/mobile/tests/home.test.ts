import assert from "node:assert/strict";
import test from "node:test";
import type { SignupSummary } from "@runout/api/contract";
import type { FinderResult, VenueDetailReply, VenueEvent } from "@runout/api/venue-finder-contract";
import { createApi, type ApiCall } from "../lib/api.ts";
import type { KeyStore } from "../lib/session-store.ts";
import type { SignupCode } from "../lib/signup-codes.ts";
import { loadLeagues, loadNearYou, loadNextUp } from "../components/home/load.ts";
import {
  dayLabel,
  distanceLabel,
  localDay,
  nearYou,
  nextMatches,
  nextUp,
  nextUpFailed,
  roundCoord,
  seasonsToAsk,
  showWelcome,
  venuesToAsk,
  whenLabel,
  type MyLeagues,
  type Schedule,
} from "../components/home/model.ts";
import { cleanCity, createHomePlace } from "../components/home/place.ts";

const BASE = "https://runout-dev.vercel.app";
const CODE = "0123456789abcdef0123456789abcdef";
const NOW = new Date(2026, 11, 22, 18, 0); // Tue Dec 22 2026, 6 pm on the phone's clock
const TODAY = localDay(NOW);

const ok = <T>(data: T): ApiCall<T> => ({ ok: true, data, status: 200 });
const fail = (code: "offline" | "not-found" | "internal" | "timeout"): ApiCall<never> => ({ ok: false, code, message: `said ${code}`, field: null, status: code === "not-found" ? 404 : 0 });

const code = (eventId: string, at = "2026-12-20T10:00:00.000Z", name = "Ann"): SignupCode => ({ eventId, code: CODE, name, at });
const summary = (over: Partial<SignupSummary> = {}): SignupSummary => ({ open: true, cap: 16, name: "Tuesday 9-ball", date: TODAY, entryFee: 20, started: false, confirmed: [], waitlisted: 0, ...over });

// ---- Days and times ----

test("days read as Today, Tomorrow, a weekday this week, then a date", () => {
  assert.equal(dayLabel("2026-12-22", TODAY, "en-US"), "Today");
  assert.equal(dayLabel("2026-12-23", TODAY, "en-US"), "Tomorrow");
  assert.equal(dayLabel("2026-12-25", TODAY, "en-US"), "Friday");
  assert.equal(dayLabel("2026-12-29", TODAY, "en-US"), "Tue, Dec 29");
  assert.equal(dayLabel("2027-01-05", TODAY, "en-US"), "Tue, Jan 5, 2027");
  assert.equal(dayLabel("not a day", TODAY), null);
  assert.equal(dayLabel("2026-02-30", TODAY), null);
});

test("start times follow the phone's 12 or 24 hour clock", () => {
  const at = new Date(2026, 11, 22, 19, 30).toISOString();
  assert.match(whenLabel(at, NOW, "en-US") as string, /^Today, 7:30\s?PM$/);
  assert.equal(whenLabel(at, NOW, "en-GB"), "Today, 19:30");
  assert.equal(whenLabel("soon", NOW), null);
});

// ---- Welcome (acceptance 1) ----

test("PH5-1: the welcome shows only signed out with nothing on the phone", () => {
  assert.equal(showWelcome({ signedIn: false, codes: 0, recent: 0 }), true);
  assert.equal(showWelcome({ signedIn: true, codes: 0, recent: 0 }), false);
  assert.equal(showWelcome({ signedIn: false, codes: 1, recent: 0 }), false);
  assert.equal(showWelcome({ signedIn: false, codes: 0, recent: 2 }), false);
});

// ---- Next up (acceptance 3) ----

test("PH5-3: a saved sign-up shows its event and the event's status", () => {
  const items = nextUp([code("aaaaaa")], new Map([["aaaaaa", ok(summary())]]), TODAY);
  assert.deepEqual(items, [{ eventId: "aaaaaa", name: "Tuesday 9-ball", date: TODAY, signedUpAs: "Ann", state: "open" }]);
  const started = nextUp([code("aaaaaa")], new Map([["aaaaaa", ok(summary({ started: true }))]]), TODAY);
  assert.equal(started[0].state, "started");
  const closed = nextUp([code("aaaaaa")], new Map([["aaaaaa", ok(summary({ open: false }))]]), TODAY);
  assert.equal(closed[0].state, "closed");
});

test("Next up is soonest first, leaves out past and removed events, keeps unanswered ones", () => {
  const codes = [code("past01"), code("later1"), code("soon01"), code("gone01"), code("nosign"), code("offln1")];
  const summaries = new Map<string, ApiCall<SignupSummary | null>>([
    ["past01", ok(summary({ date: "2026-12-21" }))],
    ["later1", ok(summary({ date: "2026-12-30", name: "Later" }))],
    ["soon01", ok(summary({ date: "2026-12-23", name: "Soon" }))],
    ["gone01", fail("not-found")],
    ["nosign", ok(null)],
    ["offln1", fail("offline")],
  ]);
  const items = nextUp(codes, summaries, TODAY);
  assert.deepEqual(
    items.map((i) => [i.eventId, i.state]),
    [
      ["soon01", "open"],
      ["later1", "open"],
      ["offln1", "unknown"],
    ],
  );
  assert.equal(nextUpFailed(codes, summaries), false);
  assert.equal(nextUpFailed([code("offln1")], summaries), true);
});

test("Next up sends no sign-up code to the server, only the event's public summary read", async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const api = createApi({
    baseUrl: BASE,
    getToken: async () => "tok",
    fetch: (async (url: string, init: RequestInit) => {
      seen.push({ url: String(url), init });
      return new Response(JSON.stringify({ data: summary() }), { status: 200 });
    }) as unknown as typeof fetch,
  });
  const got = await loadNextUp(api, [code("aaaaaa")], NOW);
  assert.equal(got.ok, true);
  assert.deepEqual(
    seen.map((s) => s.url),
    [`${BASE}/api/v1/events/aaaaaa/signup`],
  );
  assert.ok(!JSON.stringify(seen).includes(CODE), "the code never leaves the phone");
  assert.equal((seen[0].init.headers as Record<string, string>).authorization, undefined, "a public read carries no sign-in");
});

test("Next up offline as a whole shows the card's error", async () => {
  const api = createApi({ baseUrl: BASE, fetch: (async () => Promise.reject(new TypeError("net"))) as unknown as typeof fetch });
  const got = await loadNextUp(api, [code("aaaaaa")], NOW);
  assert.equal(got.ok, false);
});

// ---- Near you (acceptance 4 and 6) ----

const venue = (id: string, over: Partial<FinderResult> = {}): FinderResult =>
  ({ id, name: `Hall ${id}`, city: "Toronto", distanceKm: 2.36, upcomingEvents: 1, openNow: true, ...over }) as FinderResult;
const vEvent = (id: string, startsAt: Date, over: Partial<VenueEvent> = {}): VenueEvent => ({ id, title: `Event ${id}`, startsAt: startsAt.toISOString(), endsAt: null, eventId: null, note: "", kind: "posted", day: null, postedIds: [id], ...over });
const detail = (v: FinderResult, events: VenueEvent[]): VenueDetailReply => ({ venue: v, events, openNow: true, canEdit: false, undatedRunout: 0 });

test("Near you lists the soonest upcoming events across the nearest halls", () => {
  const a = venue("a");
  const b = venue("b", { distanceKm: 8 });
  const none = venue("c", { upcomingEvents: 0 });
  const venues = venuesToAsk([a, none, b]);
  assert.deepEqual(
    venues.map((v) => v.id),
    ["a", "b"],
    "halls with nothing coming up are not asked",
  );
  const hour = 3_600_000;
  const details = new Map([
    ["a", ok(detail(a, [vEvent("late", new Date(NOW.getTime() + 48 * hour)), vEvent("done", new Date(NOW.getTime() - 10 * hour))]))],
    ["b", ok(detail(b, [vEvent("soon", new Date(NOW.getTime() + hour), { eventId: "tourn1" })]))],
  ]);
  const items = nearYou(venues, details, NOW);
  assert.deepEqual(
    items.map((i) => [i.title, i.venueName, i.eventId]),
    [
      ["Event soon", "Hall b", "tourn1"],
      ["Event late", "Hall a", null],
    ],
  );
});

test("PH5-4: a position is rounded to about a kilometre before it is sent", async () => {
  const seen: string[] = [];
  const api = createApi({
    baseUrl: BASE,
    fetch: (async (url: string) => {
      seen.push(String(url));
      return new Response(JSON.stringify({ data: { mode: "near", latitude: 43.65, longitude: -79.38, radiusKm: 25, results: [] } }), { status: 200 });
    }) as unknown as typeof fetch,
  });
  const got = await loadNearYou(api, { kind: "near", latitude: 43.653226, longitude: -79.383184 }, NOW);
  assert.deepEqual(got, { ok: true, data: { items: [], venues: 0 } });
  assert.equal(seen[0], `${BASE}/api/v1/finder?latitude=43.65&longitude=-79.38`);
  assert.equal(roundCoord(-79.3849), -79.38);
});

test("PH5-4: a city search sends only the city", async () => {
  const seen: string[] = [];
  const api = createApi({
    baseUrl: BASE,
    fetch: (async (url: string) => {
      seen.push(String(url));
      return new Response(JSON.stringify({ data: { mode: "city", city: "Hamilton", results: [] } }), { status: 200 });
    }) as unknown as typeof fetch,
  });
  await loadNearYou(api, { kind: "city", city: "Hamilton" }, NOW);
  assert.equal(seen[0], `${BASE}/api/v1/finder?city=Hamilton`);
});

test("PH5-6: halls that all fail to load are an error, one failing hall is skipped", async () => {
  const a = venue("aaa");
  const b = venue("bbb");
  const answer = (failB: boolean, failA: boolean) =>
    createApi({
      baseUrl: BASE,
      fetch: (async (url: string) => {
        const u = String(url);
        if (u.includes("/finder")) return new Response(JSON.stringify({ data: { mode: "city", city: "Toronto", results: [a, b] } }), { status: 200 });
        if ((u.endsWith("/aaa") && failA) || (u.endsWith("/bbb") && failB)) return new Response(JSON.stringify({ error: { code: "internal", message: "Broke", requestId: "r", fields: [] } }), { status: 500 });
        const v = u.endsWith("/aaa") ? a : b;
        return new Response(JSON.stringify({ data: detail(v, [vEvent(`e-${v.id}`, new Date(NOW.getTime() + 3_600_000))]) }), { status: 200 });
      }) as unknown as typeof fetch,
    });
  const one = await loadNearYou(answer(true, false), { kind: "city", city: "Toronto" }, NOW);
  assert.ok(one.ok && one.data.items.length === 1 && one.data.items[0].venueId === "aaa");
  const both = await loadNearYou(answer(true, true), { kind: "city", city: "Toronto" }, NOW);
  assert.deepEqual(both, { ok: false, message: "Broke" });
});

test("distances read as km", () => {
  assert.equal(distanceLabel(2.36), "2.4 km");
  assert.equal(distanceLabel(12.6), "13 km");
  assert.equal(distanceLabel(null), null);
});

test("PH5-4: a typed city is tidied and kept only on the phone", async () => {
  assert.equal(cleanCity("  St.   Catharines "), "St. Catharines");
  assert.equal(cleanCity(" x "), null);
  const map = new Map<string, string>();
  const store: KeyStore = {
    getItemAsync: async (k) => map.get(k) ?? null,
    setItemAsync: async (k, v) => void map.set(k, v),
    deleteItemAsync: async (k) => void map.delete(k),
  };
  const place = createHomePlace(store);
  assert.equal(await place.city(), null);
  assert.equal(await place.setCity(" Hamilton "), "Hamilton");
  assert.equal(await place.city(), "Hamilton");
  assert.equal(await place.setCity(" "), null);
  assert.equal(await place.city(), "Hamilton", "an empty search keeps the saved city");
  for (const k of map.keys()) assert.match(k, /^[A-Za-z0-9._-]+$/);
});

// ---- My leagues (acceptance 5) ----

const row = (over: Partial<MyLeagues["rows"][number]> = {}): MyLeagues["rows"][number] => ({
  rosterId: "r1",
  leftAt: null,
  team: { id: "t1", name: "Breakers", withdrawn: false },
  season: { id: "s1", name: "Winter", status: "running" },
  league: { id: "l1", name: "Tuesday 8-ball", archived: false },
  ...over,
});
const fixture = (id: string, playDate: string, home: string, away: string | null, status = "scheduled") => ({
  id,
  playDate,
  status,
  home: { id: home, name: home === "t1" ? "Breakers" : `Team ${home}` },
  away: away ? { id: away, name: away === "t1" ? "Breakers" : `Team ${away}` } : null,
});

test("PH5-5: a signed-in player on a league team sees the team's next match", () => {
  const me: MyLeagues = { rows: [row()] };
  const schedule: Schedule = {
    fixtures: [
      fixture("f0", "2026-12-15", "t1", "t2", "played"),
      fixture("f3", "2026-12-29", "t1", "t4"),
      fixture("f1", "2026-12-22", "t3", "t1", "postponed"),
      fixture("f2", "2026-12-24", "t5", "t1"),
      fixture("fx", "2026-12-23", "t6", "t7"),
    ],
  };
  const matches = nextMatches(me, new Map([["s1", ok(schedule)]]), TODAY);
  assert.deepEqual(matches, [{ key: "r1", leagueId: "l1", leagueName: "Tuesday 8-ball", teamName: "Breakers", opponent: "Team t5", home: false, playDate: "2026-12-24" }]);
});

test("My leagues leaves out teams left, withdrawn, archived or not in play, and asks each season once", () => {
  const me: MyLeagues = {
    rows: [
      row(),
      row({ rosterId: "r2", team: { id: "t9", name: "Other", withdrawn: false } }),
      row({ rosterId: "r3", leftAt: "2026-11-01T00:00:00.000Z" }),
      row({ rosterId: "r4", team: { id: "t1", name: "Breakers", withdrawn: true }, season: { id: "s2", name: "x", status: "running" } }),
      row({ rosterId: "r5", league: { id: "l3", name: "Old", archived: true }, season: { id: "s3", name: "x", status: "running" } }),
      row({ rosterId: "r6", season: { id: "s4", name: "Spring", status: "open" } }),
    ],
  };
  assert.deepEqual(seasonsToAsk(me), [{ leagueId: "l1", seasonId: "s1" }]);
  const bye = nextMatches({ rows: [row()] }, new Map([["s1", ok({ fixtures: [fixture("b", "2026-12-23", "t1", null)] })]]), TODAY);
  assert.equal(bye[0].opponent, null, "a bye shows as a bye");
});

test("PH5-5: signed out, the leagues card loads nothing; signed in it reads /leagues/me then the schedule", async () => {
  const seen: string[] = [];
  const reply = (u: string) => {
    if (u.endsWith("/leagues/me")) return { data: { players: [], rows: [row()] } };
    return { data: { season: {}, divisions: [], fixtures: [fixture("f1", "2026-12-23", "t1", "t2")] } };
  };
  const make = (token: string | null) =>
    createApi({
      baseUrl: BASE,
      getToken: async () => token,
      fetch: (async (url: string) => {
        seen.push(String(url));
        return new Response(JSON.stringify(reply(String(url))), { status: 200 });
      }) as unknown as typeof fetch,
    });
  assert.deepEqual(await loadLeagues(make(null), NOW), { ok: true, data: [] });
  assert.equal(seen.length, 0, "nothing is sent while signed out");
  const got = await loadLeagues(make("tok"), NOW);
  assert.ok(got.ok && got.data.length === 1 && got.data[0].opponent === "Team t2");
  assert.deepEqual(seen, [`${BASE}/api/v1/leagues/me`, `${BASE}/api/v1/leagues/l1/seasons/s1/schedule`]);
});

test("PH5-6: a leagues server error is the card's error, a server without leagues hides it", async () => {
  const api = (status: number, body: unknown) =>
    createApi({ baseUrl: BASE, getToken: async () => "tok", fetch: (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch });
  assert.deepEqual(await loadLeagues(api(500, { error: { code: "internal", message: "Broke", requestId: "r", fields: [] } }), NOW), { ok: false, message: "Broke" });
  assert.deepEqual(await loadLeagues(api(404, {}), NOW), { ok: true, data: [] });
});
