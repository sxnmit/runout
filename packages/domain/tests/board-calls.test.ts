import test from "node:test";
import assert from "node:assert/strict";
import { CALL_BANNER_MS, CALL_MARK_MS, callView, spotCalls, trackCalls, type HeardCall } from "../src/board.ts";
import { addPlayer, createTournament, matchesOnTables, playerById, reportWinner, start, toPublic, updateSettings, type Tournament } from "../src/engine.ts";

function rngFrom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function field(players: number, tables: number, names?: string[]): Tournament {
  const rng = rngFrom(players * 31 + tables);
  let t = createTournament({ name: "Thursday Lives", tables }, rng);
  for (let i = 0; i < players; i++) t = addPlayer(t, { name: names?.[i] ?? `P${i + 1}`, rating: 400 + i * 30, paid: true }, rng);
  return t;
}

const pub = toPublic;
const names = (t: Tournament, matchId: string) => {
  const m = t.matches.find((x) => x.id === matchId);
  return m ? [playerById(t, m.a)?.name, playerById(t, m.b)?.name] : [];
};
/** Reports table `table`'s match for its first player. */
function finish(t: Tournament, table: number, rng: () => number): Tournament {
  const m = matchesOnTables(t).find((x) => x.table === table);
  if (!m) throw new Error(`no match on table ${table}`);
  return reportWinner(t, m.id, m.a, rng);
}

test("a match that newly gets a table is a call; matches already on tables are not", () => {
  const rng = rngFrom(9);
  const before = start(field(9, 2), rng);
  const waitingFirst = before.matches[2];
  const after = finish(before, 2, rng);

  assert.deepEqual(spotCalls(pub(before), pub(after)), [{ matchId: waitingFirst.id, table: 2, names: names(after, waitingFirst.id) }]);
  // The first copy a screen sees is never a call, even with every table full.
  assert.deepEqual(spotCalls(null, pub(after)), []);
  // The same copy again calls nothing.
  assert.deepEqual(spotCalls(pub(after), pub(after)), []);
});

test("several calls in one change come lowest table first", () => {
  const rng = rngFrom(4);
  const before = start(field(20, 2), rng);
  // Five more tables open: the next five matches in line take tables 3 to 7 at once.
  const after = updateSettings(before, { tables: 7 });
  const calls = spotCalls(pub(before), pub(after));
  assert.deepEqual(calls.map((c) => c.table), [3, 4, 5, 6, 7]);
  for (const c of calls) assert.deepEqual(c.names, names(after, c.matchId));
});

test("a new round's draw calls every match it puts on a table", () => {
  const rng = rngFrom(11);
  let t = start(field(4, 2), rng);
  const lastOfRound = finish(t, 1, rng);
  t = finish(lastOfRound, 2, rng);
  assert.equal(t.round, 2);
  const calls = spotCalls(pub(lastOfRound), pub(t));
  assert.deepEqual(calls.map((c) => c.table), matchesOnTables(t).map((m) => m.table));
  assert.ok(calls.length >= 1);
  assert.ok(calls.every((c) => t.matches.find((m) => m.id === c.matchId)?.round === 2));
});

test("when a copy brings several results at once, only the latest change calls", () => {
  const rng = rngFrom(9);
  const seen = start(field(9, 2), rng);
  // The screen misses the copy after table 2's result and next sees the one after table 1's.
  const missed = finish(seen, 2, rng);
  const latest = finish(missed, 1, rng);
  const lastCalled = matchesOnTables(latest).find((m) => m.table === 1);
  assert.deepEqual(spotCalls(pub(seen), pub(latest)).map((c) => c.matchId), [lastCalled?.id]);
  // Seen one copy at a time, both are calls.
  assert.equal(spotCalls(pub(seen), pub(missed)).length, 1);
  assert.equal(spotCalls(pub(missed), pub(latest)).length, 1);
});

test("several results that end a round still call the whole new draw", () => {
  const rng = rngFrom(11);
  const seen = start(field(4, 2), rng);
  const t = finish(finish(seen, 1, rng), 2, rng);
  assert.equal(t.round, 2);
  assert.equal(spotCalls(pub(seen), pub(t)).length, matchesOnTables(t).length);
});

test("a finished event and an event not started call nothing", () => {
  const rng = rngFrom(21);
  const setup = field(4, 2);
  let t = start(setup, rng);
  assert.deepEqual(spotCalls(pub(setup), pub(t)).length, matchesOnTables(t).length, "the first draw calls its tables");
  let prev = t;
  while (t.status === "running") {
    prev = t;
    t = finish(t, matchesOnTables(t)[0].table ?? 1, rng);
  }
  assert.deepEqual(spotCalls(pub(prev), pub(t)), []);
  assert.deepEqual(spotCalls(pub(setup), pub(setup)), []);
});

test("undoing a result calls the match that goes back on the table", () => {
  const rng = rngFrom(9);
  const before = start(field(9, 2), rng);
  const onTwo = matchesOnTables(before).find((m) => m.table === 2);
  const after = finish(before, 2, rng);
  // Undo puts the earlier copy back with a new time, the way the director's screen does.
  const undone = { ...before, updatedAt: after.updatedAt + 1 };
  const calls = spotCalls(pub(after), pub(undone));
  assert.deepEqual(calls.map((c) => [c.matchId, c.table]), [[onTwo?.id, 2]]);
});

test("names are kept as entered, long or the same", () => {
  const long = "Bartholomew Featherstonehaugh-Cholmondeley";
  const rng = rngFrom(2);
  // addPlayer refuses a name already on the list (#166), so the two later Alexes are
  // renamed after: a copy saved before that rule, or kept once started, can hold them.
  const sameNames = (t: Tournament): Tournament => ({ ...t, players: t.players.map((p) => ({ ...p, name: p.name.replace(/^Alex \d$/, "Alex") })) });
  const before = start(sameNames(field(6, 1, ["Alex", "Alex 2", long, "Sam", "Alex 3", "Jo"])), rng);
  const after = finish(before, 1, rng);
  const [call] = spotCalls(pub(before), pub(after));
  assert.deepEqual(call.names, names(after, call.matchId));
  assert.ok(after.players.some((p) => p.name === long));
});

test("trackCalls keeps a call while its match stays on that table and its mark lasts", () => {
  const rng = rngFrom(9);
  const t0 = start(field(9, 2), rng);
  const now = t0.updatedAt;
  const t1 = finish(t0, 2, rng);
  let state = trackCalls([], pub(t0), pub(t1), now);
  assert.equal(state.fresh.length, 1);
  assert.equal(state.heard[0].heardAt, now);

  // A copy that changes nothing new keeps the call.
  state = trackCalls(state.heard, pub(t1), pub(t1), now + 1000);
  assert.equal(state.heard.length, 1);
  assert.equal(state.fresh.length, 0);

  // The called match finishes: it leaves the banner and loses its mark.
  const t2 = finish(t1, 2, rng);
  state = trackCalls(state.heard, pub(t1), { ...pub(t2), updatedAt: now + 2000 }, now + 2000);
  assert.ok(!state.heard.some((c) => c.matchId === t1.matches[2].id));
});

test("a copy that arrives late is a new baseline, not a burst of calls", () => {
  const rng = rngFrom(9);
  const t0 = start(field(9, 2), rng);
  const t1 = finish(t0, 2, rng);
  // The screen was cut off: it hears this copy a minute after the change was made.
  const state = trackCalls([], pub(t0), pub(t1), t1.updatedAt + CALL_BANNER_MS + 1);
  assert.deepEqual(state.fresh, []);
  assert.deepEqual(state.heard, []);
  // A screen whose clock runs a little behind the director's still calls.
  assert.equal(trackCalls([], pub(t0), pub(t1), t1.updatedAt - 5000).fresh.length, 1);
});

test("callView shows up to three calls, counts the rest, and runs out on time", () => {
  const call = (table: number, heardAt: number): HeardCall => ({ matchId: `m${table}`, table, names: ["A", "B"], heardAt });
  const heard = [call(5, 0), call(2, 0), call(7, 0), call(1, 0), call(3, 10_000)];
  let view = callView(heard, "running", 1000);
  assert.deepEqual(view.banner?.shown.map((c) => c.table), [1, 2, 3]);
  assert.equal(view.banner?.more, 2);
  assert.deepEqual(view.marked, [1, 2, 3, 5, 7]);
  assert.equal(view.nextChange, CALL_BANNER_MS);

  // After 45 seconds only the later call is left in the banner; every tile keeps its mark.
  view = callView(heard, "running", CALL_BANNER_MS);
  assert.deepEqual(view.banner?.shown.map((c) => c.table), [3]);
  assert.equal(view.banner?.more, 0);
  assert.deepEqual(view.marked, [1, 2, 3, 5, 7]);

  view = callView(heard, "running", CALL_BANNER_MS + 10_000);
  assert.equal(view.banner, null);
  assert.equal(view.nextChange, CALL_MARK_MS);

  view = callView(heard, "running", CALL_MARK_MS + 10_000);
  assert.deepEqual(view, { banner: null, marked: [], nextChange: null });
});

test("a finished event shows no banner and no marks", () => {
  const heard: HeardCall[] = [{ matchId: "m1", table: 1, names: ["A", "B"], heardAt: 0 }];
  assert.deepEqual(callView(heard, "done", 10), { banner: null, marked: [], nextChange: null });
  assert.deepEqual(callView(heard, "setup", 10), { banner: null, marked: [], nextChange: null });
});
