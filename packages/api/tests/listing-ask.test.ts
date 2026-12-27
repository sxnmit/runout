// The public rankings ask's rule (audit Dec 27, item 3), shared by the web and the phone. Rankings
// stay opt-in: nothing is sent until a button is pressed, the ask shows only when the answer can be
// recorded (signed in, a linked record of this account, hidden now), an answer goes the way My
// rankings' switch goes (one PATCH /rankings/me with the yes or no), and only a recorded answer
// stops the ask on this device. And through the real rankings route: a yes covers only this
// account's records, and nobody else is listed or learns anything.

import test from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import type { PGlite } from "@electric-sql/pglite";
import { pgliteRankingsStore } from "@runout/db/local";
import { handleRankings, type RankingsDeps } from "../src/server/index.ts";
import { rankingsTestPg } from "../src/testing.ts";
import { answerListing, askedKey, askedStoreOver, LISTING_ASK, listingLead, shouldAskListing, type ListingDeps } from "../src/listing-ask.ts";

const ANN = "11111111-1111-4111-8111-111111111111";
const ANN_REC = "22222222-2222-4222-8222-222222222222";

function fake(profile: Awaited<ReturnType<ListingDeps["readProfile"]>> = { ok: true, public: false, mine: true }, send: Awaited<ReturnType<ListingDeps["setPublic"]>> = { ok: true }) {
  const kv = new Map<string, string>();
  const calls: string[] = [];
  const deps: ListingDeps = {
    async readProfile(id) {
      calls.push(`read ${id}`);
      return profile;
    },
    async setPublic(isPublic) {
      calls.push(`set ${isPublic}`);
      return send;
    },
    asked: askedStoreOver({ get: async (k) => kv.get(k) ?? null, set: async (k, v) => void kv.set(k, v) }),
  };
  return { deps, kv, calls };
}

test("the ask shows only when the answer can be recorded and means something, and asking sends nothing", async () => {
  const yes = fake();
  assert.equal(await shouldAskListing({ userId: ANN, playerId: ANN_REC }, yes.deps), true);
  assert.deepEqual(yes.calls, [`read ${ANN_REC}`], "deciding to ask only reads");

  for (const [why, who, f] of [
    ["signed out", { userId: null, playerId: ANN_REC }, fake()],
    ["no linked record yet (a just-finished account)", { userId: ANN, playerId: null }, fake()],
    ["already listed", { userId: ANN, playerId: ANN_REC }, fake({ ok: true, public: true, mine: true })],
    ["not this account's record", { userId: ANN, playerId: ANN_REC }, fake({ ok: true, public: false, mine: false })],
    ["the read failed: never asked on a guess", { userId: ANN, playerId: ANN_REC }, fake({ ok: false })],
  ] as const) {
    assert.equal(await shouldAskListing(who, f.deps), false, why);
    assert.ok(!f.calls.some((c) => c.startsWith("set")), `${why}: nothing sent`);
  }
});

test("a yes and a no each send exactly one change, as My rankings' switch does, and then the ask stays away", async () => {
  for (const isPublic of [true, false]) {
    const f = fake();
    const r = await answerListing(ANN, isPublic, f.deps);
    assert.deepEqual(r, { ok: true, line: `${isPublic ? LISTING_ASK.saidYes : LISTING_ASK.saidNo} ${LISTING_ASK.change}` });
    assert.deepEqual(f.calls, [`set ${isPublic}`]);
    assert.deepEqual([...f.kv.entries()], [[askedKey(ANN), "1"]], "the device keeps only that this account answered, not what");
    assert.equal(await shouldAskListing({ userId: ANN, playerId: ANN_REC }, f.deps), false, "answered: not asked again");
  }
});

test("a refused or failed answer remembers nothing, so the ask stays and can be tried again", async () => {
  const f = fake(undefined, { ok: false, message: "Could not reach Runout. Try again." });
  assert.deepEqual(await answerListing(ANN, true, f.deps), { ok: false, message: "Could not reach Runout. Try again." });
  assert.equal(f.kv.size, 0);
  assert.equal(await shouldAskListing({ userId: ANN, playerId: ANN_REC }, f.deps), true);
});

test("one account's answer never stops the ask for another on the same device", async () => {
  const f = fake();
  await answerListing(ANN, false, f.deps);
  assert.equal(await shouldAskListing({ userId: "33333333-3333-4333-8333-333333333333", playerId: ANN_REC }, f.deps), true);
});

test("the mark's key takes only safe characters, and a store that fails asks again rather than never", async () => {
  assert.equal(askedKey(ANN), `runout.listing-asked.${ANN}`);
  assert.equal(askedKey("a/b:c d"), "runout.listing-asked.abcd");
  const broken = askedStoreOver({
    get: async () => {
      throw new Error("locked");
    },
    set: async () => {
      throw new Error("locked");
    },
  });
  assert.equal(await broken.has(ANN), false);
  await broken.mark(ANN);
});

test("the words: a real question, two plain answers, nothing ticked, and where to change it later", () => {
  assert.match(LISTING_ASK.title, /\?$/);
  assert.notEqual(LISTING_ASK.yes, LISTING_ASK.no);
  assert.match(LISTING_ASK.body, /name, rating and results/);
  assert.match(LISTING_ASK.change, /My rankings/);
  assert.match(listingLead("results"), /count toward your rating/);
  assert.match(listingLead("records"), /follow your account/);
  for (const words of Object.values(LISTING_ASK)) assert.doesNotMatch(words, /—/, "no em dashes");
});

// ---------------------------------------------------------------------------
// Through the real rankings route (PGlite as runout_server, a signed-in token)
// ---------------------------------------------------------------------------

const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-27T20:00:30Z");
const U_ADA = "00000000-0000-4000-8000-0000000004a1";
const U_CAL = "00000000-0000-4000-8000-0000000004a2";
const ADA_1 = "10000000-0000-4000-8000-0000000004a1";
const ADA_2 = "10000000-0000-4000-8000-0000000004a2";
const BEN = "10000000-0000-4000-8000-0000000004b1";
const CAL = "10000000-0000-4000-8000-0000000004c1";
const DEE = "10000000-0000-4000-8000-0000000004d1";
const HALL = "20000000-0000-4000-8000-0000000004d1";

const keys = await (async () => {
  const ours = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(ours.publicKey)), kid: "ours", alg: "ES256", use: "sig" };
  return { ours: ours.privateKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
})();
const token = (user: string) => {
  const iat = Math.floor(NOW / 1000);
  return new SignJWT({ role: "authenticated", aud: "authenticated", iss: ISSUER, sub: user, iat, exp: iat + 3600 }).setProtectedHeader({ alg: "ES256", kid: "ours", typ: "JWT" }).sign(keys.ours);
};
let n = 0;
const mid = () => `30000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const games = (a: string, b: string, count: number, from: number) =>
  Array.from({ length: count }, (_, i) => ({ id: mid(), playedAt: from + i * 60_000, venueId: HALL, gameType: "9-ball", a, b, winner: i % 2 === 0 ? a : b }));

async function route() {
  const pg: PGlite = await rankingsTestPg({
    players: [
      { id: ADA_1, name: "Ada One" },
      { id: ADA_2, name: "Ada Two" },
      { id: BEN, name: "Ben Ray", public: true },
      { id: CAL, name: "Cal Hidden" },
      { id: DEE, name: "Dee Unlinked" },
    ],
    venues: [{ id: HALL, name: "Test Hall", staff: [] }],
    matches: [...games(ADA_1, BEN, 6, NOW - 30 * DAY), ...games(ADA_2, BEN, 6, NOW - 2 * DAY), ...games(CAL, BEN, 6, NOW - 3 * DAY), ...games(DEE, BEN, 6, NOW - 4 * DAY)],
  });
  for (const [user, players] of [[U_ADA, [ADA_1, ADA_2]], [U_CAL, [CAL]]] as const) {
    await pg.query("insert into auth.users (id) values ($1::uuid) on conflict do nothing", [user]);
    await pg.query("insert into public.accounts (user_id, display_name) values ($1::uuid, 'Someone') on conflict do nothing", [user]);
    for (const [i, p] of players.entries()) {
      await pg.query("insert into public.account_players (user_id, player_id, linked_at) values ($1::uuid, $2::uuid, $3::timestamptz)", [user, p, new Date(NOW - (10 - i) * DAY)]);
    }
  }
  const deps: RankingsDeps = {
    store: pgliteRankingsStore(pg),
    limits: { secret: "test-only limits secret, 32 chars or more" },
    auth: { issuer: ISSUER, jwks: keys.jwks, secret: null },
    now: () => NOW,
    log: () => {},
    report: () => {},
  };
  const send = async (method: string, path: string, body: unknown, user: string | null) => {
    const headers: Record<string, string> = {};
    if (user) headers.authorization = `Bearer ${await token(user)}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await handleRankings(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
    return { status: res.status, body: (await res.json()) as { data?: Record<string, unknown>; error?: { message: string } } };
  };
  const kv = new Map<string, string>();
  const askedStore = askedStoreOver({ get: async (k) => kv.get(k) ?? null, set: async (k, v) => void kv.set(k, v) });
  const depsFor = (user: string): ListingDeps => ({
    async readProfile(id) {
      const r = await send("GET", `/api/v1/rankings/players/${id}`, undefined, user);
      return r.status === 200 && r.body.data ? { ok: true, public: r.body.data.public as boolean, mine: r.body.data.mine as boolean } : { ok: false };
    },
    async setPublic(isPublic) {
      const r = await send("PATCH", "/api/v1/rankings/me", { public: isPublic }, user);
      return r.status === 200 ? { ok: true } : { ok: false, message: r.body.error?.message ?? "refused" };
    },
    asked: askedStore,
  });
  const board = async () =>
    ((await send("GET", "/api/v1/rankings/leaderboard?includeProvisional=true", undefined, null)).body.data!.rows as { playerId: string }[]).map((r) => r.playerId).sort();
  const privacyRows = async () => (await pg.query<{ player_id: string; public: boolean }>("select player_id::text, public from public.rating_privacy order by player_id")).rows;
  return { pg, depsFor, board, privacyRows, kv };
}

test("real route: before any answer only Ben is listed; Ada's yes lists both her records and nobody else", async () => {
  const r = await route();
  assert.deepEqual(await r.board(), [BEN], "nothing turns on by default");
  const ada = r.depsFor(U_ADA);
  assert.equal(await shouldAskListing({ userId: U_ADA, playerId: ADA_1 }, ada), true);
  assert.deepEqual(await r.board(), [BEN], "asking changed nothing");
  const said = await answerListing(U_ADA, true, ada);
  assert.equal(said.ok, true);
  assert.deepEqual(await r.board(), [ADA_1, ADA_2, BEN].sort(), "Cal (hidden, another account) and Dee (no account) stay off");
  assert.equal(await shouldAskListing({ userId: U_ADA, playerId: ADA_1 }, ada), false, "listed now, and answered");
  await r.pg.close();
});

test("real route: a No is recorded the same way as the switch and lists nobody; another account asking about Ada's record is never asked", async () => {
  const r = await route();
  const cal = r.depsFor(U_CAL);
  assert.equal(await shouldAskListing({ userId: U_CAL, playerId: ADA_1 }, cal), false, "not Cal's record: no ask, so Cal can't change Ada");
  assert.equal((await answerListing(U_CAL, false, cal)).ok, true);
  assert.deepEqual(await r.privacyRows(), [
    { player_id: BEN, public: true },
    { player_id: CAL, public: false },
  ], "Cal's No is kept for Cal's own record only");
  assert.deepEqual(await r.board(), [BEN]);
  await r.pg.close();
});
