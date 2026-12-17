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

/** A look by a connected screen that has just heard from the database, unless `heardAt` says otherwise. */
const look = (w: TableWatch | null, t: Parameters<typeof watchTables>[1], now: number, trusted = true, heardAt: number | null = now) =>
  watchTables(w, t, now, trusted, heardAt);

/** An open screen looking every 30 seconds from just after `from` up to `to`, as useWatchTables does. */
function keepLooking(w: TableWatch, t: Parameters<typeof watchTables>[1], from: number, to: number): TableWatch {
  for (let at = from + 30_000; at < to; at += 30_000) w = look(w, t, at, true);
  return look(w, t, to, true);
}

/** The clocks a director would see, in table order. */
const clocks = (w: TableWatch, now: number, limit = LONG_MATCH_DEFAULT_MIN) =>
  Object.values(w.on)
    .map((s) => tableClock(s, now, limit))
    .sort((a, b) => a.table - b.table);

test("a device that watched the start times each table from the start, exactly", () => {
  const setup = field(9, 2);
  // The director has the event open while adding players.
  let w = look(null, setup, T0, true);
  assert.deepEqual(w.on, {});
  const t = start(setup, rngFrom(1));
  w = look(w, t, T0 + 20_000, true);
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
  const w = look(null, t, T0, true);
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
  const w = look(look(null, field(9, 2), T0 - 1000, true), t, T0, true);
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
  let w = look(look(null, field(9, 2), T0 - 1000, true), t, T0, true);
  const [first, second] = matchesOnTables(t);
  const now = T0 + 25 * MIN;
  // The screen looks every 30 seconds while it is open.
  w = keepLooking(w, t, T0, now - 30_000);
  t = reportWinner(t, first.id, first.a, rngFrom(5));
  w = look(w, t, now, true);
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
  const w0 = look(look(null, field(9, 2), T0 - 1000, true), started, T0, true);
  const [first] = matchesOnTables(started);
  const reported = reportWinner(started, first.id, first.b, rngFrom(7));
  const w1 = look(keepLooking(w0, started, T0, T0 + 10 * MIN - 30_000), reported, T0 + 10 * MIN, true);
  assert.equal(w1.on[first.id], undefined);
  // Undo a minute later: the time is the one from before.
  const w2 = look(w1, started, T0 + 11 * MIN, true);
  assert.deepEqual(w2.on[first.id], { table: first.table, since: T0, exact: true });
  // Undo much later: it starts again, as a match newly on its table.
  const late = T0 + 10 * MIN + UNDO_KEEP_MS + 1;
  const ticks = keepLooking(w1, reported, T0 + 10 * MIN, late - 30_000);
  const w3 = look(ticks, started, late, true);
  assert.deepEqual(w3.on[first.id], { table: first.table, since: late, exact: true });
});

test("the record survives a reload: read back from storage, the times carry on", () => {
  const t = start(field(9, 2), rngFrom(8));
  const w = look(look(null, field(9, 2), T0 - 1000, true), t, T0, true);
  const stored = readWatch(JSON.parse(JSON.stringify(w)));
  assert.deepEqual(stored, w);
  const reloaded = look(stored, t, T0 + 15 * MIN, false);
  assert.deepEqual(reloaded.on, w.on);
  assert.deepEqual(
    clocks(reloaded, T0 + 15 * MIN).map((c) => clockText(c)),
    ["15 min", "15 min"],
  );
});

test("matches that appear after a gap, or on a copy not yet checked, are only about", () => {
  let t = start(field(9, 2), rngFrom(9));
  const watching = look(look(null, field(9, 2), T0 - 1000, true), t, T0, true);
  const [first] = matchesOnTables(t);
  t = reportWinner(t, first.id, first.a, rngFrom(10));
  const next = matchesOnTables(t).find((m) => m.table === first.table)!;
  // The phone was put away for a while: the result came from another device.
  const away = look(watching, t, T0 + WATCH_GAP_MS + 1, true);
  assert.equal(away.on[next.id].exact, false);
  // The app opened an old copy and is still checking it: its looks don't count as watching.
  const opened = look({ ...watching, checkedAt: T0 - 60 * MIN, trustedAt: T0 - 60 * MIN }, start(field(9, 2), rngFrom(9)), T0, false);
  const caughtUp = look(opened, t, T0 + 2000, true);
  assert.equal(caughtUp.on[next.id].exact, false);
  assert.equal(caughtUp.trustedAt, T0 + 2000);
});

/** A phone watches two matches go on at T0 (it last heard from the database then), and a result is reported elsewhere while it sleeps. */
function sleptThrough(seed: number) {
  const t = start(field(9, 2), rngFrom(seed));
  const watching = look(look(null, field(9, 2), T0 - 1000, true), t, T0, true);
  const [, second] = matchesOnTables(t);
  const fresh = reportWinner(t, second.id, second.b, rngFrom(seed + 1));
  const next = matchesOnTables(fresh).find((m) => m.table === second.table)!;
  return { t, watching, second, fresh, next };
}

test("a phone woken after a while doesn't trust the copy it held, so matches its next copy brings are about", () => {
  // A second director phone watches the start, then is locked for 10 minutes.
  let t = start(field(9, 2), rngFrom(21));
  const watching = look(look(null, field(9, 2), T0 - 1000, true), t, T0, true);
  const [first] = matchesOnTables(t);
  // While it slept, another device entered a result and the next match went on table 1 at T0 + 3 min.
  const fresh = reportWinner(t, first.id, first.a, rngFrom(22));
  const next = matchesOnTables(fresh).find((m) => m.table === first.table)!;
  // On waking, the screen looks first with the copy it still holds; sync still reads "live".
  const woken = look(watching, t, T0 + 13 * MIN, true, T0);
  assert.equal(woken.trustedAt, T0, "a look after a gap doesn't renew trust");
  assert.equal(woken.wokeAt, T0 + 13 * MIN);
  assert.equal(woken.on[first.id].exact, true, "a match it saw go on keeps its exact time");
  // A second later the copy the app fetched after waking arrives with the match that went on meanwhile.
  const caughtUp = look(woken, fresh, T0 + 13 * MIN + 1000, true, T0 + 13 * MIN + 200);
  assert.equal(caughtUp.on[next.id].exact, false);
  assert.equal(clockText(tableClock(caughtUp.on[next.id], T0 + 13 * MIN + 1000, LONG_MATCH_DEFAULT_MIN)), "Seen just now");
  // That copy came from the database after the wake, so it is watching again: a match that goes on after is exact.
  assert.equal(caughtUp.trustedAt, T0 + 13 * MIN + 1000);
  assert.equal(caughtUp.wokeAt, null);
  t = reportWinner(fresh, next.id, next.a, rngFrom(23));
  const later = matchesOnTables(t).find((m) => m.table === first.table)!;
  const watchingAgain = look(caughtUp, t, T0 + 14 * MIN, true);
  assert.equal(watchingAgain.on[later.id].exact, true);
});

test("a result reported while a phone sleeps (MCP or another device) is about on that phone too", () => {
  const { t, watching, fresh, next } = sleptThrough(24);
  const wake = T0 + 10 * MIN;
  // Three looks with the old copy right after waking, each trusted (sync reads "live"), then the new copy.
  let w = look(watching, t, wake, true, T0);
  w = look(w, t, wake + 5, true, T0);
  w = look(w, t, wake + 10, true, T0);
  assert.equal(w.trustedAt, T0, "looks with the old copy never renew trust");
  w = look(w, fresh, wake + 1000, true, wake + 300);
  assert.deepEqual([w.on[next.id].since, w.on[next.id].exact], [wake + 1000, false]);
});

test("two looks with the old copy on waking (the overdue timer and the screen coming back) still leave a slept-through match about", () => {
  const { t, watching, fresh, next } = sleptThrough(26);
  const wake = T0 + 13 * MIN;
  let w = look(watching, t, wake, true, T0);
  w = look(w, t, wake + 5, true, T0);
  assert.equal(w.trustedAt, T0);
  w = look(w, fresh, wake + 1000, true, wake + 400);
  assert.equal(w.on[next.id].exact, false);
  assert.equal(clockText(tableClock(w.on[next.id], wake + 1000, LONG_MATCH_DEFAULT_MIN)), "Seen just now");
});

test("a fetch that times out on waking doesn't let the 30-second looks vouch for the old copy", () => {
  const { t, watching, fresh, next } = sleptThrough(28);
  const wake = T0 + 13 * MIN;
  // Patchy wifi: the fetch asked on waking times out after 8 s and sync reads "offline", which counts as trusted.
  let w = look(watching, t, wake, true, T0);
  w = look(w, t, wake + 30_000, true, T0);
  assert.equal(w.trustedAt, T0, "a tick with nothing heard since the wake renews nothing");
  // An answer to a question asked before the wake doesn't count either.
  w = look(w, t, wake + 35_000, true, wake - 1);
  assert.equal(w.trustedAt, T0);
  // The retry asked at 38 s brings the new copy at 45 s.
  w = look(w, fresh, wake + 45_000, true, wake + 38_000);
  assert.equal(w.on[next.id].exact, false);
  assert.equal(w.trustedAt, wake + 45_000);
});

test("a database answer that says the old copy is current ends the wait, and the wait survives a reload", () => {
  const { t, watching } = sleptThrough(30);
  const wake = T0 + 13 * MIN;
  const woken = look(watching, t, wake, true, T0);
  // Reloaded before hearing anything: the stored record still waits.
  const stored = readWatch(JSON.parse(JSON.stringify(woken)));
  assert.equal(stored?.wokeAt, wake);
  const reloaded = look(stored, t, wake + 2000, true, null);
  assert.equal(reloaded.trustedAt, T0);
  // Nothing changed while it slept: the answer is "no newer copy", asked after the wake. Watching again.
  const heard = look(reloaded, t, wake + 5000, true, wake + 3000);
  assert.deepEqual([heard.trustedAt, heard.wokeAt], [wake + 5000, null]);
});

test("a device clock set back never shows a time running backwards", () => {
  const t = start(field(9, 2), rngFrom(11));
  const w = look(look(null, field(9, 2), T0 - 1000, true), t, T0, true);
  // A few seconds back (the clock was corrected): times read zero, not less.
  assert.deepEqual(
    clocks(w, T0 - 5000).map((c) => c.minutes),
    [0, 0],
  );
  // An hour back: every time starts again from now, as only about.
  const back = look(w, t, T0 - 60 * MIN, true);
  assert.ok(Object.values(back.on).every((s) => s.since === T0 - 60 * MIN && !s.exact));
});

test("only a running event has matches on tables", () => {
  const t = start(field(2, 1), rngFrom(12));
  const w = look(look(null, field(2, 1), T0 - 1000, true), t, T0, true);
  assert.equal(Object.keys(w.on).length, 1);
  const [m] = matchesOnTables(t);
  let done = t;
  // Two players: play until someone has no lives left.
  while (done.status === "running") {
    const [cur] = matchesOnTables(done);
    done = reportWinner(done, cur.id, m.a, rngFrom(13));
  }
  assert.deepEqual(look(w, done, T0 + MIN, true).on, {});
});

test("a stored record that isn't one is ignored, not trusted", () => {
  assert.equal(readWatch(null), null);
  assert.equal(readWatch("x"), null);
  assert.equal(readWatch({ v: 2, checkedAt: 1, trustedAt: 1, on: {}, left: {} }), null);
  assert.equal(readWatch({ v: 1, checkedAt: 1, trustedAt: 1, on: { m: { table: 1, since: "1", exact: true } }, left: {} }), null);
  assert.equal(readWatch({ v: 1, checkedAt: 1, trustedAt: null, on: {}, left: { m: { table: 1, since: 1, exact: true } } }), null);
  assert.deepEqual(readWatch({ v: 1, checkedAt: 1, trustedAt: null, on: {}, left: {} }), { v: 1, checkedAt: 1, trustedAt: null, on: {}, left: {} });
  assert.equal(readWatch({ v: 1, checkedAt: 1, trustedAt: null, wokeAt: "1", on: {}, left: {} }), null);
  assert.deepEqual(readWatch({ v: 1, checkedAt: 2, trustedAt: 1, wokeAt: 2, on: {}, left: {} })?.wokeAt, 2);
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
