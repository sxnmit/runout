// The first-open welcome (lib/welcome.ts, components/links/welcome.tsx): once, and it never
// asks for notifications or any other permission.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { KeyStore } from "../lib/session-store.ts";
import { createWelcome, WELCOME_KEY } from "../lib/welcome.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function memoryStore(fail = false): KeyStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    async getItemAsync(key) {
      if (fail) throw new Error("store unavailable");
      return data.get(key) ?? null;
    },
    async setItemAsync(key, value) {
      if (fail) throw new Error("store unavailable");
      data.set(key, value);
    },
    async deleteItemAsync(key) {
      data.delete(key);
    },
  };
}

test("the welcome is due on first open and never after it has shown", async () => {
  const store = memoryStore();
  const welcome = createWelcome(store);
  assert.equal(await welcome.due(), true);
  await welcome.seen(new Date("2026-12-22T20:00:00Z"));
  assert.equal(store.data.get(WELCOME_KEY), "2026-12-22T20:00:00.000Z");
  assert.equal(await welcome.due(), false);
  assert.equal(await createWelcome(store).due(), false, "a new launch reads the same store");
});

test("a store that fails never nags and never throws", async () => {
  const welcome = createWelcome(memoryStore(true));
  assert.equal(await welcome.due(), false);
  await welcome.seen();
});

test("the welcome store key is one secure store accepts", () => {
  assert.match(WELCOME_KEY, /^[A-Za-z0-9._-]+$/);
});

test("the welcome asks for no permission: no notifications, camera or location", () => {
  for (const file of ["components/links/welcome.tsx", "lib/welcome.ts"]) {
    const source = readFileSync(join(root, file), "utf8");
    assert.doesNotMatch(source, /expo-notifications|requestPermission|getPermission|PermissionsAndroid|expo-location|expo-camera/, file);
  }
  const layout = readFileSync(join(root, "app/_layout.tsx"), "utf8");
  assert.match(layout, /<WelcomeSheet \/>/);
});
