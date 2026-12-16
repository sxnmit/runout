// The launch flush (lib/flush.ts, #198): every event this phone holds that the
// database has not accepted is sent once, through the same save code the
// director screen uses, against a stand-in for the server and the database.
// These tests take the server's route. The old path (save_tournament) is in
// flush-old-path.test.ts, because the app stays on it for 10 minutes once the
// server says its route is off.

import "./fake-cloud.ts";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { addPlayer, createTournament, type Tournament } from "@runout/domain/engine";
import { createTeamEvent, type TeamEvent } from "@runout/domain/teams";
import { cloud, type Call } from "./fake-cloud.ts";
import { browserDeps, pickUnsent, runFlush, type FlushDeps } from "../lib/flush.ts";
import { LIVES } from "../lib/kinds.ts";
import { loadLocal, pushCloud, saveLocal, type Saved, type Stored } from "../lib/store.ts";
import { nextChange, sentElsewhere } from "../lib/sync-event.ts";

let seed = 1;
const rng = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const KEY = "device-director-key-0001";

let clock = 1_000;
const lives = (name: string): Tournament => ({ ...addPlayer(createTournament({ name }, rng), { name: "Ann", rating: 500 }, rng), updatedAt: clock++ });
const team = (name: string): TeamEvent => ({ ...createTeamEvent({ name }, rng), updatedAt: clock++ });

/** Puts a copy on this phone, as the app stores it. */
function hold<T extends Stored>(t: T, extra: Partial<Saved<T>> = {}): Saved<T> {
  const copy: Saved<T> = { t, key: KEY, undo: [], rev: 0, unsent: true, ...extra };
  assert.ok(saveLocal(copy));
  return copy;
}

/** A row already in the database for `t` at `rev`, made with the same key. */
const inDatabase = (t: Stored, rev: number, key = KEY) =>
  cloud.db.set(t.id, { key, rev, priv: t, state: null, lastSaveId: null, lastBody: null });

const savesOf = (id: string) => cloud.saves().filter((c) => c.path.endsWith(`/events/${id}`));
const stored = (id: string) => loadLocal<Stored>(id);

beforeEach(() => cloud.reset());

test("three unsent events and none open: each is sent once, oldest first, and stops being unsent here", async () => {
  const a = hold(lives("Monday"));
  const b = hold(team("Triple Threat"));
  // Saved here before, at revision 2; the director changed it since.
  const c = hold(lives("Wednesday"), { rev: 2 });
  inDatabase(c.t, 2);

  const status = await runFlush(browserDeps);

  assert.deepEqual(status, { state: "done", left: 0 });
  assert.deepEqual(cloud.saves().map((s) => s.path), [`/api/v1/events/${a.t.id}`, `/api/v1/events/${b.t.id}`, `/api/v1/events/${c.t.id}`]);
  for (const [copy, rev] of [[a, 1], [b, 1], [c, 3]] as const) {
    assert.equal(cloud.db.get(copy.t.id)?.rev, rev, "the database holds the event at the device's revision");
    assert.deepEqual(cloud.db.get(copy.t.id)?.priv, copy.t);
    const here = stored(copy.t.id);
    assert.equal(here?.rev, rev);
    assert.equal(here?.unsent, false);
    assert.equal(here?.saveId, undefined);
    assert.equal(here?.key, KEY, "the director key never changes");
  }
  // Each save carried the device's own key, its revision and a save id kept with the copy.
  for (const s of cloud.saves()) {
    assert.equal(s.key, KEY);
    assert.match(s.saveId ?? "", /^[0-9a-f-]{36}$/);
  }
  assert.equal(savesOf(c.t.id)[0].body?.baseRev, 2);

  // A second launch finds nothing left to send.
  await runFlush(browserDeps);
  assert.equal(cloud.saves().length, 3);
});

test("an event that is newer in the database stays unsent here and unchanged there", async () => {
  const mine = hold(lives("Thursday"), { rev: 3, saveId: "pending-change-1" });
  const theirs = { ...mine.t, name: "Changed on the laptop" };
  inDatabase(theirs, 5);
  const before = stored(mine.t.id);

  const status = await runFlush(browserDeps);

  assert.equal(savesOf(mine.t.id).length, 1, "tried once, no retry");
  assert.deepEqual(status, { state: "done", left: 1 });
  assert.deepEqual(stored(mine.t.id), before, "this phone's copy is left exactly as it was");
  assert.equal(cloud.db.get(mine.t.id)?.rev, 5);
  assert.deepEqual(cloud.db.get(mine.t.id)?.priv, theirs, "the newer copy is never overwritten");
});

test("offline at launch: nothing is lost, the flush stops at once, and sends everything when the connection is back", async () => {
  const a = hold(lives("One"));
  const b = hold(lives("Two"));
  cloud.mode = "down";

  const status = await runFlush(browserDeps);
  assert.deepEqual(status, { state: "offline", left: 2 });
  for (const copy of [a, b]) {
    const here = stored(copy.t.id);
    assert.equal(here?.unsent, true);
    assert.deepEqual(here?.t, copy.t, "the change is still here");
  }
  const firstSaveId = stored(a.t.id)?.saveId;
  assert.ok(firstSaveId, "the save id was kept with the copy before the save went");

  cloud.mode = "on";
  assert.deepEqual(await runFlush(browserDeps), { state: "done", left: 0 });
  assert.equal(cloud.db.get(a.t.id)?.rev, 1);
  assert.equal(cloud.db.get(b.t.id)?.rev, 1);
  assert.equal(savesOf(a.t.id)[0].saveId, firstSaveId, "the retry carries the same save id");
});

test("a server that cannot reach its database (503) stops the flush; the rest wait for the next launch", async () => {
  const a = hold(lives("One"));
  const b = hold(lives("Two"));
  cloud.answer = () => ({ status: 503, code: "unavailable" });

  assert.deepEqual(await runFlush(browserDeps), { state: "offline", left: 2 });
  assert.equal(cloud.saves().length, 1, "no retry loop, and the second event is not tried");
  assert.equal(stored(a.t.id)?.unsent, true);
  assert.equal(stored(b.t.id)?.unsent, true);
});

test("a refusal (403, 413, 422) leaves that event unsent and unchanged, and the flush goes on to the next", async () => {
  for (const [status, code] of [[403, "wrong-key"], [413, "too-large"], [422, "save-id-reused"], [400, "invalid"]] as const) {
    cloud.reset();
    const refused = hold(lives("Refused"), { saveId: "refused-change-1" });
    const next = hold(lives("Next"));
    cloud.answer = (call: Call) => (call.path.endsWith(refused.t.id) ? { status, code } : null);
    const before = stored(refused.t.id);

    assert.deepEqual(await runFlush(browserDeps), { state: "done", left: 1 }, code);
    assert.deepEqual(stored(refused.t.id), before, code);
    assert.equal(cloud.db.get(next.t.id)?.rev, 1, code);
    assert.equal(stored(next.t.id)?.unsent, false, code);
  }
});

test("an event deleted elsewhere (410) is left as it is, and the flush goes on to the next", async () => {
  const deleted = hold(lives("Deleted"), { saveId: "deleted-change-1" });
  const next = hold(lives("Next"));
  cloud.answer = (call: Call) => (call.path.endsWith(deleted.t.id) ? { status: 410, code: "deleted" } : null);
  const before = stored(deleted.t.id);

  assert.deepEqual(await runFlush(browserDeps), { state: "done", left: 1 });
  assert.deepEqual(stored(deleted.t.id), before);
  assert.equal(cloud.db.get(next.t.id)?.rev, 1);
});

test("a lost reply in one launch, then a change made offline: the next launch sends the lost save again, then the change (#267)", async () => {
  const first = hold(lives("Lost reply"));
  // The save lands, and its answer never comes back.
  cloud.afterWrite = () => {
    cloud.afterWrite = null;
    throw new TypeError("The connection dropped before the answer came");
  };
  assert.deepEqual(await runFlush(browserDeps), { state: "offline", left: 1 });
  assert.equal(cloud.db.get(first.t.id)?.rev, 1, "the save did land");
  const lost = stored(first.t.id) as Saved<Tournament>;
  assert.ok(lost.unanswered, "recorded as unanswered");

  // The director changes it offline, as useSavedEvent's commit does.
  const changed = { ...lost, t: { ...lost.t, name: "Lost reply, renamed", updatedAt: clock++ }, undo: [...lost.undo, lost.t], unsent: true, saveId: "change-after-lost-1" };
  assert.ok(saveLocal(changed));

  assert.deepEqual(await runFlush(browserDeps), { state: "done", left: 0 });
  assert.equal(cloud.db.get(first.t.id)?.rev, 2, "the lost save was answered again, and the change went on top: no conflict");
  assert.equal((cloud.db.get(first.t.id)?.priv as Tournament).name, "Lost reply, renamed");
  assert.equal(stored(first.t.id)?.unsent, false);
  assert.equal(stored(first.t.id)?.unanswered, undefined);
});

test("two tabs launching at once send each event once", async () => {
  const events = [hold(lives("One")), hold(team("Two")), hold(lives("Three"))];
  // The Web Locks API as two tabs of one browser share it: one holder per name, ifAvailable answers at once.
  const held = new Set<string>();
  const lock: FlushDeps["lock"] = async (id, fn) => {
    if (held.has(id)) return "busy";
    held.add(id);
    try {
      return await fn();
    } finally {
      held.delete(id);
    }
  };
  const tab = { ...browserDeps, lock };

  await Promise.all([runFlush(tab), runFlush(tab)]);

  for (const copy of events) {
    assert.equal(savesOf(copy.t.id).length, 1, copy.t.name);
    assert.equal(cloud.db.get(copy.t.id)?.rev, 1);
    assert.equal(stored(copy.t.id)?.unsent, false);
  }
});

test("an event whose director screen is open in this tab is left to that screen", async () => {
  const open = hold(lives("Open here"));
  const other = hold(lives("Not open"));
  await runFlush({ ...browserDeps, isOpen: (id) => id === open.t.id });
  assert.equal(savesOf(open.t.id).length, 0);
  assert.equal(stored(open.t.id)?.unsent, true);
  assert.equal(cloud.db.get(other.t.id)?.rev, 1);
});

test("a director screen that opened during the flush takes the flush's revision instead of sending the event again", async () => {
  const copy = hold(lives("Opened mid-flush"));
  // The screen read the copy before the flush sent it.
  const onScreen = stored(copy.t.id);
  assert.ok(onScreen);
  await runFlush(browserDeps);

  const taken = sentElsewhere(onScreen, stored(copy.t.id));
  assert.equal(taken?.rev, 1);
  assert.equal(taken?.unsent, false, "nothing left for the screen to send");
  assert.equal(savesOf(copy.t.id).length, 1);
  // A screen whose copy differs from what was sent keeps its own change.
  assert.equal(sentElsewhere({ ...onScreen, t: { ...onScreen.t, name: "Renamed on screen" } }, stored(copy.t.id)), null);
  // Nothing to take when this device's copy is already at that revision.
  assert.equal(sentElsewhere({ ...onScreen, rev: 1, unsent: false }, stored(copy.t.id)), null);
});

test("a tap on a screen that has not yet seen the flush's save starts from the flush's revision, so it saves and no false 'another device' message shows", async () => {
  const copy = hold(lives("Tapped after flush"));
  // The screen read the copy before another tab's flush sent it, and has not reconciled since.
  const onScreen = stored(copy.t.id) as Saved<Tournament> | null;
  assert.ok(onScreen);
  await runFlush(browserDeps);
  assert.equal(cloud.db.get(copy.t.id)?.rev, 1);

  const rename = (base: Saved<Tournament>): Saved<Tournament> => ({ ...base, t: { ...base.t, name: "Renamed by tap", updatedAt: clock++ }, undo: [...base.undo, base.t] });
  const send = (c: Saved<Tournament>) => pushCloud(LIVES.publish(c.t), c.key, c.t, c.rev ?? 0, c.saveId ?? "");

  // The hole: the same tap built from the screen's own copy goes at revision 0.
  // The route answers stale, which the screen shows as "Another device changed this event first".
  assert.deepEqual(await send({ ...rename(onScreen), unsent: true, saveId: "tap-from-screen-copy" }), { status: "stale" });

  // The director screen's commit builds its change with nextChange.
  const tap = nextChange(onScreen, stored(copy.t.id) as Saved<Tournament> | null, rename, "tap-0001");
  assert.equal(tap.rev, 1, "starts from the revision the flush got");
  assert.equal(tap.unsent, true);
  assert.deepEqual(tap.synced, { t: copy.t, undo: 0 }, "the flushed copy is where both sides agree");
  assert.deepEqual(tap.undo, [copy.t], "Undo still takes the tap back");
  assert.deepEqual(await send(tap), { status: "saved", rev: 2 }, "saved, not stale: no conflict message");
  assert.equal((cloud.db.get(copy.t.id)?.priv as Tournament).name, "Renamed by tap");

  // A screen whose copy was not the one sent still starts from its own copy.
  const own = { ...onScreen, t: { ...onScreen.t, name: "Changed on screen" } };
  assert.equal(nextChange(own, stored(copy.t.id) as Saved<Tournament> | null, rename, "tap-0002").rev, 0);
});

test("a change made in another tab while the save was in flight stays unsent, with its own save id", async () => {
  const copy = hold(lives("Busy night"));
  const later = { ...copy.t, name: "Renamed meanwhile", updatedAt: clock++ };
  cloud.afterWrite = () => {
    saveLocal({ ...copy, t: later, undo: [copy.t], saveId: "change-made-in-tab-2" });
  };

  await runFlush(browserDeps);

  const here = stored(copy.t.id);
  assert.equal(here?.rev, 1, "the revision the database gave the first change");
  assert.equal(here?.unsent, true);
  assert.equal(here?.saveId, "change-made-in-tab-2");
  assert.deepEqual(here?.t, later);
  assert.deepEqual(here?.synced, { t: copy.t, undo: 0 }, "the last state both sides agree on");
  // That tab's screen sees its change is still to send, now based on revision 1.
  const tab2 = sentElsewhere<Stored>({ ...copy, t: later, undo: [copy.t], saveId: "change-made-in-tab-2" }, here);
  assert.equal(tab2?.rev, 1);
  assert.equal(tab2?.unsent, true);
});

test("never makes a row for a copy that is not unsent, and never touches a copy without a key", async () => {
  const sent = hold(lives("Already saved"), { rev: 4, unsent: false });
  const noKey = hold(lives("No key"), { key: "" });
  // Stored before revisions existed, and the database has never seen it.
  const old = hold(lives("Before revisions"), { rev: undefined, unsent: undefined });

  await runFlush(browserDeps);

  assert.equal(cloud.saves().length, 0);
  assert.equal(cloud.db.size, 0);
  assert.deepEqual(stored(old.t.id), JSON.parse(JSON.stringify(old)), "left for its director screen");
  assert.equal(stored(sent.t.id)?.rev, 4);
  assert.equal(stored(noKey.t.id)?.unsent, true);
});

test("a copy from before revisions takes the database's newer copy, or sends its own at the database's revision", async () => {
  const behind = hold(lives("Behind"), { rev: undefined, unsent: undefined });
  const newerThere = { ...behind.t, name: "Newer there", updatedAt: behind.t.updatedAt + 100 };
  inDatabase(newerThere, 7);
  const ahead = hold(lives("Ahead"), { rev: undefined, unsent: undefined });
  inDatabase({ ...ahead.t, name: "Older there", updatedAt: ahead.t.updatedAt - 100 }, 2);

  await runFlush(browserDeps);

  assert.equal(savesOf(behind.t.id).length, 0, "the newer database copy is not overwritten");
  assert.equal(stored(behind.t.id)?.rev, 7);
  assert.equal(stored(behind.t.id)?.t.name, "Newer there");
  assert.equal(savesOf(ahead.t.id)[0].body?.baseRev, 2);
  assert.equal(cloud.db.get(ahead.t.id)?.rev, 3);
  assert.equal(stored(ahead.t.id)?.unsent, false);
});

test("which events to send: unsent or from before revisions, with a key, oldest change first", () => {
  const copies: Record<string, Saved<Stored> | null> = {
    a: { t: lives("a"), key: KEY, undo: [], rev: 1, unsent: true },
    b: { t: lives("b"), key: KEY, undo: [], rev: 1, unsent: false },
    c: { t: lives("c"), key: KEY, undo: [] },
    d: { t: lives("d"), key: "", undo: [], rev: 0, unsent: true },
    e: null,
    f: { t: lives("f"), key: KEY, undo: [], rev: 0, unsent: true },
  };
  const index = [
    { id: "a", updatedAt: 30 },
    { id: "b", updatedAt: 10 },
    { id: "c", updatedAt: 20 },
    { id: "d", updatedAt: 5 },
    { id: "e", updatedAt: 1 },
    { id: "f", updatedAt: 40 },
    { id: "a", updatedAt: 30 },
  ];
  assert.deepEqual(pickUnsent(index, (id) => copies[id]), ["c", "a", "f"]);
});
