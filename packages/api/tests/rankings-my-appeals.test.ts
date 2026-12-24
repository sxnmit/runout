// GET /api/v1/rankings/me/appeals: a signed-in player's own appeals, open,
// upheld or rejected, newest first, with the director's note once decided.
// Read-only, behind the same sign-in as every other rankings change. An
// opponent who stays off public rankings shows as Hidden player, as on the
// profile, and the deciding account is never named. On PGlite as runout_server.

import test from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { HIDDEN_NAME } from "@runout/domain/rating";
import { pgliteRankingsStore } from "@runout/db/local";
import { handleRankings, type RankingsDeps } from "../src/server/index.ts";
import { rankingsTestPg, type RankingsSeed } from "../src/testing.ts";

const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-14T20:00:30Z");

const U_ADA = "00000000-0000-4000-8000-0000000002a1";
const U_BEN = "00000000-0000-4000-8000-0000000002b1";
const U_CY = "00000000-0000-4000-8000-0000000002c1";
const U_OWN = "00000000-0000-4000-8000-0000000002d1";
const U_NOBODY = "00000000-0000-4000-8000-0000000002ff";
const ADA = "10000000-0000-4000-8000-0000000002a1";
const BEN = "10000000-0000-4000-8000-0000000002b1";
const CY = "10000000-0000-4000-8000-0000000002c1";
const HALL = "20000000-0000-4000-8000-0000000002d1";

const keys = await (async () => {
  const ours = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(ours.publicKey)), kid: "ours", alg: "ES256", use: "sig" };
  return { ours: ours.privateKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
})();

async function token(user: string, at: number): Promise<string> {
  const iat = Math.floor(at / 1000);
  return new SignJWT({ role: "authenticated", aud: "authenticated", iss: ISSUER, sub: user, iat, exp: iat + 3600 })
    .setProtectedHeader({ alg: "ES256", kid: "ours", typ: "JWT" })
    .sign(keys.ours);
}

const M = (k: number) => `30000000-0000-4000-8000-0000000002${String(k).padStart(2, "0")}`;
const at = (k: number) => NOW - 5 * DAY + k * 60_000;

/** Ada is on public rankings, Cy isn't. Ben played both of them at one hall. */
function seed(): RankingsSeed {
  return {
    players: [
      { id: ADA, name: "Ada Lee", accountId: U_ADA, public: true },
      { id: BEN, name: "Ben Ray", accountId: U_BEN, public: true },
      { id: CY, name: "Cy Sun", accountId: U_CY },
    ],
    venues: [{ id: HALL, name: "Test Hall", staff: [{ userId: U_OWN, role: "owner" }] }],
    matches: [
      { id: M(1), playedAt: at(1), venueId: HALL, gameType: "9-ball", a: ADA, b: BEN, winner: ADA },
      { id: M(2), playedAt: at(2), venueId: HALL, gameType: "9-ball", a: BEN, b: CY, winner: CY },
      { id: M(3), playedAt: at(3), venueId: HALL, gameType: "8-ball", a: ADA, b: BEN, winner: ADA },
      { id: M(4), playedAt: at(4), venueId: HALL, gameType: "9-ball", a: ADA, b: CY, winner: CY },
    ],
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sent = { status: number; body: { data?: any; error?: { code: string } } };

async function setup() {
  let clock = NOW;
  const pg = await rankingsTestPg(seed());
  const deps: RankingsDeps = {
    store: pgliteRankingsStore(pg),
    limits: { secret: "test-only limits secret, 32 chars or more" },
    auth: { issuer: ISSUER, jwks: keys.jwks, secret: null },
    // A second passes between calls, so appeals have an order.
    now: () => (clock += 1000),
    log: () => {},
    report: () => {},
  };
  const send = async (method: string, path: string, body?: unknown, user?: string): Promise<Sent> => {
    const headers: Record<string, string> = {};
    if (user) headers.authorization = `Bearer ${await token(user, clock)}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await handleRankings(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
    return { status: res.status, body: await res.json() };
  };
  const appeal = async (matchId: string, user: string, reason: string) => {
    const r = await send("POST", `/api/v1/rankings/matches/${matchId}/appeals`, { reason }, user);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.data.appeal.id as string;
  };
  const decide = async (id: string, body: Record<string, unknown>) => {
    const r = await send("POST", `/api/v1/rankings/appeals/${id}/decision`, body, U_OWN);
    assert.equal(r.status, 200, JSON.stringify(r.body));
  };
  const mine = (user?: string) => send("GET", "/api/v1/rankings/me/appeals", undefined, user);
  return { send, appeal, decide, mine };
}

test("a player sees each of their appeals as open, upheld or rejected, newest first, with the director's note", async () => {
  const env = await setup();
  const rejected = await env.appeal(M(1), U_BEN, "I won the last rack");
  const upheld = await env.appeal(M(2), U_BEN, "Cy conceded the match");
  const open = await env.appeal(M(3), U_BEN, "Wrong game type and winner");
  await env.decide(rejected, { decision: "rejected", note: "The sheet says Ada won" });
  await env.decide(upheld, { decision: "upheld", winner: BEN, note: "Cy confirmed it at the desk" });

  const res = await env.mine(U_BEN);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const list = res.body.data.appeals as {
    id: string;
    matchId: string;
    status: string;
    reason: string;
    note?: string;
    decidedAt?: number;
    openedAt: number;
    player: { id: string; name: string };
    match?: { id: string; a: { id: string; name: string }; b: { id: string; name: string }; winner: string; corrected: boolean; voided: boolean };
  }[];
  assert.deepEqual(
    list.map((a) => [a.id, a.status]),
    [
      [open, "open"],
      [upheld, "upheld"],
      [rejected, "rejected"],
    ],
  );
  const [o, u, r] = list;
  assert.equal(o.note, undefined);
  assert.equal(o.decidedAt, undefined);
  assert.equal(o.reason, "Wrong game type and winner");
  assert.equal(u.note, "Cy confirmed it at the desk");
  assert.equal(r.note, "The sheet says Ada won");
  assert.ok(typeof u.decidedAt === "number" && u.decidedAt >= u.openedAt);
  assert.deepEqual(o.player, { id: BEN, name: "Ben Ray" });
  // The upheld appeal's match now shows Ben as the winner and marked corrected.
  assert.equal(u.match?.winner, BEN);
  assert.equal(u.match?.corrected, true);
  assert.equal(r.match?.corrected, false);
  // Never the deciding account.
  assert.ok(!JSON.stringify(res.body).includes(U_OWN), "the director's account id is never sent");
  assert.ok(!JSON.stringify(res.body).includes("decidedBy"));
});

test("an opponent off public rankings is Hidden player in the player's appeals; a public one is named", async () => {
  const env = await setup();
  await env.appeal(M(1), U_BEN, "I won the last rack");
  await env.appeal(M(2), U_BEN, "Cy conceded the match");
  const list = (await env.mine(U_BEN)).body.data.appeals as { matchId: string; match: { a: { id: string; name: string }; b: { id: string; name: string } } }[];
  const vsCy = list.find((a) => a.matchId === M(2))!;
  const vsAda = list.find((a) => a.matchId === M(1))!;
  assert.deepEqual(vsCy.match.a, { id: BEN, name: "Ben Ray" });
  assert.equal(vsCy.match.b.name, HIDDEN_NAME);
  assert.equal(vsAda.match.a.name, "Ada Lee");
  // Cy, hidden, still sees their own name on their own appeal.
  await env.appeal(M(4), U_CY, "I won this 5 to 3");
  const cy = (await env.mine(U_CY)).body.data.appeals as { match: { a: { name: string }; b: { name: string } }; player: { name: string } }[];
  assert.equal(cy.length, 1);
  assert.equal(cy[0].match.b.name, "Cy Sun");
  assert.equal(cy[0].player.name, "Cy Sun");
});

test("only your own appeals: others' never show, and an account with no player gets an empty list", async () => {
  const env = await setup();
  const bens = await env.appeal(M(1), U_BEN, "I won the last rack");
  const adas = await env.appeal(M(3), U_ADA, "Ben won this one, not me");
  assert.deepEqual(
    ((await env.mine(U_BEN)).body.data.appeals as { id: string }[]).map((a) => a.id),
    [bens],
  );
  assert.deepEqual(
    ((await env.mine(U_ADA)).body.data.appeals as { id: string }[]).map((a) => a.id),
    [adas],
  );
  const none = await env.mine(U_NOBODY);
  assert.equal(none.status, 200);
  assert.deepEqual(none.body.data.appeals, []);
  // The venue's owner has no player record: their own list is empty, not the venue's.
  assert.deepEqual((await env.mine(U_OWN)).body.data.appeals, []);
});

test("signed out is 401, and the address only reads (other methods are 404)", async () => {
  const env = await setup();
  const out = await env.mine();
  assert.equal(out.status, 401);
  assert.equal(out.body.error?.code, "not-signed-in");
  assert.equal((await env.send("POST", "/api/v1/rankings/me/appeals", { reason: "trying to write" }, U_BEN)).status, 404);
  assert.equal((await env.send("PATCH", "/api/v1/rankings/me/appeals", { public: true }, U_BEN)).status, 404);
});
