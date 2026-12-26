// A league's hall (0228, decision log 2026-12-24 21:55 UTC): the operator
// sets it, only to a place they own or staff; an admin sets any; the operator
// clears it with the key; the hall's owner or an admin clears it without one.
// Every change is in the audit log, and writes are counted like other league
// writes. Through handleLeague() on PGlite as runout_server, with tokens signed
// the way Supabase signs them; venues, hall pages and staff are written as the
// database owner (their own routes are tested elsewhere).

import test from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { freshDatabase, pgliteConnection, pgliteStore } from "@runout/db/local";
import { leagueStoreOver } from "@runout/db/league";
import { handleLeague, type LeagueDeps } from "../src/server/index.ts";
import { SIGN_IN_HEADER, WRITES_PER_MINUTE, type LeagueRequestLog } from "../src/server/league/handle.ts";
import { NOT_HALL_OWNER, NOT_YOUR_HALL, NOT_YOUR_HALL_LIST, SIGN_IN_RAN_OUT } from "../src/server/league/hall.ts";
import { PUBLIC_READS_PER_MINUTE } from "../src/server/venue-finder-handle.ts";
import type { ApiError } from "../src/contract.ts";

const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const NOW = Date.UTC(2027, 0, 5, 18);

// The league operator: on Shy Lounge's staff (not an owner), owns the Cue Room hall page, staffs the Back Room venue account.
const OP = "00000000-0000-4000-8000-0000000003a1";
// Owns the Shy Lounge hall page and its venue account, and the Uptown hall page.
const HALL_OWNER = "00000000-0000-4000-8000-0000000003b2";
// An owner on the Shy Lounge venue account only (no hall page of their own).
const ACCOUNT_OWNER = "00000000-0000-4000-8000-0000000003c3";
const ADMIN = "00000000-0000-4000-8000-0000000003d4";
// An owner on the Back Room venue account only: a hall owner, but not of Shy Lounge.
const BACK_ROOM_OWNER = "00000000-0000-4000-8000-0000000003f6";
// Signed in with an account, but no venue anywhere.
const OUTSIDER = "00000000-0000-4000-8000-0000000003e5";

const SHY_ACCOUNT = "00000000-0000-4000-8000-00000000a001";
const BACK_ROOM = "00000000-0000-4000-8000-00000000a002";
const SHY_PAGE = "00000000-0000-4000-8000-00000000b001";
const UPTOWN_PAGE = "00000000-0000-4000-8000-00000000b002";
const CUE_ROOM_PAGE = "00000000-0000-4000-8000-00000000b003";
const NOWHERE = "00000000-0000-4000-8000-00000000ffff";

const HERE = { latitude: 43.6453, longitude: -79.3806 };

const keys = await (async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "ours", alg: "ES256", use: "sig" };
  return { key: pair.privateKey as CryptoKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
})();

/** A token as Supabase signs it; ranOut: issued two hours ago, so it expired an hour ago. */
async function token(user: string, ranOut = false): Promise<string> {
  const iat = Math.floor(NOW / 1000) - (ranOut ? 7200 : 0);
  return new SignJWT({ role: "authenticated", aud: "authenticated", iss: ISSUER, sub: user, iat, exp: iat + 3600 })
    .setProtectedHeader({ alg: "ES256", kid: "ours", typ: "JWT" })
    .sign(keys.key);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sent = { status: number; body: { data: any; error?: ApiError } };
type CallOpts = { body?: unknown; key?: string; as?: string; signIn?: string; authorization?: string; ip?: string };

async function setup(over: Partial<LeagueDeps> = {}) {
  const pg = await freshDatabase();
  const page = (id: string, name: string, venue: string | null, hidden = false) =>
    `insert into public.venue_profiles (id, name, address_line, city, city_key, latitude, longitude, phone, email, hidden, venue_id)
     values ('${id}', '${name}', '1 Queen St W', 'Toronto', 'toronto', ${HERE.latitude}, ${HERE.longitude + 0.01}, '416-555-0100', 'desk@hall.test', ${hidden}, ${venue ? `'${venue}'` : "null"});`;
  await pg.exec(`
    insert into auth.users (id) values ('${OP}'), ('${HALL_OWNER}'), ('${ACCOUNT_OWNER}'), ('${ADMIN}'), ('${OUTSIDER}'), ('${BACK_ROOM_OWNER}');
    insert into public.accounts (user_id, display_name) values ('${OP}', 'Opal'), ('${HALL_OWNER}', 'Hal'), ('${ACCOUNT_OWNER}', 'Ace'), ('${ADMIN}', 'Ada'), ('${OUTSIDER}', 'Oz'), ('${BACK_ROOM_OWNER}', 'Bea');
    insert into public.account_roles (user_id, role) values ('${ADMIN}', 'admin');
    insert into venue.venues (id, name, timezone) values ('${SHY_ACCOUNT}', 'Shy Lounge', 'America/Toronto'), ('${BACK_ROOM}', 'Back Room', 'America/Toronto');
    insert into venue.staff (venue_id, user_id, role) values
      ('${SHY_ACCOUNT}', '${OP}', 'staff'), ('${SHY_ACCOUNT}', '${HALL_OWNER}', 'owner'), ('${SHY_ACCOUNT}', '${ACCOUNT_OWNER}', 'owner'),
      ('${BACK_ROOM}', '${OP}', 'manager'), ('${BACK_ROOM}', '${BACK_ROOM_OWNER}', 'owner');
    ${page(SHY_PAGE, "Shy Lounge", SHY_ACCOUNT)}
    ${page(UPTOWN_PAGE, "Uptown Billiards", null)}
    ${page(CUE_ROOM_PAGE, "Cue Room", null, true)}
    insert into public.venue_profile_owners (venue_id, user_id) values ('${SHY_PAGE}', '${HALL_OWNER}'), ('${UPTOWN_PAGE}', '${HALL_OWNER}'), ('${CUE_ROOM_PAGE}', '${OP}');
  `);
  const logs: LeagueRequestLog[] = [];
  const deps: LeagueDeps = {
    store: pgliteStore(pg),
    league: leagueStoreOver(pgliteConnection(pg)),
    limits: { secret: "test-only limits secret, 32 chars or more" },
    auth: { issuer: ISSUER, jwks: keys.jwks, secret: null },
    now: () => NOW,
    log: (line) => logs.push(line),
    ...over,
  };
  let ip = 0;
  const call = async (method: string, path: string, o: CallOpts = {}): Promise<Sent> => {
    const headers: Record<string, string> = { "x-real-ip": o.ip ?? `198.51.100.${(++ip % 250) + 1}` };
    if (o.body !== undefined) headers["content-type"] = "application/json";
    if (o.key) headers.authorization = `Bearer ${o.key}`;
    if (o.as) headers[o.key ? SIGN_IN_HEADER : "authorization"] = `Bearer ${await token(o.as)}`;
    if (o.signIn !== undefined) headers[SIGN_IN_HEADER] = o.signIn;
    if (o.authorization !== undefined) headers.authorization = o.authorization;
    const res = await handleLeague(new Request(`https://runout.test${path}`, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) }), deps);
    return { status: res.status, body: await res.json() };
  };
  const league = async (name = "Tuesday 8-Ball") => {
    const made = await call("POST", "/api/v1/leagues", { body: { name } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const id = made.body.data.league.id as string;
    const key = made.body.data.operatorKey as string;
    // An open season, so the league can show in Leagues near you.
    const L = `/api/v1/leagues/${id}`;
    const season = await call("POST", `${L}/seasons`, { body: { name: "Winter", startsOn: "2027-01-12", weekday: 2 }, key });
    const S = `${L}/seasons/${season.body.data.season.id}`;
    assert.equal((await call("POST", `${S}/divisions`, { body: { name: "A" }, key })).status, 201);
    assert.equal((await call("POST", `${S}/status`, { body: { status: "open" }, key })).status, 200);
    return { id, key, hall: `${L}/hall` };
  };
  const venueOf = async (id: string) => (await pg.query<{ v: string | null }>("select venue_id::text as v from league.leagues where id = $1::uuid", [id])).rows[0].v;
  const audit = async () =>
    (
      await pg.query<{ actor: string | null; action: string; detail: Record<string, unknown> }>(
        "select actor::text as actor, action, detail from public.audit_log where action like 'league.%' order by id",
      )
    ).rows;
  const near = async () => (await call("GET", `/api/v1/leagues/near?city=Toronto`)).body.data.results.map((l: { id: string }) => l.id) as string[];
  return { pg, call, league, venueOf, audit, near, logs };
}

test("the picker lists only the places you own or staff: your hall pages, hall pages of venue accounts you staff, and venue accounts with no page", async () => {
  const t = await setup();
  const mine = await t.call("GET", "/api/v1/leagues/me/halls", { as: OP });
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  assert.deepEqual(mine.body.data.halls, [
    { id: BACK_ROOM, kind: "venue", name: "Back Room", city: null, listed: false },
    { id: CUE_ROOM_PAGE, kind: "hall", name: "Cue Room", city: "Toronto", listed: false },
    { id: SHY_PAGE, kind: "hall", name: "Shy Lounge", city: "Toronto", listed: true },
  ]);
  // Shy Lounge's venue account isn't listed on its own: its hall page stands for it. Uptown isn't the operator's.
  assert.deepEqual((await t.call("GET", "/api/v1/leagues/me/halls", { as: OUTSIDER })).body.data.halls, []);
  assert.deepEqual(
    (await t.call("GET", "/api/v1/leagues/me/halls", { as: HALL_OWNER })).body.data.halls.map((h: { id: string }) => h.id),
    [SHY_PAGE, UPTOWN_PAGE],
  );
  // A hall page owner who lost the venue_staff role (they can't edit the page) can't pick it either.
  await t.pg.exec(`delete from public.account_roles where user_id = '${OP}' and role = 'venue_staff'; delete from venue.staff where user_id = '${OP}';`);
  assert.deepEqual((await t.call("GET", "/api/v1/leagues/me/halls", { as: OP })).body.data.halls, []);
  assert.equal((await t.call("GET", "/api/v1/leagues/me/halls")).status, 401);
  await t.pg.close();
});

test("an operator who isn't on a hall's staff is refused, and nothing changes or is logged", async () => {
  const t = await setup();
  const l = await t.league();
  for (const venueId of [UPTOWN_PAGE, SHY_ACCOUNT.replace("a001", "a0ff"), NOWHERE]) {
    const r = await t.call("POST", l.hall, { body: { venueId }, key: l.key, as: OP });
    assert.equal(r.status, 403, venueId);
    assert.equal(r.body.error?.code, "forbidden");
    assert.equal(r.body.error?.message, NOT_YOUR_HALL);
    assert.deepEqual(r.body.error?.fields.map((f) => f.path), ["venueId"]);
  }
  // Someone with an account but no venue: the same.
  assert.equal((await t.call("POST", l.hall, { body: { venueId: SHY_PAGE }, key: l.key, as: OUTSIDER })).status, 403);
  // No sign-in: the key alone can't pick a hall.
  const unsigned = await t.call("POST", l.hall, { body: { venueId: SHY_PAGE }, key: l.key });
  assert.equal(unsigned.status, 401);
  assert.equal(unsigned.body.error?.code, "not-signed-in");
  // A sign-in token that doesn't verify, or has run out: 401, and setting needs a good one.
  assert.equal((await t.call("POST", l.hall, { body: { venueId: SHY_PAGE }, key: l.key, signIn: "Bearer not.a.token" })).status, 401);
  const ranOut = await t.call("POST", l.hall, { body: { venueId: SHY_PAGE }, key: l.key, signIn: `Bearer ${await token(OP, true)}` });
  assert.equal(ranOut.status, 401);
  assert.equal(ranOut.body.error?.code, "not-signed-in");
  assert.equal(ranOut.body.error?.message, SIGN_IN_RAN_OUT);
  // Staff of the hall, but not this league's operator: the key decides.
  const wrong = await t.call("POST", l.hall, { body: { venueId: SHY_PAGE }, key: crypto.randomUUID(), as: OP });
  assert.equal(wrong.status, 403);
  assert.equal(wrong.body.error?.code, "wrong-key");
  const noKey = await t.call("POST", l.hall, { body: { venueId: SHY_PAGE }, as: OP });
  assert.equal(noKey.status, 401);
  assert.equal(noKey.body.error?.code, "no-key");
  assert.equal(await t.venueOf(l.id), null);
  assert.deepEqual(await t.audit(), []);
  await t.pg.close();
});

test("staff set it: through a venue account they staff, a hall page they own, or a venue account with no page; logged; the league shows near you", async () => {
  const t = await setup();
  const l = await t.league();
  assert.deepEqual(await t.near(), []);
  assert.deepEqual((await t.call("GET", l.hall, { key: l.key })).body.data, { hall: null });

  const set = await t.call("POST", l.hall, { body: { venueId: SHY_PAGE.toUpperCase() }, key: l.key, as: OP });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.deepEqual(set.body.data.hall, { id: SHY_PAGE, kind: "hall", name: "Shy Lounge", city: "Toronto", listed: true, missing: false });
  assert.equal(await t.venueOf(l.id), SHY_PAGE);
  assert.deepEqual(await t.near(), [l.id], "Leagues near you finds it by its hall");
  assert.deepEqual((await t.call("GET", l.hall, { key: l.key })).body.data.hall.name, "Shy Lounge");
  // The operator key is needed to read it.
  assert.equal((await t.call("GET", l.hall)).status, 401);

  // Setting the same hall again changes nothing and logs nothing more.
  assert.equal((await t.call("POST", l.hall, { body: { venueId: SHY_PAGE }, key: l.key, as: OP })).status, 200);

  const room = await t.call("POST", l.hall, { body: { venueId: CUE_ROOM_PAGE }, key: l.key, as: OP });
  assert.equal(room.status, 200);
  assert.equal(room.body.data.hall.listed, false, "a hidden hall page doesn't show near you");
  const back = await t.call("POST", l.hall, { body: { venueId: BACK_ROOM }, key: l.key, as: OP });
  assert.deepEqual(back.body.data.hall, { id: BACK_ROOM, kind: "venue", name: "Back Room", city: null, listed: false, missing: false });

  assert.deepEqual(await t.audit(), [
    { actor: OP, action: "league.hall_set", detail: { leagueId: l.id, venueId: SHY_PAGE, from: null, by: "staff" } },
    { actor: OP, action: "league.hall_set", detail: { leagueId: l.id, venueId: CUE_ROOM_PAGE, from: SHY_PAGE, by: "staff" } },
    { actor: OP, action: "league.hall_set", detail: { leagueId: l.id, venueId: BACK_ROOM, from: CUE_ROOM_PAGE, by: "staff" } },
  ]);

  // An archived league takes no hall.
  assert.equal((await t.call("PATCH", `/api/v1/leagues/${l.id}`, { body: { archived: true }, key: l.key })).status, 200);
  const archived = await t.call("POST", l.hall, { body: { venueId: SHY_PAGE }, key: l.key, as: OP });
  assert.equal(archived.status, 422);
  assert.equal(archived.body.error?.code, "refused");
  assert.equal(await t.venueOf(l.id), BACK_ROOM);
  await t.pg.close();
});

test("an admin may set any hall, logged as admin; an id that is no place is 404", async () => {
  const t = await setup();
  const l = await t.league();
  const r = await t.call("POST", l.hall, { body: { venueId: UPTOWN_PAGE }, key: l.key, as: ADMIN });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(await t.venueOf(l.id), UPTOWN_PAGE);
  const account = await t.call("POST", l.hall, { body: { venueId: SHY_ACCOUNT }, key: l.key, as: ADMIN });
  assert.equal(account.status, 200);
  assert.equal(account.body.data.hall.name, "Shy Lounge", "a venue account shows the name of the hall page linked to it");
  assert.equal(account.body.data.hall.listed, true);
  const none = await t.call("POST", l.hall, { body: { venueId: NOWHERE }, key: l.key, as: ADMIN });
  assert.equal(none.status, 404);
  assert.deepEqual(none.body.error?.fields.map((f) => f.path), ["venueId"]);
  assert.deepEqual(
    (await t.audit()).map((a) => [a.actor, a.detail.venueId, a.detail.by]),
    [
      [ADMIN, UPTOWN_PAGE, "admin"],
      [ADMIN, SHY_ACCOUNT, "admin"],
    ],
  );
  await t.pg.close();
});

test("the hall's owner can clear a wrong link without the key; so can an owner of its venue account, and an admin; logged", async () => {
  const t = await setup();
  const a = await t.league("A");
  const b = await t.league("B");
  const c = await t.league("C");
  for (const l of [a, b, c]) assert.equal((await t.call("POST", l.hall, { body: { venueId: SHY_PAGE }, key: l.key, as: OP })).status, 200);

  const byOwner = await t.call("DELETE", a.hall, { as: HALL_OWNER });
  assert.equal(byOwner.status, 200, JSON.stringify(byOwner.body));
  assert.deepEqual(byOwner.body.data, { hall: null });
  assert.equal(await t.venueOf(a.id), null);
  assert.deepEqual((await t.near()).sort(), [b.id, c.id].sort(), "A is gone from Leagues near you");

  // An owner on the venue account the hall page links to.
  assert.equal((await t.call("DELETE", b.hall, { as: ACCOUNT_OWNER })).status, 200);
  assert.equal(await t.venueOf(b.id), null);
  // An admin.
  assert.equal((await t.call("DELETE", c.hall, { as: ADMIN })).status, 200);
  assert.equal(await t.venueOf(c.id), null);
  // A league pointed straight at the venue account: its owner may clear that too.
  assert.equal((await t.call("POST", a.hall, { body: { venueId: SHY_ACCOUNT }, key: a.key, as: ADMIN })).status, 200);
  assert.equal((await t.call("DELETE", a.hall, { as: HALL_OWNER })).status, 200);

  assert.deepEqual(
    (await t.audit()).filter((x) => x.action === "league.hall_cleared").map((x) => [x.actor, x.detail.leagueId, x.detail.venueId, x.detail.by]),
    [
      [HALL_OWNER, a.id, SHY_PAGE, "hall-owner"],
      [ACCOUNT_OWNER, b.id, SHY_PAGE, "hall-owner"],
      [ADMIN, c.id, SHY_PAGE, "admin"],
      [HALL_OWNER, a.id, SHY_ACCOUNT, "hall-owner"],
    ],
  );
  await t.pg.close();
});

test("an outsider, or staff who aren't the hall's owner, can't clear it without the key; the operator can, with the key alone", async () => {
  const t = await setup();
  const l = await t.league();
  assert.equal((await t.call("POST", l.hall, { body: { venueId: SHY_PAGE }, key: l.key, as: OP })).status, 200);
  for (const who of [OUTSIDER, OP]) {
    const r = await t.call("DELETE", l.hall, { as: who });
    assert.equal(r.status, 403, who);
    assert.equal(r.body.error?.message, NOT_HALL_OWNER);
  }
  // An owner of another venue account (Back Room only, no hall page): not this hall's owner,
  // whether the league points at Shy Lounge's hall page or straight at its venue account.
  for (const venueId of [SHY_PAGE, SHY_ACCOUNT]) {
    if (venueId === SHY_ACCOUNT) assert.equal((await t.call("POST", l.hall, { body: { venueId }, key: l.key, as: ADMIN })).status, 200);
    const other = await t.call("DELETE", l.hall, { as: BACK_ROOM_OWNER });
    assert.equal(other.status, 403, venueId);
    assert.equal(other.body.error?.code, "forbidden");
    assert.equal(other.body.error?.message, NOT_HALL_OWNER);
    assert.equal(await t.venueOf(l.id), venueId, "nothing changed");
  }
  assert.deepEqual(
    (await t.audit()).map((x) => x.action),
    ["league.hall_set", "league.hall_set"],
    "the refused clears logged nothing",
  );
  assert.equal((await t.call("POST", l.hall, { body: { venueId: SHY_PAGE }, key: l.key, as: OP })).status, 200);
  // Owner of another hall (Uptown) isn't this hall's owner: HALL_OWNER owns both, so use a fresh owner of Uptown only.
  await t.pg.exec(`update public.venue_profile_owners set user_id = '${OUTSIDER}' where venue_id = '${UPTOWN_PAGE}'`);
  assert.equal((await t.call("DELETE", l.hall, { as: OUTSIDER })).status, 403);
  assert.equal((await t.call("DELETE", l.hall)).status, 401, "no sign-in");
  assert.equal((await t.call("DELETE", `/api/v1/leagues/${NOWHERE}/hall`, { as: ADMIN })).status, 404);
  assert.equal(await t.venueOf(l.id), SHY_PAGE);

  // The operator clears it with the key, signed in or not, and with a sign-in that has run out.
  const cleared = await t.call("POST", l.hall, { body: { venueId: null }, key: l.key });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  assert.equal(await t.venueOf(l.id), null);
  assert.equal((await t.call("POST", l.hall, { body: { venueId: null }, key: l.key })).status, 200, "clearing again is fine");
  assert.equal((await t.call("POST", l.hall, { body: { venueId: SHY_PAGE }, key: l.key, as: OP })).status, 200);
  const ranOut = await t.call("POST", l.hall, { body: { venueId: null }, key: l.key, signIn: `Bearer ${await token(OP, true)}` });
  assert.equal(ranOut.status, 200, JSON.stringify(ranOut.body));
  assert.equal(await t.venueOf(l.id), null, "a key-only clear works with a sign-in that has run out");
  assert.deepEqual(
    (await t.audit()).filter((x) => x.action === "league.hall_cleared"),
    [
      { actor: null, action: "league.hall_cleared", detail: { leagueId: l.id, venueId: SHY_PAGE, by: "operator" } },
      { actor: null, action: "league.hall_cleared", detail: { leagueId: l.id, venueId: SHY_PAGE, by: "operator" } },
    ],
    "a sign-in that ran out names no one",
  );
  // A bad body.
  assert.equal((await t.call("POST", l.hall, { body: { venueId: "shy" }, key: l.key, as: OP })).status, 400);
  assert.equal((await t.call("POST", l.hall, { body: { venueId: SHY_PAGE, name: "x" }, key: l.key, as: OP })).status, 400);
  await t.pg.close();
});

test("hall writes are counted per connection like every league write; without sign-in keys the set route answers use-legacy; the log keeps no ids or tokens", async () => {
  const t = await setup();
  const l = await t.league();
  const ip = "203.0.113.50";
  for (let i = 0; i < WRITES_PER_MINUTE; i++) {
    const r = await t.call("POST", l.hall, { body: { venueId: null }, key: l.key, ip });
    assert.equal(r.status, 200, `write ${i + 1}`);
  }
  const over = await t.call("POST", l.hall, { body: { venueId: SHY_PAGE }, key: l.key, as: OP, ip });
  assert.equal(over.status, 429);
  assert.equal((await t.call("DELETE", l.hall, { as: HALL_OWNER, ip })).status, 429);
  assert.equal(await t.venueOf(l.id), null);

  for (const line of t.logs) {
    const text = JSON.stringify(line);
    assert.ok(!text.includes(SHY_PAGE) && !text.includes(OP) && !text.includes(l.key), text);
  }
  assert.ok(t.logs.some((line) => line.route === "POST /api/v1/leagues/:leagueId/hall"));

  const off = await setup({ auth: null });
  const m = await off.league();
  assert.equal((await off.call("POST", m.hall, { body: { venueId: null }, key: m.key })).body.error?.code, "use-legacy");
  assert.equal((await off.call("DELETE", m.hall, { as: HALL_OWNER })).body.error?.code, "use-legacy");
  // Other operator routes still work without them.
  assert.equal((await off.call("GET", m.hall, { key: m.key })).status, 200);
  await t.pg.close();
  await off.pg.close();
});

test("only 0228's functions change a league's hall: runout_server has no plain update of venue_id, and can't insert a league with one", async () => {
  const t = await setup();
  const l = await t.league();
  await assert.rejects(
    leagueStoreOver(pgliteConnection(t.pg)).transaction((tx) => tx.sql.query("update league.leagues set venue_id = $2::uuid where id = $1::uuid", [l.id, UPTOWN_PAGE])),
    /permission denied/,
  );
  await assert.rejects(
    leagueStoreOver(pgliteConnection(t.pg)).transaction((tx) => tx.sql.query("insert into league.leagues (name, venue_id) values ('Sneaky', $1::uuid)", [UPTOWN_PAGE])),
    /permission denied/,
  );
  await t.pg.close();
});

// GET /api/v1/leagues/halls/:hallId: the hall owner's list, for the Remove step on the hall's edit page.

test("a hall page's owner sees every league that names the page or its linked venue account, by name, public fields only", async () => {
  const t = await setup();
  const b = await t.league("Bankers Night");
  const a = await t.league("Aces League");
  const c = await t.league("Cutters");
  const u = await t.league("Uptown Mondays");
  assert.equal((await t.call("POST", b.hall, { body: { venueId: SHY_PAGE }, key: b.key, as: OP })).status, 200);
  assert.equal((await t.call("POST", a.hall, { body: { venueId: SHY_ACCOUNT }, key: a.key, as: ADMIN })).status, 200);
  assert.equal((await t.call("POST", c.hall, { body: { venueId: SHY_PAGE }, key: c.key, as: OP })).status, 200);
  assert.equal((await t.call("POST", u.hall, { body: { venueId: UPTOWN_PAGE }, key: u.key, as: ADMIN })).status, 200);
  assert.equal((await t.call("PATCH", `/api/v1/leagues/${c.id}`, { body: { archived: true }, key: c.key })).status, 200);

  const r = await t.call("GET", `/api/v1/leagues/halls/${SHY_PAGE.toUpperCase()}`, { as: HALL_OWNER });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.data, {
    leagues: [
      { id: a.id, name: "Aces League", archived: false, through: "venue" },
      { id: b.id, name: "Bankers Night", archived: false, through: "hall" },
      { id: c.id, name: "Cutters", archived: true, through: "hall" },
    ],
  });
  const text = JSON.stringify(r.body);
  for (const secret of [a.key, b.key, c.key, OP, ADMIN]) assert.ok(!text.includes(secret), "no key or account id goes out");
  // Uptown (no linked account) lists only its own league; a hall with none lists nothing.
  assert.deepEqual((await t.call("GET", `/api/v1/leagues/halls/${UPTOWN_PAGE}`, { as: HALL_OWNER })).body.data.leagues.map((l: { id: string }) => l.id), [u.id]);
  // The owner of a hidden hall page sees its list too.
  assert.deepEqual((await t.call("GET", `/api/v1/leagues/halls/${CUE_ROOM_PAGE}`, { as: OP })).body.data, { leagues: [] });

  // Remove (the owner's DELETE) takes it off the list and out of Leagues near you.
  assert.equal((await t.call("DELETE", b.hall, { as: HALL_OWNER })).status, 200);
  assert.deepEqual((await t.call("GET", `/api/v1/leagues/halls/${SHY_PAGE}`, { as: HALL_OWNER })).body.data.leagues.map((l: { id: string }) => l.id), [a.id, c.id]);
  assert.ok(!(await t.near()).includes(b.id));
  await t.pg.close();
});

test("only the hall page's owners get the list: staff, an owner of the linked venue account only, an admin, an outsider and an id that is no page all get the same 404", async () => {
  const t = await setup();
  const l = await t.league();
  assert.equal((await t.call("POST", l.hall, { body: { venueId: SHY_PAGE }, key: l.key, as: OP })).status, 200);
  const path = `/api/v1/leagues/halls/${SHY_PAGE}`;
  for (const who of [OP, ACCOUNT_OWNER, ADMIN, OUTSIDER, BACK_ROOM_OWNER]) {
    const r = await t.call("GET", path, { as: who });
    assert.equal(r.status, 404, who);
    assert.equal(r.body.error?.code, "not-found");
    assert.equal(r.body.error?.message, NOT_YOUR_HALL_LIST);
    assert.equal(r.body.data, undefined);
  }
  // A hidden page that isn't yours, a venue account id and an id that is nothing: the same answer.
  for (const id of [CUE_ROOM_PAGE, SHY_ACCOUNT, NOWHERE]) {
    const r = await t.call("GET", `/api/v1/leagues/halls/${id}`, { as: HALL_OWNER });
    assert.equal(r.status, 404, id);
    assert.equal(r.body.error?.message, NOT_YOUR_HALL_LIST);
  }
  // Signed out, or with a sign-in that has run out: 401. The operator key is no sign-in.
  assert.equal((await t.call("GET", path)).status, 401);
  assert.equal((await t.call("GET", path, { key: l.key })).status, 401);
  assert.equal((await t.call("GET", path, { authorization: `Bearer ${await token(HALL_OWNER, true)}` })).status, 401);
  // A path that isn't an id isn't a route.
  assert.equal((await t.call("GET", "/api/v1/leagues/halls/shy-lounge", { as: HALL_OWNER })).status, 404);
  await t.pg.close();
});

test("the hall list is counted per address like Leagues near you, and the request log keeps no hall id", async () => {
  const t = await setup();
  const ip = "203.0.113.77";
  const path = `/api/v1/leagues/halls/${SHY_PAGE}`;
  for (let i = 0; i < PUBLIC_READS_PER_MINUTE; i++) {
    const r = await t.call("GET", path, { as: HALL_OWNER, ip });
    assert.equal(r.status, 200, `read ${i + 1}`);
  }
  const over = await t.call("GET", path, { as: HALL_OWNER, ip });
  assert.equal(over.status, 429);
  assert.equal(over.body.error?.code, "rate-limited");
  assert.equal((await t.call("GET", path, { as: HALL_OWNER })).status, 200, "another address still reads");
  for (const line of t.logs) assert.ok(!JSON.stringify(line).includes(SHY_PAGE), JSON.stringify(line));
  assert.ok(t.logs.some((line) => line.route === "GET /api/v1/leagues/halls/:hallId"));
  await t.pg.close();
});
