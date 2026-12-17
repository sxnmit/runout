// The browser's rankings calls: what each sends, and how answers and failures read.

import test from "node:test";
import assert from "node:assert/strict";
import { appealOnServer, leaderboardFromServer, setPublicOnServer } from "../src/rankings-client.ts";

type Seen = { url: string; method: string; headers: Record<string, string>; body: string | null };

function fake(status: number, json: unknown) {
  const seen: Seen[] = [];
  const f = (async (url: string, init: RequestInit) => {
    seen.push({ url, method: init.method ?? "GET", headers: init.headers as Record<string, string>, body: (init.body as string) ?? null });
    return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { seen, f };
}

test("the leaderboard sends only the filters given, with no sign-in", async () => {
  const { seen, f } = fake(200, { data: { rows: [], scope: { venueId: null, gameType: "8-ball" }, venueName: null } });
  const r = await leaderboardFromServer({ gameType: "8-ball", includeProvisional: true }, { fetch: f });
  assert.equal(r.ok, true);
  assert.equal(seen[0].url, "/api/v1/rankings/leaderboard?gameType=8-ball&includeProvisional=true");
  assert.equal(seen[0].headers.authorization, undefined);
});

test("a signed-in change sends the token and the JSON body", async () => {
  const { seen, f } = fake(200, { data: { playerId: "p", public: false } });
  await setPublicOnServer(false, { fetch: f, token: "tok" });
  assert.equal(seen[0].method, "PATCH");
  assert.equal(seen[0].headers.authorization, "Bearer tok");
  assert.equal(seen[0].body, JSON.stringify({ public: false }));
});

test("a refusal carries the server's code, message and fields; a network failure reads as offline", async () => {
  const { f } = fake(422, { error: { code: "refused", message: "You already appealed this match.", fields: [{ path: "reason" }] } });
  const r = await appealOnServer("m", "x", { fetch: f, token: "t" });
  assert.deepEqual(r, { ok: false, status: 422, code: "refused", message: "You already appealed this match.", fields: ["reason"] });
  const down = (async () => {
    throw new TypeError("network");
  }) as unknown as typeof fetch;
  const off = await leaderboardFromServer({}, { fetch: down });
  assert.equal(off.ok, false);
  assert.equal(!off.ok && off.code, "offline");
});
