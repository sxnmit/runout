// The phone's public rankings ask (audit Dec 27, item 3): what its calls send, through the real
// api client over a fake server. Reading whether to ask sends only the profile read; a yes or a no
// is one PATCH /rankings/me with the signed-in token, as My rankings' switch sends it; a refused
// answer keeps nothing; the mark is a key the phone's secure store takes. The rule itself is
// @runout/api/listing-ask (tested in packages/api, with the real rankings route).
import assert from "node:assert/strict";
import test from "node:test";
import { answerListing, askedKey, shouldAskListing } from "@runout/api/listing-ask";
import { createApi } from "../lib/api.ts";
import type { KeyStore } from "../lib/session-store.ts";
import { phoneListingDeps } from "../components/rankings/listing-deps.ts";

const BASE = "https://runout-dev.example";
const ANN = "11111111-1111-4111-8111-111111111111";
const REC = "22222222-2222-4222-8222-222222222222";

function phone(opts: { public?: boolean; mine?: boolean; patch?: number; token?: string | null } = {}) {
  const seen: { method: string; url: string; auth: string | null; body: string | null }[] = [];
  const api = createApi({
    baseUrl: BASE,
    getToken: async () => (opts.token === undefined ? "ann-token" : opts.token),
    fetch: (async (url: string, init: RequestInit) => {
      seen.push({ method: init.method ?? "GET", url: String(url), auth: new Headers(init.headers).get("authorization"), body: typeof init.body === "string" ? init.body : null });
      if ((init.method ?? "GET") === "PATCH") {
        const status = opts.patch ?? 200;
        const body = status === 200 ? { data: { playerId: REC, public: JSON.parse(String(init.body)).public } } : { error: { code: "not-found", message: "No player is linked to this account yet.", requestId: "r", fields: [] } };
        return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ data: { player: { id: REC, name: "Ann" }, public: opts.public ?? false, mine: opts.mine ?? true } }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch,
  });
  const kv = new Map<string, string>();
  const store: KeyStore = {
    async getItemAsync(k) {
      return kv.get(k) ?? null;
    },
    async setItemAsync(k, v) {
      // expo-secure-store takes only letters, digits, ".", "-" and "_" in a key.
      assert.match(k, /^[\w.-]+$/, `a key the secure store takes: ${k}`);
      kv.set(k, v);
    },
    async deleteItemAsync(k) {
      kv.delete(k);
    },
  };
  return { deps: phoneListingDeps(api, store), seen, kv };
}

test("deciding to ask reads the record's profile with the sign-in, and sends nothing else", async () => {
  const p = phone();
  assert.equal(await shouldAskListing({ userId: ANN, playerId: REC }, p.deps), true);
  assert.deepEqual(p.seen.map((s) => [s.method, s.url, s.auth]), [["GET", `${BASE}/api/v1/rankings/players/${REC}`, "Bearer ann-token"]]);
  assert.equal(await shouldAskListing({ userId: ANN, playerId: REC }, phone({ public: true }).deps), false, "already listed");
  assert.equal(await shouldAskListing({ userId: ANN, playerId: REC }, phone({ mine: false }).deps), false, "not this account's record");
});

test("a yes or a no is one PATCH /rankings/me with exactly that answer, then the mark", async () => {
  for (const isPublic of [true, false]) {
    const p = phone();
    const r = await answerListing(ANN, isPublic, p.deps);
    assert.equal(r.ok, true);
    assert.deepEqual(p.seen.map((s) => [s.method, s.url, s.auth, s.body]), [["PATCH", `${BASE}/api/v1/rankings/me`, "Bearer ann-token", JSON.stringify({ public: isPublic })]]);
    assert.deepEqual([...p.kv.keys()], [askedKey(ANN)]);
  }
});

test("a refused answer shows the server's words and keeps nothing; signed out, nothing is sent at all", async () => {
  const p = phone({ patch: 404 });
  assert.deepEqual(await answerListing(ANN, true, p.deps), { ok: false, message: "No player is linked to this account yet." });
  assert.equal(p.kv.size, 0);
  const out = phone({ token: null });
  const r = await answerListing(ANN, true, out.deps);
  assert.equal(r.ok, false);
  assert.equal(out.seen.length, 0, "a call that needs a sign-in is never sent without one");
  assert.equal(out.kv.size, 0);
});
