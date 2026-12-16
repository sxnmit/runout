import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_ENTRIES,
  MY_SIGNUPS_KEY,
  parseMySignups,
  readMySignups,
  serializeMySignups,
  updateMySignups,
  withoutEvent,
  withSignup,
  withState,
  writeMySignups,
  type KeyValue,
  type MySignupEntry,
} from "../lib/my-signups.ts";

/** A stand-in for the browser's localStorage. */
function memory(initial: Record<string, string> = {}): KeyValue & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

const signup = (eventId: string, at: number, over: Partial<MySignupEntry> = {}): MySignupEntry => ({
  eventId,
  eventName: "9-Ball Lives",
  eventDate: "2026-12-19",
  name: "Ann Lee",
  signedUpAt: at,
  reply: "confirmed",
  ...over,
});

test("the list is stored under its own key, apart from the details the sign-up form remembers", () => {
  assert.equal(MY_SIGNUPS_KEY, "runout:me:signups");
  const store = memory({ "runout:me": JSON.stringify({ name: "Ann Lee", phone: "(416) 555-0199" }) });
  writeMySignups([signup("abc123", 1)], store);
  assert.deepEqual([...store.data.keys()].sort(), ["runout:me", "runout:me:signups"]);
  assert.equal(readMySignups(store)[0].eventId, "abc123");
});

test("a stored entry holds the event, the name typed and the answer, and never a phone or email", () => {
  const store = memory();
  updateMySignups((now) => withSignup(now, signup("abc123", 1)), store);
  const raw = store.data.get(MY_SIGNUPS_KEY) ?? "";
  assert.deepEqual(Object.keys(JSON.parse(raw).entries[0]).sort(), ["eventDate", "eventId", "eventName", "name", "reply", "signedUpAt"]);
  // Fields nobody should have stored are dropped on the way in.
  const tampered = JSON.stringify({ v: 1, entries: [{ ...signup("abc123", 1), phone: "4165550199", email: "ann@example.com" }] });
  const [entry] = parseMySignups(tampered);
  assert.equal("phone" in entry || "email" in entry, false);
});

test("events come newest sign-up first, one row per event", () => {
  let list: MySignupEntry[] = [];
  list = withSignup(list, signup("first1", 1000));
  list = withSignup(list, signup("second", 2000));
  assert.deepEqual(
    list.map((e) => e.eventId),
    ["second", "first1"],
  );
  // Signing up again for the same event replaces the row (someone else on this phone, or after being taken off).
  list = withSignup(list, signup("first1", 3000, { name: "Bo Diaz", reply: "waitlisted" }));
  assert.deepEqual(
    list.map((e) => [e.eventId, e.name, e.reply]),
    [
      ["first1", "Bo Diaz", "waitlisted"],
      ["second", "Ann Lee", "confirmed"],
    ],
  );
});

test("'already on the list' for the same name keeps what this device knew", () => {
  const known = withState([signup("abc123", 1000)], "abc123", { kind: "in", phase: "open" }, 1500);
  const after = withSignup(known, signup("abc123", 2000, { name: " ann  LEE ", reply: "listed" }));
  assert.equal(after[0].reply, "confirmed");
  assert.equal(after[0].signedUpAt, 1000);
  assert.deepEqual(after[0].last, { state: { kind: "in", phase: "open" }, checkedAt: 1500 });
  // A different name is a different person's sign-up: it replaces the row.
  const other = withSignup(known, signup("abc123", 2000, { name: "Bo Diaz", reply: "listed" }));
  assert.equal(other[0].name, "Bo Diaz");
  assert.equal(other[0].last, undefined);
});

test("the last state seen and when are kept, so the page can show them offline", () => {
  const list = withState([signup("abc123", 1), signup("def456", 2)], "abc123", { kind: "waiting", phase: "open", waiting: 2 }, 5000);
  const back = parseMySignups(serializeMySignups(list));
  assert.deepEqual(back.find((e) => e.eventId === "abc123")?.last, { state: { kind: "waiting", phase: "open", waiting: 2 }, checkedAt: 5000 });
  assert.equal(back.find((e) => e.eventId === "def456")?.last, undefined);
});

test("an unsure name match is kept as unsure, so the next check doesn't flip it back to 'in'", () => {
  const list = withState([signup("abc123", 1)], "abc123", { kind: "maybe", phase: "closed" }, 6000);
  assert.deepEqual(parseMySignups(serializeMySignups(list))[0].last, { state: { kind: "maybe", phase: "closed" }, checkedAt: 6000 });
});

test("removing an event takes only that row, and removing the last one clears the key", () => {
  const store = memory();
  writeMySignups([signup("abc123", 1), signup("def456", 2)], store);
  updateMySignups((now) => withoutEvent(now, "abc123"), store);
  assert.deepEqual(
    readMySignups(store).map((e) => e.eventId),
    ["def456"],
  );
  updateMySignups((now) => withoutEvent(now, "def456"), store);
  assert.equal(store.data.has(MY_SIGNUPS_KEY), false);
});

test("an update reads the list again first, so a sign-up made in another tab is kept", () => {
  const store = memory();
  writeMySignups([signup("abc123", 1)], store);
  // Another tab adds a sign-up after this page read the list.
  writeMySignups([signup("abc123", 1), signup("def456", 2)], store);
  updateMySignups((now) => withState(now, "abc123", { kind: "finished" }, 9), store);
  assert.deepEqual(readMySignups(store).map((e) => e.eventId).sort(), ["abc123", "def456"]);
});

test("damaged or foreign data gives an empty or shorter list, never a broken page", () => {
  for (const raw of [null, "", "not json", "[]", "{}", JSON.stringify({ v: 2, entries: [] }), JSON.stringify({ v: 1, entries: "x" })]) {
    assert.deepEqual(parseMySignups(raw), [], String(raw));
  }
  const mixed = JSON.stringify({
    v: 1,
    entries: [
      signup("abc123", 1),
      { ...signup("BAD ID", 2) },
      { ...signup("def456", 3), reply: "maybe" },
      { ...signup("ghi789", 4), signedUpAt: "yesterday" },
      { ...signup("jkl012", 5), last: { state: { kind: "in", phase: "sideways" }, checkedAt: 7 } },
      { ...signup("mno345", 6), cancelCode: "not-a-code" },
    ],
  });
  const list = parseMySignups(mixed);
  assert.deepEqual(
    list.map((e) => e.eventId),
    ["mno345", "jkl012", "abc123"],
  );
  assert.equal(list[1].last, undefined);
  assert.equal(list[0].cancelCode, undefined);
});

test("a private code from PR #137 is kept only in its exact shape", () => {
  const code = "0123456789abcdef0123456789abcdef";
  const [entry] = parseMySignups(JSON.stringify({ v: 1, entries: [{ ...signup("abc123", 1), cancelCode: code }] }));
  assert.equal(entry.cancelCode, code);
});

test("the list keeps the newest events up to its limit", () => {
  let list: MySignupEntry[] = [];
  for (let i = 0; i < MAX_ENTRIES + 5; i++) list = withSignup(list, signup(`event${String(i).padStart(3, "0")}`, i + 1));
  assert.equal(list.length, MAX_ENTRIES);
  assert.equal(list[0].eventId, `event${String(MAX_ENTRIES + 4).padStart(3, "0")}`);
  assert.equal(parseMySignups(serializeMySignups(list)).length, MAX_ENTRIES);
});

test("blocked storage reads as an empty list and a write says it failed", () => {
  const blocked: KeyValue = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {
      throw new Error("blocked");
    },
  };
  assert.deepEqual(readMySignups(blocked), []);
  assert.equal(writeMySignups([signup("abc123", 1)], blocked), false);
  assert.equal(writeMySignups([signup("abc123", 1)], null), false);
});
