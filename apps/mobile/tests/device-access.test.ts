// lib/device-access.ts on the phone: linking what this phone made once the server has it,
// linking every key held here on a tap, and "Get my events back", against a fake api.

import test from "node:test";
import assert from "node:assert/strict";
import { MAX_RECOVERED, type RecoveredThing } from "@runout/api/access-contract";
import { autoLink, CAPPED, claimHere, DEVICE_ID, deviceName, linkAll, linkOne, markMadeHere, ownedLine, recoverHere, recoverMessage, type PhoneAccessDeps } from "../lib/device-access.ts";

const DEVICE_KEY = `rk1_${"D".repeat(43)}`;
const ANN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BOB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function world(opts: { events?: { id: string; name: string; key: string; rev: number }[]; teams?: { teamId: string; leagueId: string; seasonId: string; teamName: string; captainCode?: string }[]; answer?: (path: string, body: Record<string, unknown>) => unknown; keepLeague?: (l: { leagueId: string; leagueName: string; key: string; accountId: string }) => Promise<boolean>; accounts?: (string | null)[] } = {}) {
  const notes = new Map<string, string>();
  const posts: [string, Record<string, unknown>, unknown][] = [];
  const kept: unknown[] = [];
  // Who is signed in at each read, in turn; the last one stays (Ann throughout by default).
  const accounts = [...(opts.accounts ?? [ANN])];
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
    account: async () => (accounts.length > 1 ? (accounts.shift() as string | null) : accounts[0]),
    keepLeague: async (l) => (kept.push(["league", l]), opts.keepLeague ? opts.keepLeague(l) : true),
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

test("linkAll: links only events this phone made, without asking; anything else waits for its own tap", async () => {
  const w = world({
    events: [{ id: "ev0001", name: "A", key: "own-key-0123456789", rev: 1 }, { id: "ev0002", name: "B", key: DEVICE_KEY, rev: 3 }, { id: "ev0003", name: "C", key: "own-key-c-0123456789", rev: 0 }, { id: "ev0004", name: "From a link", key: "their-key-0123456789", rev: 2 }],
    teams: [{ teamId: "T1", leagueId: "L1", seasonId: "S1", teamName: "Sharks", captainCode: "captain-0123456789" }, { teamId: "T2", leagueId: "L1", seasonId: "S1", teamName: "Player" }],
    answer: (_p, b) => (b.id === "T1" ? { ok: false, code: "conflict", message: "taken", field: "id", status: 409 } : { ok: true, data: { status: "already" }, status: 200 }),
  });
  for (const id of ["ev0001", "ev0002", "ev0003"]) await markMadeHere(w.deps.notes, id);
  const r = await linkAll(w.deps);
  assert.deepEqual(w.posts.map((p) => p[1].id), ["ev0001"], "made here and saved only; never a device key");
  assert.deepEqual(r, { ok: true, message: "1 was linked already.", others: [{ kind: "event", id: "ev0004", name: "From a link" }, { kind: "team", id: "T1", name: "Sharks" }] });
  assert.ok(!JSON.stringify(r.others).includes("their-key"), "no key in the list");

  assert.deepEqual(await linkOne(w.deps, "team", "T1"), { ok: false, message: "Sharks is linked to another account. Its key still works here." });
  assert.deepEqual(w.posts.at(-1), ["/access/claim", { kind: "team", id: "T1", key: "captain-0123456789" }, { auth: "required" }]);
  assert.deepEqual(await linkOne(w.deps, "event", "ev0004"), { ok: true, message: "From a link was linked already." });
  assert.deepEqual((await linkAll(w.deps)).others, [], "each is offered until it is tapped once");
  assert.deepEqual(await linkOne(w.deps, "event", "nope99"), { ok: false, message: "This phone no longer holds its key." });

  const none = world({ events: [{ id: "ev0001", name: "A", key: "own-key-0123456789", rev: 1 }], answer: () => ({ ok: false, code: "conflict", message: "Finish making your Runout account first, then try again.", field: "account", status: 409 }) });
  await markMadeHere(none.deps.notes, "ev0001");
  assert.deepEqual(await linkAll(none.deps), { ok: false, message: "Finish making your Runout account first, then try again.", others: [] });
  assert.deepEqual(await linkOne(none.deps, "event", "ev0001"), { ok: false, message: "Finish making your Runout account first, then try again." });
});

test("words: the web's owned line, device names that tell two apart, and the 100 cap", async () => {
  assert.equal(ownedLine([{ kind: "event" }, { kind: "event" }, { kind: "team" }]), "Linked to your account: 2 events and 1 team.");
  assert.equal(ownedLine([]), "Nothing is linked to your account yet.");
  assert.equal(deviceName({ id: "9b01ffee-0000-4000-8000-000000000001", kind: "phone" }, null), "Phone 9b01");
  assert.equal(deviceName({ id: "9b01ffee-0000-4000-8000-000000000001", kind: "browser" }, "9b01ffee-0000-4000-8000-000000000001"), "Browser 9b01 (this phone)");
  const things: RecoveredThing[] = Array.from({ length: MAX_RECOVERED }, (_, i) => ({ kind: "league" as const, id: `L${i}`, name: "", key: `rk1_${String(i).padStart(43, "0")}` }));
  const full = world({ answer: () => ({ ok: true, data: { deviceId: "d", things }, status: 200 }) });
  const r = await recoverHere(full.deps);
  assert.ok(r.ok && r.message.endsWith(CAPPED), r.message);
  const fewer = world({ answer: () => ({ ok: true, data: { deviceId: "d", things: things.slice(1) }, status: 200 }) });
  const r2 = await recoverHere(fewer.deps);
  assert.ok(r2.ok && !r2.message.includes(CAPPED));
});

test("recoverHere: keeps fresh keys where the phone keeps its own, never over a key it holds; a league's device key is kept for running it here", async () => {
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
    ["league", { leagueId: "L1", leagueName: "Tuesday", key: things[4].key, accountId: ANN }],
  ]);
  assert.ok(r.ok);
  assert.deepEqual(r.events.map((e) => e.id), ["ev0001", "ev0002"]);
  assert.ok(r.ok && r.leagues.length === 1 && r.leagues[0].id === "L1");
  assert.equal(r.message, "Got back 2 events, 1 league and 1 team on this phone. 1 event couldn't be loaded just now. Try again in a moment.");
  await recoverHere(w.deps);
  assert.deepEqual(w.posts[1][1], { device: "phone", deviceId: "dev-7" }, "the same phone replaces its own keys");
  const refused = world({ answer: () => ({ ok: false, code: "conflict", message: "You already have 10 devices", field: "deviceId", status: 409 }) });
  assert.deepEqual(await recoverHere(refused.deps), { ok: false, message: "You already have 10 devices" });
  assert.equal(recoverMessage({ events: 0, teams: 0, leagues: 0, missed: 0 }), "Nothing is linked to your account yet. Link events from the phone or browser that has them.");
});

test("recoverHere: a league whose key this phone couldn't keep (nobody signed in, or the store refused) is counted as missed, not got back", async () => {
  const things: RecoveredThing[] = [
    { kind: "league", id: "L1", name: "Tuesday", key: `rk1_${"5".repeat(43)}` },
    { kind: "league", id: "L2", name: "Thursday", key: `rk1_${"6".repeat(43)}` },
  ];
  const w = world({
    answer: (path) => (path === "/access/recover" ? { ok: true, data: { deviceId: "dev-7", things }, status: 200 } : null),
    keepLeague: async (l) => {
      if (l.leagueId === "L2") throw new Error("store full");
      return false;
    },
  });
  const r = await recoverHere(w.deps);
  assert.ok(r.ok);
  assert.deepEqual(r.leagues, []);
  assert.equal(r.message, "2 leagues couldn't be kept on this phone. Try again in a moment.");
  assert.equal(recoverMessage({ events: 1, teams: 0, leagues: 2, missed: 0 }), "Got back 1 event and 2 leagues on this phone.");
  assert.ok(!recoverMessage({ events: 0, teams: 0, leagues: 1, missed: 0 }).includes("browser"), "leagues no longer go to a browser");
});

test("recoverHere: league keys are kept for the account read before the call, and dropped if another signs in (or out) meanwhile", async () => {
  const things: RecoveredThing[] = [
    { kind: "event", id: "ev0001", name: "Friday", key: `rk1_${"1".repeat(43)}` },
    { kind: "league", id: "L1", name: "Tuesday", key: `rk1_${"5".repeat(43)}` },
  ];
  const answer = (path: string) => (path === "/access/recover" ? { ok: true, data: { deviceId: "dev-7", things }, status: 200 } : null);
  // Ann when the call goes, Bob by the time the keys come back.
  const switched = world({ answer, accounts: [ANN, BOB] });
  const r = await recoverHere(switched.deps);
  assert.ok(r.ok);
  assert.deepEqual(r.leagues, []);
  assert.ok(!switched.kept.some((k) => (k as unknown[])[0] === "league"), "Ann's league key is never kept, so Bob can't run her league");
  assert.equal(r.message, "Got back 1 event on this phone. 1 league couldn't be kept on this phone. Try again in a moment.");
  const out = world({ answer, accounts: [ANN, null] });
  await recoverHere(out.deps);
  assert.ok(!out.kept.some((k) => (k as unknown[])[0] === "league"), "signed out meanwhile: dropped too");
  // Kept under the account read first, even when the store is asked later.
  const same = world({ answer, accounts: [ANN] });
  await recoverHere(same.deps);
  assert.deepEqual(same.kept.at(-1), ["league", { leagueId: "L1", leagueName: "Tuesday", key: things[1].key, accountId: ANN }]);
});

test("claimHere: links one thing with this phone as the device, keeps the device id it answers, and never calls recover", async () => {
  const w = world({ answer: (path) => (path === "/access/claim" ? { ok: true, data: { status: "claimed", deviceId: "dev-9", key: DEVICE_KEY }, status: 200 } : null) });
  const r = await claimHere(w.deps, "league", "L1", "operator-key-0123456789");
  assert.ok(r.ok && r.data.key === DEVICE_KEY);
  assert.deepEqual(w.posts, [["/access/claim", { kind: "league", id: "L1", key: "operator-key-0123456789", device: "phone", deviceId: null }, { auth: "required" }]]);
  assert.equal(w.notes.get(DEVICE_ID), "dev-9");
  await claimHere(w.deps, "league", "L2", "operator-key-abcdefghij");
  assert.equal(w.posts[1][1].deviceId, "dev-9", "the next one names this phone, so its other keys stay with it");
  assert.ok(!w.posts.some((p) => p[0] === "/access/recover"));
  const refused = world({ answer: () => ({ ok: false, code: "conflict", message: "taken", field: "id", status: 409 }) });
  assert.equal((await claimHere(refused.deps, "league", "L1", "operator-key-0123456789")).ok, false);
  assert.equal(refused.notes.get(DEVICE_ID), undefined);
});
