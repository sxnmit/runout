import assert from "node:assert/strict";
import test from "node:test";
import { addPlayer, createTournament, currentMatches, reportWinner, start, toPublic, type Tournament } from "@runout/domain/engine";
import { noCopy } from "../components/live/model.ts";
import { createPoller, type AppStateLike, type RevRead, type Snapshot, type SummaryRead } from "../components/live/poller.ts";
import type { Fetched } from "../lib/public-event.ts";

function rngFrom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function running(): Tournament {
  const rng = rngFrom(11);
  let t = createTournament({ name: "Thursday Lives", tables: 2 }, rng);
  for (const name of ["Ann", "Bo", "Cy", "Di"]) t = addPlayer(t, { name, lives: 2 }, rng);
  return start(t, rngFrom(2));
}

/** A fake AppState the test moves between foreground and background. */
function fakeAppState(initial = "active") {
  const listeners = new Set<(s: string) => void>();
  const app: AppStateLike & { set(s: string): void } = {
    currentState: initial,
    addEventListener(_type, listener) {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
    set(s: string) {
      app.currentState = s;
      for (const l of listeners) l(s);
    },
  };
  return app;
}

/** Fake timers: the test fires the interval itself. */
function fakeTimers() {
  const live = new Map<number, () => void>();
  let next = 1;
  return {
    setInterval: (fn: () => void) => {
      const id = next++;
      live.set(id, fn);
      return id;
    },
    clearInterval: (id: unknown) => void live.delete(id as number),
    fire: () => [...live.values()].forEach((fn) => fn()),
    count: () => live.size,
  };
}

type Server = { rev: RevRead; state: Fetched; summary: SummaryRead };

function harness(server: Server, app = fakeAppState()) {
  const calls: string[] = [];
  const seen: Snapshot[] = [];
  let clock = 1_000_000;
  const timers = fakeTimers();
  const poller = createPoller({
    appState: app,
    onChange: (s) => seen.push(s),
    now: () => clock,
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval,
    async readRev() {
      calls.push("rev");
      return server.rev;
    },
    async readState() {
      calls.push("state");
      return server.state;
    },
    async readSummary() {
      calls.push("summary");
      return server.summary;
    },
  });
  const settle = () => new Promise((r) => setImmediate(r));
  return {
    poller,
    calls,
    seen,
    timers,
    app,
    last: () => seen.at(-1)!,
    advance: (ms: number) => (clock += ms),
    settle,
    async tickNow() {
      await poller.tick();
    },
  };
}

test("polls the revision first and reads the copy only when it moved", async () => {
  let t = running();
  const server: Server = { rev: { kind: "rev", rev: 4 }, state: { status: "found", state: toPublic(t) }, summary: { kind: "summary", summary: null } };
  const h = harness(server);
  h.poller.start();
  await h.settle();
  assert.deepEqual(h.calls, ["rev", "state"], "the first tick reads the copy; the summary is read only before play");
  assert.equal(h.last().load, "ready");

  // Same revision: one tiny request, no state read.
  h.calls.length = 0;
  await h.tickNow();
  await h.tickNow();
  assert.deepEqual(h.calls, ["rev", "rev"]);

  // A result saved on the web: the revision moves, the copy is read and shown.
  const m = currentMatches(t).find((x) => !x.winner && x.table != null)!;
  t = reportWinner(t, m.id, m.a, rngFrom(3));
  t.updatedAt += 1;
  server.rev = { kind: "rev", rev: 5 };
  server.state = { status: "found", state: toPublic(t) };
  h.calls.length = 0;
  await h.tickNow();
  assert.deepEqual(h.calls, ["rev", "state"]);
  const shown = h.last().event;
  assert.ok(shown?.kind === "lives");
  assert.equal(shown.t.matches.find((x) => x.id === m.id)?.winner, m.a);
  h.poller.stop();
});

test("the timer fires every 5 seconds in the foreground, so a saved result shows within 10 s", async () => {
  const server: Server = { rev: { kind: "rev", rev: 1 }, state: { status: "found", state: toPublic(running()) }, summary: { kind: "summary", summary: null } };
  const delays: number[] = [];
  const poller = createPoller({
    appState: fakeAppState(),
    onChange: () => {},
    setInterval: (_fn, ms) => {
      delays.push(ms);
      return 1;
    },
    clearInterval: () => {},
    readRev: async () => server.rev,
    readState: async () => server.state,
    readSummary: async () => server.summary,
  });
  poller.start();
  assert.deepEqual(delays, [5000]);
  assert.ok(delays[0] * 2 <= 10_000, "two polls fit in 10 s, so one dropped poll is still caught in time");
  poller.stop();
});

test("in the background nothing is asked, and coming back catches up at once", async () => {
  const server: Server = { rev: { kind: "rev", rev: 1 }, state: { status: "found", state: toPublic(running()) }, summary: { kind: "summary", summary: null } };
  const app = fakeAppState("active");
  const h = harness(server, app);
  h.poller.start();
  await h.settle();
  assert.equal(h.timers.count(), 1);

  app.set("background");
  assert.equal(h.timers.count(), 0, "the timer stops in the background");
  h.calls.length = 0;
  h.timers.fire();
  await h.tickNow();
  await h.settle();
  assert.deepEqual(h.calls, [], "no request while out of sight");

  app.set("inactive");
  await h.tickNow();
  assert.deepEqual(h.calls, []);

  server.rev = { kind: "rev", rev: 2 };
  app.set("active");
  await h.settle();
  assert.deepEqual(h.calls, ["rev", "state"], "back on screen: one catch-up tick straight away");
  assert.equal(h.timers.count(), 1);
  h.poller.stop();
});

test("opened in the background: no request until the app is on screen", async () => {
  const server: Server = { rev: { kind: "rev", rev: 1 }, state: { status: "found", state: toPublic(running()) }, summary: { kind: "summary", summary: null } };
  const app = fakeAppState("background");
  const h = harness(server, app);
  h.poller.start();
  await h.settle();
  assert.deepEqual(h.calls, []);
  assert.equal(h.timers.count(), 0);
  app.set("active");
  await h.settle();
  assert.deepEqual(h.calls, ["rev", "state"]);
  h.poller.stop();
});

test("a dropped request keeps the last copy and counts a failure; the next good one clears it", async () => {
  const t = running();
  const server: Server = { rev: { kind: "rev", rev: 1 }, state: { status: "found", state: toPublic(t) }, summary: { kind: "summary", summary: null } };
  const h = harness(server);
  await h.poller.start();
  await h.settle();
  const good = h.last().lastGood;
  assert.ok(good);

  server.rev = { kind: "offline" };
  h.advance(5000);
  await h.tickNow();
  assert.equal(h.last().failures, 1);
  assert.equal(h.last().lastGood, good);
  assert.ok(h.last().event, "the last copy stays on screen");
  assert.equal(h.last().load, "ready");

  // The copy itself failing to load counts too.
  server.rev = { kind: "rev", rev: 2 };
  server.state = { status: "error" };
  await h.tickNow();
  assert.equal(h.last().failures, 2);
  assert.ok(h.last().event);

  server.state = { status: "found", state: toPublic({ ...t, updatedAt: t.updatedAt + 10 }) };
  h.advance(5000);
  await h.tickNow();
  assert.equal(h.last().failures, 0);
  assert.equal(h.last().lastGood, 1_010_000);
  h.poller.stop();
});

test("a revision read again after a failed copy read still reads the copy", async () => {
  const t = running();
  const server: Server = { rev: { kind: "rev", rev: 1 }, state: { status: "error" }, summary: { kind: "summary", summary: null } };
  const h = harness(server);
  await h.tickNow(); // not started: nothing
  assert.deepEqual(h.calls, []);
  h.poller.start();
  await h.settle();
  assert.equal(h.last().load, "error");
  server.state = { status: "found", state: toPublic(t) };
  h.calls.length = 0;
  await h.tickNow();
  assert.deepEqual(h.calls, ["rev", "state"], "the same revision, but no copy was read at it yet");
  assert.equal(h.last().load, "ready");
  h.poller.stop();
});

test("a server without the revision route falls back to reading the copy each tick", async () => {
  const server: Server = { rev: { kind: "unknown" }, state: { status: "found", state: toPublic(running()) }, summary: { kind: "summary", summary: null } };
  const h = harness(server);
  h.poller.start();
  await h.settle();
  h.calls.length = 0;
  await h.tickNow();
  assert.deepEqual(h.calls, ["rev", "state"]);
  h.poller.stop();
});

test("an older copy arriving late never replaces a newer one", async () => {
  const t = running();
  const server: Server = { rev: { kind: "rev", rev: 3 }, state: { status: "found", state: toPublic({ ...t, updatedAt: 500 }) }, summary: { kind: "summary", summary: null } };
  const h = harness(server);
  h.poller.start();
  await h.settle();
  server.rev = { kind: "rev", rev: 4 };
  server.state = { status: "found", state: toPublic({ ...t, updatedAt: 400 }) };
  await h.tickNow();
  const e = h.last().event;
  assert.ok(e?.kind === "lives");
  assert.equal(e.t.updatedAt, 500);
  h.poller.stop();
});

test("a deleted event clears the screen", async () => {
  const server: Server = { rev: { kind: "rev", rev: 3 }, state: { status: "found", state: toPublic(running()) }, summary: { kind: "summary", summary: null } };
  const h = harness(server);
  h.poller.start();
  await h.settle();
  server.rev = { kind: "rev", rev: null };
  server.state = { status: "deleted" };
  await h.tickNow();
  assert.equal(h.last().load, "deleted");
  assert.equal(h.last().event, null);
  h.poller.stop();
});

test("the sign-up list is read before play, at most every 30 s, and not once play starts", async () => {
  const rng = rngFrom(1);
  let setup = createTournament({ name: "Open", tables: 2 }, rng);
  setup = addPlayer(setup, { name: "Ann", lives: 2 }, rng);
  const summary = { open: true, cap: 8, name: "Open", date: "", entryFee: 20, started: false, confirmed: ["Ann"], waitlisted: 0 };
  const server: Server = { rev: { kind: "rev", rev: 1 }, state: { status: "found", state: toPublic(setup) }, summary: { kind: "summary", summary } };
  const h = harness(server);
  h.poller.start();
  await h.settle();
  assert.deepEqual(h.calls, ["rev", "state", "summary"]);
  assert.deepEqual(h.last().summary, summary);

  h.calls.length = 0;
  h.advance(5000);
  await h.tickNow();
  assert.deepEqual(h.calls, ["rev"]);
  h.advance(30_000);
  await h.tickNow();
  assert.deepEqual(h.calls, ["rev", "rev", "summary"]);

  server.rev = { kind: "rev", rev: 2 };
  // Later than the sign-up copy even when both were made in the same millisecond.
  const started = running();
  started.updatedAt = setup.updatedAt + 1;
  server.state = { status: "found", state: toPublic(started) };
  h.calls.length = 0;
  h.advance(60_000);
  await h.tickNow();
  assert.deepEqual(h.calls, ["rev", "state"], "once play starts the sign-up list is not read");
  h.poller.stop();
});

test("stopping mid-tick shows nothing from the cut-off read", async () => {
  let release: (r: RevRead) => void = () => {};
  const seen: Snapshot[] = [];
  const poller = createPoller({
    appState: fakeAppState(),
    onChange: (s) => seen.push(s),
    setInterval: () => 1,
    clearInterval: () => {},
    readRev: () => new Promise<RevRead>((r) => (release = r)),
    readState: async () => ({ status: "error" }),
    readSummary: async () => ({ kind: "failed" }),
  });
  poller.start();
  poller.stop();
  release({ kind: "offline" });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(seen, []);
});

test("a tick still waiting skips the next one instead of stacking requests", async () => {
  let release: (r: RevRead) => void = () => {};
  let asked = 0;
  const poller = createPoller({
    appState: fakeAppState(),
    onChange: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    readRev: () => {
      asked++;
      return new Promise<RevRead>((r) => (release = r));
    },
    readState: async () => ({ status: "missing" }),
    readSummary: async () => ({ kind: "failed" }),
  });
  poller.start();
  await poller.tick();
  await poller.tick();
  assert.equal(asked, 1);
  release({ kind: "rev", rev: null });
  poller.stop();
});

test("PH1-1: a never-made id ends as Not found once the server says it has no sign-up list", async () => {
  const server: Server = { rev: { kind: "unknown" }, state: { status: "missing" }, summary: { kind: "summary", summary: null } };
  const h = harness(server);
  h.poller.start();
  await h.settle();
  assert.equal(h.last().load, "missing");
  assert.equal(h.last().summaryRead, true);
  assert.equal(noCopy(h.last()), "not-found");
  server.summary = { kind: "failed" };
  h.poller.stop();
  const h2 = harness(server);
  h2.poller.start();
  await h2.settle();
  assert.equal(noCopy(h2.last()), "loading", "no answer about the sign-up list: keep asking, don't say Not found");
  h2.poller.stop();
});
