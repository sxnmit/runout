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
import { LIST_NOTE, canCancelHere, cancelPath } from "../lib/my-signups-cancel.ts";
import { dataUrl, fileUrl, loadModule, Mini, nodes, reactStub, text, type El } from "./mini-react.ts";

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

// Cancelling from My sign-ups (audit gap: the list said "ask the host", though the
// player can cancel on the event's own sign-up page).

test("Cancel my spot is offered while the sign-up page can still cancel: before the start, while on a list", () => {
  assert.equal(canCancelHere(undefined), true, "not checked yet: this device did sign up");
  for (const kind of ["in", "maybe", "waiting", "listed"] as const) {
    for (const phase of ["open", "closed"] as const) assert.equal(canCancelHere({ kind, phase, waiting: 1 } as never), true, `${kind} ${phase}`);
    assert.equal(canCancelHere({ kind, phase: "started", waiting: 1 } as never), false, `${kind} started`);
  }
  for (const s of [{ kind: "gone" }, { kind: "finished" }, { kind: "off", phase: "open" }]) assert.equal(canCancelHere(s as never), false, s.kind);
  assert.equal(cancelPath("ab c1"), "/join/ab%20c1");
  assert.doesNotMatch(LIST_NOTE, /ask the host/);
  assert.match(LIST_NOTE, /Cancel my spot/);
});

test("each row links Cancel my spot to its own event's sign-up page, and only where it can still cancel", async () => {
  const holder: { current: Mini | null } = { current: null };
  const react = reactStub(holder);
  const g = globalThis as Record<string, unknown>;
  g.__mySignupsEntries = [
    signup("evOpen", 3, { eventName: "Open night", last: { state: { kind: "in", phase: "open" }, checkedAt: 1 } }),
    signup("evStarted", 2, { eventName: "Started night", last: { state: { kind: "in", phase: "started" }, checkedAt: 1 } }),
    signup("evOff", 1, { eventName: "Off night", last: { state: { kind: "off", phase: "open" }, checkedAt: 1 } }),
  ];
  const mod = await loadModule<{ default: () => El }>("components/my-signups.tsx", {
    ...react,
    "@runout/ui": dataUrl(`export function Logo() { return null; } export function ThemeToggle() { return null; }`),
    "@/components/ui": dataUrl(`export const formatDate = (d) => d;`),
    "@/lib/hydrated": dataUrl(`export const useHydrated = () => true;`),
    "@/lib/my-signups": dataUrl(`export const readMySignups = () => globalThis.__mySignupsEntries;`),
    "@/lib/use-my-signups": dataUrl(`export const useMySignups = () => ({ entries: globalThis.__mySignupsEntries, failed: new Set(), problem: null, remove() {}, removeAll() {} });`),
    "@/lib/my-signups-cancel": fileUrl("lib/my-signups-cancel.ts"),
    "@/app/my-signups.css": dataUrl(""),
  });
  const m = new Mini(() => ({ type: mod.default, props: {} }));
  holder.current = m;
  m.render();
  const cancels = nodes(m.tree).filter((x) => x.type === "a" && text(x) === "Cancel my spot");
  assert.deepEqual(
    cancels.map((x) => [x.props.href, x.props["aria-label"]]),
    [["/join/evOpen", "Cancel my spot at Open night"]],
    "only the open event's row offers it, pointing at that event",
  );
  assert.doesNotMatch(text(m.tree), /ask the host for that/);
  assert.match(text(m.tree), /tap Cancel my spot/);
});
