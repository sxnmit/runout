// lib/device-access.ts on the phone: linking what this phone made once the server has it,
// linking every key held here on a tap, and "Get my events back", against a fake api.

import test from "node:test";
import assert from "node:assert/strict";
import type { RecoveredThing } from "@runout/api/access-contract";
import { autoLink, DEVICE_ID, linkAll, markMadeHere, recoverHere, recoverMessage, type PhoneAccessDeps } from "../lib/device-access.ts";

const DEVICE_KEY = `rk1_${"D".repeat(43)}`;

function world(opts: { events?: { id: string; name: string; key: string; rev: number }[]; teams?: { teamId: string; leagueId: string; seasonId: string; teamName: string; captainCode?: string }[]; answer?: (path: string, body: Record<string, unknown>) => unknown } = {}) {
  const notes = new Map<string, string>();
  const posts: [string, Record<string, unknown>, unknown][] = [];
  const kept: unknown[] = [];
  const deps: PhoneAccessDeps = {
    api: {
      post: (async (path: string, body: Record<string, unknown>, o: unknown) => {
        posts.push([path, body, o]);
        return (opts.answer?.(path, body) ?? { ok: true, data: { status: "claimed" }, status: 200 }) as never;
      }) as PhoneAccessDeps["api"]["post"],
    },
    notes: { getItem: async (k) => notes.get(k) ?? null, setItem: async (k, v) => void notes.set(k, v) },
    events: async () => opts.events ?? [],
    keepEvent: async (id, key) => (kept.push(["event", id, key]), id !== "gone99"),
    teams: { list: async () => opts.teams ?? [], putCaptain: async (t) => void kept.push(["team", t]) },
  };
  return { deps, notes, posts, kept };
}

test("autoLink: only events this phone made, once the server has them, once, signed in", async () => {
  const w = world({
    events: [
      { id: "made01", name: "Made here", key: "own-key-0123456789", rev: 2 },
      { id: "new001", name: "Not saved yet", key: "own-key-new-0123456", rev: 0 },
      { id: "link01", name: "Opened from a link", key: "their-key-0123456789", rev: 4 },
    ],
  });
  await markMadeHere(w.deps.notes, "made01");
  await markMadeHere(w.deps.notes, "new001");
  assert.equal(await autoLink(w.deps), 1);
  assert.deepEqual(w.posts, [["/access/claim", { kind: "event", id: "made01", key: "own-key-0123456789" }, { auth: "required" }]], "never the unsaved one, never the linked-in one");
  assert.equal(await autoLink(w.deps), 0, "once");
  assert.equal(w.posts.length, 1);
  const out = world({ events: [{ id: "made02", name: "x", key: "own-key-0123456789", rev: 1 }], answer: () => ({ ok: false, code: "not-signed-in", message: "Sign in", field: null, status: 0 }) });
  await markMadeHere(out.deps.notes, "made02");
  assert.equal(await autoLink(out.deps), 0);
  assert.equal(await autoLink(out.deps), 0);
  assert.equal(out.posts.length, 2, "signed out: tried again next time");
});

test("linkAll: own keys and captain codes only, never a device key or an unsaved event", async () => {
  const w = world({
    events: [{ id: "ev0001", name: "A", key: "own-key-0123456789", rev: 1 }, { id: "ev0002", name: "B", key: DEVICE_KEY, rev: 3 }, { id: "ev0003", name: "C", key: "own-key-c-0123456789", rev: 0 }],
    teams: [{ teamId: "T1", leagueId: "L1", seasonId: "S1", teamName: "Sharks", captainCode: "captain-0123456789" }, { teamId: "T2", leagueId: "L1", seasonId: "S1", teamName: "Player" }],
    answer: (_p, b) => (b.id === "T1" ? { ok: false, code: "conflict", message: "taken", field: "id", status: 409 } : { ok: true, data: { status: "already" }, status: 200 }),
  });
  const r = await linkAll(w.deps);
  assert.deepEqual(w.posts.map((p) => p[1].id), ["ev0001", "T1"]);
  assert.deepEqual(r, { ok: true, message: "1 was linked already. 1 is linked to another account. Their keys still work here." });
  const none = world({ events: [{ id: "ev0001", name: "A", key: "own-key-0123456789", rev: 1 }], answer: () => ({ ok: false, code: "conflict", message: "Finish making your Runout account first, then try again.", field: "account", status: 409 }) });
  assert.deepEqual(await linkAll(none.deps), { ok: false, message: "Finish making your Runout account first, then try again." });
});

test("recoverHere: keeps fresh keys where the phone keeps its own, never over a key it holds; leagues go to a browser", async () => {
  const things: RecoveredThing[] = [
    { kind: "event", id: "ev0001", name: "Friday", key: `rk1_${"1".repeat(43)}`, eventKind: "lives" },
    { kind: "event", id: "ev0002", name: "Here already", key: `rk1_${"2".repeat(43)}` },
    { kind: "event", id: "gone99", name: "Unreachable", key: `rk1_${"3".repeat(43)}` },
    { kind: "team", id: "T1", name: "Sharks", key: `rk1_${"4".repeat(43)}`, leagueId: "L1", seasonId: "S1", leagueName: "Tuesday" },
    { kind: "league", id: "L1", name: "Tuesday", key: `rk1_${"5".repeat(43)}` },
  ];
  const w = world({
    events: [{ id: "ev0002", name: "Here already", key: "own-key-0123456789", rev: 2 }],
    answer: (path) => (path === "/access/recover" ? { ok: true, data: { deviceId: "dev-7", things }, status: 200 } : null),
  });
  const r = await recoverHere(w.deps);
  assert.deepEqual(w.posts[0], ["/access/recover", { device: "phone", deviceId: null }, { auth: "required" }]);
  assert.equal(w.notes.get(DEVICE_ID), "dev-7");
  assert.deepEqual(w.kept, [
    ["event", "ev0001", things[0].key],
    ["event", "gone99", things[2].key],
    ["team", { teamId: "T1", leagueId: "L1", seasonId: "S1", teamName: "Sharks", captainCode: things[3].key }],
  ]);
  assert.ok(r.ok);
  assert.deepEqual(r.events.map((e) => e.id), ["ev0001", "ev0002"]);
  assert.equal(r.message, "Got back 2 events and 1 team on this phone. 1 event couldn't be loaded just now. Try again in a moment. Your league runs from a browser: sign in there and tap Get my events back.");
  await recoverHere(w.deps);
  assert.deepEqual(w.posts[1][1], { device: "phone", deviceId: "dev-7" }, "the same phone replaces its own keys");
  const refused = world({ answer: () => ({ ok: false, code: "conflict", message: "You already have 10 devices", field: "deviceId", status: 409 }) });
  assert.deepEqual(await recoverHere(refused.deps), { ok: false, message: "You already have 10 devices" });
  assert.equal(recoverMessage({ events: 0, teams: 0, leagues: 0, missed: 0 }), "Nothing is linked to your account yet. Link events from the phone or browser that has them.");
});
