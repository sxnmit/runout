// POS2 test-first (tests/pos2-contract.md) A5: offline, the floor keeps the last data with
// "Offline, last updated <time>" and every action is off; nothing is queued for later.
import test from "node:test";
import assert from "node:assert/strict";
import type { FloorReply } from "@runout/api/venue-floor-contract";
import type { ApiCall } from "../lib/api.ts";
import { canAct, createFloorActions, freshnessLine } from "../lib/venue/actions.ts";
import { createFloorClient } from "../lib/venue/client.ts";
import { createFloorMemory, createFloorPoller, type FloorSnapshot } from "../lib/venue/poller.ts";
import { AS_OF_MS, RATE, T2, VENUE, fakeAppState, fakeServer, fakeTimers, floorReply, ok, settle } from "./pos2-fakes.ts";

const snap = (over: Partial<FloorSnapshot> = {}): FloorSnapshot => ({
  venueId: VENUE,
  received: { reply: floorReply(), receivedAtMs: AS_OF_MS },
  load: "ready",
  online: true,
  lastGoodMs: AS_OF_MS,
  message: null,
  ...over,
});

test("A5 a read with no answer keeps the floor and marks it offline; the next answer clears it", async () => {
  const answers: ApiCall<FloorReply>[] = [
    { ok: true, status: 200, data: floorReply() },
    { ok: false, code: "offline", message: "x", field: null, status: 0 },
    { ok: false, code: "timeout", message: "x", field: null, status: 0 },
    { ok: true, status: 200, data: floorReply({ asOf: new Date(AS_OF_MS + 15_000).toISOString() }) },
  ];
  const timers = fakeTimers();
  let clock = AS_OF_MS;
  const poller = createFloorPoller({
    venueId: VENUE,
    appState: fakeAppState(),
    memory: createFloorMemory(),
    onChange: () => {},
    now: () => clock,
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval,
    read: async () => answers.shift()!,
  });
  poller.start();
  await settle();
  const firstGood = poller.snapshot().lastGoodMs;
  for (let i = 0; i < 2; i++) {
    clock += 5_000;
    timers.fire();
    await settle();
    const s = poller.snapshot();
    assert.equal(s.online, false);
    assert.equal(s.load, "ready", "offline never drops the floor");
    assert.equal(s.received?.reply.asOf, floorReply().asOf);
    assert.equal(s.lastGoodMs, firstGood, "last updated stays at the last answer");
  }
  clock += 5_000;
  timers.fire();
  await settle();
  assert.equal(poller.snapshot().online, true);
  assert.equal(poller.snapshot().lastGoodMs, clock);
  poller.stop();
});

test("A5 the offline line names the last update on the venue's clock", () => {
  assert.equal(freshnessLine(snap({ online: false }), true), "Offline, last updated 6:00 PM");
  assert.equal(freshnessLine(snap({ online: false }), false), "Offline, last updated 18:00");
  assert.equal(freshnessLine(snap({ online: false, received: null, lastGoodMs: null, load: "loading" }), true), "Offline. The floor hasn't loaded yet.");
  assert.equal(freshnessLine(snap(), true), null);
});

test("A5 every action button is off offline, before the first load, while one runs, or once the venue is gone", () => {
  assert.equal(canAct(snap(), false), true);
  assert.equal(canAct(snap({ load: "error", message: "Too many requests." }), false), true, "a kept floor after a refusal still works");
  assert.equal(canAct(snap({ online: false }), false), false);
  assert.equal(canAct(snap({ received: null, load: "loading", lastGoodMs: null }), false), false);
  assert.equal(canAct(snap(), true), false);
  assert.equal(canAct(snap({ received: null, load: "gone" }), false), false);
  assert.equal(canAct(snap({ load: "signed-out" }), false), false);
  assert.equal(canAct(snap({ load: "unavailable" }), false), false);
});

test("A5 an action tried offline is not sent later when the connection returns", async () => {
  const server = fakeServer(() => ok({}));
  let current = snap({ online: false });
  const actions = createFloorActions({ client: createFloorClient(server.api), venueId: VENUE, floor: { snapshot: () => current, refresh: async () => {} } });
  await actions.start({ tableId: T2, rateId: RATE });
  await actions.openTab("Walk-up");
  current = snap({ online: true });
  await settle();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(server.sent.length, 0);
  assert.equal(actions.state().busy, false);
});
