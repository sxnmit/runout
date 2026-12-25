// The browser client's reading of the save and load routes' answers, and its
// requests: key in the Authorization header (never the address), the save id
// as Idempotency-Key, no public copy in a save's body, and no key at all on
// the revision read.

import test from "node:test";
import assert from "node:assert/strict";
import {
  loadEventFromServer,
  registrationStatusOnServer,
  revFromServer,
  saveEventOnServer,
  signUpOnServer,
  signupDetailsOnServer,
  teamRequestDetailsOnServer,
  signupSettingsOnServer,
  signupSummaryFromServer,
  signupsFromServer,
  type ServerLoad,
  type ServerRev,
  type ServerSave,
  type ServerSignup,
  type ServerSignupChange,
  type ServerSignupList,
  type ServerSignupSummary,
} from "../src/client.ts";

const REQUEST = { id: "abc12345", key: "k".repeat(24), event: { id: "abc12345" }, baseRev: 3, saveId: "save-0001" };

function answering(status: number, body: unknown, seen: Request[] = []): typeof fetch {
  return async (input, init) => {
    seen.push(new Request(input as string | URL, init));
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
}

const error = (code: string, extra: object = {}) => ({ error: { code, message: `the ${code} message`, requestId: "req_1", fields: [], ...extra } });

test("the request carries the key in a header, the save id, and only the director's copy", async () => {
  const seen: Request[] = [];
  await saveEventOnServer(REQUEST, { origin: "http://localhost", fetch: answering(200, { data: { rev: 4 } }, seen) });
  const [sent] = seen;
  assert.equal(sent.method, "PUT");
  assert.equal(sent.url, "http://localhost/api/v1/events/abc12345");
  assert.ok(!sent.url.includes(REQUEST.key), "the key is never in the address");
  assert.equal(sent.headers.get("authorization"), `Bearer ${REQUEST.key}`);
  assert.equal(sent.headers.get("idempotency-key"), "save-0001");
  assert.equal(sent.headers.get("content-type"), "application/json");
  assert.deepEqual(await sent.json(), { event: { id: "abc12345" }, baseRev: 3 });
});

test("each answer maps to what the save loop does next", async () => {
  const cases: [number, unknown, ServerSave][] = [
    [200, { data: { rev: 4 } }, { status: "saved", rev: 4 }],
    [409, error("stale", { rev: 7 }), { status: "stale", rev: 7 }],
    [400, error("invalid"), { status: "refused", code: "invalid", message: "the invalid message" }],
    [401, error("no-key"), { status: "refused", code: "no-key", message: "the no-key message" }],
    [403, error("wrong-key"), { status: "refused", code: "wrong-key", message: "the wrong-key message" }],
    [413, error("too-large"), { status: "refused", code: "too-large", message: "the too-large message" }],
    [415, error("unsupported-media-type"), { status: "refused", code: "unsupported-media-type", message: "the unsupported-media-type message" }],
    // The save id came back with another body: shown once, and the next change gets a new id.
    [422, error("save-id-reused", { rev: 4 }), { status: "refused", code: "save-id-reused", message: "the save-id-reused message" }],
    // Only definite "not here" answers send the client to the old function.
    [503, error("use-legacy"), { status: "use-legacy" }],
    [404, "<html>Not found</html>", { status: "use-legacy" }],
    [405, "", { status: "use-legacy" }],
    [501, "", { status: "use-legacy" }],
    // Anything unclear may have saved: try again later, never the old path.
    [503, error("unavailable"), { status: "error" }],
    [500, error("internal"), { status: "error" }],
    [502, "<html>Bad gateway</html>", { status: "error" }],
    [200, "not json", { status: "error" }],
    [200, { data: {} }, { status: "error" }],
  ];
  for (const [status, body, expected] of cases) {
    assert.deepEqual(await saveEventOnServer(REQUEST, { origin: "http://localhost", fetch: answering(status, body) }), expected, `${status} ${JSON.stringify(body)}`);
  }
});

test("no connection or a timeout is an error, not a fallback", async () => {
  const offline: typeof fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  assert.deepEqual(await saveEventOnServer(REQUEST, { fetch: offline }), { status: "error" });
  const stalls: typeof fetch = (_input, init) =>
    new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("timed out", "TimeoutError"))));
  // AbortSignal.timeout does not keep Node running on its own; a browser tab stays open anyway.
  const keepAlive = setTimeout(() => {}, 1000);
  assert.deepEqual(await saveEventOnServer(REQUEST, { fetch: stalls, timeoutMs: 20 }), { status: "error" });
  clearTimeout(keepAlive);
});

// ---------------------------------------------------------------------------
// Loads
// ---------------------------------------------------------------------------

test("a load sends the key in a header, never in the address, and asks for no cached copy", async () => {
  const seen: Request[] = [];
  await loadEventFromServer({ id: "abc12345", key: REQUEST.key }, { origin: "http://localhost", fetch: answering(200, { data: { event: null, rev: 1, unusable: "unreadable" } }, seen) });
  const [sent] = seen;
  assert.equal(sent.method, "GET");
  assert.equal(sent.url, "http://localhost/api/v1/events/abc12345");
  assert.ok(!sent.url.includes(REQUEST.key));
  assert.equal(sent.headers.get("authorization"), `Bearer ${REQUEST.key}`);
  assert.equal(sent.cache, "no-store");
});

test("each load answer maps to what the app does next", async () => {
  const event = { id: "abc12345", name: "Thursday" };
  const cases: [number, unknown, ServerLoad][] = [
    [200, { data: { event, rev: 4 } }, { status: "loaded", event, rev: 4 }],
    [200, { data: { event: null, rev: 2, unusable: "no-director-copy" } }, { status: "loaded", event: null, rev: 2 }],
    [200, { data: { event, rev: 0 } }, { status: "loaded", event, rev: 0 }],
    [400, error("invalid"), { status: "refused", code: "invalid", message: "the invalid message" }],
    [401, error("no-key"), { status: "refused", code: "no-key", message: "the no-key message" }],
    [403, error("wrong-key"), { status: "refused", code: "wrong-key", message: "the wrong-key message" }],
    [404, error("not-found"), { status: "use-legacy" }],
    [405, "", { status: "use-legacy" }],
    [501, "", { status: "use-legacy" }],
    [503, error("use-legacy"), { status: "use-legacy" }],
    [503, error("unavailable"), { status: "error" }],
    [500, error("internal"), { status: "error" }],
    [429, error("rate-limited"), { status: "error" }],
    [403, "<html>blocked</html>", { status: "error" }],
    [200, "not json", { status: "error" }],
    [200, { data: { event, rev: -1 } }, { status: "error" }],
    [200, { data: { event, rev: 1.5 } }, { status: "error" }],
    [200, { data: { event: [event], rev: 1 } }, { status: "error" }],
    [200, { data: { event: "text", rev: 1 } }, { status: "error" }],
    [200, { data: { rev: 1 } }, { status: "error" }],
  ];
  for (const [status, body, expected] of cases) {
    assert.deepEqual(await loadEventFromServer({ id: "abc12345", key: REQUEST.key }, { origin: "http://localhost", fetch: answering(status, body) }), expected, `${status} ${JSON.stringify(body)}`);
  }
});

test("a load that gets no answer is an error, and never throws", async () => {
  const offline: typeof fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  assert.deepEqual(await loadEventFromServer({ id: "abc12345", key: REQUEST.key }, { fetch: offline }), { status: "error" });
  assert.deepEqual(await revFromServer("abc12345", { fetch: offline }), { status: "error" });
});

test("the revision read sends no key and leaves caching to the answer", async () => {
  const seen: Request[] = [];
  await revFromServer("abc12345", { origin: "http://localhost", fetch: answering(200, { data: { rev: 3 } }, seen) });
  const [sent] = seen;
  assert.equal(sent.method, "GET");
  assert.equal(sent.url, "http://localhost/api/v1/events/abc12345/rev");
  assert.equal(sent.headers.get("authorization"), null);
  assert.equal(sent.cache, "default", "no-store would add request headers that can make the edge skip its copy");
});

test("each revision answer maps to a number, never saved, use-legacy or error", async () => {
  const cases: [number, unknown, ServerRev][] = [
    [200, { data: { rev: 3 } }, { status: "rev", rev: 3 }],
    [200, { data: { rev: 0 } }, { status: "rev", rev: 0 }],
    [200, { data: { rev: null } }, { status: "rev", rev: null }],
    [404, "", { status: "use-legacy" }],
    [503, error("use-legacy"), { status: "use-legacy" }],
    [503, error("unavailable"), { status: "error" }],
    [400, error("invalid"), { status: "error" }],
    [500, error("internal"), { status: "error" }],
    [200, { data: { rev: "3" } }, { status: "error" }],
    [200, { data: {} }, { status: "error" }],
    [200, "not json", { status: "error" }],
  ];
  for (const [status, body, expected] of cases) {
    assert.deepEqual(await revFromServer("abc12345", { origin: "http://localhost", fetch: answering(status, body) }), expected, `${status} ${JSON.stringify(body)}`);
  }
});

// The public sign-up routes (slice 3B).

const PLAYER = { name: "Ann", phone: "416-555-0101", email: "", fargoRating: null, skill: null, fargoId: "" };
const SUMMARY = { open: true, cap: 16, name: "Thursday", date: "2026-12-17", entryFee: 30, started: false, confirmed: ["Ann"], waitlisted: 0 };

test("a sign-up sends the player as JSON with no key, and the summary read asks for no cached copy", async () => {
  const seen: Request[] = [];
  await signUpOnServer({ id: "abc12345", player: PLAYER }, { origin: "http://localhost", fetch: answering(200, { data: { status: "confirmed" } }, seen) });
  await signupSummaryFromServer("abc12345", { origin: "http://localhost", fetch: answering(200, { data: SUMMARY }, seen) });
  const [post, get] = seen;
  assert.equal(post.method, "POST");
  assert.equal(post.url, "http://localhost/api/v1/events/abc12345/signups");
  assert.equal(post.headers.get("content-type"), "application/json");
  assert.equal(post.headers.get("authorization"), null);
  assert.deepEqual(await post.json(), PLAYER);
  assert.equal(get.method, "GET");
  assert.equal(get.url, "http://localhost/api/v1/events/abc12345/signup");
  assert.equal(get.headers.get("authorization"), null);
  assert.equal(get.cache, "no-store");
});

const CODE = "0123456789abcdef0123456789abcdef";

test("each sign-up answer maps to what the page does next: only a definite 'not here' falls back to register_player", async () => {
  const cases: [number, unknown, ServerSignup][] = [
    [200, { data: { status: "confirmed" } }, { status: "signed-up", reply: { status: "confirmed" } }],
    [200, { data: { status: "waitlisted" } }, { status: "signed-up", reply: { status: "waitlisted" } }],
    [200, { data: { status: "listed" } }, { status: "signed-up", reply: { status: "listed" } }],
    // A new place on the list carries its private code (0018); only a well-formed one is passed on, and never for listed.
    [200, { data: { status: "confirmed", code: CODE } }, { status: "signed-up", reply: { status: "confirmed", code: CODE } }],
    [200, { data: { status: "waitlisted", code: CODE } }, { status: "signed-up", reply: { status: "waitlisted", code: CODE } }],
    [200, { data: { status: "confirmed", code: CODE.toUpperCase() } }, { status: "signed-up", reply: { status: "confirmed" } }],
    [200, { data: { status: "confirmed", code: `${CODE}0` } }, { status: "signed-up", reply: { status: "confirmed" } }],
    [200, { data: { status: "confirmed", code: 42 } }, { status: "signed-up", reply: { status: "confirmed" } }],
    [200, { data: { status: "listed", code: CODE } }, { status: "signed-up", reply: { status: "listed" } }],
    // "listed" passes on only whether sign-ups here get private links, and only as true.
    [200, { data: { status: "listed", privateLinks: true } }, { status: "signed-up", reply: { status: "listed", privateLinks: true } }],
    [200, { data: { status: "listed", privateLinks: true, code: CODE } }, { status: "signed-up", reply: { status: "listed", privateLinks: true } }],
    [200, { data: { status: "listed", privateLinks: "yes" } }, { status: "signed-up", reply: { status: "listed" } }],
    [200, { data: { status: "confirmed", privateLinks: true } }, { status: "signed-up", reply: { status: "confirmed" } }],
    [200, { data: { status: "confirmed", code: CODE, extra: "x" } }, { status: "signed-up", reply: { status: "confirmed", code: CODE } }],
    [400, error("invalid"), { status: "refused", code: "invalid", message: "the invalid message" }],
    [413, error("too-large"), { status: "refused", code: "too-large", message: "the too-large message" }],
    [415, error("unsupported-media-type"), { status: "refused", code: "unsupported-media-type", message: "the unsupported-media-type message" }],
    [422, error("refused"), { status: "refused", code: "refused", message: "the refused message" }],
    [429, error("rate-limited"), { status: "refused", code: "rate-limited", message: "the rate-limited message" }],
    [404, error("not-found"), { status: "use-legacy" }],
    [405, "", { status: "use-legacy" }],
    [501, "", { status: "use-legacy" }],
    [503, error("use-legacy"), { status: "use-legacy" }],
    [503, error("unavailable"), { status: "error" }],
    [500, error("internal"), { status: "error" }],
    [429, "<html>slow down</html>", { status: "error" }],
    [200, "not json", { status: "error" }],
    [200, { data: { status: "paid" } }, { status: "error" }],
    [200, { data: null }, { status: "error" }],
  ];
  for (const [status, body, expected] of cases) {
    assert.deepEqual(await signUpOnServer({ id: "abc12345", player: PLAYER }, { origin: "http://localhost", fetch: answering(status, body) }), expected, `${status} ${JSON.stringify(body)}`);
  }
});

test("each summary answer maps to a summary, none, use-legacy or error", async () => {
  const cases: [number, unknown, ServerSignupSummary][] = [
    [200, { data: SUMMARY }, { status: "summary", summary: SUMMARY }],
    [200, { data: null }, { status: "summary", summary: null }],
    [404, "", { status: "use-legacy" }],
    [503, error("use-legacy"), { status: "use-legacy" }],
    [503, error("unavailable"), { status: "error" }],
    [400, error("invalid"), { status: "error" }],
    [200, { data: { ...SUMMARY, confirmed: "Ann" } }, { status: "error" }],
    [200, { data: {} }, { status: "error" }],
    [200, "not json", { status: "error" }],
  ];
  for (const [status, body, expected] of cases) {
    assert.deepEqual(await signupSummaryFromServer("abc12345", { origin: "http://localhost", fetch: answering(status, body) }), expected, `${status} ${JSON.stringify(body)}`);
  }
});

test("a sign-up that gets no answer is an error, never a fallback, and never throws", async () => {
  const offline: typeof fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  assert.deepEqual(await signUpOnServer({ id: "abc12345", player: PLAYER }, { fetch: offline }), { status: "error" });
  assert.deepEqual(await signupSummaryFromServer("abc12345", { fetch: offline }), { status: "error" });
});

// ---------------------------------------------------------------------------
// The director's side of sign-ups (slice 4)
// ---------------------------------------------------------------------------

const KEY = "k".repeat(24);
const REG_ID = "6f1c3a52-6b8e-4c1e-9a43-2f8d1c7b9e01";
const ROW = {
  id: REG_ID,
  playerId: "0b7e2d3c-1a4f-4e5b-8c6d-7e8f9a0b1c2d",
  name: "Ann",
  phone: "416-555-0101",
  email: "ann@example.com",
  fargoId: "12410",
  fargoRating: 640,
  skill: 5,
  status: "confirmed" as const,
  at: 1_797_548_520_000,
};
const LIST = { open: true, cap: 16, registrations: [ROW] };

test("the director's calls carry the key in a header, never in the address, and ask for no cached copy", async () => {
  const seen: Request[] = [];
  const opts = (status: number, body: unknown) => ({ origin: "http://localhost", fetch: answering(status, body, seen) });
  await signupsFromServer({ id: "abc12345", key: KEY }, opts(200, { data: LIST }));
  await signupSettingsOnServer({ id: "abc12345", key: KEY, open: false, cap: 8 }, opts(200, { data: SUMMARY }));
  await registrationStatusOnServer({ id: "abc12345", key: KEY, registrationId: REG_ID, status: "withdrawn" }, opts(200, { data: null }));
  const [get, put, patch] = seen;
  assert.deepEqual([get.method, get.url], ["GET", "http://localhost/api/v1/events/abc12345/signups"]);
  assert.deepEqual([put.method, put.url], ["PUT", "http://localhost/api/v1/events/abc12345/signup-settings"]);
  assert.deepEqual([patch.method, patch.url], ["PATCH", `http://localhost/api/v1/events/abc12345/signups/${REG_ID}`]);
  for (const sent of seen) {
    assert.ok(!sent.url.includes(KEY), "the key is never in the address");
    assert.equal(sent.headers.get("authorization"), `Bearer ${KEY}`);
    assert.equal(sent.cache, "no-store");
  }
  assert.equal(put.headers.get("content-type"), "application/json");
  assert.deepEqual(await put.json(), { open: false, cap: 8 });
  assert.deepEqual(await patch.json(), { status: "withdrawn" });
});

test("each list answer maps to a list, a refusal, use-legacy or error", async () => {
  const cases: [number, unknown, ServerSignupList][] = [
    [200, { data: LIST }, { status: "list", list: LIST }],
    [200, { data: { open: false, cap: null, registrations: [] } }, { status: "list", list: { open: false, cap: null, registrations: [] } }],
    [401, error("no-key"), { status: "refused", code: "no-key", message: "the no-key message" }],
    [403, error("wrong-key"), { status: "refused", code: "wrong-key", message: "the wrong-key message" }],
    [429, error("rate-limited"), { status: "refused", code: "rate-limited", message: "the rate-limited message" }],
    [404, "", { status: "use-legacy" }],
    [503, error("use-legacy"), { status: "use-legacy" }],
    [503, error("unavailable"), { status: "error" }],
    [500, error("internal"), { status: "error" }],
    [200, { data: { ...LIST, registrations: [{ ...ROW, status: "paid" }] } }, { status: "error" }],
    [200, { data: { ...LIST, registrations: [{ ...ROW, phone: null }] } }, { status: "error" }],
    [200, { data: { ...LIST, registrations: "Ann" } }, { status: "error" }],
    [200, "not json", { status: "error" }],
  ];
  for (const [status, body, expected] of cases) {
    assert.deepEqual(await signupsFromServer({ id: "abc12345", key: KEY }, { origin: "http://localhost", fetch: answering(status, body) }), expected, `${status} ${JSON.stringify(body)}`);
  }
});

test("each change answer maps to what the Sign-ups tab does next: only a definite 'not here' falls back to the old function", async () => {
  const noSuchSignup = error("not-found", { fields: [{ path: "registrationId", message: "the not-found message" }] });
  const cases: [number, unknown, ServerSignupChange<null>][] = [
    [200, { data: null }, { status: "changed", value: null }],
    // Not one of this event's sign-ups: the route answered, so the old function is not tried.
    [404, noSuchSignup, { status: "refused", code: "not-found", message: "the not-found message" }],
    [400, error("invalid"), { status: "refused", code: "invalid", message: "the invalid message" }],
    [401, error("no-key"), { status: "refused", code: "no-key", message: "the no-key message" }],
    [403, error("wrong-key"), { status: "refused", code: "wrong-key", message: "the wrong-key message" }],
    [413, error("too-large"), { status: "refused", code: "too-large", message: "the too-large message" }],
    [415, error("unsupported-media-type"), { status: "refused", code: "unsupported-media-type", message: "the unsupported-media-type message" }],
    [429, error("rate-limited"), { status: "refused", code: "rate-limited", message: "the rate-limited message" }],
    // A 404 that names no sign-up is a missing route.
    [404, error("not-found"), { status: "use-legacy" }],
    [404, "<html>Not found</html>", { status: "use-legacy" }],
    [405, "", { status: "use-legacy" }],
    [501, "", { status: "use-legacy" }],
    [503, error("use-legacy"), { status: "use-legacy" }],
    [503, error("unavailable"), { status: "error" }],
    [500, error("internal"), { status: "error" }],
    [200, { data: { ok: true } }, { status: "error" }],
    [200, "not json", { status: "error" }],
  ];
  for (const [status, body, expected] of cases) {
    const got = await registrationStatusOnServer({ id: "abc12345", key: KEY, registrationId: REG_ID, status: "withdrawn" }, { origin: "http://localhost", fetch: answering(status, body) });
    assert.deepEqual(got, expected, `${status} ${JSON.stringify(body)}`);
  }
  const settings: [number, unknown, ServerSignupChange<typeof SUMMARY>][] = [
    [200, { data: SUMMARY }, { status: "changed", value: SUMMARY }],
    [422, error("refused"), { status: "refused", code: "refused", message: "the refused message" }],
    [400, error("invalid"), { status: "refused", code: "invalid", message: "the invalid message" }],
    [404, "", { status: "use-legacy" }],
    [503, error("use-legacy"), { status: "use-legacy" }],
    [503, error("unavailable"), { status: "error" }],
    [200, { data: null }, { status: "error" }],
  ];
  for (const [status, body, expected] of settings) {
    const got = await signupSettingsOnServer({ id: "abc12345", key: KEY, open: true, cap: 8 }, { origin: "http://localhost", fetch: answering(status, body) });
    assert.deepEqual(got, expected, `${status} ${JSON.stringify(body)}`);
  }
});

test("a director's call that gets no answer is an error, never a fallback, and never throws", async () => {
  const offline: typeof fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  assert.deepEqual(await signupsFromServer({ id: "abc12345", key: KEY }, { fetch: offline }), { status: "error" });
  assert.deepEqual(await signupSettingsOnServer({ id: "abc12345", key: KEY, open: true, cap: null }, { fetch: offline }), { status: "error" });
  assert.deepEqual(await registrationStatusOnServer({ id: "abc12345", key: KEY, registrationId: REG_ID, status: "confirmed" }, { fetch: offline }), { status: "error" });
});

test("a correction is a PUT to the sign-up's details with the key in the header and the details only in the body; each answer is sorted", async () => {
  const KEY = "k".repeat(24);
  const REG_ID = "6f1c2b3a-0d4e-4f5a-8b6c-7d8e9fa0b1c2";
  const seen: Request[] = [];
  const details = { name: "Ann Lee", phone: "416-555-0101", email: "" };
  const got = await signupDetailsOnServer({ id: "abc12345", key: KEY, registrationId: REG_ID, ...details }, { origin: "http://localhost", fetch: answering(200, { data: { fields: ["name"] } }, seen) });
  assert.deepEqual(got, { status: "changed", value: { fields: ["name"], phoneOnAnotherRecord: false } }, "an older server's answer without the note reads as no note");
  const [put] = seen;
  assert.deepEqual([put.method, put.url], ["PUT", `http://localhost/api/v1/events/abc12345/signups/${REG_ID}/details`]);
  assert.equal(put.headers.get("authorization"), `Bearer ${KEY}`);
  assert.equal(put.cache, "no-store");
  assert.ok(!put.url.includes("416") && !put.url.includes("Ann"), "no detail in the address");
  assert.deepEqual(await put.json(), details);
  const cases: [number, unknown, unknown][] = [
    [200, { data: { fields: [] } }, { status: "changed", value: { fields: [], phoneOnAnotherRecord: false } }],
    [200, { data: { fields: ["phone"], phoneOnAnotherRecord: true } }, { status: "changed", value: { fields: ["phone"], phoneOnAnotherRecord: true } }],
    [200, { data: { fields: ["phone"], phoneOnAnotherRecord: "yes" } }, { status: "error" }],
    [200, { data: { fields: ["fargoId"] } }, { status: "error" }],
    [200, { data: null }, { status: "error" }],
    [400, error("invalid"), { status: "refused", code: "invalid", message: "the invalid message" }],
    [403, error("wrong-key"), { status: "refused", code: "wrong-key", message: "the wrong-key message" }],
    [422, error("refused"), { status: "refused", code: "refused", message: "the refused message" }],
    [404, error("not-found", { fields: [{ path: "registrationId", message: "m" }] }), { status: "refused", code: "not-found", message: "the not-found message" }],
    [404, "", { status: "use-legacy" }],
    [503, error("use-legacy"), { status: "use-legacy" }],
    [500, error("internal"), { status: "error" }],
  ];
  for (const [status, body, expected] of cases) {
    const answer = await signupDetailsOnServer({ id: "abc12345", key: KEY, registrationId: REG_ID, ...details }, { origin: "http://localhost", fetch: answering(status, body) });
    assert.deepEqual(answer, expected, `${status} ${JSON.stringify(body)}`);
  }
});

test("a team request correction is a PUT to the request's details with the key in the header and the details only in the body; each answer is sorted", async () => {
  const KEY = "k".repeat(24);
  const REQ_ID = "6f1c2b3a-0d4e-4f5a-8b6c-7d8e9fa0b1c2";
  const seen: Request[] = [];
  const team = { teamName: "Rail Birds", captainName: "Marcus", captainPhone: "416-555-0101", email: "", players: [{ name: "Ann", sl: 3 }] };
  const got = await teamRequestDetailsOnServer(
    { id: "abc12345", key: KEY, requestId: REQ_ID, team: { ...team, players: [{ name: "Ann", sl: 3, extra: 1 } as { name: string; sl: number }] } },
    { origin: "http://localhost", fetch: answering(200, { data: { fields: ["teamName"] } }, seen) },
  );
  assert.deepEqual(got, { status: "changed", value: { fields: ["teamName"] } });
  const [put] = seen;
  assert.deepEqual([put.method, put.url], ["PUT", `http://localhost/api/v1/events/abc12345/team-requests/${REQ_ID}/details`]);
  assert.equal(put.headers.get("authorization"), `Bearer ${KEY}`);
  assert.ok(!put.url.includes("416") && !put.url.includes("Rail") && !put.url.includes(KEY), "no detail or key in the address");
  assert.deepEqual(await put.json(), team, "the body is the request's details only");
  const cases: [number, unknown, unknown][] = [
    [200, { data: { fields: [] } }, { status: "changed", value: { fields: [] } }],
    [200, { data: { fields: ["name"] } }, { status: "error" }],
    [403, error("wrong-key"), { status: "refused", code: "wrong-key", message: "the wrong-key message" }],
    [429, error("rate-limited"), { status: "refused", code: "rate-limited", message: "the rate-limited message" }],
    [422, error("refused"), { status: "refused", code: "refused", message: "the refused message" }],
    [404, error("not-found", { fields: [{ path: "requestId", message: "m" }] }), { status: "refused", code: "not-found", message: "the not-found message" }],
    [404, "", { status: "use-legacy" }],
    [500, error("internal"), { status: "error" }],
  ];
  for (const [status, body, expected] of cases) {
    const answer = await teamRequestDetailsOnServer({ id: "abc12345", key: KEY, requestId: REQ_ID, team }, { origin: "http://localhost", fetch: answering(status, body) });
    assert.deepEqual(answer, expected, `${status} ${JSON.stringify(body)}`);
  }
});
