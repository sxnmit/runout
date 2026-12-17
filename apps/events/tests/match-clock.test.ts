import test from "node:test";
import assert from "node:assert/strict";

// A stand-in for the browser's localStorage, installed before the module loads.
class FakeStorage {
  items = new Map<string, string>();
  full = false;
  get length() {
    return this.items.size;
  }
  key(i: number) {
    return [...this.items.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.items.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (this.full) throw new Error("QuotaExceededError");
    this.items.set(k, v);
  }
  removeItem(k: string) {
    this.items.delete(k);
  }
}
const storage = new FakeStorage();
Object.assign(globalThis, { localStorage: storage });

const { forgetOld, loadLimit, loadWatch, saveLimit, saveWatch } = await import("../lib/match-clock.ts");
const { watchTables } = await import("@runout/domain/match-clock");
const { lastHeard, noteHeard } = await import("../lib/heard.ts");

const DAY = 24 * 60 * 60_000;
const T0 = Date.UTC(2026, 11, 17, 1, 0, 0);
const running = {
  status: "running" as const,
  round: 1,
  matches: [{ id: "m1", round: 1, a: "p1", b: "p2", table: 1, winner: null }],
};

test("the limit is 20 minutes until the director changes it, and a change is kept on the device", () => {
  assert.equal(loadLimit(), 20);
  assert.deepEqual(saveLimit(30), { ok: true });
  assert.equal(storage.getItem("runout:long-match-min"), "30");
  assert.equal(loadLimit(), 30);
  // Out of range: refused with a reason, and the old limit stays.
  assert.deepEqual(saveLimit(2), { ok: false, error: "Pick between 5 and 240 minutes." });
  assert.equal(loadLimit(), 30);
  // A hand-edited or broken value falls back to the default rather than flagging everything.
  storage.setItem("runout:long-match-min", '"abc"');
  assert.equal(loadLimit(), 20);
  storage.setItem("runout:long-match-min", "1");
  assert.equal(loadLimit(), 20);
});

test("a full storage refuses the limit in plain words", () => {
  storage.full = true;
  try {
    assert.deepEqual(saveLimit(25), { ok: false, error: "This phone could not keep that setting. Free up storage and try again." });
  } finally {
    storage.full = false;
  }
});

test("the times are kept per event and come back after a reload", () => {
  const w = watchTables(null, running, T0, true, null);
  saveWatch("ev1", w);
  assert.deepEqual(JSON.parse(storage.getItem("runout:tables-seen:ev1")!), w);
  assert.equal(loadWatch("ev2"), null);
  assert.deepEqual(loadWatch("ev1"), w);
});

test("a broken record is ignored, and a full storage still keeps the times for this visit", () => {
  storage.setItem("runout:tables-seen:broken", "{not json");
  assert.equal(loadWatch("broken"), null);
  storage.full = true;
  try {
    const w = watchTables(null, running, T0, true, null);
    saveWatch("ev3", w);
    assert.deepEqual(loadWatch("ev3"), w);
  } finally {
    storage.full = false;
  }
});

test("records nothing has looked at for two weeks are cleaned up, the open event's never", () => {
  saveWatch("old", watchTables(null, running, T0 - 15 * DAY, true, null));
  saveWatch("recent", watchTables(null, running, T0 - 3 * DAY, true, null));
  saveWatch("open", watchTables(null, running, T0 - 30 * DAY, true, null));
  storage.setItem("runout:tables-seen:junk", "[]");
  storage.setItem("runout:t:old", "{}");
  forgetOld(T0, "open");
  assert.equal(storage.getItem("runout:tables-seen:old"), null);
  assert.equal(storage.getItem("runout:tables-seen:junk"), null);
  assert.notEqual(storage.getItem("runout:tables-seen:recent"), null);
  assert.notEqual(storage.getItem("runout:tables-seen:open"), null);
  // Only the clock's own records: the event itself is never touched.
  assert.equal(storage.getItem("runout:t:old"), "{}");
  assert.equal(loadWatch("old"), null);
});

test("the time an event was last heard from the database is kept per event, and only moves forward", () => {
  assert.equal(lastHeard("ev-heard"), null);
  noteHeard("ev-heard", T0 + 5000);
  // A slow answer to an older question arrives later: it doesn't take the time back.
  noteHeard("ev-heard", T0 + 1000);
  assert.equal(lastHeard("ev-heard"), T0 + 5000);
  noteHeard("ev-heard", T0 + 9000);
  assert.equal(lastHeard("ev-heard"), T0 + 9000);
  assert.equal(lastHeard("ev-other"), null);
});
