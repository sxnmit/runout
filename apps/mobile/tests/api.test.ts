import assert from "node:assert/strict";
import test from "node:test";
import { apiBase, apiUrl, createApi, MESSAGES, route } from "../lib/api.ts";

const BASE = "https://runout-dev.vercel.app";

type Seen = { url: string; init: RequestInit };

/** A fetch stand-in that records each request and answers with `answer`. */
function fakeFetch(answer: (seen: Seen) => Response | Promise<Response>) {
  const seen: Seen[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const s = { url: String(url), init };
    seen.push(s);
    return answer(s);
  }) as unknown as typeof globalThis.fetch;
  return { fetch, seen };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

const headersOf = (s: Seen) => s.init.headers as Record<string, string>;

test("a 200 with { data } answers ok with the data", async () => {
  const { fetch, seen } = fakeFetch(() => json(200, { data: { open: true, cap: 16 } }));
  const api = createApi({ baseUrl: BASE, fetch });
  const got = await api.get<{ open: boolean }>(route`/events/${"abc123"}/signup`);
  assert.deepEqual(got, { ok: true, data: { open: true, cap: 16 }, status: 200 });
  assert.equal(seen[0].url, `${BASE}/api/v1/events/abc123/signup`);
  assert.equal(seen[0].init.method, "GET");
  assert.equal(seen[0].init.body, undefined);
  assert.equal(headersOf(seen[0])["content-type"], undefined);
});

test("data: null is still ok (an event that takes no sign-ups)", async () => {
  const { fetch } = fakeFetch(() => json(200, { data: null }));
  const got = await createApi({ baseUrl: BASE, fetch }).get("/events/abc123/signup");
  assert.deepEqual(got, { ok: true, data: null, status: 200 });
});

test("a body is sent as JSON with its content type", async () => {
  const { fetch, seen } = fakeFetch(() => json(200, { data: { status: "confirmed" } }));
  await createApi({ baseUrl: BASE, fetch }).post("/events/abc123/signups", { name: "Ann" }, { headers: { "idempotency-key": "k-12345678" } });
  assert.equal(seen[0].init.method, "POST");
  assert.equal(seen[0].init.body, JSON.stringify({ name: "Ann" }));
  assert.equal(headersOf(seen[0])["content-type"], "application/json");
  assert.equal(headersOf(seen[0])["idempotency-key"], "k-12345678");
});

test("the sign-in token goes as a bearer token, unless the call says none", async () => {
  const { fetch, seen } = fakeFetch(() => json(200, { data: {} }));
  const api = createApi({ baseUrl: BASE, fetch, getToken: async () => "tok" });
  await api.get("/account");
  await api.get("/events/abc123/rev", { auth: "none" });
  assert.equal(headersOf(seen[0]).authorization, "Bearer tok");
  assert.equal(headersOf(seen[1]).authorization, undefined);
});

test("signed out: optional calls go without a token, required ones are not sent", async () => {
  const { fetch, seen } = fakeFetch(() => json(200, { data: {} }));
  const api = createApi({ baseUrl: BASE, fetch, getToken: async () => null });
  const open = await api.get("/events/abc123/signup");
  assert.equal(open.ok, true);
  assert.equal(headersOf(seen[0]).authorization, undefined);
  const needs = await api.get("/account", { auth: "required" });
  assert.deepEqual(needs, { ok: false, code: "not-signed-in", message: MESSAGES["not-signed-in"], field: null, status: 0 });
  assert.equal(seen.length, 1);
});

test("a token read that throws counts as signed out", async () => {
  const { fetch, seen } = fakeFetch(() => json(200, { data: {} }));
  const api = createApi({ baseUrl: BASE, fetch, getToken: async () => Promise.reject(new Error("broken session")) });
  assert.equal((await api.get("/account", { auth: "required" })).ok, false);
  assert.equal((await api.get("/events/abc123/signup")).ok, true);
  assert.equal(headersOf(seen[0]).authorization, undefined);
});

test("a Runout error keeps the server's code, words, field, revision and request id", async () => {
  const { fetch } = fakeFetch(() =>
    json(409, { error: { code: "stale", message: "Someone saved first.", requestId: "req-1", fields: [{ path: "baseRev", message: "old" }], rev: 7 } }),
  );
  const got = await createApi({ baseUrl: BASE, fetch }).put("/events/abc123", { event: {}, baseRev: 3 });
  assert.deepEqual(got, { ok: false, code: "stale", message: "Someone saved first.", field: "baseRev", status: 409, rev: 7, requestId: "req-1" });
});

test("429 carries Retry-After in seconds", async () => {
  const { fetch } = fakeFetch(() =>
    json(429, { error: { code: "rate-limited", message: "Too many sign-ups. Try again soon.", requestId: "r", fields: [] } }, { "retry-after": "30" }),
  );
  const got = await createApi({ baseUrl: BASE, fetch }).post("/events/abc123/signups", {});
  assert.equal(got.ok, false);
  if (!got.ok) {
    assert.equal(got.code, "rate-limited");
    assert.equal(got.retryAfter, 30);
  }
});

test("use-legacy: 503 use-legacy, and 404/405/501 with no Runout error", async () => {
  for (const response of [
    () => json(503, { error: { code: "use-legacy", message: "x", requestId: "r", fields: [] } }),
    () => new Response("Not Found", { status: 404 }),
    () => new Response("", { status: 405 }),
    () => json(501, { message: "nope" }),
  ]) {
    const { fetch } = fakeFetch(response);
    const got = await createApi({ baseUrl: BASE, fetch }).get("/events/abc123/signup");
    assert.equal(got.ok, false);
    if (!got.ok) assert.equal(got.code, "use-legacy", `status ${got.status}`);
  }
});

test("a Runout 404 stays not-found (an unknown sign-up is not a missing route)", async () => {
  const { fetch } = fakeFetch(() =>
    json(404, { error: { code: "not-found", message: "No such sign-up.", requestId: "r", fields: [{ path: "registrationId", message: "x" }] } }),
  );
  const got = await createApi({ baseUrl: BASE, fetch }).get("/events/abc123/signups/x");
  assert.equal(got.ok, false);
  if (!got.ok) {
    assert.equal(got.code, "not-found");
    assert.equal(got.field, "registrationId");
  }
});

test("503 unavailable is the server's answer, not use-legacy", async () => {
  const { fetch } = fakeFetch(() => json(503, { error: { code: "unavailable", message: "Try again later.", requestId: "r", fields: [] } }));
  const got = await createApi({ baseUrl: BASE, fetch }).get("/events/abc123/signup");
  assert.equal(!got.ok && got.code, "unavailable");
});

test("answers that aren't the contract's shape are bad-reply", async () => {
  for (const response of [
    () => new Response("<html>oops</html>", { status: 200 }),
    () => json(200, { rows: [] }),
    () => json(500, { message: "crash" }),
    () => json(400, { error: "invalid" }),
    () => new Response("", { status: 200 }),
  ]) {
    const { fetch } = fakeFetch(response);
    const got = await createApi({ baseUrl: BASE, fetch }).get("/x");
    assert.equal(!got.ok && got.code, "bad-reply");
    assert.equal(!got.ok && got.message, MESSAGES["bad-reply"]);
  }
});

test("no answer is offline; a stall past the time limit is timeout", async () => {
  const off = fakeFetch(() => Promise.reject(new TypeError("Network request failed")));
  const got = await createApi({ baseUrl: BASE, fetch: off.fetch }).get("/x");
  assert.deepEqual(got, { ok: false, code: "offline", message: MESSAGES.offline, field: null, status: 0 });

  const stall = fakeFetch(
    ({ init }) =>
      new Promise<Response>((_, reject) => {
        // As fetch does: an already stopped signal fails at once.
        if (init.signal?.aborted) reject(new DOMException("aborted", "AbortError"));
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      }),
  );
  const slow = await createApi({ baseUrl: BASE, fetch: stall.fetch, timeoutMs: 20 }).get("/x");
  assert.equal(!slow.ok && slow.code, "timeout");
});

test("the caller's signal cancels the call", async () => {
  const stall = fakeFetch(
    ({ init }) =>
      new Promise<Response>((_, reject) => {
        // As fetch does: an already stopped signal fails at once.
        if (init.signal?.aborted) reject(new DOMException("aborted", "AbortError"));
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      }),
  );
  const stop = new AbortController();
  const pending = createApi({ baseUrl: BASE, fetch: stall.fetch }).get("/x", { signal: stop.signal });
  stop.abort();
  const got = await pending;
  assert.equal(!got.ok && got.code, "cancelled");

  const already = new AbortController();
  already.abort();
  const sent = stall.seen.length;
  const early = await createApi({ baseUrl: BASE, fetch: stall.fetch }).get("/x", { signal: already.signal });
  assert.equal(!early.ok && early.code, "cancelled");
  assert.equal(stall.seen.length, sent, "a call stopped before it started was sent");
});

test("no server address: no-server, nothing sent", async () => {
  const { fetch, seen } = fakeFetch(() => json(200, { data: {} }));
  const got = await createApi({ baseUrl: null, fetch }).get("/x");
  assert.equal(!got.ok && got.code, "no-server");
  assert.equal(seen.length, 0);
});

test("apiBase takes an https origin, or http only on this computer's network", () => {
  assert.equal(apiBase("https://runout-dev.vercel.app"), BASE);
  assert.equal(apiBase("https://runout-dev.vercel.app/"), BASE);
  assert.equal(apiBase(" https://runout-dev.vercel.app "), BASE);
  assert.equal(apiBase("http://192.168.1.20:3000"), "http://192.168.1.20:3000");
  assert.equal(apiBase("http://localhost:3000"), "http://localhost:3000");
  for (const bad of [
    undefined,
    "",
    "runout-dev.vercel.app",
    "http://runout-dev.vercel.app",
    "http://192.168.1.20.evil.com",
    "https://runout-dev.vercel.app/api/v1",
    "https://user:pw@runout-dev.vercel.app",
    "https://runout-dev.vercel.app?x=1",
    "ftp://runout-dev.vercel.app",
  ]) {
    assert.equal(apiBase(bad), null, String(bad));
  }
});

test("apiUrl refuses a path that could leave /api/v1", () => {
  assert.equal(apiUrl(BASE, "/events/abc123?x=1"), `${BASE}/api/v1/events/abc123?x=1`);
  for (const bad of ["events", "//evil.com/x", "/../auth", "/events/..", "/a/./b", "/a b", "/a#b", "/a\\b"]) {
    assert.throws(() => apiUrl(BASE, bad), TypeError, bad);
  }
});

test("route encodes each value, so an id can't add a path step", () => {
  assert.equal(route`/events/${"a/../b"}/signup`, "/events/a%2F..%2Fb/signup");
  assert.equal(route`/venues/${"v 1"}/staff/${42}`, "/venues/v%201/staff/42");
  assert.doesNotThrow(() => apiUrl(BASE, route`/events/${"../x"}`));
});
