import assert from "node:assert/strict";
import test from "node:test";
import { listenForTaps, tapPath, type PushNative } from "../lib/push.ts";

/** A phone stand-in whose taps the test fires. */
function fakeNative(first: unknown | null = null) {
  const listeners = new Set<(data: unknown) => void>();
  let firstReads = 0;
  const native: PushNative = {
    permission: async () => "granted",
    request: async () => "granted",
    token: async () => null,
    setupChannel: async () => undefined,
    openSettings: async () => undefined,
    onTap(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async firstTap() {
      firstReads++;
      return first;
    },
  };
  return { native, tap: (data: unknown) => listeners.forEach((l) => l(data)), listeners, firstReads: () => firstReads };
}

const tick = () => new Promise((r) => setImmediate(r));

test("a table call opens the event on that match; a waiting-list one opens the event", () => {
  assert.equal(tapPath({ kind: "table", eventId: "abc123", matchId: "r2-m4", table: 3 }), "/event/abc123?match=r2-m4");
  assert.equal(tapPath({ kind: "promoted", eventId: "abc123" }), "/event/abc123");
});

test("ids are encoded in the path", () => {
  // Only ids the contract allows get through, so nothing in them needs encoding today; the
  // path still passes them through encodeURIComponent.
  assert.equal(tapPath({ kind: "table", eventId: "abc123", matchId: "A_b-9", table: 1 }), "/event/abc123?match=A_b-9");
});

test("data we didn't send is ignored", () => {
  const bad: unknown[] = [
    null,
    undefined,
    "abc123",
    {},
    { kind: "table", eventId: "abc123" },
    { kind: "table", eventId: "abc123", matchId: "m1", table: 0 },
    { kind: "table", eventId: "abc123", matchId: "m1", table: 2.5 },
    { kind: "table", eventId: "abc123", matchId: "../../account", table: 1 },
    { kind: "table", eventId: "ABC", matchId: "m1", table: 1 },
    { kind: "promoted", eventId: "abc123/../../account" },
    { kind: "promoted", eventId: "https://evil.example" },
    { kind: "open-url", eventId: "abc123", url: "https://evil.example" },
    { experienceId: "@someone/other-app", body: "hi" },
  ];
  for (const data of bad) assert.equal(tapPath(data), null, JSON.stringify(data));
});

test("taps while running open their path; foreign taps do nothing", () => {
  const f = fakeNative();
  const opened: string[] = [];
  const stop = listenForTaps(f.native, (p) => opened.push(p));
  f.tap({ kind: "table", eventId: "abc123", matchId: "m1", table: 3 });
  f.tap({ kind: "nope" });
  f.tap({ kind: "promoted", eventId: "def456" });
  assert.deepEqual(opened, ["/event/abc123?match=m1", "/event/def456"]);
  stop();
  f.tap({ kind: "promoted", eventId: "abc123" });
  assert.equal(opened.length, 2, "nothing opens after the unsubscribe");
  assert.equal(f.listeners.size, 0);
});

test("the tap that opened the app is handled once, however often the root mounts", async () => {
  const f = fakeNative({ kind: "promoted", eventId: "abc123" });
  const opened: string[] = [];
  const stop1 = listenForTaps(f.native, (p) => opened.push(`first:${p}`));
  // React's strict mode unmounts and mounts again straight away.
  stop1();
  const stop2 = listenForTaps(f.native, (p) => opened.push(`second:${p}`));
  await tick();
  assert.deepEqual(opened, ["second:/event/abc123"]);
  stop2();
  const stop3 = listenForTaps(f.native, (p) => opened.push(`third:${p}`));
  await tick();
  assert.equal(f.firstReads(), 1);
  assert.equal(opened.length, 1);
  stop3();
});

test("a first tap with foreign data, none at all, or a read that fails opens nothing", async () => {
  for (const first of [{ kind: "nope" }, null]) {
    const f = fakeNative(first);
    const opened: string[] = [];
    const stop = listenForTaps(f.native, (p) => opened.push(p));
    await tick();
    assert.deepEqual(opened, []);
    stop();
  }
  const f = fakeNative();
  f.native.firstTap = () => Promise.reject(new Error("no module"));
  const opened: string[] = [];
  const stop = listenForTaps(f.native, (p) => opened.push(p));
  await tick();
  assert.deepEqual(opened, []);
  stop();
});
