// The browser client's reading of the save route's answers, and its request:
// key in the Authorization header (never the address), the save id as
// Idempotency-Key, and no public copy in the body.

import test from "node:test";
import assert from "node:assert/strict";
import { saveEventOnServer, type ServerSave } from "../src/client.ts";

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
