// The rankings screens' server calls (components/rankings/calls.ts) through the real
// lib/api.ts wrapper, with a fetch stand-in.
import assert from "node:assert/strict";
import test from "node:test";
import { APPEAL_REFUSALS } from "@runout/domain/rating";
import { createApi } from "../lib/api.ts";
import { findMyPlayer, loadLeaderboard, loadProfile, sendAppeal, setPublic } from "../components/rankings/calls.ts";

const BASE = "https://runout-dev.vercel.app";
type Seen = { url: string; method: string; headers: Record<string, string>; body: unknown };

function server(answer: (s: Seen) => Response, token: string | null = "tok-123") {
  const seen: Seen[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const s = { url: String(url), method: String(init.method), headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined };
    seen.push(s);
    return answer(s);
  }) as unknown as typeof globalThis.fetch;
  return { api: createApi({ baseUrl: BASE, fetch, getToken: async () => token }), seen };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const PLAYER = "6f1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e5f";

test("the leaderboard is a public read: no sign-in is sent even when signed in", async () => {
  const { api, seen } = server(() => json(200, { data: { rows: [], scope: { venueId: null, gameType: "8-ball" }, venueName: null } }));
  const r = await loadLeaderboard(api, { gameType: "8-ball", venueId: null, provisional: true });
  assert.equal(r.ok, true);
  assert.equal(seen[0].method, "GET");
  assert.equal(seen[0].url, `${BASE}/api/v1/rankings/leaderboard?gameType=8-ball&includeProvisional=true&limit=100`);
  assert.equal(seen[0].headers.authorization, undefined);
});

test("a player page sends the sign-in when there is one, so a hidden player sees themself", async () => {
  const { api, seen } = server(() => json(404, { error: { code: "not-found", message: "There is no such player." } }));
  const r = await loadProfile(api, PLAYER);
  assert.equal(seen[0].url, `${BASE}/api/v1/rankings/players/${PLAYER}`);
  assert.equal(seen[0].headers.authorization, "Bearer tok-123");
  assert.equal(r.ok === false && r.code, "not-found");
});

test("a player id is encoded, so it can't leave the rankings route", async () => {
  const { api, seen } = server(() => json(404, { error: { code: "not-found", message: "x" } }));
  await loadProfile(api, "a/b?c");
  assert.equal(seen[0].url, `${BASE}/api/v1/rankings/players/a%2Fb%3Fc`);
});

test("showing or hiding sends exactly { public } and needs a sign-in", async () => {
  const { api, seen } = server(() => json(200, { data: { playerId: PLAYER, public: true } }));
  const r = await setPublic(api, true);
  assert.deepEqual(r, { ok: true, data: { playerId: PLAYER, public: true }, status: 200 });
  assert.equal(seen[0].method, "PATCH");
  assert.equal(seen[0].url, `${BASE}/api/v1/rankings/me`);
  assert.deepEqual(seen[0].body, { public: true });

  const out = server(() => json(200, {}), null);
  const refused = await setPublic(out.api, false);
  assert.equal(refused.ok === false && refused.code, "not-signed-in");
  assert.equal(out.seen.length, 0);
});

test("an appeal with too short a reason is never sent", async () => {
  const { api, seen } = server(() => json(200, {}));
  const r = await sendAppeal(api, "m1", "no");
  assert.equal(r.ok, false);
  assert.equal(r.ok === false && r.message, APPEAL_REFUSALS.noReason);
  assert.equal(seen.length, 0);
});

test("an appeal posts the reason, and a refusal shows the server's words", async () => {
  const appeal = { id: "a1", matchId: "m1", status: "open", reason: "I won 7 to 5", openedAt: 1, player: { id: PLAYER, name: "Sam" } };
  const { api, seen } = server(() => json(200, { data: { appeal } }));
  const r = await sendAppeal(api, "m1", "I won 7 to 5");
  assert.equal(r.ok, true);
  assert.equal(seen[0].method, "POST");
  assert.equal(seen[0].url, `${BASE}/api/v1/rankings/matches/m1/appeals`);
  assert.deepEqual(seen[0].body, { reason: "I won 7 to 5" });

  const twice = server(() => json(409, { error: { code: "refused", message: APPEAL_REFUSALS.alreadyAppealed } }));
  const again = await sendAppeal(twice.api, "m1", "I won 7 to 5");
  assert.equal(again.ok === false && again.message, APPEAL_REFUSALS.alreadyAppealed);

  const late = server(() => json(409, { error: { code: "refused", message: APPEAL_REFUSALS.windowClosed } }));
  const closed = await sendAppeal(late.api, "m1", "I won 7 to 5");
  assert.equal(closed.ok === false && closed.message, APPEAL_REFUSALS.windowClosed);
});

const account = (players: { playerId: string; name: string; linkedAt: string }[]) => ({
  data: { account: { userId: "u1", displayName: "Sam", createdAt: "", updatedAt: "", roles: [], players, consents: [], needsConsent: false, versions: { terms: "v1", privacy: "v1", marketing: "v1" } } },
});

test("My rankings: the linked player, none linked, no account, signed out, or an error", async () => {
  const linked = server(() => json(200, account([{ playerId: PLAYER, name: "Sam", linkedAt: "2026-12-01T00:00:00Z" }])));
  assert.deepEqual(await findMyPlayer(linked.api), { kind: "player", playerId: PLAYER });
  assert.equal(linked.seen[0].url, `${BASE}/api/v1/account`);
  assert.equal(linked.seen[0].headers.authorization, "Bearer tok-123");

  assert.deepEqual(await findMyPlayer(server(() => json(200, account([]))).api), { kind: "none" });
  assert.deepEqual(await findMyPlayer(server(() => json(200, { data: { account: null } })).api), { kind: "no-account" });

  const out = server(() => json(200, {}), null);
  assert.deepEqual(await findMyPlayer(out.api), { kind: "signed-out" });
  assert.equal(out.seen.length, 0);

  const expired = server(() => json(401, { error: { code: "not-signed-in", message: "Sign in first." } }));
  assert.deepEqual(await findMyPlayer(expired.api), { kind: "signed-out" });

  const down = server(() => {
    throw new TypeError("network");
  });
  const r = await findMyPlayer(down.api);
  assert.equal(r.kind, "error");
});
