// Sending a finished event's results to the rankings (POST
// /api/v1/rankings/events/:eventId/results), end to end on PGlite: the event
// is saved through the real save route (so the save trigger writes its
// players' registrations), played to the end with the real engine, then sent
// by a venue's staff member holding the director key. Builder-written (Team C).

import test from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { addPlayer, createTournament, reportWinner, start, type Tournament } from "@runout/domain/engine";
import { pgliteRankingsStore, pgliteStore } from "@runout/db/local";
import { handle, handleRankings, type RankingsDeps } from "../src/server/index.ts";
import { rankingsTestPg } from "../src/testing.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const KEY = "r".repeat(24);
const STAFF = "00000000-0000-4000-8000-0000000000d3";
const OUTSIDER = "00000000-0000-4000-8000-0000000000ff";
const SHY = "20000000-0000-4000-8000-000000000001";
const OTHER = "20000000-0000-4000-8000-000000000002";
const NOW = Date.parse("2026-12-17T03:00:00Z");

let n = 7;
const rng = () => ((n = (n * 1664525 + 1013904223) % 4294967296) / 4294967296);

const keys = await (async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "k", alg: "ES256", use: "sig" };
  return { priv: pair.privateKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
})();
const token = (sub: string) => {
  const iat = Math.floor(NOW / 1000);
  return new SignJWT({ role: "authenticated", aud: "authenticated", iss: ISSUER, sub, iat, exp: iat + 3600 })
    .setProtectedHeader({ alg: "ES256", kid: "k", typ: "JWT" })
    .sign(keys.priv);
};

/** A four-player lives event, played until one player is left. */
function playedEvent(): Tournament {
  let t = createTournament({ name: "Thursday 9-Ball Lives", entryFee: 20, houseFee: 0 }, rng);
  for (const name of ["Ann", "Bob", "Cal", "Dee"]) t = addPlayer(t, { name, rating: null, paid: true }, rng);
  t = start(t, rng);
  for (let guard = 0; t.status !== "done" && guard < 200; guard++) {
    const open = t.matches.find((m) => m.winner === null);
    if (!open) break;
    t = reportWinner(t, open.id, open.a, rng);
  }
  return t;
}

async function setup() {
  const pg = await rankingsTestPg({
    players: [],
    venues: [
      { id: SHY, name: "Shy Lounge", staff: [{ userId: STAFF, role: "staff" }] },
      { id: OTHER, name: "Other Hall", staff: [] },
    ],
    matches: [],
  });
  const save = async (t: Tournament, baseRev: number) => {
    const res = await handle(
      new Request(`http://localhost/api/v1/events/${t.id}`, {
        method: "PUT",
        headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" },
        body: JSON.stringify({ event: t, baseRev }),
      }),
      { store: pgliteStore(pg), limits: { secret: LIMITS_SECRET }, now: () => NOW },
    );
    assert.equal(res.status, 200, await res.clone().text());
  };
  const deps: RankingsDeps = {
    store: pgliteRankingsStore(pg),
    limits: { secret: LIMITS_SECRET },
    auth: { issuer: ISSUER, jwks: keys.jwks, secret: null },
    now: () => NOW,
  };
  const send = async (method: string, path: string, body?: unknown, user?: string) => {
    const headers: Record<string, string> = {};
    if (user) headers.authorization = `Bearer ${await token(user)}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await handleRankings(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json()) as any };
  };
  return { pg, save, send };
}

test("a finished event's results become rated matches at the venue, and sending again adds nothing", async () => {
  const env = await setup();
  const t = playedEvent();
  assert.equal(t.status, "done");
  await env.save(t, 0);
  const path = `/api/v1/rankings/events/${t.id}/results`;
  const body = { directorKey: KEY, venueId: SHY, gameType: "9-ball" };
  const first = await env.send("POST", path, body, STAFF);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const played = t.matches.filter((m) => m.winner !== null).length;
  assert.equal(first.body.data.recorded, played);
  assert.equal(first.body.data.skipped, 0);
  const again = await env.send("POST", path, body, STAFF);
  assert.equal(again.body.data.recorded, played);
  const { rows } = await env.pg.query<{ n: number }>("select count(*)::int as n from public.rated_matches where event_id = $1", [t.id]);
  assert.equal(rows[0].n, played);

  const url = `/api/v1/rankings/leaderboard?venueId=${SHY}&includeProvisional=true`;
  // Rankings are opt-in: sent results list nobody until each player chooses to be listed.
  assert.deepEqual((await env.send("GET", url)).body.data.rows, []);
  await env.pg.query("insert into public.rating_privacy (player_id, public) select id, true from public.players");
  const board = await env.send("GET", url);
  assert.equal(board.status, 200);
  assert.equal(board.body.data.venueName, "Shy Lounge");
  assert.deepEqual(board.body.data.rows.map((r: { name: string }) => r.name).sort(), ["Ann", "Bob", "Cal", "Dee"]);
  for (const r of board.body.data.rows) assert.equal(r.provisional, true);
});

test("results: 401 signed out, 403 for someone not on the venue's staff or with the wrong key, 422 before the event is finished", async () => {
  const env = await setup();
  let t = createTournament({ name: "Friday 8-Ball", entryFee: 10, houseFee: 0 }, rng);
  for (const name of ["Ann", "Bob"]) t = addPlayer(t, { name, rating: null, paid: true }, rng);
  await env.save(t, 0);
  const path = `/api/v1/rankings/events/${t.id}/results`;
  const body = { directorKey: KEY, venueId: SHY, gameType: "8-ball" };
  assert.equal((await env.send("POST", path, body)).status, 401);
  assert.equal((await env.send("POST", path, body, OUTSIDER)).status, 403);
  assert.equal((await env.send("POST", path, { ...body, venueId: OTHER }, STAFF)).status, 403);
  assert.equal((await env.send("POST", path, { ...body, directorKey: "x".repeat(24) }, STAFF)).status, 403);
  const early = await env.send("POST", path, body, STAFF);
  assert.equal(early.status, 422);
  assert.match(early.body.error.message, /Finish the event/);
  assert.equal((await env.send("POST", path, { ...body, gameType: "darts" }, STAFF)).status, 400);
  assert.equal((await env.send("POST", "/api/v1/rankings/events/NOPE!/results", body, STAFF)).status, 404);
});

test("the app's public roles can't read or write any rankings table", async () => {
  const env = await setup();
  for (const role of ["anon", "authenticated"]) {
    for (const table of ["rated_matches", "rating_corrections", "rating_appeals", "rating_privacy"]) {
      await assert.rejects(
        env.pg.transaction(async (tx) => {
          await tx.query(`set local role ${role}`);
          await tx.query(`select * from public.${table}`);
        }),
        /permission denied/,
        `${role} ${table}`,
      );
    }
    await assert.rejects(
      env.pg.transaction(async (tx) => {
        await tx.query(`set local role ${role}`);
        await tx.query(`select public.server_rankings_venue($1::uuid)`, [SHY]);
      }),
      /permission denied/,
    );
  }
});
