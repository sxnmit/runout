// POS3-4 phone test-first (tests/pos34-contract.md) O: put items on a tab, change a quantity,
// void a line with a reason. Refusals show the server's words and change nothing; a write with
// no answer is never sent again; one action at a time; nothing is sent offline.
import test from "node:test";
import assert from "node:assert/strict";
import type { FloorTab } from "@runout/api/venue-floor-contract";
import { ITEM_HIDDEN, LINE_ALREADY_REMOVED, TAB_CLOSED, VOID_REASON_NEEDED, checkVoidReason, notEnoughStock } from "@runout/domain/venue-menu";
import { NO_SUCH_VENUE } from "@runout/domain/venue-floor";
import { BUSY, NOT_LOADED, OFFLINE_NO_ACTIONS, UNSURE } from "../lib/venue/actions.ts";
import { VENUE_CLOSED } from "../lib/venue/closed.ts";
import { QUANTITY_RANGE, createOrderActions, orderNotes, type OrderState } from "../lib/venue/order-actions.ts";
import { createPosClient } from "../lib/venue/pos-client.ts";
import type { FloorSnapshot } from "../lib/venue/poller.ts";
import { AS_OF, TAB_ANN, VENUE, deferred, err, fakeServer, floorReply, ok, type Answer, type Sent } from "./pos2-fakes.ts";
import { BEER, CIDER, LINE_BEER, annTab, item, line } from "./pos34-fakes.ts";

const shown = (over: Partial<FloorSnapshot> = {}): FloorSnapshot => ({
  venueId: VENUE,
  received: { reply: { ...floorReply(), tabs: [annTab()] }, receivedAtMs: 1_000 },
  load: "ready",
  online: true,
  lastGoodMs: 1_000,
  message: null,
  ...over,
});

const lineReply = (quantity: number, over: { removedAt?: string | null } = {}) => {
  const l = line(LINE_BEER, "Beer", quantity, 650, { removedAt: over.removedAt ?? null });
  const tab = annTab({ lines: over.removedAt ? [] : [l] });
  return { line: l, item: item(BEER, "Beer", 650, { category: "Drinks" }), tab, asOf: AS_OF };
};

function setup(answer: (s: Sent) => Answer, snapshot: FloorSnapshot = shown()) {
  const server = fakeServer(answer);
  let refreshes = 0;
  const tabs: [FloorTab, string][] = [];
  const states: OrderState[] = [];
  const actions = createOrderActions({
    client: createPosClient(server.api),
    venueId: VENUE,
    tabId: TAB_ANN,
    floor: { snapshot: () => snapshot, refresh: async () => void refreshes++ },
    onTab: (tab, asOf) => tabs.push([tab, asOf]),
    onChange: (s) => states.push(s),
  });
  return { actions, sent: server.sent, refreshes: () => refreshes, tabs, states };
}

test("O1 add sends the item (quantity only above 1), notes it, shows the server's tab at once, then reads the floor once", async () => {
  const h = setup(() => ok(lineReply(1), 201));
  const r = await h.actions.add(BEER);
  assert.deepEqual(r, { ok: true, note: orderNotes.added("Beer", 1) });
  assert.equal(orderNotes.added("Beer", 1), "Added Beer.");
  assert.deepEqual(h.sent.map((s) => s.body), [{ menuItemId: BEER }]);
  assert.equal(h.tabs.length, 1);
  assert.equal(h.tabs[0][1], AS_OF);
  assert.equal(h.refreshes(), 1);
  assert.deepEqual(h.actions.state(), { busy: false, note: "Added Beer.", kind: "done" });

  const h2 = setup(() => ok(lineReply(3), 201));
  assert.deepEqual(await h2.actions.add(BEER, 3), { ok: true, note: "Added Beer x3." });
  assert.deepEqual(h2.sent.map((s) => s.body), [{ menuItemId: BEER, quantity: 3 }]);
});

test("O2 change sends the new quantity and notes it", async () => {
  const h = setup(() => ok(lineReply(4)));
  assert.deepEqual(await h.actions.change(LINE_BEER, 4), { ok: true, note: "Beer is now x4." });
  assert.deepEqual(h.sent.map((s) => [s.method, s.body]), [["PATCH", { quantity: 4 }]]);
  assert.equal(h.refreshes(), 1);
});

test("O3 a quantity outside 1 to 99, or not whole, is refused on the phone and nothing is sent", async () => {
  for (const q of [0, -1, 100, 2.5, Number.NaN]) {
    const h = setup(() => ok(lineReply(1)));
    const add = await h.actions.add(BEER, q);
    const change = await h.actions.change(LINE_BEER, q);
    for (const r of [add, change]) assert.deepEqual(r, { ok: false, kind: "invalid", message: QUANTITY_RANGE }, String(q));
    assert.deepEqual(h.sent, [], String(q));
  }
});

test("O4 void sends the reason cleaned the domain's way and notes the item, never the reason", async () => {
  const h = setup(() => ok(lineReply(2, { removedAt: "2026-12-11T23:01:00.000Z" })));
  const r = await h.actions.voidLine(LINE_BEER, "  Spilled   the  pint ");
  const cleaned = checkVoidReason("  Spilled   the  pint ");
  assert.ok(cleaned.ok);
  assert.deepEqual(h.sent.map((s) => [s.method, s.body]), [["DELETE", { reason: cleaned.label }]]);
  assert.deepEqual(r, { ok: true, note: "Took Beer off the tab." });
  for (const s of h.states) assert.ok(!(s.note ?? "").includes("Spilled"), "the reason is never in a note");
});

test("O5 a void with no reason, a blank one or one too long shows the domain's words and sends nothing", async () => {
  for (const reason of ["", "    ", "x".repeat(121)]) {
    const h = setup(() => ok(lineReply(1)));
    const r = await h.actions.voidLine(LINE_BEER, reason);
    const want = checkVoidReason(reason);
    assert.ok(!want.ok);
    assert.deepEqual(r, { ok: false, kind: "invalid", message: want.message });
    assert.deepEqual(h.sent, []);
  }
  assert.equal(checkVoidReason("").ok ? "" : (checkVoidReason("") as { message: string }).message, VOID_REASON_NEEDED);
});

test("O6 a refusal shows the server's words, reads nothing again and shows no new tab", async () => {
  for (const message of [TAB_CLOSED, ITEM_HIDDEN, notEnoughStock(2), notEnoughStock(0), LINE_ALREADY_REMOVED]) {
    const h = setup(() => err(409, "conflict", message));
    const r = await h.actions.add(CIDER, 3);
    assert.deepEqual(r, { ok: false, kind: "refused", message }, message);
    assert.equal(h.refreshes(), 0);
    assert.deepEqual(h.tabs, []);
    assert.deepEqual(h.actions.state(), { busy: false, note: message, kind: "refused" });
  }
});

test("O7 a write with no answer is never sent again: UNSURE and one floor read", async () => {
  for (const a of ["offline", "hang"] as const) {
    const h = setup(() => a);
    const r = await h.actions.add(BEER);
    assert.deepEqual(r, { ok: false, kind: "unsure", message: UNSURE }, a);
    assert.equal(h.sent.length, 1, `${a}: sent once`);
    assert.equal(h.refreshes(), 1);
    assert.deepEqual(h.tabs, []);
  }
  // A 200 we can't read (a proxy page, a crash) is no answer too.
  const bad = setup(() => ({ status: 200, body: "not json at all" }));
  assert.deepEqual(await bad.actions.change(LINE_BEER, 2), { ok: false, kind: "unsure", message: UNSURE });
  assert.equal(bad.sent.length, 1);
  assert.equal(bad.refreshes(), 1);
});

test("O8 offline, or no floor shown: nothing is sent", async () => {
  const off = setup(() => ok(lineReply(1)), shown({ online: false }));
  assert.deepEqual(await off.actions.add(BEER), { ok: false, kind: "blocked", message: OFFLINE_NO_ACTIONS });
  assert.deepEqual(await off.actions.voidLine(LINE_BEER, "Spilled"), { ok: false, kind: "blocked", message: OFFLINE_NO_ACTIONS });
  assert.deepEqual(off.sent, []);
  const none = setup(() => ok(lineReply(1)), shown({ received: null, load: "loading" }));
  assert.deepEqual(await none.actions.change(LINE_BEER, 2), { ok: false, kind: "blocked", message: NOT_LOADED });
  assert.deepEqual(none.sent, []);
});

test("O9 one action at a time: a second tap while one runs sends nothing and says BUSY", async () => {
  const gate = deferred<void>();
  const server = fakeServer(() => ok(lineReply(1), 201));
  // Hold the floor read after the first add, so the first action is still running.
  const slow = createOrderActions({
    client: createPosClient(server.api),
    venueId: VENUE,
    tabId: TAB_ANN,
    floor: { snapshot: () => shown(), refresh: () => gate.promise },
  });
  const pending = slow.add(BEER);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(slow.state().busy, true);
  assert.deepEqual(await slow.add(BEER), { ok: false, kind: "blocked", message: BUSY });
  assert.deepEqual(await slow.voidLine(LINE_BEER, "Spilled"), { ok: false, kind: "blocked", message: BUSY });
  gate.resolve();
  assert.equal((await pending).ok, true);
  assert.equal(slow.state().busy, false);
  assert.equal(server.sent.length, 1);
});

test("O10 an archived venue (not-found, no field) shows VENUE_CLOSED and reads the floor once so it clears", async () => {
  const h = setup(() => err(404, "not-found", NO_SUCH_VENUE));
  const r = await h.actions.add(BEER);
  assert.deepEqual(r, { ok: false, kind: "closed", message: VENUE_CLOSED });
  assert.equal(h.refreshes(), 1);
  assert.deepEqual(h.actions.state(), { busy: false, note: VENUE_CLOSED, kind: "closed" });
});

test("O11 a line or item gone (not-found naming it) is the server's words, not a closed venue", async () => {
  const h = setup(() => err(404, "not-found", "There is no such line on this tab.", [{ path: "lineId", message: "There is no such line on this tab." }]));
  const r = await h.actions.change(LINE_BEER, 2);
  assert.deepEqual(r, { ok: false, kind: "refused", message: "There is no such line on this tab." });
});

test("O12 signed out: the sign-in words, nothing else", async () => {
  const server = fakeServer(() => ok(lineReply(1)), { token: null });
  const actions = createOrderActions({ client: createPosClient(server.api), venueId: VENUE, tabId: TAB_ANN, floor: { snapshot: () => shown(), refresh: async () => {} } });
  const r = await actions.add(BEER);
  assert.equal(r.ok, false);
  assert.equal(r.ok ? "" : r.kind, "blocked");
  assert.deepEqual(server.sent, []);
});
