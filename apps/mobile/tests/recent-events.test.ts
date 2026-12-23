import assert from "node:assert/strict";
import test from "node:test";
import { createRecentEvents, MAX_NAME, MAX_RECENT } from "../lib/recent-events.ts";
import type { KeyStore } from "../lib/session-store.ts";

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

/** A clock that moves a minute on each read, so every note has its own time. */
function ticking(start = Date.parse("2026-12-22T20:00:00Z")) {
  let t = start;
  return () => new Date((t += 60_000));
}

test("PH5-2: two opened events show newest first", async () => {
  const recent = createRecentEvents(fakeStore().store, ticking());
  await recent.note({ eventId: "first1" });
  await recent.note({ eventId: "second2" });
  assert.deepEqual(
    (await recent.list()).map((e) => e.eventId),
    ["second2", "first1"],
  );
});

test("PH5-2: opening an event again moves it to the top, once", async () => {
  const recent = createRecentEvents(fakeStore().store, ticking());
  await recent.note({ eventId: "aaaaaa", name: "Tuesday 9-ball" });
  await recent.note({ eventId: "bbbbbb" });
  await recent.note({ eventId: "aaaaaa" });
  const list = await recent.list();
  assert.deepEqual(
    list.map((e) => e.eventId),
    ["aaaaaa", "bbbbbb"],
  );
  assert.equal(list[0].name, "Tuesday 9-ball", "a note without a name keeps the saved one");
});

test("PH5-2: Clear empties the list", async () => {
  const { store, map } = fakeStore();
  const recent = createRecentEvents(store, ticking());
  await recent.note({ eventId: "aaaaaa" });
  await recent.clear();
  assert.deepEqual(await recent.list(), []);
  assert.equal([...map.keys()].filter((k) => k.includes("recent")).length, 0, "nothing of the list is left in the store");
});

test("describe fills in the name and day without moving the event", async () => {
  const recent = createRecentEvents(fakeStore().store, ticking());
  await recent.note({ eventId: "aaaaaa" });
  await recent.note({ eventId: "bbbbbb" });
  await recent.describe("aaaaaa", { name: "  Friday Lives  ", date: "2026-12-26" });
  await recent.describe("cccccc", { name: "Not there", date: null });
  const list = await recent.list();
  assert.deepEqual(
    list.map((e) => [e.eventId, e.name, e.date]),
    [
      ["bbbbbb", null, null],
      ["aaaaaa", "Friday Lives", "2026-12-26"],
    ],
  );
});

test("the list keeps the newest MAX_RECENT and cuts long names", async () => {
  const recent = createRecentEvents(fakeStore().store, ticking());
  for (let i = 0; i < MAX_RECENT + 5; i++) await recent.note({ eventId: `ev${String(i).padStart(4, "0")}`, name: "x".repeat(MAX_NAME + 50) });
  const list = await recent.list();
  assert.equal(list.length, MAX_RECENT);
  assert.equal(list[0].eventId, `ev${String(MAX_RECENT + 4).padStart(4, "0")}`);
  assert.equal(list[0].name?.length, MAX_NAME);
});

test("ids that aren't event ids, and bad days, are not saved", async () => {
  const recent = createRecentEvents(fakeStore().store, ticking());
  assert.equal(await recent.note({ eventId: "../../x" }), null);
  assert.equal(await recent.note({ eventId: "A" }), null);
  await recent.note({ eventId: "aaaaaa", date: "next friday" });
  assert.deepEqual(
    (await recent.list()).map((e) => [e.eventId, e.date]),
    [["aaaaaa", null]],
  );
});

test("a broken or tampered list reads as empty or keeps only whole entries", async () => {
  const { store, map } = fakeStore();
  const recent = createRecentEvents(store, ticking());
  await recent.note({ eventId: "aaaaaa" });
  const key = [...map.keys()].find((k) => k.endsWith(".0")) as string;
  map.set(key, "{not json");
  assert.deepEqual(await recent.list(), []);
  map.set(key, JSON.stringify([{ eventId: "bbbbbb", at: "2026-12-22T10:00:00.000Z", name: 7 }, { eventId: "<script>", at: "2026-12-22T10:00:00.000Z" }, "x", null]));
  assert.deepEqual(await recent.list(), [{ eventId: "bbbbbb", name: null, date: null, at: "2026-12-22T10:00:00.000Z" }]);
});

test("notes made at the same time all land (one queue per store)", async () => {
  const { store } = fakeStore({ delayMs: 3 });
  const recent = createRecentEvents(store, ticking());
  const ids = ["aaaaaa", "bbbbbb", "cccccc", "dddddd", "eeeeee"];
  await Promise.all(ids.map((eventId) => recent.note({ eventId })));
  assert.deepEqual((await recent.list()).map((e) => e.eventId).sort(), ids);
});

test("the recent list never writes outside its own keys (sign-up codes untouched)", async () => {
  const { store, map } = fakeStore();
  map.set("runout_signup.aaaaaa", "kept");
  const recent = createRecentEvents(store, ticking());
  await recent.note({ eventId: "aaaaaa" });
  await recent.clear();
  assert.equal(map.get("runout_signup.aaaaaa"), "kept");
});
