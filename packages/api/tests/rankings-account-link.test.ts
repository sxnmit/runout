// Rankings "me" through the accounts area's account_players table, the one
// account-to-player link (build scope, Dec 17; PR 324 did the same for
// leagues). players.account_id (0140's old hook) no longer makes a player
// yours. One account may hold several player records (each sign-up by phone
// makes one); "me" is all of them. On PGlite as runout_server, signed in with
// a Supabase token.

import test from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import type { PGlite } from "@electric-sql/pglite";
import { pgliteRankingsStore } from "@runout/db/local";
import { handleRankings, type RankingsDeps } from "../src/server/index.ts";
import { rankingsTestPg, type RankingsSeed } from "../src/testing.ts";

const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-14T20:00:30Z");

const U_ADA = "00000000-0000-4000-8000-0000000001a1";
const U_OLD = "00000000-0000-4000-8000-0000000001a2";
const ADA_1 = "10000000-0000-4000-8000-0000000001a1";
const ADA_2 = "10000000-0000-4000-8000-0000000001a2";
const BEN = "10000000-0000-4000-8000-0000000001b1";
const OLD = "10000000-0000-4000-8000-0000000001c1";
const HALL = "20000000-0000-4000-8000-0000000001d1";

const keys = await (async () => {
  const ours = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(ours.publicKey)), kid: "ours", alg: "ES256", use: "sig" };
  return { ours: ours.privateKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
})();

async function token(user: string): Promise<string> {
  const iat = Math.floor(NOW / 1000);
  return new SignJWT({ role: "authenticated", aud: "authenticated", iss: ISSUER, sub: user, iat, exp: iat + 3600 })
    .setProtectedHeader({ alg: "ES256", kid: "ours", typ: "JWT" })
    .sign(keys.ours);
}

let n = 0;
const mid = () => `30000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const games = (a: string, b: string, count: number, from: number) =>
  Array.from({ length: count }, (_, i) => ({ id: mid(), playedAt: from + i * 60_000, venueId: HALL, gameType: "9-ball", a, b, winner: i % 2 === 0 ? a : b }));

/** Ada has two player records (two phones). Ben is listed. Old only has players.account_id set. Nobody is linked yet. */
function seed(): RankingsSeed {
  return {
    players: [
      { id: ADA_1, name: "Ada One" },
      { id: ADA_2, name: "Ada Two" },
      { id: BEN, name: "Ben Ray", public: true },
      { id: OLD, name: "Old Hook" },
    ],
    venues: [{ id: HALL, name: "Test Hall", staff: [] }],
    matches: [...games(ADA_1, BEN, 6, NOW - 30 * DAY), ...games(ADA_2, BEN, 6, NOW - 2 * DAY), ...games(OLD, BEN, 4, NOW - 3 * DAY)],
  };
}

/** Makes an account for `user` and links these player records to it, oldest link first. */
async function link(pg: PGlite, user: string, players: string[]) {
  await pg.query("insert into auth.users (id) values ($1::uuid) on conflict do nothing", [user]);
  await pg.query("insert into public.accounts (user_id, display_name) values ($1::uuid, 'Someone') on conflict do nothing", [user]);
  for (const [i, p] of players.entries()) {
    await pg.query("insert into public.account_players (user_id, player_id, linked_at) values ($1::uuid, $2::uuid, $3::timestamptz)", [user, p, new Date(NOW - (10 - i) * DAY)]);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sent = { status: number; body: { data?: any; error?: { code: string } } };

async function setup() {
  const pg = await rankingsTestPg(seed());
  const deps: RankingsDeps = {
    store: pgliteRankingsStore(pg),
    limits: { secret: "test-only limits secret, 32 chars or more" },
    auth: { issuer: ISSUER, jwks: keys.jwks, secret: null },
    now: () => NOW,
    log: () => {},
    report: () => {},
  };
  const send = async (method: string, path: string, body?: unknown, user?: string): Promise<Sent> => {
    const headers: Record<string, string> = {};
    if (user) headers.authorization = `Bearer ${await token(user)}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await handleRankings(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
    return { status: res.status, body: await res.json() };
  };
  return { pg, send };
}

const board = async (env: Awaited<ReturnType<typeof setup>>) =>
  ((await env.send("GET", "/api/v1/rankings/leaderboard?includeProvisional=true")).body.data.rows as { playerId: string }[]).map((r) => r.playerId);

test("players.account_id alone no longer makes a player yours: no /me, no own hidden profile, no appeal", async () => {
  const env = await setup();
  await env.pg.query("insert into auth.users (id) values ($1::uuid)", [U_OLD]);
  await env.pg.query("update public.players set account_id = $1::uuid where id = $2::uuid", [U_OLD, OLD]);
  const me = await env.send("PATCH", "/api/v1/rankings/me", { public: true }, U_OLD);
  assert.equal(me.status, 404, JSON.stringify(me.body));
  assert.equal((await env.send("GET", `/api/v1/rankings/players/${OLD}`, undefined, U_OLD)).status, 404);
  const { rows } = await env.pg.query<{ id: string }>("select id::text as id from public.rated_matches where player_a = $1::uuid order by played_at desc limit 1", [OLD]);
  assert.equal((await env.send("POST", `/api/v1/rankings/matches/${rows[0].id}/appeals`, { reason: "Wrong player marked as the winner" }, U_OLD)).status, 403);
});

test("an account linked through account_players: /me sets every linked record, both profiles are theirs, their own names show in histories", async () => {
  const env = await setup();
  await link(env.pg, U_ADA, [ADA_1, ADA_2]);
  // Hidden (never chose) but still theirs to see, from either record.
  for (const id of [ADA_1, ADA_2]) {
    const own = await env.send("GET", `/api/v1/rankings/players/${id}`, undefined, U_ADA);
    assert.equal(own.status, 200, id);
    assert.equal(own.body.data.mine, true, id);
  }
  // Ben's public history shows Ada's records by name to Ada, hidden to anyone else.
  const opponents = async (user?: string) =>
    ((await env.send("GET", `/api/v1/rankings/players/${BEN}`, undefined, user)).body.data.history as { opponent: { id: string | null; name: string } }[]).map((h) => h.opponent.id);
  assert.ok((await opponents(U_ADA)).includes(ADA_1));
  assert.ok((await opponents(U_ADA)).includes(ADA_2));
  assert.ok(!(await opponents()).includes(ADA_1));

  const on = await env.send("PATCH", "/api/v1/rankings/me", { public: true }, U_ADA);
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.deepEqual(on.body.data, { playerId: ADA_1, public: true }, "the first-linked record answers");
  const listed = await board(env);
  assert.ok(listed.includes(ADA_1) && listed.includes(ADA_2), "both records listed");

  await env.send("PATCH", "/api/v1/rankings/me", { public: false }, U_ADA);
  const after = await board(env);
  assert.ok(!after.includes(ADA_1) && !after.includes(ADA_2), "both records hidden");
});

test("an account appeals as whichever of its records played the match", async () => {
  const env = await setup();
  await link(env.pg, U_ADA, [ADA_1, ADA_2]);
  const { rows } = await env.pg.query<{ id: string }>("select id::text as id from public.rated_matches where player_a = $1::uuid order by played_at desc limit 1", [ADA_2]);
  const made = await env.send("POST", `/api/v1/rankings/matches/${rows[0].id}/appeals`, { reason: "Wrong player marked as the winner" }, U_ADA);
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal(made.body.data.appeal.player.id, ADA_2);
});

test("unlinking a record takes it out of /me and makes its hidden profile 404 to the account", async () => {
  const env = await setup();
  await link(env.pg, U_ADA, [ADA_1, ADA_2]);
  await env.pg.query("delete from public.account_players where player_id = $1::uuid", [ADA_2]);
  assert.equal((await env.send("GET", `/api/v1/rankings/players/${ADA_2}`, undefined, U_ADA)).status, 404);
  await env.send("PATCH", "/api/v1/rankings/me", { public: true }, U_ADA);
  const listed = await board(env);
  assert.ok(listed.includes(ADA_1));
  assert.ok(!listed.includes(ADA_2));
});

test("an account with no linked record: /me is 404", async () => {
  const env = await setup();
  await link(env.pg, U_ADA, []);
  assert.equal((await env.send("PATCH", "/api/v1/rankings/me", { public: true }, U_ADA)).status, 404);
});
