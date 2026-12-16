import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadFollowed, saveFollowed } from "../lib/follow-store.ts";

// A stand-in for the browser's localStorage, so the helper can run in Node.
class MemoryStorage {
  items = new Map<string, string>();
  refuse = false;
  getItem(k: string) {
    return this.items.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (this.refuse) throw new Error("QuotaExceededError");
    this.items.set(k, v);
  }
  removeItem(k: string) {
    this.items.delete(k);
  }
}

let storage: MemoryStorage;
beforeEach(() => {
  storage = new MemoryStorage();
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
});

test("the followed player is kept per event on this device", () => {
  assert.equal(loadFollowed("ev1"), null);
  saveFollowed("ev1", "p1");
  saveFollowed("ev2", "p9");
  assert.equal(loadFollowed("ev1"), "p1");
  assert.equal(loadFollowed("ev2"), "p9");
  assert.deepEqual([...storage.items.keys()].sort(), ["runout:follow:ev1", "runout:follow:ev2"]);
});

test("stop following forgets it for that event only", () => {
  saveFollowed("ev1", "p1");
  saveFollowed("ev2", "p9");
  saveFollowed("ev1", null);
  assert.equal(loadFollowed("ev1"), null);
  assert.equal(loadFollowed("ev2"), "p9");
});

test("a browser that refuses storage just doesn't remember, and nothing throws", () => {
  storage.refuse = true;
  assert.doesNotThrow(() => saveFollowed("ev1", "p1"));
  assert.equal(loadFollowed("ev1"), null);
  Object.defineProperty(globalThis, "localStorage", {
    get() {
      throw new Error("SecurityError");
    },
    configurable: true,
  });
  assert.equal(loadFollowed("ev1"), null);
  assert.doesNotThrow(() => saveFollowed("ev1", null));
});

test("a stored value that isn't a player id is ignored", () => {
  storage.items.set("runout:follow:ev1", "x".repeat(500));
  assert.equal(loadFollowed("ev1"), null);
});

test("following is never sent anywhere: the card and its storage make no network call and read no private copy", () => {
  for (const file of ["../lib/follow-store.ts", "../components/follow.tsx", "../../../packages/domain/src/follow.ts"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    for (const banned of ["fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket", "@/lib/store", "@/lib/signup-api", "@runout/api", "supabase", "loadPrivate", "load_private"]) {
      assert.equal(source.includes(banned), false, `${file} mentions ${banned}`);
    }
  }
  // The card is given the public copy only.
  const component = readFileSync(new URL("../components/follow.tsx", import.meta.url), "utf8");
  assert.match(component, /t: PublicTournament/);
  assert.doesNotMatch(component, /import[^;]*\bTournament\b[^;]*;/);
});
