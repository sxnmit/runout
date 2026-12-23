// What sends a push (PH8): tableCalls and eventOver read a saved director
// copy (pure), the message words, and the notifier's claim -> send ->
// forget order against a fake push store and a fake sender. No real push.

import test from "node:test";
import assert from "node:assert/strict";
import { addPlayer, createTournament, reportWinner, start, type Tournament } from "@runout/domain/engine";
import type { PushClaim, PushStore, PushTarget } from "@runout/db/push";
import { createNotifier, eventOver, promotedMessage, tableCalls, tableMessage, type TableCall } from "../src/server/push-triggers.ts";
import type { PushMessage, PushSender, SendResult } from "../src/server/push-send.ts";

let n = 7;
const rng = () => ((n = (n * 1664525 + 1013904223) % 4294967296) / 4294967296);

const REG = {
  ann: "11111111-1111-4111-8111-111111111111",
  ben: "22222222-2222-4222-8222-222222222222",
  cy: "33333333-3333-4333-8333-333333333333",
};

/** A running event: Ann and Ben from sign-ups, Cy from a sign-up, Di typed in. Four players, two tables: both matches on a table. */
function running(): Tournament {
  let t = createTournament({ name: "Thursday 9-Ball", tables: 2 }, rng);
  t = addPlayer(t, { name: "Ann", rating: 600, registrationId: REG.ann }, rng);
  t = addPlayer(t, { name: "Ben", rating: 600, registrationId: REG.ben }, rng);
  t = addPlayer(t, { name: "Cy", rating: 600, registrationId: REG.cy }, rng);
  t = addPlayer(t, { name: "Di", rating: 600 }, rng);
  return start(t, rng);
}

const nameOf = (t: Tournament, id: string) => t.players.find((p) => p.id === id)!.name;
const regOf = (t: Tournament, id: string) => t.players.find((p) => p.id === id)!.registrationId;

test("a running event: one call per match on a table, with each sign-up's opponent", () => {
  const t = running();
  const calls = tableCalls(t);
  const onTable = t.matches.filter((m) => m.round === t.round && m.table !== null && m.winner === null);
  assert.equal(onTable.length, 2);
  assert.equal(calls.length, 2);
  for (const m of onTable) {
    const call = calls.find((c) => c.matchId === m.id)!;
    assert.equal(call.key, `table:${m.id}:${m.table}`);
    assert.equal(call.table, m.table);
    const expected = [
      [m.a, m.b],
      [m.b, m.a],
    ]
      .filter(([me]) => regOf(t, me))
      .map(([me, them]) => ({ registrationId: regOf(t, me)!, opponent: nameOf(t, them) }));
    assert.deepEqual(call.players, expected);
  }
  // Di was typed in: never a target, but named as an opponent.
  assert.ok(calls.every((c) => c.players.every((p) => p.registrationId !== undefined && Object.values(REG).includes(p.registrationId))));
});

test("no call for a match with a winner, a queued match, a previous round's match, or typed-in players only", () => {
  const t = running();
  const [m1, m2] = t.matches;
  const copy = structuredClone(t);
  copy.matches = [
    { ...m1, winner: m1.a },
    { ...m2, table: null },
    { id: "oldround", round: t.round - 1, a: m1.a, b: m1.b, table: 1, winner: null },
  ];
  assert.deepEqual(tableCalls(copy), []);
  const typedIn = structuredClone(t);
  for (const p of typedIn.players) delete p.registrationId;
  assert.deepEqual(tableCalls(typedIn), []);
});

test("after a result, the next match moved onto the free table is a new call", () => {
  let t = createTournament({ name: "Six", tables: 1 }, rng);
  for (const [i, name] of ["Ann", "Ben", "Cy", "Di"].entries()) t = addPlayer(t, { name, rating: 600, registrationId: `0000000${i}-0000-4000-8000-000000000000` }, rng);
  t = start(t, rng);
  const before = tableCalls(t);
  assert.equal(before.length, 1);
  const first = t.matches.find((m) => m.table === 1)!;
  t = reportWinner(t, first.id, first.a, rng);
  const after = tableCalls(t);
  assert.equal(after.length, 1);
  assert.notEqual(after[0].key, before[0].key);
  assert.equal(after[0].table, 1);
});

test("setup, done, cancelled or team events give no calls", () => {
  const t = running();
  assert.deepEqual(tableCalls({ ...t, status: "setup" }), []);
  assert.deepEqual(tableCalls({ ...t, status: "done" }), []);
  assert.deepEqual(tableCalls({ ...t, cancelled: { at: 1, reason: "" } }), []);
  assert.deepEqual(tableCalls({ ...t, kind: "team" }), []);
});

test("garbage never throws and gives no calls", () => {
  const t = running();
  const bad: unknown[] = [
    null,
    undefined,
    7,
    "x",
    [],
    {},
    { status: "running" },
    { status: "running", round: 1, players: "no", matches: [] },
    { status: "running", round: "1", players: [], matches: [] },
    { ...t, matches: [null, 3, "m", { round: t.round }] },
    { ...t, matches: t.matches.map((m) => ({ ...m, table: 0 })) },
    { ...t, matches: t.matches.map((m) => ({ ...m, table: 1.5 })) },
    { ...t, matches: t.matches.map((m) => ({ ...m, table: "1" })) },
    { ...t, matches: t.matches.map((m) => ({ ...m, id: "has a space" })) },
    { ...t, matches: t.matches.map((m) => ({ ...m, winner: undefined })) },
    { ...t, players: t.players.map((p) => ({ ...p, registrationId: "not-a-uuid" })) },
    { ...t, players: t.players.map((p) => ({ ...p, registrationId: 5 })) },
    { ...t, players: [null, ...t.players.map(() => 1)] },
  ];
  for (const x of bad) assert.deepEqual(tableCalls(x), [], JSON.stringify(x)?.slice(0, 80));
  const getterThrows = { status: "running", round: 1, players: [], get matches(): never { throw new Error("boom"); } };
  assert.deepEqual(tableCalls(getterThrows), []);
  for (const x of [null, undefined, 1, "done", []]) assert.equal(eventOver(x), false);
});

test("registration ids are taken in lower case; an upper-case one in the copy still matches", () => {
  const t = running();
  const copy = structuredClone(t);
  for (const p of copy.players) if (p.registrationId) p.registrationId = p.registrationId.toUpperCase();
  assert.deepEqual(tableCalls(copy), tableCalls(t));
});

test("an opponent's name is cut to 60 characters and trimmed", () => {
  const t = running();
  const m = t.matches.find((x) => x.table !== null)!;
  const copy = structuredClone(t);
  const other = copy.players.find((p) => p.id === m.b)!;
  other.name = `  ${"Z".repeat(80)}  `;
  const call = tableCalls(copy).find((c) => c.matchId === m.id)!;
  const forA = call.players.find((p) => p.registrationId === regOf(t, m.a));
  if (forA) assert.equal(forA.opponent, "Z".repeat(60));
});

test("eventOver: done, or cancelled", () => {
  const t = running();
  assert.equal(eventOver(t), false);
  assert.equal(eventOver({ ...t, status: "setup" }), false);
  assert.equal(eventOver({ ...t, status: "done" }), true);
  assert.equal(eventOver({ ...t, cancelled: { at: 1, reason: "rain" } }), true);
  assert.equal(eventOver({ kind: "team", status: "setup", cancelled: { at: 1, reason: "" } }), true);
  assert.equal(eventOver({ ...t, cancelled: null }), false);
});

test("the message words and what a tap carries", () => {
  const call: TableCall = { key: "table:m1:3", matchId: "m1", table: 3, players: [{ registrationId: REG.ann, opponent: "Ben" }] };
  assert.deepEqual(tableMessage(call, call.players[0], "Thursday 9-Ball", "ExponentPushToken[aaaaaaaaaaaa]", "abcdef12"), {
    to: "ExponentPushToken[aaaaaaaaaaaa]",
    title: "Your match is on table 3",
    body: "Thursday 9-Ball: you play Ben.",
    data: { kind: "table", eventId: "abcdef12", matchId: "m1", table: 3 },
    channelId: "calls",
    sound: "default",
    priority: "high",
  });
  assert.equal(tableMessage(call, { registrationId: REG.ann, opponent: "" }, "Thursday 9-Ball", "t", "abcdef12").body, "Thursday 9-Ball");
  assert.deepEqual(promotedMessage("abcdef12", "Thursday 9-Ball", "t"), {
    to: "t",
    title: "You're off the waiting list for Thursday 9-Ball",
    body: "Your spot is confirmed.",
    data: { kind: "promoted", eventId: "abcdef12" },
    channelId: "calls",
    sound: "default",
    priority: "high",
  });
  assert.equal(promotedMessage("abcdef12", "", "t").title, "You're off the waiting list for the event");
});

// ---------------------------------------------------------------------------
// The notifier, with a fake push store (claims once per key, like the database) and a fake sender
// ---------------------------------------------------------------------------

/** A push store that keeps tokens by registration id and claims once per event + key, as server_push_claim does. */
function fakeStore(tokens: Record<string, string>, eventName = "Thursday 9-Ball") {
  const claimed = new Set<string>();
  const calls = { claim: [] as PushClaim[][], forgetEvent: [] as string[], forgetTokens: [] as string[][] };
  let failClaim: unknown = null;
  const store: PushStore = {
    async putToken() {
      return true;
    },
    async deleteToken() {
      return true;
    },
    async claim(eventId, claims) {
      calls.claim.push(claims);
      if (failClaim) throw failClaim;
      const out: PushTarget[] = [];
      for (const c of claims) {
        const k = `${eventId}|${c.key}`;
        if (claimed.has(k)) continue;
        claimed.add(k);
        for (const r of c.registrationIds) if (tokens[r]) out.push({ key: c.key, registrationId: r, token: tokens[r], eventName });
      }
      return out;
    },
    async forgetEvent(eventId) {
      calls.forgetEvent.push(eventId);
      return 0;
    },
    async forgetTokens(list) {
      calls.forgetTokens.push(list);
      return list.length;
    },
  };
  return { store, calls, failClaimWith: (e: unknown) => (failClaim = e) };
}

function fakeSender(result?: (messages: PushMessage[]) => SendResult | Promise<SendResult>) {
  const sent: PushMessage[][] = [];
  const sender: PushSender = {
    async send(messages) {
      sent.push(messages);
      return result ? result(messages) : { sent: messages.length, failed: 0, deadTokens: [] };
    },
  };
  return { sender, sent };
}

const TOKENS = { [REG.ann]: "ExponentPushToken[ann-token-000]", [REG.ben]: "ExponentPushToken[ben-token-000]", [REG.cy]: "ExponentPushToken[cy-token-0000]" };

test("saved: each player with a token hears once; the same copy saved again sends nothing", async () => {
  const t = running();
  const { store, calls } = fakeStore(TOKENS);
  const { sender, sent } = fakeSender();
  const notify = createNotifier({ push: store, sender });
  await notify.saved(t.id, t);
  assert.equal(sent.length, 1);
  const expected = tableCalls(t).flatMap((c) => c.players.map((p) => tableMessage(c, p, "Thursday 9-Ball", TOKENS[p.registrationId], t.id)));
  assert.deepEqual(sent[0], expected);
  assert.equal(expected.length, 3, "Ann, Ben and Cy came from sign-ups; Di was typed in");
  await notify.saved(t.id, t);
  assert.equal(sent.length, 1, "the claim answered nothing, so the sender was not called");
  assert.equal(calls.claim.length, 2);
});

test("saved with no match on a table claims nothing and sends nothing", async () => {
  const t = running();
  const { store, calls } = fakeStore(TOKENS);
  const { sender, sent } = fakeSender();
  await createNotifier({ push: store, sender }).saved(t.id, { ...t, status: "setup" });
  assert.equal(calls.claim.length, 0);
  assert.equal(sent.length, 0);
});

test("saved with a done or cancelled copy forgets the event's tokens and sends nothing", async () => {
  const t = running();
  for (const copy of [{ ...t, status: "done" }, { ...t, cancelled: { at: 1, reason: "" } }]) {
    const { store, calls } = fakeStore(TOKENS);
    const { sender, sent } = fakeSender();
    await createNotifier({ push: store, sender }).saved(t.id, copy);
    assert.deepEqual(calls.forgetEvent, [t.id]);
    assert.equal(calls.claim.length, 0);
    assert.equal(sent.length, 0);
  }
});

test("dead tokens are forgotten after the send; none dead, nothing forgotten", async () => {
  const t = running();
  const { store, calls } = fakeStore(TOKENS);
  const { sender } = fakeSender((m) => ({ sent: m.length - 1, failed: 0, deadTokens: [TOKENS[REG.ann], TOKENS[REG.ann]] }));
  await createNotifier({ push: store, sender }).saved(t.id, t);
  assert.deepEqual(calls.forgetTokens, [[TOKENS[REG.ann]]]);
  const quiet = fakeStore(TOKENS);
  await createNotifier({ push: quiet.store, sender: fakeSender().sender }).saved(t.id, t);
  assert.deepEqual(quiet.calls.forgetTokens, []);
});

test("promoted: one message per promoted sign-up with a token, once each", async () => {
  const { store, calls } = fakeStore(TOKENS);
  const { sender, sent } = fakeSender();
  const notify = createNotifier({ push: store, sender });
  await notify.promoted("abcdef12", [REG.ann, REG.ben.toUpperCase(), REG.ann, "not-an-id"]);
  assert.deepEqual(calls.claim[0], [
    { key: `promoted:${REG.ann}`, registrationIds: [REG.ann] },
    { key: `promoted:${REG.ben}`, registrationIds: [REG.ben] },
  ]);
  assert.deepEqual(sent[0], [promotedMessage("abcdef12", "Thursday 9-Ball", TOKENS[REG.ann]), promotedMessage("abcdef12", "Thursday 9-Ball", TOKENS[REG.ben])]);
  await notify.promoted("abcdef12", [REG.ann]);
  assert.equal(sent.length, 1);
  await notify.promoted("abcdef12", []);
  assert.equal(calls.claim.length, 2, "no claim for an empty list");
});

test("a store or sender that throws never throws out of the notifier; the error goes to report", async () => {
  const t = running();
  const reported: unknown[] = [];
  const boom = Object.assign(new Error("ExponentPushToken[ann-token-000] in a message"), { code: "57P01" });
  const failing = fakeStore(TOKENS);
  failing.failClaimWith(boom);
  const notify = createNotifier({ push: failing.store, sender: fakeSender().sender, report: (e) => reported.push(e) });
  await notify.saved(t.id, t);
  await notify.promoted(t.id, [REG.ann]);
  assert.deepEqual(reported, [boom, boom]);

  const throwingSender: PushSender = {
    async send() {
      throw new Error("sender broke");
    },
  };
  const r2: unknown[] = [];
  await createNotifier({ push: fakeStore(TOKENS).store, sender: throwingSender, report: (e) => r2.push(e) }).saved(t.id, t);
  assert.equal(r2.length, 1);

  const forgetFails = fakeStore(TOKENS);
  forgetFails.store.forgetTokens = async () => {
    throw new Error("forget broke");
  };
  forgetFails.store.forgetEvent = async () => {
    throw new Error("forget event broke");
  };
  const r3: unknown[] = [];
  const dead = fakeSender((m) => ({ sent: 0, failed: 0, deadTokens: m.map((x) => x.to) })).sender;
  const n3 = createNotifier({ push: forgetFails.store, sender: dead, report: (e) => r3.push(e) });
  await n3.saved(t.id, t);
  await n3.saved(t.id, { ...t, status: "done" });
  assert.equal(r3.length, 2);

  // A reporter that throws is swallowed too.
  await createNotifier({ push: failing.store, sender: fakeSender().sender, report: () => { throw new Error("reporter broke"); } }).saved(t.id, t);
});
