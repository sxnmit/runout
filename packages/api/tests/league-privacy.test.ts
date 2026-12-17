// Issue 320 (docs/specs/leagues.md, L9): a signed-in account finds its own
// league rows through the accounts area's account_players table, the one
// account-to-player link. One account may hold several player records (each
// sign-up by phone makes one); it sees the roster rows of all of them and of
// nobody else. On PGlite as runout_server, signed in with a Supabase token.

import test from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { freshDatabase, pgliteConnection, pgliteStore } from "@runout/db/local";
import { leagueStoreOver } from "@runout/db/league";
import { handleLeague, type LeagueDeps } from "../src/server/index.ts";
import type { ApiError } from "../src/contract.ts";

const NOW = Date.UTC(2027, 0, 5, 18);
const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const U_ADA = "00000000-0000-4000-8000-0000000000a1";
const U_BEN = "00000000-0000-4000-8000-0000000000b1";
const U_NO_ACCOUNT = "00000000-0000-4000-8000-0000000000ff";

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

type MineRow = {
  rosterId: string;
  playerId: string;
  displayName: string;
  role: "captain" | "player";
  joinedAt: string;
  leftAt: string | null;
  team: { id: string; name: string; withdrawn: boolean };
  division: { id: string; name: string };
  season: { id: string; name: string; status: string; gameType: string; startsOn: string };
  league: { id: string; name: string; archived: boolean };
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sent = { status: number; body: { data: any; error?: ApiError } };

async function setup(over: Partial<LeagueDeps> = {}) {
  const pg = await freshDatabase();
  const deps: LeagueDeps = {
    store: pgliteStore(pg),
    league: leagueStoreOver(pgliteConnection(pg)),
    limits: { secret: "test-only limits secret, 32 chars or more" },
    auth: { issuer: ISSUER, jwks: keys.jwks, secret: null },
    now: () => NOW,
    ...over,
  };
  let ip = 0;
  const call = async (method: string, path: string, body?: unknown, bearer?: string): Promise<Sent> => {
    const headers: Record<string, string> = { "x-forwarded-for": `198.51.100.${++ip % 250}` };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (bearer) headers.authorization = `Bearer ${bearer}`;
    const res = await handleLeague(new Request(`https://runout.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
    return { status: res.status, body: await res.json() };
  };
  const mine = async (user: string) => call("GET", "/api/v1/leagues/me", undefined, await token(user));
  return { pg, call, mine };
}

const phone = (n: number) => `416555${String(n).padStart(4, "0")}`;

/** A league with one open season, two teams and four players (by phone 1 to 4). */
async function league(env: Awaited<ReturnType<typeof setup>>) {
  const { call } = env;
  const made = await call("POST", "/api/v1/leagues", { name: "Tuesday" });
  const key = made.body.data.operatorKey;
  const L = `/api/v1/leagues/${made.body.data.league.id}`;
  const season = await call("POST", `${L}/seasons`, { name: "Winter", startsOn: "2027-01-12", weekday: 2, rosterMin: 2, rosterMax: 4 }, key);
  const S = `${L}/seasons/${season.body.data.season.id}`;
  const div = (await call("POST", `${S}/divisions`, { name: "A" }, key)).body.data.division.id;
  await call("POST", `${S}/status`, { status: "open" }, key);
  const team = async (name: string, n: number) => {
    const t = await call("POST", `${S}/teams`, { name, divisionId: div, captain: { name: `Captain ${n}`, phone: phone(n) } });
    assert.equal(t.status, 201, JSON.stringify(t.body));
    return t.body.data;
  };
  const sharks = await team("Sharks", 1);
  const breakers = await team("Breakers", 3);
  const join = async (code: string, n: number) => {
    const j = await call("POST", "/api/v1/leagues/join", { code, name: `Player ${n}`, phone: phone(n) });
    assert.equal(j.status, 201, JSON.stringify(j.body));
    return j.body.data;
  };
  const p2 = await join(sharks.joinCode, 2);
  await join(breakers.joinCode, 4);
  return { L, S, key, sharks, breakers, p2 };
}

/** Makes an account for `user` and links the player records with these phone numbers to it. */
async function link(pg: Awaited<ReturnType<typeof setup>>["pg"], user: string, phones: number[]) {
  await pg.query("insert into auth.users (id) values ($1::uuid) on conflict do nothing", [user]);
  await pg.query("insert into public.accounts (user_id, display_name) values ($1::uuid, 'Someone') on conflict do nothing", [user]);
  for (const n of phones) {
    const { rows } = await pg.query<{ id: string }>("select id::text as id from public.players where phone_key like '%' || $1", [phone(n)]);
    assert.equal(rows.length, 1, `one player record for phone ${n}`);
    await pg.query("insert into public.account_players (user_id, player_id) values ($1::uuid, $2::uuid)", [user, rows[0].id]);
  }
}

test("my leagues: 401 without a sign-in or with a bad one; use-legacy (503) without the sign-in keys", async () => {
  const env = await setup();
  const none = await env.call("GET", "/api/v1/leagues/me");
  assert.equal(none.status, 401);
  assert.equal(none.body.error?.code, "not-signed-in");
  assert.equal((await env.call("GET", "/api/v1/leagues/me", undefined, "not.a.token")).status, 401);
  const off = await setup({ auth: null });
  assert.equal((await off.mine(U_ADA)).status, 503);
  assert.equal((await off.call("GET", "/api/v1/leagues/me")).body.error?.code, "use-legacy");
});

test("my leagues: an account sees the roster rows of every player record linked to it, and nobody else's", async () => {
  const env = await setup();
  const { sharks, breakers } = await league(env);
  // Ada signed up twice with two phones: captain of Sharks (1) and on Breakers (4).
  await link(env.pg, U_ADA, [1, 4]);
  const res = await env.mine(U_ADA);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const rows = res.body.data.rows as MineRow[];
  assert.deepEqual(rows.map((r) => [r.team.name, r.role, r.displayName]).sort(), [
    ["Breakers", "player", "Player 4"],
    ["Sharks", "captain", "Captain 1"],
  ]);
  const shark = rows.find((r) => r.team.id === sharks.team.id)!;
  assert.equal(shark.league.name, "Tuesday");
  assert.equal(shark.season.name, "Winter");
  assert.equal(shark.season.status, "open");
  assert.equal(shark.division.name, "A");
  assert.equal(shark.leftAt, null);
  assert.equal(shark.team.withdrawn, false);
  assert.ok(rows.some((r) => r.team.id === breakers.team.id));
  assert.equal(res.body.data.players.length, 2, "both linked player records");
  // Nothing private: no codes, hashes or phone numbers in the reply.
  const text = JSON.stringify(res.body);
  for (const word of ["Code", "code", "hash", "phone", phone(1), phone(4)]) assert.ok(!text.includes(word), word);
});

test("my leagues: an account with no linked players, or no account at all, gets empty lists", async () => {
  const env = await setup();
  await league(env);
  await link(env.pg, U_BEN, []);
  for (const user of [U_BEN, U_NO_ACCOUNT]) {
    const res = await env.mine(user);
    assert.equal(res.status, 200, user);
    assert.deepEqual(res.body.data, { players: [], rows: [] }, user);
  }
});

test("my leagues: a row the player left after the start stays, marked with when; unlinking the player takes the rows away", async () => {
  const env = await setup();
  const { S, sharks, p2 } = await league(env);
  await link(env.pg, U_BEN, [2]);
  // Leaving after the start keeps the row (leaveOutcome); before it, the row goes.
  await env.pg.query("update league.seasons set status = 'running'");
  const left = await env.call("DELETE", `${S}/teams/${sharks.team.id}/players/${p2.rosterId}`, undefined, p2.leaveCode);
  assert.equal(left.status, 200, JSON.stringify(left.body));
  const rows = (await env.mine(U_BEN)).body.data.rows as MineRow[];
  assert.equal(rows.length, 1);
  assert.ok(rows[0].leftAt !== null && !Number.isNaN(Date.parse(rows[0].leftAt)), "left, with a time");
  await env.pg.query("delete from public.account_players where user_id = $1::uuid", [U_BEN]);
  assert.deepEqual((await env.mine(U_BEN)).body.data, { players: [], rows: [] });
});
