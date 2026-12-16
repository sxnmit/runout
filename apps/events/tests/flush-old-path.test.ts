// The launch flush (lib/flush.ts, #198) while the server's save route is off
// (it answers 503 use-legacy, as before RUNOUT_DATABASE_URL is set): each
// unsent event goes through save_tournament, the old path, with its revision.
// Its own file because once the server says its route is off, the app stays on
// the old path for 10 minutes (store.ts pauseServer).

import "./fake-cloud.ts";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { addPlayer, createTournament, type Tournament } from "@runout/domain/engine";
import { createTeamEvent } from "@runout/domain/teams";
import { cloud } from "./fake-cloud.ts";
import { browserDeps, runFlush } from "../lib/flush.ts";
import { loadLocal, saveLocal, type Saved, type Stored } from "../lib/store.ts";

let seed = 7;
const rng = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const KEY = "device-director-key-0002";
let clock = 5_000;
const lives = (name: string): Tournament => ({ ...addPlayer(createTournament({ name }, rng), { name: "Ann", rating: 500 }, rng), updatedAt: clock++ });

function hold<T extends Stored>(t: T, extra: Partial<Saved<T>> = {}): Saved<T> {
  const copy: Saved<T> = { t, key: KEY, undo: [], rev: 0, unsent: true, ...extra };
  assert.ok(saveLocal(copy));
  return copy;
}
const oldSaves = (id: string) => cloud.calls.filter((c) => c.path === "/rest/v1/rpc/save_tournament" && c.body?.p_id === id);

beforeEach(() => {
  cloud.reset();
  cloud.mode = "legacy";
});

test("with the server's route off, every unsent event goes through save_tournament once, with its revision and the device's key", async () => {
  const a = hold(lives("Monday"));
  const b = hold({ ...createTeamEvent({ name: "Triple Threat" }, rng), updatedAt: clock++ });
  const c = hold(lives("Wednesday"), { rev: 4 });
  cloud.db.set(c.t.id, { key: KEY, rev: 4, priv: c.t, state: null, lastSaveId: null, lastBody: null });

  assert.deepEqual(await runFlush(browserDeps), { state: "done", left: 0 });

  // The server was asked once; after its use-legacy answer the app stayed on the old path.
  assert.equal(cloud.calls.filter((x) => x.method === "PUT").length, 1);
  for (const [copy, rev] of [[a, 1], [b, 1], [c, 5]] as const) {
    const [sent, ...again] = oldSaves(copy.t.id);
    assert.equal(again.length, 0, "sent once");
    assert.equal(sent.body?.p_key, KEY, "the device's own key");
    assert.equal(sent.body?.p_base_rev, rev - 1);
    assert.deepEqual(sent.body?.p_private, copy.t);
    assert.equal(cloud.db.get(copy.t.id)?.rev, rev);
    assert.equal(loadLocal(copy.t.id)?.unsent, false);
    assert.equal(loadLocal(copy.t.id)?.rev, rev);
  }
  // The public copy is the published one: the draw seed stays behind the key.
  const published = JSON.stringify(oldSaves(a.t.id)[0].body?.p_state);
  assert.ok(!published.includes(a.t.seed));
  assert.ok(published.includes("Ann"));
});

test("on the old path, an event that is newer in the database stays unsent here and unchanged there", async () => {
  const mine = hold(lives("Thursday"), { rev: 1, saveId: "pending-change-2" });
  const theirs = { ...mine.t, name: "Changed on the laptop" };
  cloud.db.set(mine.t.id, { key: KEY, rev: 3, priv: theirs, state: null, lastSaveId: null, lastBody: null });
  const before = loadLocal(mine.t.id);

  assert.deepEqual(await runFlush(browserDeps), { state: "done", left: 1 });
  assert.deepEqual(loadLocal(mine.t.id), before);
  assert.deepEqual(cloud.db.get(mine.t.id)?.priv, theirs);
  assert.equal(cloud.db.get(mine.t.id)?.rev, 3);
});

test("on the old path, offline at launch keeps everything and stops", async () => {
  const a = hold(lives("One"));
  hold(lives("Two"));
  cloud.mode = "down";
  assert.deepEqual(await runFlush(browserDeps), { state: "offline", left: 2 });
  assert.equal(loadLocal(a.t.id)?.unsent, true);
  assert.equal(cloud.db.size, 0);
});
