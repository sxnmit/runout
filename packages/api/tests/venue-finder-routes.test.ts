// The venue finder through the server: every /api/v1/finder and
// /api/v1/venue-profiles route, called through handleVenueFinder() against
// PGlite built from the real migrations, as runout_server, with tokens signed
// the way Supabase signs them. The journeys: venue staff list a venue, edit
// it, post and remove events, hide it and list it again, delete it; anyone
// finds listed venues by city or by distance and reads a profile; an admin
// moderates; everyone else is refused, with the reasons in plain words.

import test from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import { handleAccount, handleVenueFinder, isVenueFinderPath, PUBLIC_READS_PER_MINUTE, type VenueFinderDeps, type VenueFinderRequestLog } from "../src/server/index.ts";
import type { ApiError } from "../src/contract.ts";
import type { FinderReply, MyVenuesReply, VenueDetailReply } from "../src/venue-finder-contract.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const STAFF = "00000000-0000-4000-8000-0000000002a1";
const OTHER = "00000000-0000-4000-8000-0000000002b2";
const ADMIN = "00000000-0000-4000-8000-0000000002c3";
const PLAYER = "00000000-0000-4000-8000-0000000002d4";
const NOBODY = "00000000-0000-4000-8000-0000000002e5";
// Friday 2026-12-18 20:00 in Toronto.
const START = Date.parse("2026-12-19T01:00:00Z");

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
  postalCode: "M5H 1A1",
  latitude: 43.6487,
  longitude: -79.3774,
  hours: [null, { open: "12:00", close: "23:00" }, null, null, { open: "18:00", close: "02:00" }, null, null],
  tables: { "9ft": 6, "7ft": 2 },
  photos: ["https://example.com/a.jpg"],
  phone: "416 555 0100",
  email: "desk@example.com",
  website: "https://example.com",
  about: "Nine-ball every Friday.",
  ...over,
});

async function setup(opts: { auth?: VenueFinderDeps["auth"] } = {}) {
  const pg = await freshDatabase();
  await pg.exec(`
    insert into auth.users (id) values ('${STAFF}'), ('${OTHER}'), ('${ADMIN}'), ('${PLAYER}'), ('${NOBODY}');
    insert into public.accounts (user_id, display_name) values ('${STAFF}', 'Sam'), ('${OTHER}', 'Oli'), ('${ADMIN}', 'Ada'), ('${PLAYER}', 'Pat');
    insert into public.account_roles (user_id, role) values ('${STAFF}', 'venue_staff'), ('${OTHER}', 'venue_staff'), ('${ADMIN}', 'admin');
  `);
  let clock = START;
  const logs: VenueFinderRequestLog[] = [];
  const deps: VenueFinderDeps = {
    store: pgliteStore(pg),
    limits: { secret: LIMITS_SECRET },
    auth: opts.auth === undefined ? { issuer: ISSUER, jwks: keys.jwks, secret: null } : opts.auth,
    now: () => clock,
    log: (l) => logs.push(l),
  };
  const raw = async (method: string, path: string, init: { body?: unknown; authorization?: string | null; ip?: string } = {}): Promise<Sent> => {
    const headers: Record<string, string> = { "x-real-ip": init.ip ?? "203.0.113.7" };
    if (init.authorization) headers.authorization = init.authorization;
    if (init.body !== undefined) headers["content-type"] = "application/json";
    const response = await handleVenueFinder(
      new Request(`http://localhost${path}`, { method, headers, body: init.body === undefined ? undefined : typeof init.body === "string" ? init.body : JSON.stringify(init.body) }),
      deps,
    );
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  const as = async (user: string, method: string, path: string, body?: unknown) => raw(method, path, { body, authorization: `Bearer ${await token(user, clock)}` });
  const list = async (user = STAFF, over: Record<string, unknown> = {}) => {
    const r = await as(user, "POST", "/api/v1/venue-profiles", profile(over));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return (r.body.data as { id: string }).id;
  };
  return { pg, deps, raw, as, list, logs, tick: (ms: number) => (clock += ms) };
}

const find = (s: Sent) => s.body.data as FinderReply;
const detail = (s: Sent) => s.body.data as VenueDetailReply;

test("routes: which paths are ours, and unknown ones are 404", async () => {
  assert.equal(isVenueFinderPath("/api/v1/finder"), true);
  assert.equal(isVenueFinderPath("/api/v1/venue-profiles/abc/events/"), true);
  assert.equal(isVenueFinderPath("/api/v1/venues"), false);
  const t = await setup();
  assert.equal((await t.raw("POST", "/api/v1/finder")).status, 404);
  assert.equal((await t.as(STAFF, "PATCH", "/api/v1/venue-profiles/x")).status, 404);
  assert.equal((await t.as(STAFF, "POST", "/api/v1/venue-profiles/mine")).status, 404);
  assert.equal((await t.as(STAFF, "GET", "/api/v1/venue-profiles/x/hidden")).status, 404);
  await t.pg.close();
});

test("staff journey: list, find by city and distance, read, edit, post events, hide, list again, delete", async () => {
  const t = await setup();
  const id = await t.list();
  await t.list(STAFF, { name: "Hamilton Cue", city: "Hamilton", latitude: 43.2557, longitude: -79.8711 });

  // Anyone (no sign-in) finds it by city, in any spelling.
  const byCity = await t.raw("GET", "/api/v1/finder?city=%20TORONTO%20");
  assert.equal(byCity.status, 200);
  assert.equal(find(byCity).mode, "city");
  assert.deepEqual(find(byCity).results.map((r) => r.name), ["Shy Lounge"]);
  // Friday 20:00 in Toronto: open (18:00 to 02:00).
  assert.equal(find(byCity).results[0].openNow, true);
  assert.equal(byCity.headers.get("cache-control"), "no-store");

  // By distance when a location is shared: nearest first, with the distance.
  const near = find(await t.raw("GET", "/api/v1/finder?latitude=43.6532&longitude=-79.3832&radiusKm=100&city=ignored"));
  assert.equal(near.mode, "near");
  assert.deepEqual(near.results.map((r) => r.name), ["Shy Lounge", "Hamilton Cue"]);
  assert.ok((near.results[0].distanceKm ?? 99) < 1 && (near.results[1].distanceKm ?? 0) > 50);
  // No location: city is required.
  const none = await t.raw("GET", "/api/v1/finder");
  assert.equal(none.status, 400);
  assert.equal(none.body.error?.fields[0]?.path, "city");

  // Public profile page: no owners in it, no Edit for the public.
  const pub = await t.raw("GET", `/api/v1/venue-profiles/${id}`);
  assert.equal(pub.status, 200);
  assert.equal(detail(pub).canEdit, false);
  assert.equal(JSON.stringify(pub.body).includes(STAFF), false, "owner ids never leave the server");
  assert.equal(detail(await t.as(STAFF, "GET", `/api/v1/venue-profiles/${id}`)).canEdit, true);

  // Edit.
  const edited = await t.as(STAFF, "PUT", `/api/v1/venue-profiles/${id}`, profile({ name: "Shy Lounge & Bar", photos: [] }));
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(detail(await t.raw("GET", `/api/v1/venue-profiles/${id}`)).venue.name, "Shy Lounge & Bar");
  const bad = await t.as(STAFF, "PUT", `/api/v1/venue-profiles/${id}`, profile({ photos: ["http://example.com/a.jpg"] }));
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error?.fields[0]?.path, "photos.0");
  const extra = await t.as(STAFF, "PUT", `/api/v1/venue-profiles/${id}`, { ...profile(), owner: NOBODY });
  assert.equal(extra.status, 400);

  // Events.
  const ev = await t.as(STAFF, "POST", `/api/v1/venue-profiles/${id}/events`, { title: "Saturday 8-ball", startsAt: "2026-12-19T23:00:00Z", eventId: "abc123" });
  assert.equal(ev.status, 200, JSON.stringify(ev.body));
  const past = await t.as(STAFF, "POST", `/api/v1/venue-profiles/${id}/events`, { title: "Old", startsAt: "2026-12-01T23:00:00Z" });
  assert.equal(past.body.error?.fields[0]?.path, "startsAt");
  const shown = detail(await t.raw("GET", `/api/v1/venue-profiles/${id}`));
  assert.deepEqual(shown.events.map((e) => [e.title, e.eventId]), [["Saturday 8-ball", "abc123"]]);
  assert.equal(find(await t.raw("GET", "/api/v1/finder?city=toronto")).results[0].upcomingEvents, 1);
  const evId = (ev.body.data as { id: string }).id;
  assert.equal((await t.as(STAFF, "DELETE", `/api/v1/venue-profiles/${id}/events/${evId}`)).status, 200);
  assert.equal((await t.as(STAFF, "DELETE", `/api/v1/venue-profiles/${id}/events/${evId}`)).status, 404);

  // Hide: gone for the public (same answer as no such venue), still the owner's.
  assert.equal((await t.as(STAFF, "PUT", `/api/v1/venue-profiles/${id}/hidden`, { hidden: true })).status, 200);
  assert.equal(find(await t.raw("GET", "/api/v1/finder?city=toronto")).results.length, 0);
  const hiddenPub = await t.raw("GET", `/api/v1/venue-profiles/${id}`);
  assert.equal(hiddenPub.status, 404);
  const ghost = await t.raw("GET", "/api/v1/venue-profiles/00000000-0000-4000-8000-000000000000");
  assert.equal(hiddenPub.body.error?.message, ghost.body.error?.message);
  assert.equal(detail(await t.as(STAFF, "GET", `/api/v1/venue-profiles/${id}`)).venue.hidden, true);
  const mine = (await t.as(STAFF, "GET", "/api/v1/venue-profiles/mine")).body.data as MyVenuesReply;
  assert.deepEqual(mine.venues.map((v) => [v.name, v.hidden]), [["Hamilton Cue", false], ["Shy Lounge & Bar", true]]);
  assert.equal(mine.canCreate, true);
  assert.equal((await t.as(STAFF, "PUT", `/api/v1/venue-profiles/${id}/hidden`, { hidden: false })).status, 200);
  assert.equal(find(await t.raw("GET", "/api/v1/finder?city=toronto")).results.length, 1);

  // Delete: the name must be typed.
  const wrong = await t.as(STAFF, "DELETE", `/api/v1/venue-profiles/${id}`, { confirm: "Shy" });
  assert.equal(wrong.status, 400);
  assert.match(wrong.body.error?.message ?? "", /Shy Lounge & Bar/);
  assert.equal((await t.as(STAFF, "DELETE", `/api/v1/venue-profiles/${id}`, { confirm: "shy lounge & bar" })).status, 200);
  assert.equal((await t.raw("GET", `/api/v1/venue-profiles/${id}`)).status, 404);
  // The request log never holds a location or a user id.
  assert.equal(JSON.stringify(t.logs).includes("43.65"), false);
  assert.equal(JSON.stringify(t.logs).includes(STAFF), false);
  await t.pg.close();
});

test("who may: players can't list, other staff can't change, admins moderate, no account yet is told so", async () => {
  const t = await setup();
  const id = await t.list();
  const player = await t.as(PLAYER, "POST", "/api/v1/venue-profiles", profile());
  assert.equal(player.status, 403);
  assert.match(player.body.error?.message ?? "", /venue staff role/);
  const noAccount = await t.as(NOBODY, "POST", "/api/v1/venue-profiles", profile());
  assert.equal(noAccount.status, 403);
  assert.match(noAccount.body.error?.message ?? "", /account/);
  const mineNoAccount = (await t.as(NOBODY, "GET", "/api/v1/venue-profiles/mine")).body.data as MyVenuesReply;
  assert.equal(mineNoAccount.canCreate, false);
  const minePlayer = (await t.as(PLAYER, "GET", "/api/v1/venue-profiles/mine")).body.data as MyVenuesReply;
  assert.deepEqual([minePlayer.canCreate, /venue staff/.test(minePlayer.createNote ?? "")], [false, true]);

  for (const [method, path, body] of [
    ["PUT", `/api/v1/venue-profiles/${id}`, profile({ name: "Mine now" })],
    ["PUT", `/api/v1/venue-profiles/${id}/hidden`, { hidden: true }],
    ["DELETE", `/api/v1/venue-profiles/${id}`, { confirm: "Shy Lounge" }],
    ["POST", `/api/v1/venue-profiles/${id}/events`, { title: "x", startsAt: "2026-12-20T23:00:00Z" }],
  ] as const) {
    const r = await t.as(OTHER, method, path, body);
    assert.equal(r.status, 403, `${method} ${path}`);
    assert.match(r.body.error?.message ?? "", /owner or a Runout admin/);
  }
  assert.equal(detail(await t.as(OTHER, "GET", `/api/v1/venue-profiles/${id}`)).canEdit, false);

  // An admin moderates without owning it: hides it, and can still read it.
  assert.equal(detail(await t.as(ADMIN, "GET", `/api/v1/venue-profiles/${id}`)).canEdit, true);
  assert.equal((await t.as(ADMIN, "PUT", `/api/v1/venue-profiles/${id}/hidden`, { hidden: true })).status, 200);
  // Hidden and not theirs: other staff get "no such venue", not "forbidden".
  assert.equal((await t.as(OTHER, "PUT", `/api/v1/venue-profiles/${id}/hidden`, { hidden: false })).status, 404);
  assert.equal((await t.as(ADMIN, "DELETE", `/api/v1/venue-profiles/${id}`, { confirm: "Shy Lounge" })).status, 200);
  await t.pg.close();
});

test("sign-in: changes need one (401), public reads don't and ignore a bad one; without sign-in keys only changes are off", async () => {
  const t = await setup();
  const id = await t.list();
  assert.equal((await t.raw("POST", "/api/v1/venue-profiles", { body: profile() })).status, 401);
  assert.equal((await t.raw("GET", "/api/v1/venue-profiles/mine")).status, 401);
  assert.equal((await t.raw("GET", `/api/v1/venue-profiles/${id}`, { authorization: "Bearer a.b.c" })).status, 200);
  const off = await setup({ auth: null });
  assert.equal((await off.raw("GET", "/api/v1/finder?city=toronto")).status, 200);
  assert.equal((await off.raw("POST", "/api/v1/venue-profiles", { body: profile() })).body.error?.code, "use-legacy");
  const noStore = { ...t.deps, store: null };
  const r = await handleVenueFinder(new Request("http://localhost/api/v1/finder?city=toronto"), noStore);
  assert.equal(r.status, 503);
  await t.pg.close();
  await off.pg.close();
});

test("bodies: JSON only, size capped, strict keys", async () => {
  const t = await setup();
  const tok = `Bearer ${await token(STAFF, START)}`;
  const notJson = await handleVenueFinder(
    new Request("http://localhost/api/v1/venue-profiles", { method: "POST", headers: { authorization: tok, "content-type": "text/plain" }, body: "{}" }),
    t.deps,
  );
  assert.equal(notJson.status, 415);
  const big = await t.as(STAFF, "POST", "/api/v1/venue-profiles", profile({ about: "x".repeat(20_000) }));
  assert.equal(big.status, 413);
  const broken = await t.raw("POST", "/api/v1/venue-profiles", { body: "{", authorization: tok });
  assert.equal(broken.status, 400);
  await t.pg.close();
});

test("public reads are counted per connection", async () => {
  const t = await setup();
  for (let i = 0; i < PUBLIC_READS_PER_MINUTE; i++) {
    const r = await t.raw("GET", "/api/v1/finder?city=toronto", { ip: "198.51.100.9" });
    assert.equal(r.status, 200, `read ${i}`);
  }
  const over = await t.raw("GET", "/api/v1/finder?city=toronto", { ip: "198.51.100.9" });
  assert.equal(over.status, 429);
  assert.ok(Number(over.headers.get("retry-after")) >= 1);
  // Another connection isn't held back.
  assert.equal((await t.raw("GET", "/api/v1/finder?city=toronto", { ip: "198.51.100.10" })).status, 200);
  await t.pg.close();
});

test("membership link (#344): an owner of the venue account links it to their hall page; everyone sees it; others are refused in plain words", async () => {
  const t = await setup();
  const ROOM = "00000000-0000-4000-8000-00000000c344";
  const ELSE = "00000000-0000-4000-8000-00000000d344";
  await t.pg.exec(`
    insert into venue.venues (id, name, timezone) values ('${ROOM}', 'Shy Lounge room', 'America/Toronto'), ('${ELSE}', 'Elsewhere', 'America/Toronto');
    insert into venue.staff (venue_id, user_id, role) values ('${ROOM}', '${STAFF}', 'owner'), ('${ROOM}', '${OTHER}', 'manager'), ('${ELSE}', '${OTHER}', 'owner');
  `);
  const id = await t.list();
  const second = await t.list(STAFF, { name: "Shy Lounge annex" });
  const link = (user: string, venueAccountId: unknown, hall = id) => t.as(user, "PUT", `/api/v1/venue-profiles/${hall}/account`, { venueAccountId });
  assert.equal(detail(await t.raw("GET", `/api/v1/venue-profiles/${id}`)).venue.venueAccountId, null);

  // Bad bodies: the shape is fixed.
  assert.equal((await link(STAFF, "not-a-uuid")).status, 400);
  assert.equal((await t.as(STAFF, "PUT", `/api/v1/venue-profiles/${id}/account`, { venueAccountId: ROOM, extra: 1 })).status, 400);
  assert.equal((await t.as(STAFF, "PUT", `/api/v1/venue-profiles/${id}/account`, {})).status, 400);
  assert.equal((await t.raw("PUT", `/api/v1/venue-profiles/${id}/account`, { body: { venueAccountId: ROOM } })).status, 401);
  assert.equal((await t.as(STAFF, "POST", `/api/v1/venue-profiles/${id}/account`, { venueAccountId: ROOM })).status, 404);

  // A venue account the caller doesn't own (or that doesn't exist) is refused the same way.
  for (const account of [ELSE, NOBODY]) {
    const r = await link(STAFF, account);
    assert.equal(r.status, 403, account);
    assert.deepEqual([r.body.error?.fields[0]?.path, /Only an owner of that venue account/.test(r.body.error?.message ?? "")], ["venueAccountId", true]);
  }
  // A manager of the account, on their own hall page: refused.
  const olis = await t.list(OTHER, { name: "Oli's" });
  const manager = await link(OTHER, ROOM, olis);
  assert.equal(manager.status, 403);
  assert.match(manager.body.error?.message ?? "", /Only an owner of that venue account/);
  // Someone who doesn't own the hall page, even an owner of an account: the usual "owner or admin".
  const notOwner = await link(OTHER, ELSE);
  assert.equal(notOwner.status, 403);
  assert.match(notOwner.body.error?.message ?? "", /owner or a Runout admin/);
  // An admin may change the hall page but owns no venue account here.
  assert.equal((await link(ADMIN, ROOM)).status, 403);

  const linked = await link(STAFF, ROOM.toUpperCase());
  assert.equal(linked.status, 200, JSON.stringify(linked.body));
  assert.deepEqual(linked.body.data, { id, venueAccountId: ROOM });
  // Anyone, signed out too, sees the link on the hall page and in the finder.
  assert.equal(detail(await t.raw("GET", `/api/v1/venue-profiles/${id}`)).venue.venueAccountId, ROOM);
  const found = find(await t.raw("GET", "/api/v1/finder?city=toronto")).results.find((r) => r.id === id);
  assert.equal(found?.venueAccountId, ROOM);

  // One account, one hall page: its owner linking a second page moves it.
  assert.equal((await link(STAFF, ROOM, second)).status, 200);
  assert.equal(detail(await t.raw("GET", `/api/v1/venue-profiles/${id}`)).venue.venueAccountId, null);
  assert.equal(detail(await t.raw("GET", `/api/v1/venue-profiles/${second}`)).venue.venueAccountId, ROOM);

  // The link belongs to the account. Made an owner, OTHER links ROOM to their own hall page,
  // then is removed from ROOM: they can't swap in another account while ROOM is on it.
  await t.pg.exec(`update venue.staff set role = 'owner' where venue_id = '${ROOM}' and user_id = '${OTHER}'`);
  assert.equal((await link(OTHER, ROOM, olis)).status, 200);
  await t.pg.exec(`delete from venue.staff where venue_id = '${ROOM}' and user_id = '${OTHER}'`);
  const held = await link(OTHER, ELSE, olis);
  assert.equal(held.status, 403);
  assert.match(held.body.error?.message ?? "", /linked to a venue account you don't own/);
  // A hidden hall page is still no such venue for others.
  assert.equal((await t.as(OTHER, "PUT", `/api/v1/venue-profiles/${olis}/hidden`, { hidden: true })).status, 200);
  assert.equal((await link(PLAYER, ROOM, olis)).status, 404);
  assert.equal((await link(PLAYER, null, olis)).status, 404);
  // ROOM's owner (STAFF) doesn't own OTHER's hidden hall page and still clears the link there.
  const freed = await link(STAFF, null, olis);
  assert.deepEqual([freed.status, freed.body.data], [200, { id: olis, venueAccountId: null }]);
  // With nothing linked, STAFF has no business with that hidden page any more.
  assert.equal((await link(STAFF, null, olis)).status, 404);
  // A hall page that isn't there.
  assert.equal((await link(STAFF, null, NOBODY)).status, 404);
  assert.ok(t.logs.some((l) => l.route === "PUT /api/v1/venue-profiles/:id/account"));
  await t.pg.close();
});

test("membership link recovery (#344, 0193): the hall page's owner takes another account's plans off their own page; an admin clears any page through the admin route; both are logged", async () => {
  const t = await setup();
  const ROOM = "00000000-0000-4000-8000-00000000c344";
  await t.pg.exec(`
    insert into venue.venues (id, name, timezone) values ('${ROOM}', 'Shy Lounge room', 'America/Toronto');
    insert into venue.staff (venue_id, user_id, role) values ('${ROOM}', '${STAFF}', 'owner'), ('${ROOM}', '${OTHER}', 'owner');
  `);
  const olis = await t.list(OTHER, { name: "Oli's" });
  const link = (user: string, venueAccountId: string | null, hall = olis) => t.as(user, "PUT", `/api/v1/venue-profiles/${hall}/account`, { venueAccountId });
  const linkOf = async () => detail(await t.as(ADMIN, "GET", `/api/v1/venue-profiles/${olis}`)).venue.venueAccountId;
  const audit = async () =>
    (await t.pg.query<{ actor: string; detail: { profileId: string; venueId: string; by: string } }>(
      "select actor, detail from public.audit_log where action = 'venue.profile_unlinked' order by id",
    )).rows;

  // OTHER links ROOM to their page, then ROOM's other owner removes them. Their page still shows ROOM's plans;
  // they clear it (hidden or not), and it's logged as the hall owner's.
  assert.equal((await link(OTHER, ROOM)).status, 200);
  assert.equal((await t.as(OTHER, "PUT", `/api/v1/venue-profiles/${olis}/hidden`, { hidden: true })).status, 200);
  await t.pg.exec(`delete from venue.staff where venue_id = '${ROOM}' and user_id = '${OTHER}'`);
  // ROOM was their only venue account, so they lost the venue staff role too: they can't edit the page any more, but can clear it.
  assert.equal((await t.pg.query(`select 1 from public.account_roles where user_id = '${OTHER}' and role = 'venue_staff'`)).rows.length, 0);
  assert.equal((await link(OTHER, ROOM)).status, 403);
  const cleared = await link(OTHER, null);
  assert.deepEqual([cleared.status, cleared.body.data], [200, { id: olis, venueAccountId: null }]);
  assert.equal(await linkOf(), null);
  assert.deepEqual(await audit(), [{ actor: OTHER, detail: { profileId: olis, venueId: ROOM, by: "hall-owner" } }]);
  // An owner of the account clearing it isn't a recovery: nothing more is logged.
  await t.pg.exec(`update public.venue_profiles set venue_id = '${ROOM}' where id = '${olis}'`);
  assert.equal((await link(STAFF, null)).status, 200);
  assert.equal((await audit()).length, 1);

  // The admin route: admin only, on any hall page (hidden too), logged as the admin's.
  await t.pg.exec(`update public.venue_profiles set venue_id = '${ROOM}' where id = '${olis}'`);
  const admin = async (user: string | null, hall: string = olis, method = "DELETE") => {
    const headers: Record<string, string> = { "x-real-ip": "203.0.113.7" };
    if (user) headers.authorization = `Bearer ${await token(user, START)}`;
    const response = await handleAccount(new Request(`http://localhost/api/v1/admin/venue-profiles/${hall}/account`, { method, headers }), t.deps);
    return { status: response.status, body: (await response.json()) as Sent["body"] };
  };
  assert.equal((await admin(null)).status, 401);
  for (const user of [STAFF, OTHER, PLAYER]) {
    const r = await admin(user);
    assert.equal(r.status, 403, user);
    assert.match(r.body.error?.message ?? "", /Only a Runout admin/);
  }
  assert.equal(await linkOf(), ROOM);
  assert.equal((await admin(ADMIN, olis, "PUT")).status, 404);
  assert.equal((await admin(ADMIN, "not-a-uuid")).status, 404);
  assert.equal((await admin(ADMIN, NOBODY)).status, 404);
  const done = await admin(ADMIN);
  assert.deepEqual([done.status, done.body.data], [200, { id: olis, venueAccountId: null }]);
  assert.equal(await linkOf(), null);
  // Again with nothing linked: fine, nothing logged.
  assert.equal((await admin(ADMIN)).status, 200);
  assert.deepEqual((await audit()).map((a) => [a.actor, a.detail.by]), [[OTHER, "hall-owner"], [ADMIN, "admin"]]);
  await t.pg.close();
});

test("membership link recovery (#344, 0193): owning a different hall page doesn't let you clear this one, on either route; the admin route is for real admins only", async () => {
  const t = await setup();
  const ROOM = "00000000-0000-4000-8000-00000000c344";
  const ELSE = "00000000-0000-4000-8000-00000000d344";
  await t.pg.exec(`
    insert into venue.venues (id, name, timezone) values ('${ROOM}', 'Shy Lounge room', 'America/Toronto'), ('${ELSE}', 'Elsewhere', 'America/Toronto');
    insert into venue.staff (venue_id, user_id, role) values ('${ROOM}', '${STAFF}', 'owner'), ('${ELSE}', '${OTHER}', 'owner');
  `);
  // STAFF owns hall page A, linked to ROOM. OTHER owns hall page B and has no role on ROOM.
  const a = await t.list(STAFF);
  const b = await t.list(OTHER, { name: "Oli's" });
  const link = (user: string, venueAccountId: string | null, hall: string) => t.as(user, "PUT", `/api/v1/venue-profiles/${hall}/account`, { venueAccountId });
  assert.equal((await link(STAFF, ROOM, a)).status, 200);
  assert.equal((await link(OTHER, ELSE, b)).status, 200);
  // Count the store's link calls for A: the server refuses before asking the database.
  const venues = t.deps.store!.venues!;
  const realLink = venues.link.bind(venues);
  let callsOnA = 0;
  venues.link = (userId, venueId, accountId) => {
    if (venueId === a) callsOnA += 1;
    return realLink(userId, venueId, accountId);
  };
  const linkOf = async (hall: string) => detail(await t.raw("GET", `/api/v1/venue-profiles/${hall}`)).venue.venueAccountId;
  const audit = async () =>
    (await t.pg.query<{ actor: string; detail: { profileId: string; venueId: string; by: string } }>(
      "select actor, detail from public.audit_log where action = 'venue.profile_unlinked' order by id",
    )).rows;
  const admin = async (user: string, hall: string) => {
    const headers: Record<string, string> = { "x-real-ip": "203.0.113.7", authorization: `Bearer ${await token(user, START)}` };
    const response = await handleAccount(new Request(`http://localhost/api/v1/admin/venue-profiles/${hall}/account`, { method: "DELETE", headers }), t.deps);
    return { status: response.status, body: (await response.json()) as Sent["body"] };
  };

  // The hall-owner route: OTHER owns B, not A.
  const held = await link(OTHER, null, a);
  assert.equal(held.status, 403);
  assert.equal(held.body.error?.code, "forbidden");
  assert.match(held.body.error?.message ?? "", /linked to a venue account you don't own/);
  // The admin route: OTHER owns a hall page and a venue account, but isn't an admin.
  const notAdmin = await admin(OTHER, a);
  assert.equal(notAdmin.status, 403);
  assert.match(notAdmin.body.error?.message ?? "", /Only a Runout admin/);
  assert.equal(callsOnA, 0);
  assert.equal(await linkOf(a), ROOM);
  assert.equal(await linkOf(b), ELSE);
  assert.deepEqual(await audit(), []);

  // Made an admin, OTHER clears A through the admin route, logged as the admin's.
  await t.pg.exec(`insert into public.account_roles (user_id, role) values ('${OTHER}', 'admin')`);
  const done = await admin(OTHER, a);
  assert.deepEqual([done.status, done.body.data], [200, { id: a, venueAccountId: null }]);
  assert.equal(await linkOf(a), null);
  assert.deepEqual(await audit(), [{ actor: OTHER, detail: { profileId: a, venueId: ROOM, by: "admin" } }]);
  await t.pg.close();
});
