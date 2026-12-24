// GET /api/v1/events/upcoming through handleUpcoming(), against PGlite built from the real
// migrations, as runout_server. Halls are listed through the venue finder's own route (so the
// rows are what staff would write); events and Runout sign-ups are seeded with SQL. The
// journeys: a player browses what's on near them or in their city, in date order, with the
// entry fee and spots left of Runout events; hidden halls never show; bad queries are refused
// in plain words; the answer is cached briefly and errors never are.

import test from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import type { Store } from "@runout/db/server";
import { handle, handleUpcoming, handleVenueFinder, isUpcomingPath, PUBLIC_READS_PER_MINUTE, type UpcomingDeps, type UpcomingRequestLog } from "../src/server/index.ts";
import { checkUpcomingDates, inWindow } from "../src/server/upcoming-handle.ts";
import { Refused } from "../src/server/http.ts";
import type { ApiError, SignupSummary } from "../src/contract.ts";
import { MAX_UPCOMING, UPCOMING_CACHE_CONTROL, type UpcomingReply } from "../src/upcoming-contract.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const STAFF = "00000000-0000-4000-8000-0000000003a1";
// Friday 2026-12-18 20:00 in Toronto.
const START = Date.parse("2026-12-19T01:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();

const keys = await (async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "ours", alg: "ES256", use: "sig" };
  return { key: pair.privateKey as CryptoKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
})();

async function token(user: string, at: number): Promise<string> {
  const iat = Math.floor(at / 1000);
  return new SignJWT({ role: "authenticated", aud: "authenticated", iss: ISSUER, sub: user, iat, exp: iat + 3600 })
    .setProtectedHeader({ alg: "ES256", kid: "ours", typ: "JWT" })
    .sign(keys.key);
}

type Sent = { status: number; headers: Headers; body: { data?: unknown; error?: ApiError } };

const profile = (over: Record<string, unknown> = {}) => ({
  name: "Shy Lounge",
  addressLine: "1 King St W",
  city: "Toronto",
  region: "ON",
  latitude: 43.6487,
  longitude: -79.3774,
  hours: [null, null, null, null, { open: "18:00", close: "02:00" }, null, null],
  tables: { "9ft": 6 },
  ...over,
});

async function setup() {
  const pg = await freshDatabase();
  await pg.exec(`
    insert into auth.users (id) values ('${STAFF}');
    insert into public.accounts (user_id, display_name) values ('${STAFF}', 'Sam');
    insert into public.account_roles (user_id, role) values ('${STAFF}', 'venue_staff');
  `);
  let clock = START;
  const logs: UpcomingRequestLog[] = [];
  const store = pgliteStore(pg);
  const deps: UpcomingDeps = { store, limits: { secret: LIMITS_SECRET }, now: () => clock, log: (l) => logs.push(l) };
  const get = async (query: string, init: { ip?: string; method?: string; authorization?: string } = {}): Promise<Sent> => {
    const headers: Record<string, string> = { "x-real-ip": init.ip ?? "203.0.113.9" };
    if (init.authorization) headers.authorization = init.authorization;
    const response = await handleUpcoming(new Request(`http://localhost/api/v1/events/upcoming${query}`, { method: init.method ?? "GET", headers }), deps);
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  const list = async (over: Record<string, unknown> = {}) => {
    const response = await handleVenueFinder(
      new Request("http://localhost/api/v1/venue-profiles", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${await token(STAFF, clock)}`, "x-real-ip": "198.51.100.1" },
        body: JSON.stringify(profile(over)),
      }),
      { store, limits: { secret: LIMITS_SECRET }, auth: { issuer: ISSUER, jwks: keys.jwks, secret: null }, now: () => clock },
    );
    const body = (await response.json()) as { data: { id: string } };
    assert.equal(response.status, 200, JSON.stringify(body));
    return body.data.id;
  };
  const post = async (venue: string, e: { title: string; startsAt: number; endsAt?: number; eventId?: string }) => {
    const { rows } = await pg.query<{ id: string }>(
      "insert into public.venue_events (venue_id, title, starts_at, ends_at, event_id) values ($1, $2, $3, $4, $5) returning id",
      [venue, e.title, iso(e.startsAt), e.endsAt === undefined ? null : iso(e.endsAt), e.eventId ?? null],
    );
    return rows[0].id;
  };
  const runout = async (id: string, o: { name: string; entryFee: number; cap: number | null; confirmed: string[]; waitlisted?: number }) => {
    await pg.query("insert into public.tournaments (id, state) values ($1, $2::jsonb)", [id, JSON.stringify({ id, name: o.name, date: "2026-12-20", entryFee: o.entryFee })]);
    await pg.query("insert into public.signup_settings (event_id, open, cap) values ($1, true, $2)", [id, o.cap]);
    let n = 0;
    for (const name of o.confirmed) {
      await pg.query("insert into public.registrations (event_id, name, phone, source, status) values ($1, $2, $3, 'signup', 'confirmed')", [id, name, `+1416555${String(1000 + n++)}`]);
    }
    for (let i = 0; i < (o.waitlisted ?? 0); i++) {
      await pg.query("insert into public.registrations (event_id, name, phone, source, status) values ($1, $2, $3, 'signup', 'waitlisted')", [id, `Wait ${i}`, `+1416556${String(1000 + i)}`]);
    }
  };
  return { pg, store, deps, get, list, post, runout, logs, tick: (ms: number) => (clock += ms) };
}

const reply = (s: Sent) => s.body.data as UpcomingReply;

test("routes: only GET /api/v1/events/upcoming is ours, and the events routes would take it otherwise", async () => {
  assert.equal(isUpcomingPath("/api/v1/events/upcoming"), true);
  assert.equal(isUpcomingPath("/api/v1/events/upcoming/"), true);
  assert.equal(isUpcomingPath("/api/v1/events/upcoming/x"), false);
  assert.equal(isUpcomingPath("/api/v1/events/upcomingx"), false);
  const t = await setup();
  const posted = await t.get("?city=Toronto", { method: "POST" });
  assert.equal(posted.status, 404);
  assert.equal(posted.headers.get("cache-control"), "no-store");
  // Without the catch-all asking isUpcomingPath first, the events routes would answer for "upcoming".
  const asEvent = await handle(new Request("http://localhost/api/v1/events/upcoming"), { store: t.store, limits: { secret: LIMITS_SECRET } });
  assert.notEqual(asEvent.status, 200);
  await t.pg.close();
});

test("every upcoming event at listed halls, in date order; hidden halls never appear", async () => {
  const t = await setup();
  const shy = await t.list();
  const cue = await t.list({ name: "Cue Club", addressLine: "9 Queen St E", latitude: 43.6532, longitude: -79.3832 });
  const hidden = await t.list({ name: "Back Room", addressLine: "5 Bay St", latitude: 43.65, longitude: -79.38 });
  const far = await t.list({ name: "Hamilton Cue", city: "Hamilton", latitude: 43.2557, longitude: -79.8711 });
  await t.post(shy, { title: "Sunday 9-ball", startsAt: START + 2 * DAY });
  await t.post(cue, { title: "Saturday 8-ball", startsAt: START + 1 * DAY });
  await t.post(shy, { title: "Running now", startsAt: START - 2 * 60 * 60 * 1000 });
  await t.post(shy, { title: "Already over", startsAt: START - 2 * DAY, endsAt: START - 2 * DAY + 3 * 60 * 60 * 1000 });
  await t.post(cue, { title: "Same time, Cue", startsAt: START + 2 * DAY });
  await t.post(hidden, { title: "Secret game", startsAt: START + 1 * DAY });
  await t.post(far, { title: "Hamilton open", startsAt: START + 3 * DAY });
  await t.pg.query("update public.venue_profiles set hidden = true where id = $1", [hidden]);

  const byCity = await t.get("?city=toronto");
  assert.equal(byCity.status, 200, JSON.stringify(byCity.body));
  const r = reply(byCity);
  assert.equal(r.mode, "city");
  assert.equal(r.city, "toronto");
  assert.deepEqual(
    r.events.map((e) => `${e.title} @ ${e.hall.name}`),
    ["Running now @ Shy Lounge", "Saturday 8-ball @ Cue Club", "Same time, Cue @ Cue Club", "Sunday 9-ball @ Shy Lounge"],
  );
  assert.equal(r.halls, 2);
  assert.equal(r.truncated, false);
  assert.ok(r.events.every((e) => e.hall.distanceKm === null));
  assert.ok(!JSON.stringify(r).includes("Back Room") && !JSON.stringify(r).includes("Secret game"));
  // No owners or contact details ride along with the hall.
  assert.deepEqual(Object.keys(r.events[0].hall).sort(), ["addressLine", "city", "distanceKm", "id", "name", "region", "timezone"]);

  // Near a point: distance comes with each hall; Hamilton is outside 25 km.
  const near = reply(await t.get("?latitude=43.6510&longitude=-79.3800"));
  assert.equal(near.mode, "near");
  assert.equal(near.city, null);
  assert.equal(near.events.length, 4);
  assert.ok(near.events.every((e) => typeof e.hall.distanceKm === "number" && e.hall.distanceKm < 2));
  const wide = reply(await t.get("?latitude=43.6510&longitude=-79.3800&radiusKm=100"));
  assert.deepEqual(wide.events.map((e) => e.title).at(-1), "Hamilton open");
  assert.ok(!wide.events.some((e) => e.title === "Secret game"));

  // A hall hidden after the finder's read never shows: the events read checks again.
  const store: Store = {
    ...t.store,
    venues: {
      ...t.store.venues!,
      findInCity: async (...a) => {
        const rows = await t.store.venues!.findInCity(...a);
        await t.pg.query("update public.venue_profiles set hidden = true where id = $1", [cue]);
        return rows;
      },
    },
  };
  const raced = await handleUpcoming(new Request("http://localhost/api/v1/events/upcoming?city=Toronto", { headers: { "x-real-ip": "203.0.113.50" } }), { ...t.deps, store });
  const racedBody = (await raced.json()) as { data: UpcomingReply };
  assert.deepEqual(racedBody.data.events.map((e) => e.hall.name), ["Shy Lounge", "Shy Lounge"]);
  await t.pg.close();
});

test("dates: from and to narrow the window; bad dates, a past-only window and unknown games are refused", async () => {
  const t = await setup();
  const shy = await t.list();
  await t.post(shy, { title: "Tomorrow", startsAt: START + DAY });
  await t.post(shy, { title: "Next week", startsAt: START + 7 * DAY });
  await t.post(shy, { title: "In 90 days", startsAt: START + 90 * DAY });
  // Default window: 60 days from now.
  assert.deepEqual(reply(await t.get("?city=Toronto")).events.map((e) => e.title), ["Tomorrow", "Next week"]);
  const week = reply(await t.get(`?city=Toronto&from=${iso(START + 3 * DAY)}&to=${iso(START + 100 * DAY)}`));
  assert.deepEqual(week.events.map((e) => e.title), ["Next week", "In 90 days"]);
  assert.equal(week.from, iso(START + 3 * DAY));
  // A date alone is UTC midnight; a from in the past starts now.
  const dates = reply(await t.get("?city=Toronto&from=2026-01-01&to=2026-12-21"));
  assert.equal(dates.from, iso(START));
  assert.deepEqual(dates.events.map((e) => e.title), ["Tomorrow"]);

  for (const [query, field] of [
    ["?city=Toronto&from=next%20friday", "from"],
    ["?city=Toronto&to=2027-01-08T10:00", "to"],
    ["?city=Toronto&to=2026-12-01", "to"],
    [`?city=Toronto&to=${iso(START + 400 * DAY)}`, "to"],
    ["?city=Toronto&game=snooker", "game"],
    ["?city=", "city"],
    ["", "city"],
    ["?latitude=91&longitude=0", "latitude"],
    ["?latitude=43&longitude=-79&radiusKm=500", "radiusKm"],
  ] as const) {
    const r = await t.get(query);
    assert.equal(r.status, 400, query);
    assert.equal(r.body.error?.code, "invalid", query);
    assert.equal(r.body.error?.fields[0]?.path, field, query);
    assert.equal(r.headers.get("cache-control"), "no-store", query);
  }
  // A known game is accepted but not applied: events have no game yet.
  const game = reply(await t.get("?city=Toronto&game=9-ball"));
  assert.equal(game.game, "9-ball");
  assert.equal(game.gameApplied, false);
  assert.equal(game.events.length, 2);
  await t.pg.close();
});

test("Runout events carry the entry fee and spots left that /signup shows, without names", async () => {
  const t = await setup();
  const shy = await t.list();
  await t.runout("fri9ball01", { name: "Friday 9-ball", entryFee: 25, cap: 16, confirmed: ["Ann Lee", "Bo Chan", "Cy Diaz"], waitlisted: 0 });
  await t.runout("bigopen001", { name: "Big Open", entryFee: 60, cap: null, confirmed: ["Ann Lee"] });
  await t.runout("fullgame01", { name: "Full game", entryFee: 10, cap: 2, confirmed: ["A One", "B Two"], waitlisted: 2 });
  await t.post(shy, { title: "Friday 9-ball", startsAt: START + DAY, eventId: "fri9ball01" });
  await t.post(shy, { title: "Big Open", startsAt: START + 2 * DAY, eventId: "bigopen001" });
  await t.post(shy, { title: "Full game", startsAt: START + 3 * DAY, eventId: "fullgame01" });
  await t.post(shy, { title: "Not on Runout", startsAt: START + 4 * DAY });
  await t.post(shy, { title: "Link to nothing", startsAt: START + 5 * DAY, eventId: "gone000001" });

  const r = reply(await t.get("?city=Toronto"));
  const by = Object.fromEntries(r.events.map((e) => [e.title, e]));
  for (const id of ["fri9ball01", "bigopen001", "fullgame01"]) {
    const signup = await handle(new Request(`http://localhost/api/v1/events/${id}/signup`, { headers: { "x-real-ip": "203.0.113.20" } }), { store: t.store, limits: { secret: LIMITS_SECRET } });
    const s = ((await signup.json()) as { data: SignupSummary }).data;
    const row = r.events.find((e) => e.eventId === id)!.runout!;
    assert.equal(row.entryFee, s.entryFee, id);
    assert.equal(row.cap, s.cap, id);
    assert.equal(row.confirmed, s.confirmed.length, id);
    assert.equal(row.waitlisted, s.waitlisted, id);
    assert.equal(row.open, s.open, id);
    assert.equal(row.spotsLeft, s.cap === null ? null : Math.max(0, s.cap - s.confirmed.length), id);
  }
  assert.equal(by["Friday 9-ball"].runout?.spotsLeft, 13);
  assert.equal(by["Big Open"].runout?.spotsLeft, null);
  assert.equal(by["Full game"].runout?.spotsLeft, 0);
  assert.equal(by["Not on Runout"].runout, null);
  assert.equal(by["Link to nothing"].eventId, "gone000001");
  assert.equal(by["Link to nothing"].runout, null);
  // The confirmed players' names stay on the event's own sign-up page.
  assert.ok(!JSON.stringify(r).includes("Ann Lee"));
  await t.pg.close();
});

test("50 halls: three reads, the cap on events, a short shared cache, and errors never cached", async () => {
  const t = await setup();
  // Ten halls per staff account (MAX_OWNED_VENUES), so five accounts list fifty.
  const owners = ["b1", "b2", "b3", "b4", "b5"].map((s) => `00000000-0000-4000-8000-0000000003${s}`);
  await t.pg.exec(owners.map((u) => `insert into auth.users (id) values ('${u}'); insert into public.accounts (user_id, display_name) values ('${u}', 'S'); insert into public.account_roles (user_id, role) values ('${u}', 'venue_staff');`).join("\n"));
  const halls: string[] = [];
  for (let i = 0; i < 50; i++) {
    const { rows } = await t.pg.query<{ id: string }>(
      `insert into public.venue_profiles (name, address_line, city, city_key, latitude, longitude) values ($1, '1 Main St', 'Toronto', 'toronto', $2, $3) returning id`,
      [`Hall ${String(i).padStart(2, "0")}`, 43.64 + i / 1000, -79.38],
    );
    await t.pg.query("insert into public.venue_profile_owners (venue_id, user_id) values ($1, $2)", [rows[0].id, owners[i % 5]]);
    halls.push(rows[0].id);
  }
  for (const [i, hall] of halls.entries()) {
    for (let k = 0; k < 3; k++) await t.post(hall, { title: `Event ${i}.${k}`, startsAt: START + (k * 50 + i + 1) * 60 * 60 * 1000 });
  }
  await t.runout("hall00evt1", { name: "Hall 0 event", entryFee: 20, cap: 8, confirmed: [] });
  await t.pg.query("update public.venue_events set event_id = 'hall00evt1' where title = 'Event 0.0'");

  // Count the store's reads: the finder, one events read, one summaries read.
  const calls: string[] = [];
  const venues = t.store.venues!;
  const counted: Store = {
    ...t.store,
    venues: {
      ...venues,
      findInCity: (...a) => (calls.push("findInCity"), venues.findInCity(...a)),
      get: (...a) => (calls.push("get"), venues.get(...a)),
      upcomingEvents: (...a) => (calls.push("upcomingEvents"), venues.upcomingEvents(...a)),
    },
    readSignupSummary: (...a) => (calls.push("readSignupSummary"), t.store.readSignupSummary(...a)),
    readSignupSummaries: (...a) => (calls.push("readSignupSummaries"), t.store.readSignupSummaries!(...a)),
  };
  const started = Date.now();
  const response = await handleUpcoming(new Request("http://localhost/api/v1/events/upcoming?city=Toronto", { headers: { "x-real-ip": "203.0.113.60" } }), { ...t.deps, store: counted });
  const ms = Date.now() - started;
  const body = (await response.json()) as { data: UpcomingReply };
  assert.equal(response.status, 200);
  assert.deepEqual(calls, ["findInCity", "upcomingEvents", "readSignupSummaries"]);
  assert.equal(body.data.halls, 50);
  assert.equal(body.data.events.length, MAX_UPCOMING);
  assert.equal(body.data.truncated, true);
  assert.equal(body.data.events[0].title, "Event 0.0");
  assert.equal(body.data.events[0].runout?.spotsLeft, 8);
  const starts = body.data.events.map((e) => Date.parse(e.startsAt));
  assert.deepEqual(starts, [...starts].sort((a, b) => a - b));
  // PGlite in one process: generous, but catches a read per hall or per event.
  assert.ok(ms < 5_000, `took ${ms} ms`);
  assert.equal(response.headers.get("cache-control"), UPCOMING_CACHE_CONTROL);
  assert.match(UPCOMING_CACHE_CONTROL, /^public, max-age=0, s-maxage=\d+$/);

  // A sign-in is ignored (the answer is the same for everyone and may be cached).
  const signed = await t.get("?city=Toronto", { authorization: "Bearer not-a-token" });
  assert.equal(signed.status, 200);
  await t.pg.close();
});

test("rate limit like the finder's, off without a database or secret, and the log keeps no location", async () => {
  const t = await setup();
  await t.list();
  for (let i = 0; i < PUBLIC_READS_PER_MINUTE; i++) assert.equal((await t.get("?city=Toronto", { ip: "203.0.113.77" })).status, 200);
  const over = await t.get("?city=Toronto", { ip: "203.0.113.77" });
  assert.equal(over.status, 429);
  assert.equal(over.body.error?.code, "rate-limited");
  assert.ok(Number(over.headers.get("retry-after")) > 0);
  assert.equal(over.headers.get("cache-control"), "no-store");
  // Another connection is not held up.
  assert.equal((await t.get("?city=Toronto", { ip: "203.0.113.78" })).status, 200);
  t.tick(61_000);
  assert.equal((await t.get("?city=Toronto", { ip: "203.0.113.77" })).status, 200);

  await t.get("?latitude=43.6510&longitude=-79.3800");
  assert.ok(t.logs.length > 0);
  assert.ok(t.logs.every((l) => l.route === "GET /api/v1/events/upcoming" && !JSON.stringify(l).includes("43.65")));

  for (const deps of [{ ...t.deps, store: null }, { ...t.deps, limits: null }]) {
    const r = await handleUpcoming(new Request("http://localhost/api/v1/events/upcoming?city=Toronto"), deps);
    assert.equal(r.status, 503);
    assert.equal(((await r.json()) as { error: ApiError }).error.code, "use-legacy");
  }
  await t.pg.close();
});

test("checkUpcomingDates and inWindow on their own", () => {
  const now = START;
  assert.deepEqual(checkUpcomingDates({ from: null, to: null, game: null }, now), { from: now, to: now + 60 * DAY, game: null });
  assert.deepEqual(checkUpcomingDates({ from: "", to: "", game: " 8-ball " }, now), { from: now, to: now + 60 * DAY, game: "8-ball" });
  assert.equal(checkUpcomingDates({ from: "2027-01-08T19:00:00-05:00", to: null, game: null }, now).from, Date.parse("2027-01-09T00:00:00Z"));
  assert.throws(() => checkUpcomingDates({ from: "2027-13-45", to: null, game: null }, now), Refused);
  // An event with no end counts for 6 hours after its start.
  assert.equal(inWindow({ startsAt: iso(now - 5 * 60 * 60 * 1000), endsAt: null }, now, now + DAY), true);
  assert.equal(inWindow({ startsAt: iso(now - 7 * 60 * 60 * 1000), endsAt: null }, now, now + DAY), false);
  assert.equal(inWindow({ startsAt: iso(now + 2 * DAY), endsAt: null }, now, now + DAY), false);
  assert.equal(inWindow({ startsAt: iso(now + DAY), endsAt: null }, now, now + DAY), true);
});
