// DMS5 test-first (tests/dms5-contract.md), A6: the "left running 12 h" banner shows when the
// web's does (leftRunning, QUIET_MS) and each of its three buttons does what the web's does.
// "Still playing" is kept on this phone only; it is not a change to the event.
import test from "node:test";
import assert from "node:assert/strict";
import { cancelTournament, endEarly, finishWith, reportWinner, type Tournament } from "@runout/domain/engine";
import { QUIET_MS, leftRunning, reopenEvent } from "@runout/domain/lifecycle";
import { removeFromDevice } from "../lib/director/events-here.ts";
import { createDirectorStore } from "../lib/director/store.ts";
import {
  LEFT_RUNNING_TEXT,
  LEFT_RUNNING_TITLE,
  bannerActions,
  createStillPlaying,
  forgetsStillPlaying,
  showLeftRunning,
  stillPlayingName,
} from "../components/director/finish/left-running.ts";
import { directorKey, memCopyStore, memKeyStore, seeded } from "./dms1-fakes.ts";
import { event, idOf, play, started, stillIn } from "./dms5-fixtures.ts";

const at = (t: Tournament, updatedAt: number): Tournament => ({ ...t, updatedAt });
const T0 = 1_766_000_000_000;

test("A6: the banner's words are the web's", () => {
  assert.equal(LEFT_RUNNING_TITLE, "Did this tournament finish?");
  assert.equal(LEFT_RUNNING_TEXT, "Nothing has changed for 12 hours. If play is over, finish it so players see the result and the live page stops saying Live.");
});

test("A6: it shows exactly when leftRunning says: running, not cancelled, 12 quiet hours", () => {
  const running = at(play(started(event(4)), 1), T0);
  const cases: [Tournament, number, number | null][] = [
    [running, T0 + QUIET_MS - 1, null],
    [running, T0 + QUIET_MS, null],
    [running, T0 + QUIET_MS * 3, null],
    [running, T0 + QUIET_MS, T0 + 60_000],
    [running, T0 + 60_000 + QUIET_MS, T0 + 60_000],
    [at(event(4), T0), T0 + QUIET_MS * 2, null],
    [at(cancelTournament(running, "", T0), T0), T0 + QUIET_MS * 2, null],
    [at(endEarly(running, "", T0), T0), T0 + QUIET_MS * 2, null],
  ];
  for (const [t, now, since] of cases) assert.equal(showLeftRunning(t, now, since), leftRunning(t, now, since), `${t.status} ${now - T0} ${since}`);
  assert.equal(showLeftRunning(running, T0 + QUIET_MS - 1, null), false);
  assert.equal(showLeftRunning(running, T0 + QUIET_MS, null), true);
});

test("A6: the three buttons, in the web's order: Finish it opens Finish, End early opens the end-early question, Still playing stays here", () => {
  assert.deepEqual(bannerActions("ab12cd34"), [
    { label: "Finish it", href: "/director/ab12cd34/finish" },
    { label: "End early", href: "/director/ab12cd34/manage?ask=end" },
    { label: "Still playing", href: null },
  ]);
  assert.equal(bannerActions("a b/c")[0].href, "/director/a%20b%2Fc/finish", "the id is encoded in the path");
});

test("A6: Still playing hides the banner for another 12 quiet hours, kept on this phone only", async () => {
  const copies = memCopyStore();
  const still = createStillPlaying(copies);
  const t = at(play(started(event(4)), 1), T0);
  const now = T0 + QUIET_MS + 5;
  assert.equal(await still.get(t.id), null);
  assert.equal(showLeftRunning(t, now, await still.get(t.id)), true);
  await still.say(t.id, now);
  assert.equal(await still.get(t.id), now);
  assert.equal(showLeftRunning(t, now + 1, await still.get(t.id)), false);
  assert.equal(showLeftRunning(t, now + QUIET_MS - 1, await still.get(t.id)), false);
  assert.equal(showLeftRunning(t, now + QUIET_MS, await still.get(t.id)), true);
  // Kept under its own name in the phone's copy store, a plain time: no key, nothing about the event.
  assert.deepEqual([...copies.map.keys()], [stillPlayingName(t.id)]);
  assert.equal(copies.map.get(stillPlayingName(t.id)), String(now));
  assert.match(stillPlayingName(t.id), /^[A-Za-z0-9._-]+$/, "a name the phone's file store and SecureStore rules accept");
  assert.notEqual(stillPlayingName(t.id), stillPlayingName("other123"));
  // A new store over the same storage (the app was killed) still knows.
  assert.equal(await createStillPlaying(copies).get(t.id), now);
  await still.forget(t.id);
  assert.equal(await still.get(t.id), null);
});

test("A6: a stored value that isn't a time reads as no Still playing, as the web (Number(raw) || null)", async () => {
  const copies = memCopyStore();
  for (const junk of ["", "abc", "0", "NaN"]) {
    copies.map.set(stillPlayingName("ev1"), junk);
    assert.equal(await createStillPlaying(copies).get("ev1"), null, JSON.stringify(junk));
  }
});

test("A6: Still playing is forgotten when a change finishes the event or reopens it after a cancel, as the web's applyAndForget", () => {
  const running = play(started(event(4, {}, { lives: 1 })), 1);
  const m = running.matches.find((x) => !x.winner && x.table != null);
  assert.ok(m);
  const last = reportWinner(running, m.id, m.a, seeded(4));
  const [first, second] = stillIn(running);
  const finished = finishWith(running, idOf(running, first), idOf(running, second), "", 9);
  const ended = endEarly(running, "", 9);
  const off = cancelTournament(running, "", 9);
  assert.equal(forgetsStillPlaying(running, finished), true);
  assert.equal(forgetsStillPlaying(running, ended), true);
  assert.equal(forgetsStillPlaying(off, reopenEvent(off, 10)), true);
  assert.equal(forgetsStillPlaying(running, last), last.status === "done");
  assert.equal(forgetsStillPlaying(running, play(running, 1)), false, "another result while play goes on");
  assert.equal(forgetsStillPlaying(running, off), false, "cancelling keeps it, as the web");
  assert.equal(forgetsStillPlaying(finished, finished), false, "already done");
});

test("A6: remove from this device forgets Still playing too, as the web's removeLocal", async () => {
  const copies = memCopyStore();
  const store = createDirectorStore({ copies, keys: memKeyStore() });
  const t = play(started(event(4)), 1);
  await store.save({ t, key: directorKey(), undo: [], rev: 1, unsent: false });
  await createStillPlaying(copies).say(t.id, T0);
  await removeFromDevice({ store }, t.id);
  assert.equal(copies.map.has(stillPlayingName(t.id)), false);
  assert.equal(await createStillPlaying(copies).get(t.id), null);
});
