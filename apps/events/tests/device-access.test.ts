// lib/device-access.ts: linking what this browser made, linking everything it holds on a tap,
// and "Get my events back", against a fake access client and a fake localStorage.

import test from "node:test";
import assert from "node:assert/strict";
import type { AccessClient } from "@runout/api/access-client";
import type { RecoveredThing } from "@runout/api/access-contract";
import { autoLink, CAPPED, DEVICE_ID, deviceName, keepEventCopy, linkAll, linkMessage, linkOne, markMadeHere, openPath, ownedLine, recoverHere, recoverMessage, type CopyDeps, type Deps, type Held, type KV } from "../lib/device-access.ts";
import { MAX_RECOVERED } from "@runout/api/access-contract";

const DEVICE_KEY = `rk1_${"D".repeat(43)}`;

function memory(): KV & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, String(v)), removeItem: (k) => void map.delete(k) };
}

type Call = [string, ...unknown[]];
function fakeClient(answers: { claim?: (kind: string, id: string, key: string) => unknown; recover?: unknown } = {}) {
  const calls: Call[] = [];
  const ok = <T,>(data: T) => ({ ok: true as const, data });
  const client = {
    claim: async (kind: string, id: string, key: string) => {
      calls.push(["claim", kind, id, key]);
      return (answers.claim?.(kind, id, key) ?? ok({ status: "claimed" })) as never;
    },
    recover: async (device: string, deviceId: string | null) => {
      calls.push(["recover", device, deviceId]);
      return (answers.recover ?? ok({ deviceId: "dev-1", things: [] })) as never;
    },
    list: async () => ok({ devices: [], owned: [] }),
    removeDevice: async () => ok({ removed: true as const }),
  } as unknown as AccessClient;
  return { client, calls };
}

function deps(all: Omit<Partial<Deps>, "held"> & { held?: Held } = {}) {
  const { held: heldHere, ...over } = all;
  const kv = memory();
  const kept: unknown[] = [];
  const { client, calls } = fakeClient();
  const d: Deps = {
    kv,
    client: async () => client,
    held: () => heldHere ?? { events: [], leagues: [], teams: [] },
    keepEvent: async (id, key) => {
      kept.push(["event", id, key]);
      return true;
    },
    keepLeague: (l) => (kept.push(["league", l]), true),
    keepTeam: (t) => (kept.push(["team", t]), true),
    ...over,
  };
  return { d, kv, kept, calls };
}

test("autoLink: only what this browser made, once, and only when signed in", async () => {
  const { d, kv, calls } = deps();
  assert.equal(await autoLink(d, "event", "ev1abc", "own-key-0123456789"), "skipped", "not made here: a co-director's link is never linked");
  assert.equal(calls.length, 0);
  markMadeHere(kv, "event", "ev1abc");
  assert.equal(await autoLink({ ...d, client: async () => null }, "event", "ev1abc", "own-key-0123456789"), "later", "signed out: tried again later");
  assert.equal(await autoLink(d, "event", "ev1abc", "own-key-0123456789"), "linked");
  assert.deepEqual(calls, [["claim", "event", "ev1abc", "own-key-0123456789"]]);
  assert.equal(await autoLink(d, "event", "ev1abc", "own-key-0123456789"), "skipped", "once");
  assert.equal(calls.length, 1);
  markMadeHere(kv, "league", "L1");
  assert.equal(await autoLink(d, "league", "L1", DEVICE_KEY), "skipped", "a device key is owned already");
});

test("autoLink: taken or wrong key stops asking; no answer asks again next time", async () => {
  const { d, kv } = deps();
  const offline = fakeClient({ claim: () => ({ ok: false, code: "offline", message: "x", field: null, status: 0 }) });
  markMadeHere(kv, "team", "T1");
  assert.equal(await autoLink({ ...d, client: async () => offline.client }, "team", "T1", "captain-code-0123456789"), "later");
  assert.equal(await autoLink({ ...d, client: async () => offline.client }, "team", "T1", "captain-code-0123456789"), "later");
  assert.equal(offline.calls.length, 2);
  const taken = fakeClient({ claim: () => ({ ok: false, code: "conflict", message: "x", field: "id", status: 409 }) });
  assert.equal(await autoLink({ ...d, client: async () => taken.client }, "team", "T1", "captain-code-0123456789"), "skipped");
  assert.equal(await autoLink({ ...d, client: async () => taken.client }, "team", "T1", "captain-code-0123456789"), "skipped");
  assert.equal(taken.calls.length, 1);
});

test("linkAll: links only what this browser made, without asking; everything else waits for its own tap", async () => {
  const held: Held = {
    events: [{ id: "ev1abc", name: "A", key: "key-a-0123456789" }, { id: "ev2abc", name: "B", key: DEVICE_KEY }, { id: "ev3abc", name: "C", key: "key-c-0123456789" }, { id: "ev4abc", name: "From a link", key: "key-d-0123456789" }],
    leagues: [{ id: "L1", name: "L", key: "league-key-0123456789" }],
    teams: [{ teamId: "T1", leagueId: "L1", seasonId: "S1", name: "Sharks", captainCode: "captain-0123456789" }, { teamId: "T2", leagueId: "L1", seasonId: "S1", name: "Player only" }, { teamId: "T3", leagueId: "L1", seasonId: "S1", name: "Passed on", captainCode: "captain-3-0123456789" }],
  };
  const answers = { "ev1abc": { ok: true, data: { status: "claimed" } }, "ev3abc": { ok: false, code: "conflict", message: "taken", field: "id", status: 409 }, L1: { ok: true, data: { status: "already" } }, T1: { ok: false, code: "offline", message: "x", field: null, status: 0 } } as Record<string, unknown>;
  const fake = fakeClient({ claim: (_k, id) => answers[id] });
  const { d, kv } = deps({ held, client: async () => fake.client });
  for (const [kind, id] of [["event", "ev1abc"], ["event", "ev2abc"], ["event", "ev3abc"], ["league", "L1"], ["team", "T1"]] as const) markMadeHere(kv, kind, id);
  const r = await linkAll(d);
  assert.deepEqual(fake.calls.map((c) => c[2]), ["ev1abc", "ev3abc", "L1", "T1"], "made here only, never a device key");
  assert.ok(!("error" in r));
  assert.deepEqual([r.linked, r.already, r.taken, r.failed], [1, 1, 1, 1]);
  assert.equal(r.message, "Linked 1 to your account. 1 was linked already. 1 is linked to another account. Their keys still work here. 1 couldn't be linked just now. Try again in a moment.");
  assert.deepEqual(r.others, [{ kind: "event", id: "ev4abc", name: "From a link" }, { kind: "team", id: "T3", name: "Passed on" }], "named, with no key");
  assert.ok(!JSON.stringify(r.others).includes("key-d"), "no key leaves the browser's storage in the list");

  // Each of the others links only on its own tap, and then stops being offered.
  const one = await linkOne(d, "event", "ev4abc");
  assert.deepEqual(one, { ok: true, message: "From a link is linked to your account." });
  assert.deepEqual(fake.calls.at(-1), ["claim", "event", "ev4abc", "key-d-0123456789"]);
  const again = await linkAll(d);
  assert.ok(!("error" in again));
  assert.deepEqual(again.others.map((o) => o.id), ["T3"]);
  assert.deepEqual(await linkOne(d, "event", "nope99"), { ok: false, message: "This browser no longer holds its key." });
  const taken = fakeClient({ claim: () => ({ ok: false, code: "conflict", message: "taken", field: "id", status: 409 }) });
  assert.deepEqual(await linkOne({ ...d, client: async () => taken.client }, "team", "T3"), { ok: false, message: "Passed on is linked to another account. Its key still works here." });

  const noAccount = fakeClient({ claim: () => ({ ok: false, code: "conflict", message: "Finish making your Runout account first, then try again.", field: "account", status: 409 }) });
  assert.deepEqual(await linkAll({ ...d, client: async () => noAccount.client }), { error: "Finish making your Runout account first, then try again." });
  assert.deepEqual(await linkAll({ ...d, client: async () => null }), { error: "Sign in first." });
  assert.deepEqual(await linkOne({ ...d, client: async () => null }, "team", "T3"), { ok: false, message: "Sign in first." });
  assert.equal(linkMessage({ linked: 0, already: 0, taken: 0, failed: 0 }), "Nothing made on this browser to link.");
});

test("keepEventCopy: a second recovery keeps this browser's copy, unsent changes and undo, and only swaps the key", async () => {
  type T = { id: string; name: string };
  const slots = new Map<string, Parameters<CopyDeps<T>["save"]>[0]>();
  const fetched: string[] = [];
  const server: Record<string, { t: T; rev: number }> = { ev1abc: { t: { id: "ev1abc", name: "Server copy" }, rev: 7 }, ev2abc: { t: { id: "ev2abc", name: "New here" }, rev: 3 } };
  const cd: CopyDeps<T> = {
    fetch: async (id, key) => (fetched.push(`${id}:${key}`), key.startsWith("rk1_") ? (server[id] ?? null) : null),
    load: (id) => slots.get(id) ?? null,
    save: (saved) => (slots.set(saved.t.id, saved), true),
  };
  const older = `rk1_${"o".repeat(43)}`;
  const newer = `rk1_${"n".repeat(43)}`;
  slots.set("ev1abc", { t: { id: "ev1abc", name: "Results not sent yet" }, key: older, undo: [{ id: "ev1abc", name: "before" }], rev: 5, unsent: true });
  assert.equal(await keepEventCopy(cd, "ev1abc", newer), true);
  assert.deepEqual(slots.get("ev1abc"), { t: { id: "ev1abc", name: "Results not sent yet" }, key: newer, undo: [{ id: "ev1abc", name: "before" }], rev: 5, unsent: true });
  assert.deepEqual(fetched, [`ev1abc:${newer}`], "the new key is checked with the server first");
  // No copy here: the server's, with no undo and nothing unsent.
  assert.equal(await keepEventCopy(cd, "ev2abc", newer), true);
  assert.deepEqual(slots.get("ev2abc"), { t: { id: "ev2abc", name: "New here" }, key: newer, undo: [], rev: 3, unsent: false });
  // A key the server refuses keeps nothing and changes nothing.
  assert.equal(await keepEventCopy(cd, "ev1abc", "not-a-device-key-0123"), false);
  assert.equal(slots.get("ev1abc")?.key, newer);
  assert.equal(await keepEventCopy(cd, "ev9abc", newer), false);
  // The same key again: nothing to do.
  fetched.length = 0;
  assert.equal(await keepEventCopy(cd, "ev1abc", newer), true);
  assert.deepEqual(fetched, []);
});

test("recoverHere: keeps each fresh key where its own key would go, never over a key this browser holds", async () => {
  const things: RecoveredThing[] = [
    { kind: "event", id: "ev1abc", name: "Friday", key: `rk1_${"1".repeat(43)}`, eventKind: "lives" },
    { kind: "event", id: "ev2abc", name: "Teams", key: `rk1_${"2".repeat(43)}`, eventKind: "team" },
    { kind: "event", id: "ev3abc", name: "Gone", key: `rk1_${"3".repeat(43)}` },
    { kind: "league", id: "L1", name: "Tuesday", key: `rk1_${"4".repeat(43)}` },
    { kind: "team", id: "T1", name: "Sharks", key: `rk1_${"5".repeat(43)}`, leagueId: "L1", seasonId: "S1" },
  ];
  const fake = fakeClient({ recover: { ok: true, data: { deviceId: "dev-9", things } } });
  const held: Held = { events: [{ id: "ev2abc", name: "Teams", key: "own-team-key-0123456789" }], leagues: [], teams: [] };
  const { d, kv, kept } = deps({ held, client: async () => fake.client, keepEvent: async (id, key) => (kept.push(["event", id, key]), id !== "ev3abc") });
  const r = await recoverHere(d);
  assert.ok(!("error" in r));
  assert.deepEqual(fake.calls, [["recover", "browser", null]]);
  assert.equal(kv.getItem(DEVICE_ID), "dev-9");
  assert.deepEqual(kept, [
    ["event", "ev1abc", things[0].key],
    ["event", "ev3abc", things[2].key],
    ["league", { id: "L1", name: "Tuesday", key: things[3].key }],
    ["team", { leagueId: "L1", seasonId: "S1", teamId: "T1", name: "Sharks", captainCode: things[4].key }],
  ], "ev2abc keeps this browser's own key and copy");
  assert.equal(r.message, "Got back 2 events, 1 league and 1 team on this browser. 1 event couldn't be loaded just now; try again in a moment.");
  // The same browser again names its device, so it gets new keys in place of the old.
  await recoverHere(d);
  assert.deepEqual(fake.calls[1], ["recover", "browser", "dev-9"]);
  const refused = fakeClient({ recover: { ok: false, code: "conflict", message: "You already have 10 devices", field: "deviceId", status: 409 } });
  assert.deepEqual(await recoverHere({ ...d, client: async () => refused.client }), { error: "You already have 10 devices" });
});

test("words and paths: no key ever goes into a path", () => {
  const key = `rk1_${"K".repeat(43)}`;
  assert.equal(openPath({ kind: "event", id: "ev1abc", name: "", key, eventKind: "lives" }), "/t/ev1abc");
  assert.equal(openPath({ kind: "event", id: "ev1abc", name: "", key, eventKind: "team" }), "/team/ev1abc");
  assert.equal(openPath({ kind: "league", id: "L1", name: "", key }), "/leagues/L1/manage");
  assert.equal(openPath({ kind: "team", id: "T1", name: "", key, leagueId: "L1", seasonId: "S1" }), "/leagues/team/L1/S1/T1");
  assert.equal(recoverMessage({ events: 0, leagues: 0, teams: 0, missed: 0 }), "Nothing is linked to your account yet. Link events from the phone or browser that has them.");
  assert.equal(recoverMessage({ events: 1, leagues: 0, teams: 0, missed: 0 }), "Got back 1 event on this browser.");
  assert.equal(ownedLine([{ kind: "event" }, { kind: "event" }, { kind: "team" }]), "Linked to your account: 2 events and 1 team.");
  assert.equal(ownedLine([]), "Nothing is linked to your account yet.");
  assert.equal(recoverMessage({ events: 1, leagues: 0, teams: 0, missed: 0, capped: true }), `Got back 1 event on this browser. ${CAPPED}`);
  assert.equal(deviceName({ id: "3f2a91c0-0000-4000-8000-000000000001", kind: "browser" }, null, "browser"), "Browser 3f2a");
  assert.equal(deviceName({ id: "3f2a91c0-0000-4000-8000-000000000001", kind: "phone" }, "3f2a91c0-0000-4000-8000-000000000001", "browser"), "Phone 3f2a (this browser)");
});

test("recoverHere: a full answer (the most one recovery hands back) says the older ones stayed linked", async () => {
  const things: RecoveredThing[] = Array.from({ length: MAX_RECOVERED }, (_, i) => ({ kind: "league" as const, id: `L${i}`, name: `League ${i}`, key: `rk1_${String(i).padStart(43, "0")}` }));
  const fake = fakeClient({ recover: { ok: true, data: { deviceId: "dev-1", things } } });
  const { d } = deps({ client: async () => fake.client });
  const r = await recoverHere(d);
  assert.ok(!("error" in r));
  assert.ok(r.message.endsWith(CAPPED), r.message);
  const fewer = fakeClient({ recover: { ok: true, data: { deviceId: "dev-1", things: things.slice(1) } } });
  const r2 = await recoverHere({ ...d, client: async () => fewer.client });
  assert.ok(!("error" in r2) && !r2.message.includes(CAPPED));
});

test("this browser's keepEvent is keepEventCopy over its own director list (so unsent changes survive a second recovery)", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../lib/device-access-browser.ts", import.meta.url), "utf8");
  assert.match(src, /keepEvent: \(id, key\) =>\s*keepEventCopy<Stored>\(/);
  assert.match(src, /load: \(eventId\) => loadLocal<Stored>\(eventId\)/);
  assert.doesNotMatch(src, /undo: \[\]/, "never writes a fresh copy over the one held here");
});
