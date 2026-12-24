import assert from "node:assert/strict";
import test from "node:test";
import type { KeyStore } from "../lib/session-store.ts";
import { createSignupCodes, MAX_NAME } from "../lib/signup-codes.ts";

/** A secure store stand-in that refuses what the real one refuses, and can be slowed down. */
function fakeStore({ delayMs = 0 } = {}) {
  const map = new Map<string, string>();
  const wait = () => new Promise((r) => setTimeout(r, Math.random() * delayMs));
  const store: KeyStore = {
    async getItemAsync(k) {
      assert.match(k, /^[A-Za-z0-9._-]+$/, `secure store key ${k} has a character it refuses`);
      await wait();
      return map.get(k) ?? null;
    },
    async setItemAsync(k, v) {
      assert.match(k, /^[A-Za-z0-9._-]+$/, `secure store key ${k} has a character it refuses`);
      assert.ok(Buffer.byteLength(v) <= 2048, `value for ${k} is over the store's 2 KB guidance`);
      await wait();
      map.set(k, v);
    },
    async deleteItemAsync(k) {
      await wait();
      map.delete(k);
    },
  };
  return { map, store };
}

const CODE = "0123456789abcdef0123456789abcdef";
const CODE2 = "fedcba9876543210fedcba9876543210";

test("put then get and list give the sign-up back", async () => {
  const codes = createSignupCodes(fakeStore().store);
  const saved = await codes.put({ eventId: "abc123", code: CODE, name: "  Ann Lee ", at: "2026-12-20T18:00:00.000Z" });
  assert.deepEqual(saved, { eventId: "abc123", code: CODE, name: "Ann Lee", at: "2026-12-20T18:00:00.000Z" });
  assert.deepEqual(await codes.get("abc123"), saved);
  assert.deepEqual(await codes.list(), [saved]);
  assert.equal(await codes.get("zzz999"), null);
});

test("at defaults to now", async () => {
  const before = Date.now();
  const saved = await createSignupCodes(fakeStore().store).put({ eventId: "abc123", code: CODE, name: "Ann" });
  assert.ok(Date.parse(saved.at) >= before && Date.parse(saved.at) <= Date.now());
});

test("a second sign-up for the same event replaces the first, once in the list", async () => {
  const codes = createSignupCodes(fakeStore().store);
  await codes.put({ eventId: "abc123", code: CODE, name: "Ann" });
  await codes.put({ eventId: "abc123", code: CODE2, name: "Ann L" });
  const list = await codes.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].code, CODE2);
});

test("list is newest first", async () => {
  const codes = createSignupCodes(fakeStore().store);
  await codes.put({ eventId: "aaa111", code: CODE, name: "A", at: "2026-12-01T00:00:00Z" });
  await codes.put({ eventId: "ccc333", code: CODE, name: "C", at: "2026-12-03T00:00:00Z" });
  await codes.put({ eventId: "bbb222", code: CODE, name: "B", at: "2026-12-02T00:00:00Z" });
  assert.deepEqual((await codes.list()).map((e) => e.eventId), ["ccc333", "bbb222", "aaa111"]);
});

test("remove forgets one sign-up and leaves the rest", async () => {
  const { map, store } = fakeStore();
  const codes = createSignupCodes(store);
  await codes.put({ eventId: "aaa111", code: CODE, name: "A" });
  await codes.put({ eventId: "bbb222", code: CODE2, name: "B" });
  await codes.remove("aaa111");
  assert.equal(await codes.get("aaa111"), null);
  assert.deepEqual((await codes.list()).map((e) => e.eventId), ["bbb222"]);
  assert.ok(![...map.values()].some((v) => v.includes(CODE)), "the removed code is still stored");
  await codes.remove("nothere");
  await codes.remove("not an id");
  assert.equal((await codes.list()).length, 1);
});

test("a bad event id or code is refused, and nothing is stored", async () => {
  const { map, store } = fakeStore();
  const codes = createSignupCodes(store);
  assert.throws(() => codes.put({ eventId: "../x", code: CODE, name: "A" }), TypeError);
  assert.throws(() => codes.put({ eventId: "ABC123", code: CODE, name: "A" }), TypeError);
  assert.throws(() => codes.put({ eventId: "abc123", code: "not-a-code", name: "A" }), TypeError);
  assert.throws(() => codes.put({ eventId: "abc123", code: CODE.toUpperCase(), name: "A" }), TypeError);
  assert.equal(map.size, 0);
  assert.equal(await codes.get("../x"), null);
});

test("a long name is cut so the entry fits in one store value", async () => {
  const codes = createSignupCodes(fakeStore().store);
  const saved = await codes.put({ eventId: "abc123", code: CODE, name: "é".repeat(5000) });
  assert.equal(saved.name.length, MAX_NAME);
});

test("broken or tampered entries are left out, not shown", async () => {
  const { map, store } = fakeStore();
  const codes = createSignupCodes(store);
  await codes.put({ eventId: "aaa111", code: CODE, name: "A" });
  await codes.put({ eventId: "bbb222", code: CODE, name: "B" });
  await codes.put({ eventId: "ccc333", code: CODE, name: "C" });
  map.set("runout_signup.aaa111", "{not json");
  map.set("runout_signup.bbb222", JSON.stringify({ eventId: "other1", code: CODE, name: "B", at: "2026-12-01T00:00:00Z" }));
  assert.deepEqual((await codes.list()).map((e) => e.eventId), ["ccc333"]);
  assert.equal(await codes.get("aaa111"), null);
  assert.equal(await codes.get("bbb222"), null);
});

test("many events: the list of ids is kept in parts and reads back whole", async () => {
  const codes = createSignupCodes(fakeStore().store);
  const ids = Array.from({ length: 150 }, (_, i) => `ev${String(i).padStart(6, "0")}`);
  for (const [i, eventId] of ids.entries()) await codes.put({ eventId, code: CODE, name: `P${i}`, at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() });
  const list = await codes.list();
  assert.equal(list.length, 150);
  assert.equal(list[0].eventId, ids[149]);
});

test("changes made at the same moment don't drop each other", async () => {
  const codes = createSignupCodes(fakeStore({ delayMs: 3 }).store);
  const ids = Array.from({ length: 12 }, (_, i) => `ev${String(i).padStart(4, "0")}`);
  await Promise.all(ids.map((eventId) => codes.put({ eventId, code: CODE, name: eventId })));
  assert.equal((await codes.list()).length, 12);
  await Promise.all([codes.remove(ids[0]), codes.put({ eventId: "new001", code: CODE2, name: "N" }), codes.remove(ids[1])]);
  const after = (await codes.list()).map((e) => e.eventId).sort();
  assert.deepEqual(after, [...ids.slice(2), "new001"].sort());
});

test("two instances on the same store share one queue", async () => {
  const { store } = fakeStore({ delayMs: 3 });
  const a = createSignupCodes(store);
  const b = createSignupCodes(store);
  await Promise.all([a.put({ eventId: "aaa111", code: CODE, name: "A" }), b.put({ eventId: "bbb222", code: CODE, name: "B" })]);
  assert.equal((await a.list()).length, 2);
});

test("a failed write doesn't stop later changes", async () => {
  const { store } = fakeStore();
  let failNext = true;
  const flaky: KeyStore = {
    ...store,
    async setItemAsync(k, v) {
      if (failNext) {
        failNext = false;
        throw new Error("keychain locked");
      }
      return store.setItemAsync(k, v);
    },
  };
  const codes = createSignupCodes(flaky);
  await assert.rejects(codes.put({ eventId: "aaa111", code: CODE, name: "A" }), /keychain locked/);
  await codes.put({ eventId: "bbb222", code: CODE, name: "B" });
  assert.deepEqual((await codes.list()).map((e) => e.eventId), ["bbb222"]);
});
