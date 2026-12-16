import test from "node:test";
import assert from "node:assert/strict";
import { addPlayer, createTournament, matchesOnTables, reportWinner, start, type Tournament } from "../src/engine.ts";
import {
  LONG_MATCH_DEFAULT_MIN,
  UNDO_KEEP_MS,
  WATCH_GAP_MS,
  checkLongMatchLimit,
  clockText,
  durationText,
  longSummary,
  readWatch,
  tableClock,
  watchTables,
  type TableWatch,
} from "../src/match-clock.ts";

function rngFrom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const MIN = 60_000;
// A fake clock: every test reads time from here, never from Date.now().
const T0 = Date.UTC(2026, 11, 17, 1, 0, 0);

function field(players: number, tables: number): Tournament {
  const rng = rngFrom(players * 7 + tables);
  let t = createTournament({ name: "Thursday Lives", tables }, rng);
  for (let i = 0; i < players; i++) t = addPlayer(t, { name: `P${i + 1}`, rating: 400 + i * 30, paid: true }, rng);
  return t;
}

/** An open screen looking every 30 seconds from just after `from` up to `to`, as useWatchTables does. */
function keepLooking(w: TableWatch, t: Parameters<typeof watchTables>[1], from: number, to: number): TableWatch {
  for (let at = from + 30_000; at < to; at += 30_000) w = watchTables(w, t, at, true);
  return watchTables(w, t, to, true);
}

/** The clocks a director would see, in table order. */
const clocks = (w: TableWatch, now: number, limit = LONG_MATCH_DEFAULT_MIN) =>
  Object.values(w.on)
    .map((s) => tableClock(s, now, limit))
    .sort((a, b) => a.table - b.table);

test("a device that watched the start times each table from the start, exactly", () => {
  const setup = field(9, 2);
  // The director has the event open while adding players.
  let w = watchTables(null, setup, T0, true);
  assert.deepEqual(w.on, {});
  const t = start(setup, rngFrom(1));
  w = watchTables(w, t, T0 + 20_000, true);
  assert.deepEqual(
    Object.values(w.on).map((s) => [s.since, s.exact]),
    [
      [T0 + 20_000, true],
      [T0 + 20_000, true],
    ],
  );
  assert.deepEqual(
    clocks(w, T0 + 20_000 + 12 * MIN + 59_000).map((c) => clockText(c)),
    ["12 min", "12 min"],
  );
});

test("a second device opening a running event starts when it first saw each match, and says about", () => {
  const t = start(field(9, 2), rngFrom(2));
  const w = watchTables(null, t, T0, true);
  assert.ok(Object.values(w.on).every((s) => s.since === T0 && !s.exact));
  assert.deepEqual(
    clocks(w, T0).map((c) => clockText(c)),
    ["Seen just now", "Seen just now"],
  );
  assert.deepEqual(
    clocks(w, T0 + 12 * MIN).map((c) => clockText(c)),
    ["About 12 min", "About 12 min"],
  );
});

test("a match is long from the limit on, and the words say so as well as the colour", () => {
  const t = start(field(9, 2), rngFrom(3));
  const w = watchTables(watchTables(null, field(9, 2), T0 - 1000, true), t, T0, true);
  const before = clocks(w, T0 + 20 * MIN - 1);
  assert.deepEqual(
    before.map((c) => [c.minutes, c.long, clockText(c)]),
    [
      [19, false, "19 min"],
      [19, false, "19 min"],
    ],
  );
  const after = clocks(w, T0 + 24 * MIN);
  assert.deepEqual(
    after.map((c) => [c.long, clockText(c)]),
    [
      [true, "On for 24 min"],
      [true, "On for 24 min"],
    ],
  );
  assert.equal(longSummary(after), `2 matches running long: tables ${after[0].table} and ${after[1].table}`);
  // A higher limit takes effect at once: the same reading is no longer long.
  assert.deepEqual(
    clocks(w, T0 + 24 * MIN, 30).map((c) => c.long),
    [false, false],
  );
  assert.equal(longSummary(clocks(w, T0 + 24 * MIN, 30)), null);
});

test("entering a result clears that match's time, and the next match on the table starts fresh", () => {
  let t = start(field(9, 2), rngFrom(4));
  let w = watchTables(watchTables(null, field(9, 2), T0 - 1000, true), t, T0, true);
  const [first, second] = matchesOnTables(t);
  const now = T0 + 25 * MIN;
  // The screen looks every 30 seconds while it is open.
  w = keepLooking(w, t, T0, now - 30_000);
  t = reportWinner(t, first.id, first.a, rngFrom(5));
  w = watchTables(w, t, now, true);
  assert.equal(w.on[first.id], undefined);
  assert.equal(w.on[second.id].since, T0);
  const next = matchesOnTables(t).find((m) => m.id !== second.id)!;
  assert.equal(next.table, first.table);
  assert.deepEqual(w.on[next.id], { table: first.table, since: now, exact: true });
  assert.deepEqual(
    clocks(w, now).map((c) => clockText(c)),
    [first.table, second.table]
      .sort((a, b) => (a ?? 0) - (b ?? 0))
      .map((table) => (table === first.table ? "Under 1 min" : "On for 25 min")),
  );
});

test("undoing a result gives the match its time back, but not after a long while", () => {
  const started = start(field(9, 2), rngFrom(6));
  const w0 = watchTables(watchTables(null, field(9, 2), T0 - 1000, true), started, T0, true);
  const [first] = matchesOnTables(started);
  const reported = reportWinner(started, first.id, first.b, rngFrom(7));
  const w1 = watchTables(keepLooking(w0, started, T0, T0 + 10 * MIN - 30_000), reported, T0 + 10 * MIN, true);
  assert.equal(w1.on[first.id], undefined);
  // Undo a minute later: the time is the one from before.
  const w2 = watchTables(w1, started, T0 + 11 * MIN, true);
  assert.deepEqual(w2.on[first.id], { table: first.table, since: T0, exact: true });
  // Undo much later: it starts again, as a match newly on its table.
  const late = T0 + 10 * MIN + UNDO_KEEP_MS + 1;
  const ticks = keepLooking(w1, reported, T0 + 10 * MIN, late - 30_000);
  const w3 = watchTables(ticks, started, late, true);
  assert.deepEqual(w3.on[first.id], { table: first.table, since: late, exact: true });
});

test("the record survives a reload: read back from storage, the times carry on", () => {
  const t = start(field(9, 2), rngFrom(8));
  const w = watchTables(watchTables(null, field(9, 2), T0 - 1000, true), t, T0, true);
  const stored = readWatch(JSON.parse(JSON.stringify(w)));
  assert.deepEqual(stored, w);
  const reloaded = watchTables(stored, t, T0 + 15 * MIN, false);
  assert.deepEqual(reloaded.on, w.on);
  assert.deepEqual(
    clocks(reloaded, T0 + 15 * MIN).map((c) => clockText(c)),
    ["15 min", "15 min"],
  );
});

test("matches that appear after a gap, or on a copy not yet checked, are only about", () => {
  let t = start(field(9, 2), rngFrom(9));
  const watching = watchTables(watchTables(null, field(9, 2), T0 - 1000, true), t, T0, true);
  const [first] = matchesOnTables(t);
  t = reportWinner(t, first.id, first.a, rngFrom(10));
  const next = matchesOnTables(t).find((m) => m.table === first.table)!;
  // The phone was put away for a while: the result came from another device.
  const away = watchTables(watching, t, T0 + WATCH_GAP_MS + 1, true);
  assert.equal(away.on[next.id].exact, false);
  // The app opened an old copy and is still checking it: its looks don't count as watching.
  const opened = watchTables({ ...watching, checkedAt: T0 - 60 * MIN, trustedAt: T0 - 60 * MIN }, start(field(9, 2), rngFrom(9)), T0, false);
  const caughtUp = watchTables(opened, t, T0 + 2000, true);
  assert.equal(caughtUp.on[next.id].exact, false);
  assert.equal(caughtUp.trustedAt, T0 + 2000);
});

test("a phone woken after a while doesn't trust the copy it held, so matches its next copy brings are about", () => {
  // A second director phone watches the start, then is locked for 10 minutes.
  let t = start(field(9, 2), rngFrom(21));
  const watching = watchTables(watchTables(null, field(9, 2), T0 - 1000, true), t, T0, true);
  const [first] = matchesOnTables(t);
  // While it slept, another device entered a result and the next match went on table 1 at T0 + 3 min.
  const fresh = reportWinner(t, first.id, first.a, rngFrom(22));
  const next = matchesOnTables(fresh).find((m) => m.table === first.table)!;
  // On waking, the screen looks first with the copy it still holds; sync still reads "live".
  const woken = watchTables(watching, t, T0 + 13 * MIN, true);
  assert.equal(woken.trustedAt, T0, "a look after a gap doesn't renew trust");
  assert.equal(woken.on[first.id].exact, true, "a match it saw go on keeps its exact time");
  // A second later the follow-up copy arrives with the match that went on meanwhile.
  const caughtUp = watchTables(woken, fresh, T0 + 13 * MIN + 1000, true);
  assert.equal(caughtUp.on[next.id].exact, false);
  assert.equal(clockText(tableClock(caughtUp.on[next.id], T0 + 13 * MIN + 1000, LONG_MATCH_DEFAULT_MIN)), "Seen just now");
  // From then on it is watching again: the next look renews trust, and a match that goes on after is exact.
  assert.equal(caughtUp.trustedAt, T0 + 13 * MIN + 1000);
  t = reportWinner(fresh, next.id, next.a, rngFrom(23));
  const later = matchesOnTables(t).find((m) => m.table === first.table)!;
  const watchingAgain = watchTables(caughtUp, t, T0 + 14 * MIN, true);
  assert.equal(watchingAgain.on[later.id].exact, true);
});

test("a result reported while a phone sleeps (MCP or another device) is about on that phone too", () => {
  const t = start(field(9, 2), rngFrom(24));
  const watching = watchTables(watchTables(null, field(9, 2), T0 - 1000, true), t, T0, true);
  const [, second] = matchesOnTables(t);
  const fresh = reportWinner(t, second.id, second.b, rngFrom(25));
  const next = matchesOnTables(fresh).find((m) => m.table === second.table)!;
  // Three looks with the old copy right after waking, each trusted, then the new copy.
  let w = watchTables(watching, t, T0 + 10 * MIN, true);
  w = watchTables(w, fresh, T0 + 10 * MIN + 1000, true);
  assert.deepEqual([w.on[next.id].since, w.on[next.id].exact], [T0 + 10 * MIN + 1000, false]);
});

test("a device clock set back never shows a time running backwards", () => {
  const t = start(field(9, 2), rngFrom(11));
  const w = watchTables(watchTables(null, field(9, 2), T0 - 1000, true), t, T0, true);
  // A few seconds back (the clock was corrected): times read zero, not less.
  assert.deepEqual(
    clocks(w, T0 - 5000).map((c) => c.minutes),
    [0, 0],
  );
  // An hour back: every time starts again from now, as only about.
  const back = watchTables(w, t, T0 - 60 * MIN, true);
  assert.ok(Object.values(back.on).every((s) => s.since === T0 - 60 * MIN && !s.exact));
});

test("only a running event has matches on tables", () => {
  const t = start(field(2, 1), rngFrom(12));
  const w = watchTables(watchTables(null, field(2, 1), T0 - 1000, true), t, T0, true);
  assert.equal(Object.keys(w.on).length, 1);
  const [m] = matchesOnTables(t);
  let done = t;
  // Two players: play until someone has no lives left.
  while (done.status === "running") {
    const [cur] = matchesOnTables(done);
    done = reportWinner(done, cur.id, m.a, rngFrom(13));
  }
  assert.deepEqual(watchTables(w, done, T0 + MIN, true).on, {});
});

test("a stored record that isn't one is ignored, not trusted", () => {
  assert.equal(readWatch(null), null);
  assert.equal(readWatch("x"), null);
  assert.equal(readWatch({ v: 2, checkedAt: 1, trustedAt: 1, on: {}, left: {} }), null);
  assert.equal(readWatch({ v: 1, checkedAt: 1, trustedAt: 1, on: { m: { table: 1, since: "1", exact: true } }, left: {} }), null);
  assert.equal(readWatch({ v: 1, checkedAt: 1, trustedAt: null, on: {}, left: { m: { table: 1, since: 1, exact: true } } }), null);
  assert.deepEqual(readWatch({ v: 1, checkedAt: 1, trustedAt: null, on: {}, left: {} }), { v: 1, checkedAt: 1, trustedAt: null, on: {}, left: {} });
});

test("the limit is whole minutes from 5 to 240, with 20 by default", () => {
  assert.equal(LONG_MATCH_DEFAULT_MIN, 20);
  assert.deepEqual(checkLongMatchLimit(20), { ok: true, minutes: 20 });
  assert.deepEqual(checkLongMatchLimit(5), { ok: true, minutes: 5 });
  assert.deepEqual(checkLongMatchLimit(240), { ok: true, minutes: 240 });
  for (const bad of [0, 4, 241, 12.5, Number.NaN]) {
    assert.deepEqual(checkLongMatchLimit(bad), { ok: false, error: "Pick between 5 and 240 minutes." });
  }
});

test("times and the summary line read naturally", () => {
  assert.deepEqual([0, 12, 59, 60, 65, 125].map(durationText), ["0 min", "12 min", "59 min", "1 h", "1 h 5 min", "2 h 5 min"]);
  assert.equal(clockText({ table: 1, minutes: 75, long: true, exact: false }), "On for about 1 h 15 min");
  assert.equal(longSummary([{ table: 4, minutes: 30, long: true, exact: true }]), "1 match running long: table 4");
  assert.equal(
    longSummary([5, 2, 3].map((table) => ({ table, minutes: 30, long: true, exact: true }))),
    "3 matches running long: tables 2, 3 and 5",
  );
  assert.equal(longSummary([{ table: 1, minutes: 3, long: false, exact: true }]), null);
});
