import assert from "node:assert/strict";
import test from "node:test";
import { chunkedStorage, PART, storeKey, type KeyStore } from "../lib/session-store.ts";

function fakeStore() {
  const map = new Map<string, string>();
  const store: KeyStore = {
    async getItemAsync(k) {
      assert.match(k, /^[A-Za-z0-9._-]+$/, `secure store key ${k} has a character it refuses`);
      return map.get(k) ?? null;
    },
    async setItemAsync(k, v) {
      assert.ok(v.length <= PART, "a part over the size limit");
      map.set(k, v);
    },
    async deleteItemAsync(k) {
      map.delete(k);
    },
  };
  return { map, store };
}

test("a long session is saved in parts and read back whole", async () => {
  const { map, store } = fakeStore();
  const s = chunkedStorage(store);
  const session = JSON.stringify({ access_token: "a".repeat(1500), refresh_token: "r".repeat(300), user: { email: "é@example.com" } });
  await s.setItem("runout:auth", session);
  assert.equal(await s.getItem("runout:auth"), session);
  assert.ok(map.size > 3);
});

test("a shorter value replaces a longer one with no parts left behind, and remove clears all", async () => {
  const { map, store } = fakeStore();
  const s = chunkedStorage(store);
  await s.setItem("runout:auth", "x".repeat(PART * 4));
  await s.setItem("runout:auth", "short");
  assert.equal(await s.getItem("runout:auth"), "short");
  assert.equal(map.size, 2);
  await s.removeItem("runout:auth");
  assert.equal(map.size, 0);
  assert.equal(await s.getItem("runout:auth"), null);
});

test("a broken value (a part missing) reads as signed out, not as a cut session", async () => {
  const { map, store } = fakeStore();
  const s = chunkedStorage(store);
  await s.setItem("runout:auth", "y".repeat(PART * 2 + 1));
  map.delete(`${storeKey("runout:auth")}.1`);
  assert.equal(await s.getItem("runout:auth"), null);
});

test("nothing saved reads as null", async () => {
  assert.equal(await chunkedStorage(fakeStore().store).getItem("runout:auth"), null);
});
