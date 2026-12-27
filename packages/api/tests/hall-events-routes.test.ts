// A hall's one upcoming list, through the server, against PGlite built from the real
// migrations, as runout_server. The journeys: a director's Runout event put at a hall shows
// on the hall's page (web and phone read the same route) and on the upcoming events page by
// itself, with its sign-up summary; what the hall's staff posted by hand stays beside it; a
// post of a Runout event at the hall is folded into that event's row; the hall's owner can't
// hand-post a Runout event that is at a hall; the owner (only) is told about Runout events at
// the hall that have no date. Privacy: nobody learns who put an event at the hall, the
// director's private fields, or anything about events at other halls.

import test from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import type { Store } from "@runout/db/server";
import { handleUpcoming, handleVenueFinder } from "../src/server/index.ts";
import { RUNOUT_ELSEWHERE, RUNOUT_HERE } from "../src/server/venue-finder.ts";
import type { ApiError } from "../src/contract.ts";
import type { VenueDetailReply } from "../src/venue-finder-contract.ts";
import type { UpcomingReply } from "../src/upcoming-contract.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const OWNER = "00000000-0000-4000-8000-0000000004a1";
const OTHER = "00000000-0000-4000-8000-0000000004b2";
const ADMIN = "00000000-0000-4000-8000-0000000004c3";
const DIRECTOR = "00000000-0000-4000-8000-0000000004d4";
const SHY_ACCOUNT = "00000000-0000-4000-8000-0000000004e1";
const BACK_ACCOUNT = "00000000-0000-4000-8000-0000000004e2";
// Friday 2026-12-18 20:00 in Toronto.
const START = Date.parse("2026-12-19T01:00:00Z");
const HOUR = 60 * 60 * 1000;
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

type Sent = { status: number; body: { data?: unknown; error?: ApiError } };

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
    insert into auth.users (id) values ('${OWNER}'), ('${OTHER}'), ('${ADMIN}'), ('${DIRECTOR}');
    insert into public.accounts (user_id, display_name) values ('${OWNER}', 'Sam'), ('${OTHER}', 'Oli'), ('${ADMIN}', 'Ada'), ('${DIRECTOR}', 'Dee');
    insert into public.account_roles (user_id, role) values ('${OWNER}', 'venue_staff'), ('${OTHER}', 'venue_staff'), ('${ADMIN}', 'admin');
    insert into venue.venues (id, name, timezone) values ('${SHY_ACCOUNT}', 'Shy Lounge', 'America/Toronto'), ('${BACK_ACCOUNT}', 'Back Room', 'America/Toronto');
  `);
  let clock = START;
  const store: Store = pgliteStore(pg);
  const deps = { store, limits: { secret: LIMITS_SECRET }, auth: { issuer: ISSUER, jwks: keys.jwks, secret: null }, now: () => clock };
  const venue = async (method: string, path: string, init: { body?: unknown; user?: string } = {}): Promise<Sent> => {
    const headers: Record<string, string> = { "x-real-ip": "203.0.113.20" };
    if (init.user) headers.authorization = `Bearer ${await token(init.user, clock)}`;
    if (init.body !== undefined) headers["content-type"] = "application/json";
    const r = await handleVenueFinder(new Request(`http://localhost${path}`, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) }), deps);
    return { status: r.status, body: await r.json() };
  };
  const upcoming = async (query: string): Promise<Sent> => {
    const r = await handleUpcoming(new Request(`http://localhost/api/v1/events/upcoming${query}`, { headers: { "x-real-ip": "203.0.113.21" } }), deps);
    return { status: r.status, body: await r.json() };
  };
  const list = async (user: string, over: Record<string, unknown> = {}) => {
    const r = await venue("POST", "/api/v1/venue-profiles", { user, body: profile(over) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return (r.body.data as { id: string }).id;
  };
  /** The hall page linked to the venue account behind it (0191's column), as its owner's link would leave it. */
  const link = (hall: string, account: string) => pg.query("update public.venue_profiles set venue_id = $2::uuid where id = $1::uuid", [hall, account]);
  /** A director's Runout event: its public copy, its private key, sign-ups, and (optionally) the hall it is at. */
  const runout = async (id: string, state: Record<string, unknown>, at: string | null, signups: { cap: number | null; confirmed: string[] } | null = null) => {
    await pg.query("insert into public.tournaments (id, state) values ($1, $2::jsonb)", [id, JSON.stringify({ v: 3, id, entryFee: 20, seed: `SEED-${id}`, ...state })]);
    await pg.query("insert into public.tournament_keys (id, key_hash) values ($1, $2)", [id, `HASH-${id}`]);
    if (signups) {
      await pg.query("insert into public.signup_settings (event_id, open, cap) values ($1, true, $2)", [id, signups.cap]);
      let n = 0;
      for (const name of signups.confirmed) {
        await pg.query("insert into public.registrations (event_id, name, phone, email, source, status) values ($1, $2, $3, $4, 'signup', 'confirmed')", [
          id,
          name,
          `+1416555${String(7000 + n)}`,
          `player${n++}@example.com`,
        ]);
      }
    }
    if (at) await pg.query("insert into public.event_venues (event_id, venue_id, set_by) values ($1, $2::uuid, $3::uuid)", [id, at, DIRECTOR]);
  };
  return { pg, store, venue, upcoming, list, link, runout, tick: (ms: number) => (clock += ms) };
}

const detail = (s: Sent) => s.body.data as VenueDetailReply;
const ups = (s: Sent) => s.body.data as UpcomingReply;

async function hallWithEvents() {
  const t = await setup();
  const shy = await t.list(OWNER);
  const back = await t.list(OTHER, { name: "Back Room", addressLine: "9 Queen St E" });
  await t.link(shy, SHY_ACCOUNT);
  await t.link(back, BACK_ACCOUNT);
  // At Shy: a lives event on Sunday (a day, no time), a team event Monday 19:00, one with no date,
  // one called off, one finished, one from last week.
  await t.runout("sunday01", { name: "Sunday 9-Ball", date: "2026-12-20", status: "setup" }, SHY_ACCOUNT, { cap: 16, confirmed: ["Ann Lee", "Bob Ray"] });
  await t.runout("monteam1", { v: 1, kind: "team", name: "Monday Scotch Doubles", date: "2026-12-21", startTime: "19:00", teams: [] }, SHY_ACCOUNT);
  await t.runout("nodate01", { name: "Some night", date: "", status: "setup" }, SHY_ACCOUNT);
  await t.runout("calledof", { name: "Called off", date: "2026-12-22", status: "setup", cancelled: { at: START, reason: "snow" } }, SHY_ACCOUNT);
  await t.runout("finished", { name: "Finished", date: "2026-12-18", status: "done" }, SHY_ACCOUNT);
  await t.runout("lastweek", { name: "Last week", date: "2026-12-11", status: "setup" }, SHY_ACCOUNT);
  // At Back Room, and at no hall.
  await t.runout("backroom", { name: "Back Room Open", date: "2026-12-20", status: "setup" }, BACK_ACCOUNT);
  await t.runout("nohall01", { name: "Garage Open", date: "2026-12-23", status: "setup" }, null);
  return { t, shy, back };
}

test("hall page: one list, Runout events by themselves and the hall's posts beside them, in start order", async () => {
  const { t, shy } = await hallWithEvents();
  // The hall posts its own league night, and (as before this change) the Sunday event by its code with a note.
  const league = await t.venue("POST", `/api/v1/venue-profiles/${shy}/events`, { user: OWNER, body: { title: "League night", startsAt: iso(START + 22 * HOUR), note: "Teams of 5" } });
  assert.equal(league.status, 200, JSON.stringify(league.body));
  const { rows } = await t.pg.query<{ id: string }>(
    "insert into public.venue_events (venue_id, title, starts_at, event_id, note) values ($1, 'Sunday nine ball', $2, 'sunday01', 'Cash only') returning id::text as id",
    [shy, iso(START + 40 * HOUR)],
  );
  const oldPost = rows[0].id;

  const pub = detail(await t.venue("GET", `/api/v1/venue-profiles/${shy}`));
  assert.deepEqual(
    pub.events.map((e) => [e.kind, e.title, e.eventId, e.day]),
    [
      ["posted", "League night", null, null],
      ["runout", "Sunday 9-Ball", "sunday01", "2026-12-20"],
      ["runout", "Monday Scotch Doubles", "monteam1", null],
    ],
  );
  const sunday = pub.events[1];
  assert.equal(sunday.id, "runout-sunday01");
  assert.equal(sunday.note, "Cash only", "the old post's note stays on the event's row");
  assert.deepEqual(sunday.postedIds, [oldPost]);
  assert.equal(pub.events[2].startsAt, "2026-12-22T00:00:00.000Z", "19:00 on the 21st in Toronto");
  assert.deepEqual(pub.events[0].postedIds, [(league.body.data as { id: string }).id]);
  // The undated event is the owner's to know about, not the public's.
  assert.equal(pub.undatedRunout, 0);
  assert.equal(pub.canEdit, false);
  const own = detail(await t.venue("GET", `/api/v1/venue-profiles/${shy}`, { user: OWNER }));
  assert.equal(own.undatedRunout, 1);
  assert.deepEqual(own.events, pub.events, "the owner sees the same list as everyone");
  assert.equal(detail(await t.venue("GET", `/api/v1/venue-profiles/${shy}`, { user: ADMIN })).undatedRunout, 1);
  assert.equal(detail(await t.venue("GET", `/api/v1/venue-profiles/${shy}`, { user: OTHER })).undatedRunout, 0);

  // The owner removes the old post: the event stays listed (by itself), without the post's note.
  assert.equal((await t.venue("DELETE", `/api/v1/venue-profiles/${shy}/events/${oldPost}`, { user: OWNER })).status, 200);
  const after = detail(await t.venue("GET", `/api/v1/venue-profiles/${shy}`)).events.find((e) => e.eventId === "sunday01")!;
  assert.deepEqual([after.kind, after.note, after.postedIds], ["runout", "", []]);
  // A Runout row has no post to delete: its id is never a post's.
  assert.equal((await t.venue("DELETE", `/api/v1/venue-profiles/${shy}/events/runout-sunday01`, { user: OWNER })).status, 404);

  // Taken off the hall (event_venues row gone): it leaves the hall's list.
  await t.pg.query("delete from public.event_venues where event_id = 'sunday01'");
  assert.equal(detail(await t.venue("GET", `/api/v1/venue-profiles/${shy}`)).events.some((e) => e.eventId === "sunday01"), false);
  // On its own day it is still listed; the day after, gone.
  t.tick(24 * HOUR * 2 + 4 * HOUR); // Monday 00:00 in Toronto.
  assert.deepEqual(detail(await t.venue("GET", `/api/v1/venue-profiles/${shy}`)).events.map((e) => e.eventId), ["monteam1"]);
  t.tick(24 * HOUR);
  assert.deepEqual(detail(await t.venue("GET", `/api/v1/venue-profiles/${shy}`)).events, []);
  await t.pg.close();
});

test("a hall page with no venue account linked shows only its posts; linking it brings its Runout events in", async () => {
  const t = await setup();
  const shy = await t.list(OWNER);
  await t.runout("sunday01", { name: "Sunday 9-Ball", date: "2026-12-20", status: "setup" }, SHY_ACCOUNT);
  assert.deepEqual(detail(await t.venue("GET", `/api/v1/venue-profiles/${shy}`)).events, []);
  assert.equal(detail(await t.venue("GET", `/api/v1/venue-profiles/${shy}`, { user: OWNER })).undatedRunout, 0);
  await t.link(shy, SHY_ACCOUNT);
  assert.deepEqual(detail(await t.venue("GET", `/api/v1/venue-profiles/${shy}`)).events.map((e) => e.title), ["Sunday 9-Ball"]);
  await t.pg.close();
});

test("owners can't hand-post a Runout event that is at a hall: at this one it is listed already, at another it isn't theirs", async () => {
  const { t, shy } = await hallWithEvents();
  const tryPost = (eventId: string) =>
    t.venue("POST", `/api/v1/venue-profiles/${shy}/events`, { user: OWNER, body: { title: "Typed in", startsAt: iso(START + 30 * HOUR), eventId } });
  const here = await tryPost("SUNDAY01");
  assert.equal(here.status, 409);
  assert.equal(here.body.error?.code, "conflict");
  assert.equal(here.body.error?.message, RUNOUT_HERE);
  assert.deepEqual(here.body.error?.fields.map((f) => f.path), ["eventId"]);
  const elsewhere = await tryPost("backroom");
  assert.equal(elsewhere.status, 409);
  assert.equal(elsewhere.body.error?.message, RUNOUT_ELSEWHERE);
  assert.equal(elsewhere.body.error?.message.includes("Back Room"), false, "the other hall isn't named");
  // An undated or finished Runout event at this hall is still at this hall.
  assert.equal((await tryPost("nodate01")).body.error?.message, RUNOUT_HERE);
  assert.equal((await tryPost("finished")).body.error?.message, RUNOUT_HERE);
  // Nothing was written by the refusals.
  const { rows } = await t.pg.query<{ n: number }>("select count(*)::int as n from public.venue_events");
  assert.equal(rows[0].n, 0);
  // A Runout event at no hall (or a code nobody uses) can still be posted, as before.
  assert.equal((await tryPost("nohall01")).status, 200);
  assert.equal((await tryPost("zzzzzzzz")).status, 200);
  const list = detail(await t.venue("GET", `/api/v1/venue-profiles/${shy}`)).events;
  assert.deepEqual(list.filter((e) => e.kind === "posted").map((e) => e.eventId).sort(), ["nohall01", "zzzzzzzz"]);
  // Someone who isn't the hall's owner is still refused first, without learning where an event is.
  const stranger = await t.venue("POST", `/api/v1/venue-profiles/${shy}/events`, { user: OTHER, body: { title: "x", startsAt: iso(START + 30 * HOUR), eventId: "backroom" } });
  assert.equal(stranger.status, 403);
  assert.equal(stranger.body.error?.message.includes("another hall"), false);
  await t.pg.close();
});

test("upcoming events page: each hall's one list, Runout events included even at a hall with no posts, the window applied per hall", async () => {
  const { t, shy } = await hallWithEvents();
  await t.venue("POST", `/api/v1/venue-profiles/${shy}/events`, { user: OWNER, body: { title: "League night", startsAt: iso(START + 22 * HOUR) } });
  const r = await t.upcoming("?city=Toronto");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const got = ups(r);
  assert.deepEqual(
    got.events.map((e) => [e.kind, e.title, e.hall.name, e.day]),
    [
      ["posted", "League night", "Shy Lounge", null],
      ["runout", "Back Room Open", "Back Room", "2026-12-20"],
      ["runout", "Sunday 9-Ball", "Shy Lounge", "2026-12-20"],
      ["runout", "Monday Scotch Doubles", "Shy Lounge", null],
    ],
  );
  // The Runout row carries the sign-up summary (count only), and opens the event.
  const sunday = got.events.find((e) => e.eventId === "sunday01")!;
  assert.equal(sunday.id, "runout-sunday01");
  assert.deepEqual([sunday.runout?.confirmed, sunday.runout?.spotsLeft, sunday.runout?.entryFee], [2, 14, 20]);
  // The same rows as each hall's own page, in the same order.
  const page = detail(await t.venue("GET", `/api/v1/venue-profiles/${shy}`)).events.map((e) => e.id);
  assert.deepEqual(got.events.filter((e) => e.hall.id === shy).map((e) => e.id), page);
  // A day-only event counts until the end of its day: a window that starts Sunday 23:00 keeps it.
  const late = ups(await t.upcoming(`?city=Toronto&from=${encodeURIComponent("2026-12-20T23:00:00-05:00")}`));
  assert.deepEqual(late.events.map((e) => e.eventId), ["backroom", "sunday01", "monteam1"]);
  // A window that ends before Sunday leaves it out.
  const soon = ups(await t.upcoming(`?city=Toronto&to=${encodeURIComponent("2026-12-19T23:59:00-05:00")}`));
  assert.deepEqual(soon.events.map((e) => e.title), ["League night"]);
  // A hidden hall's Runout events never show.
  await t.pg.query("update public.venue_profiles set hidden = true where name = 'Back Room'");
  assert.equal(ups(await t.upcoming("?city=Toronto")).events.some((e) => e.eventId === "backroom"), false);
  await t.pg.close();
});

test("upcoming: one more read only when a hall is linked to a venue account, never one per hall", async () => {
  const { t } = await hallWithEvents();
  const calls: string[] = [];
  const venues = t.store.venues!;
  const counted: Store = {
    ...t.store,
    venues: {
      ...venues,
      findInCity: (...a) => (calls.push("findInCity"), venues.findInCity(...a)),
      get: (...a) => (calls.push("get"), venues.get(...a)),
      upcomingEvents: (...a) => (calls.push("upcomingEvents"), venues.upcomingEvents(...a)),
      runoutAt: (...a) => (calls.push(`runoutAt ${a[0].length}`), venues.runoutAt(...a)),
    },
    readSignupSummary: (...a) => (calls.push("readSignupSummary"), t.store.readSignupSummary(...a)),
    readSignupSummaries: (...a) => (calls.push("readSignupSummaries"), t.store.readSignupSummaries!(...a)),
  };
  const r = await handleUpcoming(new Request("http://localhost/api/v1/events/upcoming?city=Toronto", { headers: { "x-real-ip": "203.0.113.22" } }), {
    store: counted,
    limits: { secret: LIMITS_SECRET },
    now: () => START,
  });
  assert.equal(r.status, 200);
  assert.deepEqual(calls, ["findInCity", "upcomingEvents", "runoutAt 2", "readSignupSummaries"]);
  await t.pg.close();
});

test("privacy: the hall page and the upcoming page carry only the event's public name, day and sign-up counts", async () => {
  const { t, shy, back } = await hallWithEvents();
  const answers = [
    await t.venue("GET", `/api/v1/venue-profiles/${shy}`),
    await t.venue("GET", `/api/v1/venue-profiles/${shy}`, { user: OWNER }),
    await t.venue("GET", `/api/v1/venue-profiles/${shy}`, { user: ADMIN }),
    await t.venue("GET", `/api/v1/venue-profiles/${back}`),
    await t.upcoming("?city=Toronto"),
    await t.upcoming("?latitude=43.65&longitude=-79.38&radiusKm=50"),
  ];
  for (const a of answers) {
    assert.equal(a.status, 200);
    const text = JSON.stringify(a.body);
    // Who put an event at the hall, the director's account, the hall's owners and staff.
    for (const id of [DIRECTOR, OWNER, OTHER, ADMIN]) assert.equal(text.includes(id), false, `user id ${id} leaked`);
    // The director's private fields: key hashes and draw seeds.
    assert.doesNotMatch(text, /HASH-|SEED-|key_?hash|seed/i);
    // Players' names, phones and emails on the sign-up list.
    assert.doesNotMatch(text, /Ann Lee|Bob Ray|example\.com|\+1416555/);
    // Called off, finished, past and undated events, and the one at no hall.
    assert.doesNotMatch(text, /calledof|finished|lastweek|nodate01|nohall01|Garage Open/);
  }
  // Each hall's page lists only its own events.
  assert.deepEqual(detail(answers[3]).events.map((e) => e.eventId), ["backroom"]);
  assert.equal(JSON.stringify(answers[0].body).includes("backroom"), false);
  // A hidden hall's page is still no such hall for the public, its events with it.
  await t.pg.query("update public.venue_profiles set hidden = true where id = $1::uuid", [shy]);
  const hidden = await t.venue("GET", `/api/v1/venue-profiles/${shy}`);
  assert.equal(hidden.status, 404);
  assert.equal(JSON.stringify(hidden.body).includes("sunday01"), false);
  await t.pg.close();
});

test("finder: each hall card counts what its page lists (posts and Runout events, folded posts once); no extra read without a linked hall", async () => {
  const { t, shy } = await hallWithEvents();
  await t.venue("POST", `/api/v1/venue-profiles/${shy}/events`, { user: OWNER, body: { title: "League night", startsAt: iso(START + 22 * HOUR) } });
  await t.pg.query("insert into public.venue_events (venue_id, title, starts_at, event_id) values ($1, 'Sunday copy', $2, 'sunday01')", [shy, iso(START + 40 * HOUR)]);
  const count = (s: Sent) => Object.fromEntries((s.body.data as { results: { name: string; upcomingEvents: number }[] }).results.map((r) => [r.name, r.upcomingEvents]));
  // Shy: League night, Sunday 9-Ball (its copy folded in), Monday Scotch Doubles. Back Room: its open.
  assert.deepEqual(count(await t.venue("GET", "/api/v1/finder?city=Toronto")), { "Back Room": 1, "Shy Lounge": 3 });
  assert.deepEqual(count(await t.venue("GET", "/api/v1/finder?latitude=43.65&longitude=-79.38&radiusKm=50")), { "Back Room": 1, "Shy Lounge": 3 });
  assert.equal(detail(await t.venue("GET", `/api/v1/venue-profiles/${shy}`)).events.length, 3);

  // A city with no linked hall: the finder's own count, and no Runout read at all.
  const lone = await t.list(OWNER, { name: "Hamilton Cue", city: "Hamilton", latitude: 43.2557, longitude: -79.8711 });
  await t.venue("POST", `/api/v1/venue-profiles/${lone}/events`, { user: OWNER, body: { title: "Open", startsAt: iso(START + 22 * HOUR) } });
  const venues = t.store.venues!;
  const calls: string[] = [];
  const counted = { ...venues, runoutAt: (...a: Parameters<typeof venues.runoutAt>) => (calls.push("runoutAt"), venues.runoutAt(...a)) };
  const { findVenues } = await import("../src/server/venue-finder.ts");
  const found = await findVenues(counted, { city: "Hamilton", latitude: null, longitude: null, radiusKm: null }, START);
  assert.ok(found.ok);
  assert.deepEqual(found.reply.results.map((r) => [r.name, r.upcomingEvents]), [["Hamilton Cue", 1]]);
  assert.deepEqual(calls, []);
  await t.pg.close();
});

test("a lives night still running after the hall's midnight stays on its page (marked live) and on the upcoming page", async () => {
  const { t, shy } = await hallWithEvents();
  await t.runout("livenite", { name: "Friday Lives", date: "2026-12-18", status: "running" }, SHY_ACCOUNT);
  await t.runout("setupfri", { name: "Never started", date: "2026-12-18", status: "setup" }, SHY_ACCOUNT);
  const before = detail(await t.venue("GET", `/api/v1/venue-profiles/${shy}`)).events.find((e) => e.eventId === "livenite");
  assert.equal(before?.live, true);
  // Saturday 01:30 in Toronto: past the hall's midnight, the night is still going.
  t.tick(5.5 * HOUR);
  const page = detail(await t.venue("GET", `/api/v1/venue-profiles/${shy}`)).events;
  assert.deepEqual(page.map((e) => [e.eventId, e.live ?? false]), [
    ["livenite", true],
    ["sunday01", false],
    ["monteam1", false],
  ]);
  const up = ups(await t.upcoming("?city=Toronto"));
  assert.deepEqual(up.events.filter((e) => e.hall.id === shy).map((e) => e.eventId), ["livenite", "sunday01", "monteam1"]);
  // A window that starts tomorrow doesn't pull in tonight's live night.
  const tomorrow = ups(await t.upcoming(`?city=Toronto&from=${encodeURIComponent("2026-12-20T00:00:00-05:00")}`));
  assert.equal(tomorrow.events.some((e) => e.eventId === "livenite"), false);
  // Once its director finishes it, it leaves the list.
  await t.pg.query(`update public.tournaments set state = jsonb_set(state, '{status}', '"done"') where id = 'livenite'`);
  assert.equal(detail(await t.venue("GET", `/api/v1/venue-profiles/${shy}`)).events.some((e) => e.eventId === "livenite"), false);
  await t.pg.close();
});

test("one hall with a stored time zone that isn't one: the city's finder and upcoming page still answer, that hall read in the default zone", async () => {
  const { t, shy, back } = await hallWithEvents();
  // Saves check the zone; the database only checks its length.
  await t.pg.query("update public.venue_profiles set timezone = 'Mars/Olympus_Mons' where id = $1::uuid", [back]);
  const finder = await t.venue("GET", "/api/v1/finder?city=Toronto");
  assert.equal(finder.status, 200, JSON.stringify(finder.body));
  const count = Object.fromEntries((finder.body.data as { results: { name: string; upcomingEvents: number }[] }).results.map((r) => [r.name, r.upcomingEvents]));
  assert.deepEqual(count, { "Back Room": 1, "Shy Lounge": 2 });
  const near = await t.venue("GET", "/api/v1/finder?latitude=43.65&longitude=-79.38&radiusKm=50");
  assert.equal(near.status, 200, JSON.stringify(near.body));
  const up = await t.upcoming("?city=Toronto");
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.deepEqual(ups(up).events.map((e) => [e.eventId, e.hall.name, e.hall.timezone]), [
    ["backroom", "Back Room", "America/Toronto"],
    ["sunday01", "Shy Lounge", "America/Toronto"],
    ["monteam1", "Shy Lounge", "America/Toronto"],
  ]);
  // The hall's own page answers too, its list read in the default zone.
  const page = await t.venue("GET", `/api/v1/venue-profiles/${back}`);
  assert.equal(page.status, 200, JSON.stringify(page.body));
  assert.deepEqual(detail(page).events.map((e) => [e.eventId, e.startsAt]), [["backroom", "2026-12-20T05:00:00.000Z"]]);
  assert.equal((await t.venue("GET", `/api/v1/venue-profiles/${shy}`)).status, 200);
  await t.pg.close();
});

test("a hall's old hand post of a Runout event at the hall that was called off is hidden with it, on the page, the finder and the upcoming page", async () => {
  const { t, shy } = await hallWithEvents();
  // Posted by hand before this change (the route now refuses it), with its own title and note.
  await t.pg.query("insert into public.venue_events (venue_id, title, starts_at, event_id, note) values ($1, 'Tuesday snow open', $2, 'calledof', 'Bring a cue')", [
    shy,
    iso(START + 96 * HOUR),
  ]);
  await t.venue("POST", `/api/v1/venue-profiles/${shy}/events`, { user: OWNER, body: { title: "League night", startsAt: iso(START + 22 * HOUR) } });
  const page = detail(await t.venue("GET", `/api/v1/venue-profiles/${shy}`, { user: OWNER }));
  assert.deepEqual(page.events.map((e) => e.title), ["League night", "Sunday 9-Ball", "Monday Scotch Doubles"]);
  assert.equal(page.undatedRunout, 1, "the called-off event isn't counted as waiting for a date");
  const count = Object.fromEntries(((await t.venue("GET", "/api/v1/finder?city=Toronto")).body.data as { results: { name: string; upcomingEvents: number }[] }).results.map((r) => [r.name, r.upcomingEvents]));
  assert.equal(count["Shy Lounge"], 3);
  const up = JSON.stringify((await t.upcoming("?city=Toronto")).body);
  assert.doesNotMatch(up, /Tuesday snow open|Bring a cue|calledof/);
  await t.pg.close();
});
