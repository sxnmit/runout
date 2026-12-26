// Claiming past results on the phone (decision 0046): the player's claim against a fake
// api (checked first, sent once as typed, the account read again), the director's code and
// removal through the real @runout/api/client calls over a fake fetch (key in the header
// only, no body, only the code, name and expiry kept), which rows get a code, and the
// screens' wiring read from the source.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CLAIM_LINK_REMOVED, CLAIM_SIGNED_UP, CLAIM_WRONG, claimAlready, claimLinked } from "@runout/domain/claims";
import { claimableIds, claimPastResults, createClaimServer, makeClaimCode, NOT_A_CODE, removeClaim } from "../lib/claim.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(here, path), "utf8");
const ORIGIN = "https://runout.example";
const KEY = "k".repeat(24);

const ACCOUNT = {
  userId: "00000000-0000-4000-8000-0000000000a1",
  displayName: "Ann",
  createdAt: "2026-12-25T00:00:00Z",
  updatedAt: "2026-12-25T00:00:00Z",
  roles: ["player"],
  players: [{ playerId: "33333333-3333-4333-8333-333333333333", name: "Walk In Will", linkedAt: "2026-12-25T23:00:00Z" }],
  consents: [],
  needsConsent: false,
  versions: { terms: "v1", privacy: "v1", marketing: "v1" },
};

type Answer = { ok: true; data: unknown; status: number } | { ok: false; code: string; message: string; field: string | null; status: number };

function fakeApi(posts: Answer[], gets: Answer[] = [{ ok: true, data: { account: ACCOUNT }, status: 200 }]) {
  const sent: { method: string; path: string; body?: unknown; auth?: unknown }[] = [];
  const api = {
    post: async <T,>(path: string, body?: unknown, opts?: { auth?: string }) => {
      sent.push({ method: "POST", path, body, auth: opts?.auth });
      return posts.shift() as never as { ok: true; data: T; status: number };
    },
    get: async <T,>(path: string, opts?: { auth?: string }) => {
      sent.push({ method: "GET", path, auth: opts?.auth });
      return gets.shift() as never as { ok: true; data: T; status: number };
    },
  };
  return { api, sent };
}

test("the player's claim: a code that can't be one is never sent (it would use up a try)", async () => {
  const { api, sent } = fakeApi([]);
  for (const typed of ["", "ABCD", "ABCD-EFG0", "Walk In Will", "416-555-0101"]) {
    const r = await claimPastResults(api as never, typed);
    assert.deepEqual(r, { ok: false, message: NOT_A_CODE, field: null, code: "invalid" }, typed);
  }
  assert.deepEqual(sent, []);
});

test("the player's claim: sent once as typed, with the sign-in required; the account is read again and shows the record", async () => {
  const { api, sent } = fakeApi([{ ok: true, data: { playerId: ACCOUNT.players[0].playerId, name: "Walk In Will", already: false }, status: 200 }]);
  const r = await claimPastResults(api as never, "abcd-efgh");
  assert.deepEqual(sent, [
    { method: "POST", path: "/account/claims", body: { code: "abcd-efgh" }, auth: "required" },
    { method: "GET", path: "/account", auth: "required" },
  ]);
  assert.equal(r.ok, true);
  assert.equal(r.message, claimLinked("Walk In Will"));
  assert.deepEqual(r.ok ? r.account.players.map((p) => p.name) : null, ["Walk In Will"]);

  const again = fakeApi([{ ok: true, data: { playerId: "x", name: "Walk In Will", already: true }, status: 200 }]);
  assert.equal((await claimPastResults(again.api as never, "ABCDEFGH")).message, claimAlready("Walk In Will"));
});

test("the player's claim: the server's words for a wrong code; plain words when offline or signed out", async () => {
  const wrong = fakeApi([{ ok: false, code: "not-found", message: CLAIM_WRONG, field: "code", status: 404 }]);
  assert.deepEqual(await claimPastResults(wrong.api as never, "ZZZZZZZZ"), { ok: false, message: CLAIM_WRONG, field: null, code: "not-found" });
  assert.equal(wrong.sent.length, 1, "no read after a refusal");
  const offline = fakeApi([{ ok: false, code: "offline", message: "x", field: null, status: 0 }]);
  assert.match((await claimPastResults(offline.api as never, "ZZZZZZZZ")).message, /nothing changed/);
  const out = fakeApi([{ ok: false, code: "not-signed-in", message: "x", field: null, status: 0 }]);
  assert.match((await claimPastResults(out.api as never, "ZZZZZZZZ")).message, /Sign in again/);
});

function fakeFetch(reply: (method: string, path: string) => { status: number; body: unknown }) {
  const sent: { method: string; path: string; headers: Record<string, string>; body: unknown }[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    sent.push({ method: init?.method ?? "GET", path: url.pathname + url.search, headers, body: init?.body });
    const r = reply(init?.method ?? "GET", url.pathname);
    return new Response(JSON.stringify(r.body), { status: r.status });
  }) as typeof fetch;
  return { fetchFn, sent };
}

test("the director's code: the key goes in the header only, no body; only the code and when it stops are kept", async () => {
  const expiresAt = new Date(Date.now() + 900_000).toISOString();
  const { fetchFn, sent } = fakeFetch(() => ({ status: 200, body: { data: { code: "ABCDEFGH", name: "Walk In Will", expiresAt, extra: "dropped" } } }));
  const server = createClaimServer({ origin: ORIGIN, fetch: fetchFn });
  const r = await makeClaimCode(server, { id: "claim001", key: KEY, entryId: "p1" });
  assert.deepEqual(r, { ok: true, code: "ABCDEFGH", expiresAt });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].method, "POST");
  assert.equal(sent[0].path, "/api/v1/events/claim001/players/p1/claim-code");
  assert.equal(sent[0].headers.authorization, `Bearer ${KEY}`);
  assert.equal(sent[0].body, undefined, "no body");
  assert.ok(!sent[0].path.includes(KEY), "never the key in the address");
});

test("the director's code: a sign-up's row is refused in the server's words; no server in this build sends nothing", async () => {
  const { fetchFn } = fakeFetch(() => ({ status: 422, body: { error: { code: "refused", message: CLAIM_SIGNED_UP, requestId: "r", fields: [] } } }));
  assert.deepEqual(await makeClaimCode(createClaimServer({ origin: ORIGIN, fetch: fetchFn }), { id: "claim001", key: KEY, entryId: "p3" }), { ok: false, message: CLAIM_SIGNED_UP });
  const none = fakeFetch(() => ({ status: 200, body: {} }));
  const off = createClaimServer({ origin: null, fetch: none.fetchFn });
  assert.equal((await makeClaimCode(off, { id: "claim001", key: KEY, entryId: "p1" })).ok, false);
  assert.equal((await removeClaim(off, { id: "claim001", key: KEY, entryId: "p1" })).ok, false);
  assert.deepEqual(none.sent, []);
});

test("the director's removal: a DELETE with the key, no body; the same words whether or not anyone was linked", async () => {
  const { fetchFn, sent } = fakeFetch(() => ({ status: 200, body: { data: { removed: true } } }));
  const r = await removeClaim(createClaimServer({ origin: ORIGIN, fetch: fetchFn }), { id: "claim001", key: KEY, entryId: "p1" });
  assert.deepEqual(r, { ok: true, message: CLAIM_LINK_REMOVED });
  assert.deepEqual([sent[0].method, sent[0].path, sent[0].body], ["DELETE", "/api/v1/events/claim001/players/p1/account", undefined]);
});

test("which rows get a claim code: typed-in walk-ins only, and only once the event is on the server", () => {
  const players = [{ id: "p1" }, { id: "p2", registrationId: null }, { id: "p3", registrationId: "8b1c3f5e-0000-4000-8000-000000000001" }];
  assert.deepEqual([...claimableIds(players, true)], ["p1", "p2"]);
  assert.deepEqual([...claimableIds(players, false)], []);
});

test("wiring: the Players tab and the account's player records carry the claim; the code is never kept on the phone", () => {
  const players = read("app/director/[id]/players.tsx");
  assert.match(players, /const claimable = claimableIds\(t\.players, \(event\.saved\?\.rev \?\? 0\) > 0 && !!directorKey\);/);
  assert.match(players, /\{claimable\.has\(p\.id\) && directorKey && removing !== p\.id \? <ClaimCode eventId=\{t\.id\} entryId=\{p\.id\} name=\{p\.name\} directorKey=\{directorKey\} \/> : null\}/);
  const account = read("app/account/index.tsx");
  assert.match(account, /edit\(\(\) => claimPastResults\(deps\.api, code\)\)/);
  assert.match(account, /<Text variant="h3">Claim past results<\/Text>/);
  for (const file of ["components/director/players/claim-code.tsx", "lib/claim.ts"]) {
    assert.doesNotMatch(read(file), /deviceStore|SecureStore|AsyncStorage|localStorage/, `${file} keeps nothing`);
  }
});
