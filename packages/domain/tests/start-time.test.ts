// A lives tournament's start time (audit Dec 27, item 1): one checked "HH:MM", public, never
// part of the format, the draw or the money.
import test from "node:test";
import assert from "node:assert/strict";
import { addPlayer, createTournament, publicCopy, reportWinner, start, toPublic, updateSettings, type Tournament } from "../src/engine.ts";
import { formatStartTime, readStartTime, START_TIME_SHAPE, startsLine, startTimeProblem } from "../src/start-time.ts";
import { checkSave } from "../src/save.ts";
import { againCopy, copiedSettings } from "../src/director/run-again.ts";
import { secureRandom } from "../src/random.ts";

test("a stored start time is HH:MM on 24 hours, or none", () => {
  for (const ok of [undefined, "", "00:00", "07:05", "19:30", "23:59"]) assert.equal(startTimeProblem(ok), null, String(ok));
  for (const bad of ["24:00", "7:30", "19:60", "19:30:00", "7:30 PM", " 19:30", "1930", 1930, null, {}, "19-30"]) {
    assert.equal(startTimeProblem(bad), START_TIME_SHAPE, String(bad));
  }
});

test("what a director types is read into the stored shape, or refused with the form's words", () => {
  const cases: [string, string][] = [
    ["7:30 PM", "19:30"],
    ["7:30pm", "19:30"],
    ["7:30 p.m.", "19:30"],
    ["7 pm", "19:00"],
    ["7PM", "19:00"],
    ["12:00 am", "00:00"],
    ["12 pm", "12:00"],
    ["12:15 AM", "00:15"],
    ["19:30", "19:30"],
    ["7:30", "07:30"],
    ["0:05", "00:05"],
    ["  8:00 pm ", "20:00"],
    ["", ""],
    ["   ", ""],
  ];
  for (const [typed, stored] of cases) assert.deepEqual(readStartTime(typed), { ok: true, value: stored }, typed);
  // An hour alone can't be told AM from PM; 4 digits are too easy to misread; out of range is refused.
  for (const bad of ["7", "1930", "13 pm", "0 am", "7:60 pm", "25:00", "seven", "7:3", "7:30 xm", "19:30:00"]) {
    assert.deepEqual(readStartTime(bad), { ok: false, problem: START_TIME_SHAPE }, bad);
  }
});

test("a stored time reads on the device's clock, and a bad one shows nothing", () => {
  assert.equal(formatStartTime("19:30", "en-US"), "7:30 PM");
  assert.equal(formatStartTime("00:05", "en-US"), "12:05 AM");
  assert.equal(formatStartTime("19:30", "en-GB"), "19:30");
  assert.equal(startsLine("19:30", "en-US"), "Starts 7:30 PM");
  for (const none of ["", undefined, null, "7:30 PM", "99:99"]) {
    assert.equal(formatStartTime(none, "en-US"), "", String(none));
    assert.equal(startsLine(none, "en-US"), "", String(none));
  }
});

test("a new tournament takes a start time, refuses a bad one, and has none by default", () => {
  assert.equal(createTournament({ startTime: "19:30" }, secureRandom).startTime, "19:30");
  const plain = createTournament({}, secureRandom);
  assert.equal("startTime" in plain, false, "no key at all, as tournaments saved before it existed");
  assert.equal("startTime" in createTournament({ startTime: "" }, secureRandom), false);
  assert.throws(() => createTournament({ startTime: "7:30 PM" }, secureRandom), { message: START_TIME_SHAPE });
});

test("the director can set, change and clear the time at any stage, and nothing else moves", () => {
  let t = createTournament({ name: "Thursday 9-Ball", entryFee: 30, houseFee: 5, tables: 2 }, secureRandom);
  t = updateSettings(t, { startTime: "19:00" });
  assert.equal(t.startTime, "19:00");
  t = updateSettings(t, { startTime: "" });
  assert.equal("startTime" in t, false, "cleared means gone, not an empty string kept");
  assert.throws(() => updateSettings(t, { startTime: "nine" }), { message: START_TIME_SHAPE });

  // Running and finished: a time is a note on when to come, not money, so it isn't locked.
  t = addPlayer(t, { name: "Ann", lives: 1 }, secureRandom);
  t = addPlayer(t, { name: "Bo", lives: 1 }, secureRandom);
  t = start(t, secureRandom);
  const running = updateSettings(t, { startTime: "20:15" });
  assert.equal(running.startTime, "20:15");
  assert.deepEqual(running.matches, t.matches, "the draw is untouched");
  const m = t.matches.find((x) => x.round === t.round && !x.winner)!;
  const done = reportWinner(t, m.id, m.a);
  assert.equal(done.status, "done");
  const later = updateSettings(done, { startTime: "21:00" });
  assert.equal(later.startTime, "21:00");
  assert.equal(later.entryFee, done.entryFee);
  assert.deepEqual(later.players, done.players);
});

test("the public copy carries a good start time only, and old copies still read", () => {
  const t = createTournament({ startTime: "19:30" }, secureRandom);
  assert.equal(toPublic(t).startTime, "19:30");
  assert.equal("startTime" in toPublic(createTournament({}, secureRandom)), false);
  // A hand-edited save with a bad time never publishes it.
  const bad = { ...t, startTime: "7:30 PM" } as Tournament;
  assert.equal("startTime" in toPublic(bad), false);
  // A version 2 copy (no seed, no time) is brought up to date with no time.
  const { seed: _seed, ...v2 } = createTournament({}, secureRandom);
  assert.equal("startTime" in publicCopy({ ...v2, v: 2 } as never), false);
});

test("a save with a start time in another shape is refused, naming the field", () => {
  const t = createTournament({ startTime: "19:30" }, secureRandom);
  assert.equal(checkSave(t.id, t).ok, true);
  assert.equal(checkSave(t.id, { ...t, startTime: "" }).ok, true);
  const { startTime: _gone, ...none } = t;
  assert.equal(checkSave(t.id, none).ok, true, "no time at all, as every older event");
  for (const bad of ["7:30 PM", "24:00", 1930, null]) {
    assert.deepEqual(checkSave(t.id, { ...t, startTime: bad }), { ok: false, field: "event.startTime", message: `${START_TIME_SHAPE} Nothing was saved.` }, String(bad));
  }
});

test("run again carries the start time over and lists it on the review", () => {
  const t = createTournament({ name: "Thursday 9-Ball", date: "2026-12-24", startTime: "19:30" }, secureRandom);
  const copy = againCopy(t, { name: "Thursday 9-Ball", date: "2026-12-31" }, secureRandom) as Tournament;
  assert.equal(copy.startTime, "19:30");
  assert.equal(copiedSettings(t).find((l) => l.label === "Start time")?.value, formatStartTime("19:30"));
  // A bad stored time (only a hand-edited save has one) is left behind, so the copy still makes.
  const odd = againCopy({ ...t, startTime: "late" } as Tournament, { name: "X", date: "2026-12-31" }, secureRandom) as Tournament;
  assert.equal("startTime" in odd, false);
});
