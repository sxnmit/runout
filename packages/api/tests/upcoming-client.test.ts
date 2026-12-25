// The web's upcoming events client (upcoming-client.ts): the address it builds, the browser's
// read, and the /events page's server render (visitorRequest) through the real route against
// PGlite built from the migrations. The journeys: a player opens /events?city=Toronto and
// gets exactly what the browser would; Near me sends only a rounded location from the
// browser; nobody gets more by being signed in, nothing of the visitor's but their address
// reaches the route, and the visitor is counted against their own address's limit.

import test from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import { handleUpcoming, handleVenueFinder, PUBLIC_READS_PER_MINUTE, type UpcomingDeps, type UpcomingRequestLog } from "../src/server/index.ts";
import {
  DEFAULT_WINDOW_DAYS,
  fetchUpcoming,
  radiusKm,
  readUpcoming,
  roundCoordinate,
  upcomingQuery,
  UPCOMING_ROUTE,
  VISITOR_HEADERS,
  visitorRequest,
  windowDays,
} from "../src/upcoming-client.ts";
import type { UpcomingReply } from "../src/upcoming-contract.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const STAFF = "00000000-0000-4000-8000-0000000003b1";
// Friday 2026-12-18 20:00 in Toronto.
const START = Date.parse("2026-12-19T01:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();
/** JSON without random ids, so a search for phone digits can't match a UUID by chance. */
/** A request's header names, sorted (forEach: this package's types have no Headers.keys()). */
const names = (h: Headers) => {
  const out: string[] = [];
  h.forEach((_value, name) => out.push(name));
  return out.sort();
};
const plain = (v: unknown) => JSON.stringify(v, (k, x) => (k === "id" || k === "eventId" || k === "requestId" ? undefined : x));

test("the address: a city or a point rounded to about 1 km, and the window's end rounded up to the hour", () => {
  const city = new URLSearchParams(upcomingQuery({ kind: "city", city: "  Toronto " }, 30, START + 1234));
  assert.deepEqual([...city.keys()].sort(), ["city", "to"]);
  assert.equal(city.get("city"), "Toronto");
  assert.equal(city.get("to"), iso(START + 30 * DAY + 60 * 60 * 1000));
  // On the hour, the end stays there: the same address (and edge cache key) for the whole hour.
  assert.equal(new URLSearchParams(upcomingQuery({ kind: "city", city: "Toronto" }, 7, START)).get("to"), iso(START + 7 * DAY));

  const near = new URLSearchParams(upcomingQuery({ kind: "near", latitude: 43.653226, longitude: -79.383184, radiusKm: 10 }, 7, START));
  assert.deepEqual([...near.keys()].sort(), ["latitude", "longitude", "radiusKm", "to"]);
  assert.equal(near.get("latitude"), "43.65");
  assert.equal(near.get("longitude"), "-79.38");
  assert.equal(near.get("radiusKm"), "10");
  // Never a game (events have none yet) or a from (the route reads now).
  assert.equal(near.get("game"), null);
  assert.equal(near.get("from"), null);
  assert.equal(roundCoordinate(43.655), 43.66);
  assert.equal(roundCoordinate(-0.004), -0);
});

test("a window and a distance come only from the phone's choices", () => {
  for (const [raw, days] of [["7", 7], ["30", 30], ["60", 60], [" 60 ", 60], [60, 60], ["90", DEFAULT_WINDOW_DAYS], ["-7", DEFAULT_WINDOW_DAYS], ["7.5", DEFAULT_WINDOW_DAYS], [undefined, DEFAULT_WINDOW_DAYS], ["", DEFAULT_WINDOW_DAYS]] as const) {
    assert.equal(windowDays(raw), days, String(raw));
  }
  assert.equal(DEFAULT_WINDOW_DAYS, 30);
  for (const km of [5, 10, 25, 50, 100]) assert.equal(radiusKm(String(km)), km);
  for (const bad of ["250", "0", "x", null]) assert.equal(radiusKm(bad), 25);
});

test("the browser's read sends no sign-in and no cookies, and answers in plain words when it fails", async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const answer = (status: number, body: unknown) => async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
  const data = { mode: "near", city: null, from: iso(START), to: iso(START + DAY), game: null, gameApplied: false, halls: 0, events: [], truncated: false } satisfies UpcomingReply;
  const ok = await fetchUpcoming({ kind: "near", latitude: 43.65111, longitude: -79.38099, radiusKm: 25 }, 7, START, { fetch: answer(200, { data }) as typeof fetch });
  assert.deepEqual(ok, { ok: true, data });
  const sent = seen[0];
  assert.ok(sent.url.startsWith(`${UPCOMING_ROUTE}?`));
  assert.match(sent.url, /latitude=43\.65&longitude=-79\.38&radiusKm=25&to=/);
  assert.doesNotMatch(sent.url, /43\.651|79\.380/);
  assert.equal(sent.init.credentials, "omit");
  assert.equal(sent.init.headers, undefined);
  assert.equal(sent.init.method, "GET");

  const off = await fetchUpcoming({ kind: "city", city: "Toronto" }, 30, START, { fetch: answer(503, { error: { code: "use-legacy", message: "x", requestId: "r", fields: [] } }) as typeof fetch });
  assert.deepEqual(off, { ok: false, code: "use-legacy", message: "Upcoming events aren't switched on here yet.", field: null, status: 503 });
  const limited = await fetchUpcoming({ kind: "city", city: "Toronto" }, 30, START, {
    fetch: answer(429, { error: { code: "rate-limited", message: "Too many event searches from this connection. Try again in a minute.", requestId: "r", fields: [] } }) as typeof fetch,
  });
  assert.equal(limited.ok, false);
  assert.equal(!limited.ok && limited.message, "Too many event searches from this connection. Try again in a minute.");
  const odd = await fetchUpcoming({ kind: "city", city: "Toronto" }, 30, START, { fetch: (async () => new Response("<html>", { status: 502 })) as typeof fetch });
  assert.equal(!odd.ok && odd.code, "bad-reply");
  const down = await fetchUpcoming({ kind: "city", city: "Toronto" }, 30, START, {
    fetch: (async () => {
      throw new TypeError("network");
    }) as typeof fetch,
  });
  assert.equal(!down.ok && down.code, "offline");

  // A cancelled read (a newer search) and a read that takes too long both end, never hang.
  const hang = ((_url: string, init?: RequestInit) =>
    new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))) as typeof fetch;
  const cancel = new AbortController();
  const pending = fetchUpcoming({ kind: "city", city: "Toronto" }, 30, START, { fetch: hang }, cancel.signal);
  cancel.abort();
  assert.equal((await pending).ok, false);
  const slow = await fetchUpcoming({ kind: "city", city: "Toronto" }, 30, START, { fetch: hang, timeoutMs: 20 });
  assert.equal(!slow.ok && slow.code, "offline");
});

test("the server render passes on only the visitor's address, and only ever a city", () => {
  const incoming = new Headers({
    "x-real-ip": "203.0.113.7",
    "x-forwarded-for": "203.0.113.7, 10.0.0.1",
    cookie: "sb-access-token=secret; runout-session=abc",
    authorization: "Bearer someone's-token",
    "user-agent": "Mozilla/5.0",
    referer: "https://example.com/from",
    "accept-language": "en-CA",
  });
  const r = visitorRequest("Toronto", 30, START, incoming);
  // The literal list, not VISITOR_HEADERS itself, so adding a header (a cookie) to it fails here.
  assert.deepEqual(names(r.headers), ["x-forwarded-for", "x-real-ip"]);
  assert.deepEqual([...VISITOR_HEADERS].sort(), ["x-forwarded-for", "x-real-ip"]);
  assert.equal(r.headers.get("x-real-ip"), "203.0.113.7");
  assert.equal(r.headers.get("x-forwarded-for"), "203.0.113.7, 10.0.0.1");
  assert.equal(r.method, "GET");
  const url = new URL(r.url);
  assert.equal(url.pathname, UPCOMING_ROUTE);
  assert.deepEqual([...url.searchParams.keys()].sort(), ["city", "to"]);
  // No address headers at all: nothing is made up for the visitor.
  assert.deepEqual(names(visitorRequest("Toronto", 30, START, new Headers()).headers), []);
});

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

async function setup() {
  const pg = await freshDatabase();
  await pg.exec(`
    insert into auth.users (id) values ('${STAFF}');
    insert into public.accounts (user_id, display_name) values ('${STAFF}', 'Sam');
    insert into public.account_roles (user_id, role) values ('${STAFF}', 'venue_staff');
  `);
  const store = pgliteStore(pg);
  const logs: UpcomingRequestLog[] = [];
  const deps: UpcomingDeps = { store, limits: { secret: LIMITS_SECRET }, now: () => START, log: (l) => logs.push(l) };
  const list = async (over: Record<string, unknown>) => {
    const response = await handleVenueFinder(
      new Request("http://localhost/api/v1/venue-profiles", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${await token(STAFF, START)}`, "x-real-ip": "198.51.100.1" },
        body: JSON.stringify({ addressLine: "1 King St W", city: "Toronto", region: "ON", latitude: 43.6487, longitude: -79.3774, hours: [null, null, null, null, null, null, null], tables: { "9ft": 4 }, ...over }),
      }),
      { store, limits: { secret: LIMITS_SECRET }, auth: { issuer: ISSUER, jwks: keys.jwks, secret: null }, now: () => START },
    );
    const body = (await response.json()) as { data: { id: string } };
    assert.equal(response.status, 200, JSON.stringify(body));
    return body.data.id;
  };
  const post = async (venue: string, title: string, startsAt: number, eventId: string | null = null) => {
    await pg.query("insert into public.venue_events (venue_id, title, starts_at, event_id) values ($1, $2, $3, $4)", [venue, title, iso(startsAt), eventId]);
  };
  const runout = async (id: string, names: string[]) => {
    await pg.query("insert into public.tournaments (id, state) values ($1, $2::jsonb)", [id, JSON.stringify({ id, name: "Friday 9-ball", date: "2026-12-20", entryFee: 25 })]);
    await pg.query("insert into public.signup_settings (event_id, open, cap) values ($1, true, 16)", [id]);
    let n = 0;
    for (const name of names) {
      await pg.query("insert into public.registrations (event_id, name, phone, source, status) values ($1, $2, $3, 'signup', 'confirmed')", [id, name, `+1416555${String(7000 + n++)}`]);
    }
  };
  /** The browser's read, as the app's catch-all would hand it over. */
  const browser = (search: Parameters<typeof fetchUpcoming>[0], days: number, ip: string) =>
    fetchUpcoming(search, days, START, {
      origin: "http://localhost",
      fetch: (async (url: string, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        headers.set("x-real-ip", ip);
        return handleUpcoming(new Request(url, { ...init, headers }), deps);
      }) as typeof fetch,
    });
  const page = async (city: string, days: number, incoming: Record<string, string>) => readUpcoming(await handleUpcoming(visitorRequest(city, days, START, new Headers(incoming)), deps));
  return { pg, store, deps, logs, list, post, runout, browser, page };
}

test("a city page gets exactly what the browser gets, and being signed in shows nobody anything more", async () => {
  const t = await setup();
  const shy = await t.list({ name: "Shy Lounge" });
  const back = await t.list({ name: "Back Room", addressLine: "5 Bay St" });
  await t.runout("fri9ball02", ["Ann Lee", "Bo Chan"]);
  await t.post(shy, "Friday 9-ball", START + DAY, "fri9ball02");
  await t.post(shy, "Sunday 8-ball", START + 2 * DAY);
  await t.post(back, "Secret game", START + DAY);
  // Hidden by its own staff: only they and admins see the hall page; no list shows it.
  await t.pg.query("update public.venue_profiles set hidden = true where id = $1", [back]);

  const anonymous = await t.page("Toronto", 30, { "x-real-ip": "203.0.113.30" });
  assert.equal(anonymous.ok, true, JSON.stringify(anonymous));
  const r = (anonymous as { ok: true; data: UpcomingReply }).data;
  assert.deepEqual(
    r.events.map((e) => e.title),
    ["Friday 9-ball", "Sunday 8-ball"],
  );
  assert.equal(r.events[0].runout?.confirmed, 2);
  assert.equal(r.events[0].runout?.spotsLeft, 14);
  assert.equal(r.events[0].runout?.entryFee, 25);

  // The hidden hall's own staff, signed in with cookies: the server render passes neither on,
  // and the route would ignore them anyway. Same list, still no hidden hall.
  const owner = await t.page("Toronto", 30, { "x-real-ip": "203.0.113.31", authorization: `Bearer ${await token(STAFF, START)}`, cookie: "sb=1" });
  assert.deepEqual(owner, anonymous);
  const browser = await t.browser({ kind: "city", city: "Toronto" }, 30, "203.0.113.32");
  assert.deepEqual(browser, anonymous);

  // Nobody learns the players' names or phones, or the hidden hall's events.
  for (const got of [anonymous, owner, browser]) {
    const text = plain(got);
    for (const secret of ["Ann Lee", "Bo Chan", "555", "Back Room", "Secret game", "user_id", "owner"]) assert.ok(!text.includes(secret), secret);
  }
  // The request log holds the route, never the city.
  assert.ok(t.logs.length >= 3);
  assert.ok(!JSON.stringify(t.logs).includes("Toronto"));
  await t.pg.close();
});

test("Near me from the browser: only the rounded spot reaches the route, and it is never logged", async () => {
  const t = await setup();
  const shy = await t.list({ name: "Shy Lounge" });
  await t.post(shy, "Friday 9-ball", START + DAY);
  const queries: string[] = [];
  const near = await fetchUpcoming({ kind: "near", latitude: 43.651234, longitude: -79.380987, radiusKm: 10 }, 7, START, {
    origin: "http://localhost",
    fetch: (async (url: string, init?: RequestInit) => {
      queries.push(new URL(url).search);
      return handleUpcoming(new Request(url, { ...init, headers: { "x-real-ip": "203.0.113.40" } }), t.deps);
    }) as typeof fetch,
  });
  assert.equal(near.ok, true, JSON.stringify(near));
  const r = (near as { ok: true; data: UpcomingReply }).data;
  assert.equal(r.mode, "near");
  assert.deepEqual(r.events.map((e) => e.title), ["Friday 9-ball"]);
  assert.equal(typeof r.events[0].hall.distanceKm, "number");
  assert.equal(queries.length, 1);
  assert.match(queries[0], /latitude=43\.65&longitude=-79\.38&radiusKm=10/);
  assert.ok(!JSON.stringify(t.logs).includes("43.65") && !JSON.stringify(t.logs).includes("79.38"));
  await t.pg.close();
});

test("the page counts the visitor against their own address's limit, the same one their browser uses", async () => {
  const t = await setup();
  await t.list({ name: "Shy Lounge" });
  const a = { "x-real-ip": "203.0.113.60" };
  for (let i = 0; i < PUBLIC_READS_PER_MINUTE; i++) {
    const r = await t.page("Toronto", 30, a);
    assert.equal(r.ok, true, `read ${i}`);
  }
  const over = await t.page("Toronto", 30, a);
  assert.equal(over.ok, false);
  assert.equal(!over.ok && over.code, "rate-limited");
  assert.match(!over.ok ? over.message : "", /Too many event searches/);
  // The browser on that address is past the limit too; another address is not.
  const sameBrowser = await t.browser({ kind: "city", city: "Toronto" }, 30, "203.0.113.60");
  assert.equal(!sameBrowser.ok && sameBrowser.code, "rate-limited");
  assert.equal((await t.page("Toronto", 30, { "x-real-ip": "203.0.113.61" })).ok, true);
  await t.pg.close();
});

test("without a database or the limits' secret the page says upcoming events aren't on here", async () => {
  const off = await handleUpcoming(visitorRequest("Toronto", 30, START, new Headers()), { store: null, limits: null });
  assert.deepEqual(await readUpcoming(off), { ok: false, code: "use-legacy", message: "Upcoming events aren't switched on here yet.", field: null, status: off.status });
  // A bad city is refused in the route's words, with the field.
  const pg = await freshDatabase();
  const blank = await readUpcoming(await handleUpcoming(visitorRequest("   ", 30, START, new Headers()), { store: pgliteStore(pg), limits: { secret: LIMITS_SECRET }, now: () => START }));
  assert.equal(!blank.ok && blank.field, "city");
  await pg.close();
});
