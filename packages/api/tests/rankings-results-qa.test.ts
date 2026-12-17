// Tester's edge tests for sending an event's results to the rankings (Team C
// QA, findings F2 to F4 in /tmp/team/rankings-test-findings.md). End to end on
// PGlite: the event is saved through the real save route, played with the real
// engine, sent by a venue's staff with the director key. Loaded at run time,
// so these SKIP until handleRankings, rankingsTestPg and pgliteRankingsStore exist.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { addPlayer, createTournament, reportWinner, start, type Tournament } from "@runout/domain/engine";
import { pgliteStore } from "@runout/db/local";
import { handle } from "../src/server/index.ts";

type Seed = { players: unknown[]; venues: { id: string; name: string; staff: { userId: string; role: string }[] }[]; matches: unknown[] };
type Deps = { store: unknown; limits: { secret: string }; auth: unknown; now: () => number };
const server = (await import("../src/server/index.ts" as string)) as { handleRankings?: (r: Request, d: Deps) => Promise<Response> };
const testing = (await import("../src/testing.ts" as string)) as { rankingsTestPg?: (s: Seed) => Promise<PGlite> };
const local = (await import("@runout/db/local" as string)) as { pgliteRankingsStore?: (pg: PGlite) => unknown };
const ready = [server.handleRankings, testing.rankingsTestPg, local.pgliteRankingsStore].every((f) => typeof f === "function");
const rt = (name: string, fn: () => Promise<void>) =>
  test(name, { skip: ready ? false : "TODO(rankings): results route not built yet (contract: docs/specs/rankings-contract.md)" }, fn);

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const KEY = "q".repeat(24);
const SHY_STAFF = "00000000-0000-4000-8000-0000000000d3";
const SHY_MANAGER = "00000000-0000-4000-8000-0000000000d2";
const OTHER_STAFF = "00000000-0000-4000-8000-0000000000e3";
const SHY = "20000000-0000-4000-8000-000000000001";
const OTHER = "20000000-0000-4000-8000-000000000002";
const DAY = 86_400_000;
const NOW = Date.parse("2026-12-17T03:00:00Z");
const ACCOUNTS = ["00000000-0000-4000-8000-0000000000a1", "00000000-0000-4000-8000-0000000000a2", "00000000-0000-4000-8000-0000000000a3", "00000000-0000-4000-8000-0000000000a4"];

let n = 11;
const rng = () => (n = (n * 1664525 + 1013904223) % 4294967296) / 4294967296;

const keys = await (async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "k", alg: "ES256", use: "sig" };
  return { priv: pair.privateKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
})();
const token = (sub: string, at: number) => {
  const iat = Math.floor(at / 1000);
  return new SignJWT({ role: "authenticated", aud: "authenticated", iss: ISSUER, sub, iat, exp: iat + 3600 })
    .setProtectedHeader({ alg: "ES256", kid: "k", typ: "JWT" })
    .sign(keys.priv);
};

function playedEvent(): Tournament {
  let t = createTournament({ name: "QA 9-Ball Lives", entryFee: 20, houseFee: 0 }, rng);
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
  const pg = await testing.rankingsTestPg!({
    players: [],
    venues: [
      { id: SHY, name: "Shy Lounge", staff: [{ userId: SHY_STAFF, role: "staff" }, { userId: SHY_MANAGER, role: "manager" }] },
      { id: OTHER, name: "Other Hall", staff: [{ userId: OTHER_STAFF, role: "staff" }] },
    ],
    matches: [],
  });
  for (const id of ACCOUNTS) await pg.query("insert into auth.users (id) values ($1::uuid) on conflict do nothing", [id]);
  let rev = 0;
  let clock = NOW;
  const save = async (t: Tournament) => {
    const res = await handle(
      new Request(`http://localhost/api/v1/events/${t.id}`, {
        method: "PUT",
        headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" },
        body: JSON.stringify({ event: t, baseRev: rev }),
      }),
      { store: pgliteStore(pg), limits: { secret: LIMITS_SECRET }, now: () => clock },
    );
    assert.equal(res.status, 200, await res.clone().text());
    rev += 1;
  };
  const deps: Deps = { store: local.pgliteRankingsStore!(pg), limits: { secret: LIMITS_SECRET }, auth: { issuer: ISSUER, jwks: keys.jwks, secret: null }, now: () => clock };
  const send = async (method: string, path: string, body?: unknown, user?: string) => {
    const headers: Record<string, string> = {};
    if (user) headers.authorization = `Bearer ${await token(user, clock)}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await server.handleRankings!(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
    return { status: res.status, body: (await res.json()) as { data?: Record<string, unknown>; error?: { code: string } } };
  };
  /** Links each of the event's players to an account through account_players, so they can appeal. */
  const linkAccounts = async () => {
    const { rows } = await pg.query<{ id: string }>("select id::text as id from public.players order by name");
    for (const [i, p] of rows.entries()) {
      await pg.query("insert into public.accounts (user_id, display_name) values ($1::uuid, 'Player') on conflict do nothing", [ACCOUNTS[i]]);
      await pg.query("insert into public.account_players (user_id, player_id) values ($1::uuid, $2::uuid)", [ACCOUNTS[i], p.id]);
    }
    return new Map(rows.map((p, i) => [p.id, ACCOUNTS[i]]));
  };
  const rated = async () =>
    (
      await pg.query<{ id: string; event_match_id: string; venue_id: string; a: string; b: string; winner: string; at: number | string }>(
        "select id::text as id, event_match_id, venue_id::text as venue_id, player_a::text as a, player_b::text as b, winner::text as winner, extract(epoch from played_at) * 1000 as at from public.rated_matches order by played_at, id",
      )
    ).rows;
  return { pg, save, send, linkAccounts, rated, setClock: (t: number) => (clock = t) };
}

const resultsBody = (venueId = SHY) => ({ directorKey: KEY, venueId, gameType: "9-ball" });

rt("F2: a resend never deletes a corrected match or its correction", async () => {
  const env = await setup();
  const t = playedEvent();
  await env.save(t);
  assert.equal((await env.send("POST", `/api/v1/rankings/events/${t.id}/results`, resultsBody(), SHY_STAFF)).status, 200);
  const [first] = await env.rated();
  const fixed = await env.send("POST", `/api/v1/rankings/matches/${first.id}/corrections`, { kind: "change-winner", winner: first.winner === first.a ? first.b : first.a, reason: "Scored the wrong way round" }, SHY_MANAGER);
  assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
  // The director's copy changes (a match dropped from the list) and is sent again.
  const changed: Tournament = { ...t, matches: t.matches.filter((m) => m.id !== first.event_match_id) };
  await env.save(changed);
  await env.send("POST", `/api/v1/rankings/events/${t.id}/results`, resultsBody(), SHY_STAFF);
  const still = (await env.rated()).find((r) => r.id === first.id);
  assert.ok(still, "the corrected match is still there");
  const { rows } = await env.pg.query<{ n: number }>("select count(*)::int as n from public.rating_corrections where match_id = $1::uuid", [first.id]);
  assert.equal(rows[0].n, 1, "its correction is still on record");
});

rt("F2: a resend never deletes a match with an appeal", async () => {
  const env = await setup();
  const t = playedEvent();
  await env.save(t);
  await env.send("POST", `/api/v1/rankings/events/${t.id}/results`, resultsBody(), SHY_STAFF);
  const accounts = await env.linkAccounts();
  const [first] = await env.rated();
  const loser = first.winner === first.a ? first.b : first.a;
  const appealed = await env.send("POST", `/api/v1/rankings/matches/${first.id}/appeals`, { reason: "I won that one" }, accounts.get(loser));
  assert.equal(appealed.status, 200, JSON.stringify(appealed.body));
  await env.save({ ...t, matches: t.matches.filter((m) => m.id !== first.event_match_id) });
  await env.send("POST", `/api/v1/rankings/events/${t.id}/results`, resultsBody(), SHY_STAFF);
  const { rows } = await env.pg.query<{ n: number }>("select count(*)::int as n from public.rating_appeals where match_id = $1::uuid", [first.id]);
  assert.equal(rows[0].n, 1, "the appeal is still on record");
});

rt("F3: once sent to a venue, another venue's staff can't move the event's matches by sending again", async () => {
  const env = await setup();
  const t = playedEvent();
  await env.save(t);
  assert.equal((await env.send("POST", `/api/v1/rankings/events/${t.id}/results`, resultsBody(SHY), SHY_STAFF)).status, 200);
  const moved = await env.send("POST", `/api/v1/rankings/events/${t.id}/results`, resultsBody(OTHER), OTHER_STAFF);
  assert.ok([403, 422].includes(moved.status), `expected a refusal, got ${moved.status}`);
  for (const r of await env.rated()) assert.equal(r.venue_id, SHY);
});

rt("F4: a match is never dated in the future: draw times after the send are clamped to the server's time", async () => {
  const env = await setup();
  const t = playedEvent();
  const future: Tournament = { ...t, draws: t.draws.map((d) => ({ ...d, at: NOW + 30 * DAY })) };
  await env.save(future);
  assert.equal((await env.send("POST", `/api/v1/rankings/events/${t.id}/results`, resultsBody(), SHY_STAFF)).status, 200);
  for (const r of await env.rated()) assert.ok(Number(r.at) <= NOW + 1000, `played_at ${new Date(Number(r.at)).toISOString()} is after the send`);
});

rt("F4: a director copy dated long ago doesn't close the appeal window on a match sent today", async () => {
  const env = await setup();
  const t = playedEvent();
  const old: Tournament = { ...t, draws: t.draws.map((d) => ({ ...d, at: 0 })) };
  await env.save(old);
  assert.equal((await env.send("POST", `/api/v1/rankings/events/${t.id}/results`, resultsBody(), SHY_STAFF)).status, 200);
  const accounts = await env.linkAccounts();
  const [first] = await env.rated();
  const loser = first.winner === first.a ? first.b : first.a;
  const res = await env.send("POST", `/api/v1/rankings/matches/${first.id}/appeals`, { reason: "I won that one" }, accounts.get(loser));
  assert.equal(res.status, 200, `appeal on a match recorded today: ${JSON.stringify(res.body)}`);
});

rt("F8: a player's history says until when each match can be appealed, counted from when it was recorded", async () => {
  const env = await setup();
  const t = playedEvent();
  await env.save({ ...t, draws: t.draws.map((d) => ({ ...d, at: 0 })) });
  assert.equal((await env.send("POST", `/api/v1/rankings/events/${t.id}/results`, resultsBody(), SHY_STAFF)).status, 200);
  const accounts = await env.linkAccounts();
  const [first] = await env.rated();
  const loser = first.winner === first.a ? first.b : first.a;
  const mine = await env.send("GET", `/api/v1/rankings/players/${loser}`, undefined, accounts.get(loser));
  assert.equal(mine.status, 200);
  const point = (mine.body.data!.history as { matchId: string; appealUntil?: unknown }[]).find((h) => h.matchId === first.id);
  assert.ok(point, "the match is in the history");
  assert.equal(typeof point.appealUntil, "number", "history carries appealUntil");
  assert.ok((point.appealUntil as number) > NOW, "a match recorded today is still open for appeal, whatever its claimed date");
});
