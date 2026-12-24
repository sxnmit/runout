import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

// The service worker (public/sw.js) must leave our own /api/ alone: its answers
// are never cached or replayed, so a director never sees an old save result and
// /rev's 2-second edge cache is the only cache in the way. The worker is a plain
// script, not a module, so it runs here in a sandbox with a fake `self`, and
// its fetch handler is called directly: for /api/ it must return without
// calling respondWith. A page request is checked too, to prove the harness
// would see a respondWith call if the /api/ check were removed.

const ORIGIN = "https://runout.example";
const source = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");

type FetchEvent = { request: { method: string; url: string; mode: string }; respondWith: (r: unknown) => void; waitUntil: (p: unknown) => void };

function fetchHandler(): (event: FetchEvent) => void {
  const listeners = new Map<string, (event: FetchEvent) => void>();
  const never = () => {
    throw new Error("the worker reached the cache or the network");
  };
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: (event: FetchEvent) => void) => listeners.set(type, fn),
    skipWaiting: never,
    clients: { claim: never },
  };
  runInNewContext(source, { self, URL, caches: { open: never, keys: never, match: never }, fetch: never, setTimeout, Promise });
  const handler = listeners.get("fetch");
  assert.ok(handler, "sw.js registers a fetch handler");
  return handler;
}

function send(handler: (event: FetchEvent) => void, path: string, method = "GET") {
  let responded = false;
  handler({
    request: { method, url: `${ORIGIN}${path}`, mode: "cors" },
    respondWith: (r) => {
      responded = true;
      // The worker's own handlers start async work; keep a rejection from failing the run.
      Promise.resolve(r).catch(() => {});
    },
    waitUntil: () => {},
  });
  return responded;
}

test("the service worker never answers our own /api/ requests", () => {
  const handler = fetchHandler();
  for (const path of ["/api/v1/events/abc12345", "/api/v1/events/abc12345/rev", "/api/health", "/api/"]) {
    assert.equal(send(handler, path), false, `${path} goes straight to the network`);
  }
});

test("the harness sees the worker answer a page and a build file, so the /api/ check is what keeps it out", () => {
  const handler = fetchHandler();
  assert.equal(send(handler, "/e/abc12345"), true, "a page is network first with a saved fallback");
  assert.equal(send(handler, "/_next/static/chunks/app.js"), true, "a build file is cache first");
  assert.equal(send(handler, "/apiary"), true, "only the /api/ folder is skipped, not every path starting with /api");
  assert.equal(send(handler, "/api/v1/events/abc12345", "PUT"), false, "writes are never touched either");
});
