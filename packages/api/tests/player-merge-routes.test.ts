// Merging duplicate player records (decision 0052) through the admin routes:
// GET /api/v1/admin/players/duplicates, POST /api/v1/admin/players/search,
// GET /api/v1/admin/players/merge?a=&b= and POST /api/v1/admin/players/merge,
// through handleAccount() against PGlite built from the real migrations, as
// runout_server, with tokens signed the way Supabase signs them. Admins only;
// nothing answered or logged holds a phone, an email, a Fargo ID or a rating;
// an old rankings link to a merged-away record opens the kept one.

import test from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { freshDatabase, pgliteStore, pgliteRankingsStore } from "@runout/db/local";
import { CURRENT_VERSIONS } from "@runout/domain/accounts";
import { MERGE_WORDS, clashWords } from "@runout/domain/player-merge";
import { handleAccount, handleRankings, type AccountDeps, type AccountRequestLog } from "../src/server/index.ts";
import { accountClient } from "../src/account-client.ts";
import { playerIdFrom } from "../src/server/player-merge.ts";
import type { ApiError } from "../src/contract.ts";
import type { DuplicatesReply, MergePreviewReply, MergeReply, PlayerSearchReply } from "../src/account-contract.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const ADMIN = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";
const START = Date.parse("2026-12-27T20:00:30Z");
const VENUE = "99999999-9999-4999-8999-999999999999";
const WILL = "11111111-1111-4111-8111-111111111111";
const WILL_T = "22222222-2222-4222-8222-222222222222";
const OLU = "66666666-6666-4666-8666-666666666666";
const RATED = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01";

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

async function setup() {
  const pg = await freshDatabase();
  await pg.query("insert into auth.users (id) values ($1), ($2)", [ADMIN, BOB]);
  await pg.exec(`
    insert into public.tournaments (id, state) values ('ev1', '{"name":"Friday 9-ball","date":"2026-12-04"}'), ('ev2', '{"name":"Friday 9-ball","date":"2026-12-11"}');
    insert into public.players (id, name, phone, phone_key, email, created_at) values
      ('${WILL}', 'Will Park', '416 555 0101', '4165550101', 'will@example.com', '2026-12-01T10:00:00Z'),
      ('${OLU}', 'Olu Ade', '416 555 0106', '4165550106', null, '2026-12-01T12:00:00Z');
    insert into public.players (id, name, only_in_event, created_at) values ('${WILL_T}', 'Will Park', 'ev2', '2026-12-11T19:00:00Z');
    insert into public.registrations (event_id, player_id, name, phone, email, fargo_id, fargo_rating, status, source, entry_id) values
      ('ev1', '${WILL}', 'Will Park', '416 555 0101', 'will@example.com', 'F-1234', 612, 'confirmed', 'signup', 'p_will'),
      ('ev2', '${WILL_T}', 'Will Park', null, null, null, null, 'confirmed', 'director', 'p_w'),
      ('ev2', '${OLU}', 'Olu Ade', '416 555 0106', null, null, null, 'confirmed', 'signup', 'p_olu');
    insert into venue.venues (id, name, timezone) values ('${VENUE}', 'Shy Lounge', 'America/Toronto');
    insert into public.rated_matches (id, played_at, venue_id, game_type, player_a, player_b, winner, event_id, event_match_id) values
      ('${RATED}', '2026-12-11T20:00:00Z', '${VENUE}', '9-ball', '${WILL_T}', '${OLU}', '${WILL_T}', 'ev2', 'm1');
    insert into public.rating_privacy (player_id, public) values ('${WILL}', true), ('${WILL_T}', true), ('${OLU}', true);
  `);
  const logs: AccountRequestLog[] = [];
  const deps: AccountDeps = {
    store: pgliteStore(pg),
    limits: { secret: LIMITS_SECRET },
    auth: { issuer: ISSUER, jwks: keys.jwks, secret: null },
    now: () => START,
    log: (l) => logs.push(l),
  };
  const send = async (method: string, path: string, authorization?: string, json?: unknown): Promise<Sent> => {
    const headers: Record<string, string> = authorization ? { authorization } : {};
    if (json !== undefined) headers["content-type"] = "application/json";
    const response = await handleAccount(new Request(`http://localhost${path}`, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) }), deps);
    assert.equal(response.headers.get("cache-control"), "no-store", `${method} ${path} is never cached`);
    return { status: response.status, body: await response.json() };
  };
  const as = async (user: string, method: string, path: string, json?: unknown) => send(method, path, `Bearer ${await token(user, START)}`, json);
  for (const [user, name] of [
    [ADMIN, "Ada Admin"],
    [BOB, "Bob Ray"],
  ]) {
    const made = await handleAccount(
      new Request("http://localhost/api/v1/account", {
        method: "POST",
        headers: { authorization: `Bearer ${await token(user, START)}`, "content-type": "application/json" },
        body: JSON.stringify({ displayName: name, consents: { terms: true, privacy: true }, versions: { terms: CURRENT_VERSIONS.terms, privacy: CURRENT_VERSIONS.privacy } }),
      }),
      deps,
    );
    assert.equal(made.status, 200);
  }
  await pg.query("insert into public.account_roles (user_id, role) values ($1, 'admin')", [ADMIN]);
  // Bob claimed the typed-in Will.
  await pg.query("insert into public.account_players (user_id, player_id) values ($1, $2)", [BOB, WILL_T]);
  return { pg, deps, send, as, logs };
}

/** No phone, email, Fargo ID or rating anywhere (ids and tokens dropped first, so their digits can't match). */
function holdsNoContact(reply: unknown) {
  const text = JSON.stringify(reply, (k, v) => (/^(id|userId|eventId|token|keepId|dropId|requestId)$/.test(k) ? undefined : v));
  for (const bit of ["555", "0101", "example.com", "F-1234", "612", "phone", "email", "fargo"]) {
    assert.ok(!text.toLowerCase().includes(bit.toLowerCase()), `holds ${bit}: ${text}`);
  }
}

const preview = (t: Awaited<ReturnType<typeof setup>>, user: string, a: string, b: string) => t.as(user, "GET", `/api/v1/admin/players/merge?a=${a}&b=${b}`);

test("admins only: signed out is 401, a player is 403 with nothing read, on all four routes", async () => {
  const t = await setup();
  const routes: [string, string, unknown?][] = [
    ["GET", "/api/v1/admin/players/duplicates"],
    ["POST", "/api/v1/admin/players/search", { query: "Will" }],
    ["GET", `/api/v1/admin/players/merge?a=${WILL}&b=${WILL_T}`],
    ["POST", "/api/v1/admin/players/merge", { a: WILL, b: WILL_T, token: "0".repeat(32) }],
  ];
  const before = JSON.stringify((await t.pg.query("select * from public.registrations order by id")).rows);
  for (const [method, path, json] of routes) {
    assert.equal((await t.send(method, path, undefined, json)).status, 401, `${method} ${path} signed out`);
    const r = await t.as(BOB, method, path, json);
    assert.equal(r.status, 403, `${method} ${path} as a player`);
    assert.equal(r.body.error?.message, "Only an admin can do this.");
    assert.equal(r.body.data, undefined);
    // Wrong methods are no such address.
    assert.equal((await t.as(ADMIN, method === "GET" ? "DELETE" : "PUT", path.split("?")[0])).status, 404);
  }
  assert.equal(JSON.stringify((await t.pg.query("select * from public.registrations order by id")).rows), before);
});

test("duplicates and search: names, kinds and counts only; the words go in the body; a rankings link or id finds a record", async () => {
  const t = await setup();
  const dup = await t.as(ADMIN, "GET", "/api/v1/admin/players/duplicates");
  assert.equal(dup.status, 200);
  const groups = (dup.body.data as DuplicatesReply).groups;
  assert.deepEqual(groups.map((g) => [g.reason, g.records.map((r) => r.id)]), [["same-name", [WILL, WILL_T]]]);
  holdsNoContact(dup.body);
  const found = await t.as(ADMIN, "POST", "/api/v1/admin/players/search", { query: "  will   park " });
  assert.deepEqual((found.body.data as PlayerSearchReply).players.map((p) => p.id), [WILL, WILL_T]);
  holdsNoContact(found.body);
  const link = await t.as(ADMIN, "POST", "/api/v1/admin/players/search", { query: `https://runout.app/rankings/players/${WILL_T}` });
  assert.deepEqual((link.body.data as PlayerSearchReply).players.map((p) => p.id), [WILL_T]);
  const short = await t.as(ADMIN, "POST", "/api/v1/admin/players/search", { query: "W" });
  assert.equal(short.status, 400);
  assert.equal(short.body.error?.message, MERGE_WORDS.tooShort);
  assert.equal((await t.as(ADMIN, "POST", "/api/v1/admin/players/search", { query: "Will", extra: 1 })).status, 400, "nothing else in the body");
  assert.ok(!t.logs.some((l) => JSON.stringify(l).toLowerCase().includes("will")), "the words are never logged");
  assert.equal(playerIdFrom(`https://evil.example/rankings/players/${WILL}`), WILL, "only the id is sent on, never the address");
  assert.equal(playerIdFrom("https://runout.app/venues/x"), null);
});

test("preview then merge: the sign-up's record is kept, everything moves, the token is checked, a retry says already; the old rankings link opens the kept record", async () => {
  const t = await setup();
  const p = await preview(t, ADMIN, WILL_T, WILL);
  assert.equal(p.status, 200);
  const plan = p.body.data as MergePreviewReply;
  assert.equal(plan.keep.id, WILL);
  assert.equal(plan.drop.id, WILL_T);
  assert.equal(plan.moves.accountLink, "moves");
  assert.deepEqual(plan.drop.account, { userId: BOB, displayName: "Bob Ray" });
  holdsNoContact(p.body);
  // A wrong token changes nothing.
  const wrong = await t.as(ADMIN, "POST", "/api/v1/admin/players/merge", { a: WILL_T, b: WILL, token: "0".repeat(32) });
  assert.equal(wrong.status, 409);
  assert.equal(wrong.body.error?.message, MERGE_WORDS.changed);
  assert.equal((await t.pg.query("select 1 from public.players where merged_into is not null")).rows.length, 0);
  // The client sends exactly what the routes take.
  const seen: { method: string; url: string; body: unknown }[] = [];
  const client = accountClient(await token(ADMIN, START), {
    fetch: (async (url: string, init: RequestInit) => {
      seen.push({ method: String(init.method), url, body: init.body ? JSON.parse(String(init.body)) : null });
      return handleAccount(new Request(`http://localhost${url}`, init), t.deps);
    }) as typeof fetch,
  });
  const done = await client.mergePlayers(WILL_T, WILL, plan.token);
  assert.ok(done.ok, JSON.stringify(done));
  assert.deepEqual(done.data, {
    keepId: WILL,
    dropId: WILL_T,
    already: false,
    moved: { signups: 1, matches: 0, ratedMatches: 1, leagueTeams: 0, appeals: 0, accountLink: "moves", claimCodesCancelled: 0 },
  } satisfies MergeReply);
  assert.deepEqual(seen, [{ method: "POST", url: "/api/v1/admin/players/merge", body: { a: WILL_T, b: WILL, token: plan.token } }]);
  const again = await client.mergePlayers(WILL_T, WILL, plan.token);
  assert.ok(again.ok);
  assert.deepEqual(again.data, { keepId: WILL, dropId: WILL_T, already: true, moved: null });
  // A preview naming the merged-away record now says so.
  const gone = await preview(t, ADMIN, WILL_T, OLU);
  assert.equal(gone.status, 409);
  assert.equal(gone.body.error?.message, MERGE_WORDS.mergedAway);
  // The old rankings link: the kept record's profile, under the same rules (Will is public).
  const rankings = pgliteRankingsStore(t.pg);
  const profile = await handleRankings(new Request(`http://localhost/api/v1/rankings/players/${WILL_T}`), { store: rankings, limits: { secret: LIMITS_SECRET }, auth: t.deps.auth!, now: () => START });
  assert.equal(profile.status, 200);
  const shown = (await profile.json()).data;
  assert.deepEqual(shown.player, { id: WILL, name: "Will Park" });
  assert.equal(shown.history.length, 1, "the typed-in record's rated match is the kept record's now");
  // A kept record that is hidden stays hidden through the old link too.
  await t.pg.query("update public.rating_privacy set public = false where player_id = $1", [WILL]);
  const hidden = await handleRankings(new Request(`http://localhost/api/v1/rankings/players/${WILL_T}`), { store: rankings, limits: { secret: LIMITS_SECRET }, auth: t.deps.auth!, now: () => START });
  assert.equal(hidden.status, 404);
  // Audit: ids only, readable on the audit page as player.merged.
  const audit = await t.as(ADMIN, "GET", "/api/v1/admin/audit?action=player.merged");
  const entries = (audit.body.data as { entries: { actor: string; subject: string; detail: Record<string, unknown> }[] }).entries;
  assert.equal(entries.length, 1);
  assert.equal(entries[0].actor, ADMIN);
  assert.equal(entries[0].subject, BOB);
  holdsNoContact(entries[0].detail);
});

test("a clash is refused in plain words with nothing changed; bad input is a 400 or a 404", async () => {
  const t = await setup();
  // Will and Olu: the typed-in Will played Olu, and Olu is in ev2 with him; merge the typed-in Will with Olu.
  const p = (await preview(t, ADMIN, WILL_T, OLU)).body.data as MergePreviewReply;
  assert.deepEqual(p.clashes.map((c) => c.kind), ["same-event", "played-each-other"]);
  const r = await t.as(ADMIN, "POST", "/api/v1/admin/players/merge", { a: WILL_T, b: OLU, token: p.token });
  assert.equal(r.status, 422);
  assert.equal(r.body.error?.message, [MERGE_WORDS.clash, ...p.clashes.map(clashWords)].join(" "));
  assert.equal((await t.pg.query("select 1 from public.players where merged_into is not null")).rows.length, 0);
  assert.equal((await preview(t, ADMIN, WILL, WILL)).status, 400);
  assert.equal((await t.as(ADMIN, "GET", `/api/v1/admin/players/merge?a=${WILL}`)).status, 400, "b missing");
  assert.equal((await preview(t, ADMIN, WILL, "not-an-id")).status, 404);
  assert.equal((await preview(t, ADMIN, WILL, "00000000-0000-4000-8000-000000000000")).status, 404);
  assert.equal((await t.as(ADMIN, "POST", "/api/v1/admin/players/merge", { a: WILL, b: WILL_T })).status, 400, "no token");
  assert.equal((await t.as(ADMIN, "POST", "/api/v1/admin/players/merge", { a: WILL, b: WILL_T, token: "x" })).status, 400, "not a token");
});

test("the server's own admin check: a non-admin (or no account) never reaches the merge store", async () => {
  const { findDuplicates, searchPlayers, previewMerge, mergePlayers } = await import("../src/server/player-merge.ts");
  const calls: string[] = [];
  const merge = new Proxy({}, { get: (_t, name) => () => (calls.push(String(name)), Promise.reject(new Error("must not be called"))) }) as never;
  const row = (roles: string[]) => ({ userId: BOB, displayName: "Bob", createdAt: "", updatedAt: "", roles, players: [], consents: [], admins: 1 });
  for (const roles of [["player"], ["director", "venue_staff"], null]) {
    const accounts = { get: async () => (roles ? row(roles) : null) } as never;
    const outcomes = [
      await findDuplicates(accounts, merge, { userId: BOB }),
      await searchPlayers(accounts, merge, { userId: BOB, query: "Will" }),
      await previewMerge(accounts, merge, { userId: BOB, a: WILL, b: WILL_T }),
      await mergePlayers(accounts, merge, { userId: BOB, a: WILL, b: WILL_T, token: "0".repeat(32) }),
    ];
    for (const o of outcomes) assert.equal(o.ok, false, JSON.stringify(roles));
    assert.ok(outcomes.every((o) => !o.ok && (o.code === (roles ? "forbidden" : "not-found"))), JSON.stringify(outcomes));
  }
  assert.deepEqual(calls, []);
});
