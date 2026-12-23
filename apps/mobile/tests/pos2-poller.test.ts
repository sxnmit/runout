// POS2 test-first (tests/pos2-contract.md) A2: the floor shows what it last loaded at once,
// then refreshes every 5 s in the foreground and never in the background.
import test from "node:test";
import assert from "node:assert/strict";
import type { FloorReply } from "@runout/api/venue-floor-contract";
import type { ApiCall } from "../lib/api.ts";
import { FLOOR_POLL_MS, createFloorMemory, createFloorPoller, type FloorSnapshot } from "../lib/venue/poller.ts";
import { AS_OF_MS, OTHER_VENUE, VENUE, deferred, fakeAppState, fakeTimers, floorReply, settle } from "./pos2-fakes.ts";

const good = (reply: FloorReply = floorReply()): ApiCall<FloorReply> => ({ ok: true, status: 200, data: reply });
const fail = (code: "offline" | "timeout" | "not-found" | "not-signed-in" | "use-legacy" | "rate-limited", message = "x"): ApiCall<FloorReply> => ({
  ok: false,
  code,
  message,
  field: null,
  status: code === "not-found" ? 404 : 0,
});

function harness(opts: { answers?: ApiCall<FloorReply>[]; app?: ReturnType<typeof fakeAppState>; memory?: ReturnType<typeof createFloorMemory>; venueId?: string } = {}) {
  const app = opts.app ?? fakeAppState();
  const timers = fakeTimers();
  const memory = opts.memory ?? createFloorMemory();
  const seen: FloorSnapshot[] = [];
  const answers = [...(opts.answers ?? [])];
  let reads = 0;
  let clock = 5_000_000;
  const poller = createFloorPoller({
    venueId: opts.venueId ?? VENUE,
    appState: app,
    memory,
    onChange: (s) => seen.push(s),
    now: () => clock,
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval,
    async read() {
      reads++;
      return answers.length > 1 ? answers.shift()! : (answers[0] ?? good());
    },
  });
  return { poller, app, timers, memory, seen, reads: () => reads, advance: (ms: number) => (clock += ms), clock: () => clock };
}

test("A2 the poll time is 5 seconds", () => {
  assert.equal(FLOOR_POLL_MS, 5000);
});

test("A2 start reads at once and sets one 5 s timer in the foreground", async () => {
  const h = harness();
  h.poller.start();
  await settle();
  assert.equal(h.reads(), 1);
  assert.deepEqual(h.timers.periods(), [FLOOR_POLL_MS]);
  const s = h.poller.snapshot();
  assert.equal(s.load, "ready");
  assert.equal(s.online, true);
  assert.equal(s.received?.reply.asOf, floorReply().asOf);
  assert.equal(s.received?.receivedAtMs, h.clock());
  h.timers.fire();
  await settle();
  assert.equal(h.reads(), 2);
  h.poller.stop();
});

test("A2 nothing is read in the background, and coming back reads at once", async () => {
  const h = harness();
  h.poller.start();
  await settle();
  h.app.set("background");
  assert.equal(h.timers.count(), 0, "no timer in the background");
  await h.poller.tick();
  assert.equal(h.reads(), 1, "a tick in the background reads nothing");
  h.app.set("active");
  await settle();
  assert.equal(h.reads(), 2, "catch-up read on return");
  assert.equal(h.timers.count(), 1);
  h.poller.stop();
});

test("A2 a phone that starts in the background reads nothing until it comes to the front", async () => {
  const h = harness({ app: fakeAppState("background") });
  h.poller.start();
  await settle();
  assert.equal(h.reads(), 0);
  assert.equal(h.timers.count(), 0);
  h.app.set("active");
  await settle();
  assert.equal(h.reads(), 1);
  h.poller.stop();
});

test("A2 one read at a time: a tick while a read runs sends nothing", async () => {
  const gate = deferred<ApiCall<FloorReply>>();
  let reads = 0;
  const poller = createFloorPoller({
    venueId: VENUE,
    appState: fakeAppState(),
    memory: createFloorMemory(),
    onChange: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    read: () => {
      reads++;
      return gate.promise;
    },
  });
  poller.start();
  await poller.tick();
  assert.equal(reads, 1);
  gate.resolve(good());
  await settle();
  poller.stop();
});

test("A2 going to the background cancels a read in flight, and its late answer changes nothing", async () => {
  const gate = deferred<ApiCall<FloorReply>>();
  let signal: AbortSignal | null = null;
  const app = fakeAppState();
  const poller = createFloorPoller({
    venueId: VENUE,
    appState: app,
    memory: createFloorMemory(),
    onChange: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    read: (s) => {
      signal = s;
      return gate.promise;
    },
  });
  poller.start();
  app.set("background");
  assert.equal((signal as AbortSignal | null)?.aborted, true);
  gate.resolve(good());
  await settle();
  assert.equal(poller.snapshot().load, "loading");
  poller.stop();
});

test("A2 an older reply never replaces a newer one (asOf only moves forward)", async () => {
  const newer = floorReply({ asOf: new Date(AS_OF_MS + 10_000).toISOString() });
  const older = floorReply({ asOf: new Date(AS_OF_MS).toISOString(), tables: [] });
  const h = harness({ answers: [good(newer), good(older)] });
  h.poller.start();
  await settle();
  h.timers.fire();
  await settle();
  assert.equal(h.poller.snapshot().received?.reply.asOf, newer.asOf);
  assert.equal(h.poller.snapshot().received?.reply.tables.length, 4);
  h.poller.stop();
});

test("A2 reopening a venue's floor shows the last floor read at once, from memory, before any read answers", async () => {
  const memory = createFloorMemory();
  const first = harness({ memory });
  first.poller.start();
  await settle();
  first.poller.stop();
  const gate = deferred<ApiCall<FloorReply>>();
  const seen: FloorSnapshot[] = [];
  const again = createFloorPoller({ venueId: VENUE, appState: fakeAppState(), memory, onChange: (s) => seen.push(s), setInterval: () => 1, clearInterval: () => {}, read: () => gate.promise });
  assert.equal(again.snapshot().load, "ready");
  assert.equal(again.snapshot().received?.reply.venueId, VENUE);
  again.start();
  gate.resolve(good());
  await settle();
  again.stop();
});

test("A2 memory is per venue, and sign-out forgets every venue", async () => {
  const memory = createFloorMemory();
  const h = harness({ memory });
  h.poller.start();
  await settle();
  h.poller.stop();
  assert.ok(memory.get(VENUE));
  assert.equal(memory.get(OTHER_VENUE), null);
  memory.clear();
  assert.equal(memory.get(VENUE), null);
});

test("A2 stop clears the timer, the AppState listener and any read in flight", async () => {
  const h = harness();
  h.poller.start();
  await settle();
  h.poller.stop();
  assert.equal(h.timers.count(), 0);
  assert.equal(h.app.listeners(), 0);
  h.app.set("active");
  await settle();
  assert.equal(h.reads(), 1);
});

test("A2 refresh reads now even between ticks (after an action)", async () => {
  const h = harness();
  h.poller.start();
  await settle();
  await h.poller.refresh();
  assert.equal(h.reads(), 2);
  h.poller.stop();
});

test("A1 a venue that answers not-found (removed from the staff) clears the floor and says so", async () => {
  const h = harness({ answers: [good(), fail("not-found", "There is no such venue.")] });
  h.poller.start();
  await settle();
  h.timers.fire();
  await settle();
  const s = h.poller.snapshot();
  assert.equal(s.load, "gone");
  assert.equal(s.received, null, "customers' tab names are not left on screen");
  assert.equal(s.message, "There is no such venue.");
  assert.equal(h.memory.get(VENUE), null);
  h.poller.stop();
});

test("A2 signed out and unavailable are told apart; a rate limit keeps the floor with the server's words", async () => {
  const out = harness({ answers: [fail("not-signed-in")] });
  out.poller.start();
  await settle();
  assert.equal(out.poller.snapshot().load, "signed-out");
  out.poller.stop();

  const legacy = harness({ answers: [fail("use-legacy")] });
  legacy.poller.start();
  await settle();
  assert.equal(legacy.poller.snapshot().load, "unavailable");
  legacy.poller.stop();

  const limited = harness({ answers: [good(), fail("rate-limited", "Too many requests. Try again in a minute.")] });
  limited.poller.start();
  await settle();
  limited.timers.fire();
  await settle();
  const s = limited.poller.snapshot();
  assert.equal(s.load, "error");
  assert.ok(s.received, "the floor stays");
  assert.equal(s.message, "Too many requests. Try again in a minute.");
  assert.equal(s.online, true);
  limited.poller.stop();
});
