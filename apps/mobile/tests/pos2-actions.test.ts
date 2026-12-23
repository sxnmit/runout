// POS2 test-first (tests/pos2-contract.md) A3: start, end and move show the server's answer;
// a refused action shows a plain line and changes nothing; a write with no answer is never
// sent twice. Also: the phone calls only POS1's routes, with exactly POS1's bodies.
import test from "node:test";
import assert from "node:assert/strict";
import { TABLE_IN_USE } from "@runout/domain/venue-floor";
import { createFloorClient } from "../lib/venue/client.ts";
import { BUSY, NOT_LOADED, OFFLINE_NO_ACTIONS, UNSURE, createFloorActions, notes, type ActionState } from "../lib/venue/actions.ts";
import type { FloorSnapshot } from "../lib/venue/poller.ts";
import { AS_OF_MS, RATE, T1, T2, T4, TAB_ANN, TAB_BO, TT_ANN, VENUE, deferred, err, fakeServer, floorReply, ok, tab, tableTime, type Answer, type Sent } from "./pos2-fakes.ts";

const shown = (over: Partial<FloorSnapshot> = {}): FloorSnapshot => ({
  venueId: VENUE,
  received: { reply: floorReply(), receivedAtMs: 1_000 },
  load: "ready",
  online: true,
  lastGoodMs: 1_000,
  message: null,
  ...over,
});

function setup(answer: (s: Sent) => Answer, snap: FloorSnapshot = shown()) {
  const server = fakeServer(answer);
  let refreshes = 0;
  const states: ActionState[] = [];
  const snapshot = snap;
  const actions = createFloorActions({
    client: createFloorClient(server.api),
    venueId: VENUE,
    floor: { snapshot: () => snapshot, refresh: async () => void refreshes++ },
    onChange: (s) => states.push(s),
  });
  return { actions, sent: server.sent, refreshes: () => refreshes, states, snapshot };
}

const started = () => {
  const tt = tableTime({ tableTimeId: "99999999-9999-4999-8999-999999999999", tableId: T2, tabId: TAB_BO, startedAt: new Date(AS_OF_MS).toISOString(), soFarCents: 0 });
  return { tableTime: tt, tab: tab({ tabId: TAB_BO, label: "Bo", tableTimes: [tt] }), asOf: new Date(AS_OF_MS).toISOString() };
};

test("A3 the client sends each floor action to POS1's route with exactly POS1's body", async () => {
  const server = fakeServer(() => ok({}));
  const c = createFloorClient(server.api);
  await c.floor(VENUE);
  await c.tab(VENUE, TAB_ANN);
  await c.startTableTime(VENUE, { tableId: T2, rateId: RATE, label: "Bo", tabId: TAB_BO });
  await c.endTableTime(VENUE, TT_ANN);
  await c.moveTableTime(VENUE, TT_ANN, { tableId: T4 });
  await c.openTab(VENUE, "Walk-up");
  await c.renameTab(VENUE, TAB_BO, "Bo and Di");
  assert.deepEqual(
    server.sent.map((s) => [s.method, s.path, s.body]),
    [
      ["GET", `/venues/${VENUE}/floor`, undefined],
      ["GET", `/venues/${VENUE}/tabs/${TAB_ANN}`, undefined],
      ["POST", `/venues/${VENUE}/table-time`, { tableId: T2, rateId: RATE, label: "Bo", tabId: TAB_BO }],
      ["POST", `/venues/${VENUE}/table-time/${TT_ANN}/end`, undefined],
      ["POST", `/venues/${VENUE}/table-time/${TT_ANN}/move`, { tableId: T4 }],
      ["POST", `/venues/${VENUE}/tabs`, { label: "Walk-up" }],
      ["PATCH", `/venues/${VENUE}/tabs/${TAB_BO}`, { label: "Bo and Di" }],
    ],
  );
  for (const s of server.sent) assert.equal(s.headers.authorization, "Bearer token-abc", s.path);
});

test("A3 the client sends no price, clock, currency or venue of its own", async () => {
  const server = fakeServer(() => ok({}));
  await createFloorClient(server.api).startTableTime(VENUE, { tableId: T2, rateId: RATE });
  assert.deepEqual(Object.keys(server.sent[0].body as object).sort(), ["rateId", "tableId"]);
});

test("A3 start shows the server's answer, then reads the floor again", async () => {
  const h = setup(() => ok(started(), 201));
  const got = await h.actions.start({ tableId: T2, rateId: RATE, tabId: TAB_BO });
  assert.deepEqual(got, { ok: true, note: notes.started("Table 2") });
  assert.equal(notes.started("Table 2"), "Started Table 2.");
  assert.equal(h.sent.length, 1);
  assert.equal(h.refreshes(), 1);
  assert.deepEqual(h.actions.state(), { busy: false, note: "Started Table 2.", kind: "done" });
});

test("A3 end shows the table and the server's amount for it", async () => {
  const ended = tableTime({ tableTimeId: TT_ANN, tableId: T1, tabId: TAB_ANN, startedAt: "2026-12-11T21:30:00.000Z", endedAt: new Date(AS_OF_MS).toISOString(), soFarCents: 1800 });
  const h = setup(() => ok({ tableTime: ended, asOf: new Date(AS_OF_MS).toISOString() }));
  const got = await h.actions.end(TT_ANN);
  assert.deepEqual(got, { ok: true, note: "Stopped Table 1 at $18.00." });
  assert.equal(h.refreshes(), 1);
});

test("A3 move names the new table by its name when it has one", async () => {
  const endedOld = tableTime({ tableTimeId: TT_ANN, tableId: T1, tabId: TAB_ANN, startedAt: "2026-12-11T21:30:00.000Z", endedAt: new Date(AS_OF_MS).toISOString() });
  const moved = tableTime({ tableTimeId: "88888888-8888-4888-8888-888888888888", tableId: T4, tabId: TAB_ANN, startedAt: new Date(AS_OF_MS).toISOString(), soFarCents: 0 });
  const h = setup(() => ok({ ended: endedOld, started: moved, asOf: new Date(AS_OF_MS).toISOString() }));
  const got = await h.actions.move(TT_ANN, T4);
  assert.deepEqual(got, { ok: true, note: "Moved to Snooker." });
  assert.deepEqual(h.sent[0].body, { tableId: T4 });
});

test("A3 a busy table shows the server's line and changes nothing", async () => {
  const h = setup(() => err(409, "conflict", TABLE_IN_USE));
  const before = JSON.stringify(h.snapshot);
  const got = await h.actions.start({ tableId: T1, rateId: RATE });
  assert.deepEqual(got, { ok: false, kind: "refused", message: "That table is already in use." });
  assert.equal(h.refreshes(), 0, "the action itself changes nothing on screen; the next poll does");
  assert.equal(JSON.stringify(h.snapshot), before);
  assert.deepEqual(h.actions.state(), { busy: false, note: "That table is already in use.", kind: "refused" });
});

test("A3 an inactive rate, a missing table and a rate limit each show the server's own words", async () => {
  for (const [answer, words] of [
    [err(409, "conflict", "That rate is turned off."), "That rate is turned off."],
    [err(404, "not-found", "There is no such table.", [{ path: "tableId", message: "There is no such table." }]), "There is no such table."],
    [err(429, "rate-limited", "Too many changes. Try again in a minute."), "Too many changes. Try again in a minute."],
  ] as const) {
    const h = setup(() => answer);
    const got = await h.actions.start({ tableId: T2, rateId: RATE });
    assert.deepEqual(got, { ok: false, kind: "refused", message: words });
  }
});

test("A3 a write with no answer is never sent again: the floor is read and staff are told to check", async () => {
  for (const answer of ["offline", "hang"] as const) {
    const h = setup(() => answer);
    const got = await h.actions.openTab("Walk-up");
    assert.deepEqual(got, { ok: false, kind: "unsure", message: UNSURE });
    assert.equal(h.sent.length, 1, `${answer}: one request only`);
    assert.equal(h.refreshes(), 1, `${answer}: floor read again`);
  }
  assert.equal(UNSURE, "Couldn't tell if that went through. Check the floor before trying again.");
});

test("A3 one action at a time: a second tap while one is pending sends nothing", async () => {
  const gate = deferred<void>();
  const server = fakeServer(() => ok(started(), 201));
  const slow = { ...createFloorClient(server.api) };
  const realStart = slow.startTableTime;
  slow.startTableTime = async (...args) => {
    await gate.promise;
    return realStart(...args);
  };
  const actions = createFloorActions({ client: slow, venueId: VENUE, floor: { snapshot: () => shown(), refresh: async () => {} } });
  const first = actions.start({ tableId: T2, rateId: RATE });
  assert.equal(actions.state().busy, true);
  const second = await actions.end(TT_ANN);
  assert.deepEqual(second, { ok: false, kind: "blocked", message: BUSY });
  gate.resolve();
  await first;
  assert.equal(server.sent.length, 1);
  assert.equal(actions.state().busy, false);
});

test("A3 a tab name is checked by the floor's own rule before anything is sent", async () => {
  const h = setup(() => ok({}));
  assert.deepEqual(await h.actions.openTab("   "), { ok: false, kind: "invalid", message: "Give the tab a name." });
  assert.deepEqual(await h.actions.renameTab(TAB_BO, "x".repeat(61)), { ok: false, kind: "invalid", message: "A name can be at most 60 characters." });
  assert.equal(h.sent.length, 0);
});

test("A3 a tab name is sent cleaned, and the note uses the server's name", async () => {
  const h = setup(() => ok({ tab: tab({ tabId: TAB_BO, label: "Bo", tableTimes: [] }), asOf: new Date(AS_OF_MS).toISOString() }, 201));
  const got = await h.actions.openTab("  Bo \n");
  assert.deepEqual(h.sent[0].body, { label: "Bo" });
  assert.deepEqual(got, { ok: true, note: "Tab opened: Bo." });
  const r = setup(() => ok({ tab: tab({ tabId: TAB_BO, label: "Bo and Di", tableTimes: [] }), asOf: new Date(AS_OF_MS).toISOString() }));
  assert.deepEqual(await r.actions.renameTab(TAB_BO, "Bo and Di"), { ok: true, note: "Tab renamed: Bo and Di." });
});

test("A3 nothing is sent before the floor has loaded", async () => {
  const h = setup(() => ok({}), shown({ received: null, load: "loading", lastGoodMs: null }));
  assert.deepEqual(await h.actions.start({ tableId: T2, rateId: RATE }), { ok: false, kind: "blocked", message: NOT_LOADED });
  assert.equal(h.sent.length, 0);
});

test("A5 nothing is sent offline, for every action", async () => {
  const h = setup(() => ok({}), shown({ online: false }));
  const results = [
    await h.actions.start({ tableId: T2, rateId: RATE }),
    await h.actions.end(TT_ANN),
    await h.actions.move(TT_ANN, T4),
    await h.actions.openTab("Walk-up"),
    await h.actions.renameTab(TAB_BO, "Bo"),
  ];
  for (const r of results) assert.deepEqual(r, { ok: false, kind: "blocked", message: OFFLINE_NO_ACTIONS });
  assert.equal(h.sent.length, 0);
  assert.equal(OFFLINE_NO_ACTIONS, "You're offline. Nothing was sent. Try again when you're back online.");
});
