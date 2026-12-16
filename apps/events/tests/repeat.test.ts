import test from "node:test";
import assert from "node:assert/strict";

// lib/repeat.ts keeps everything in this browser's storage. A stand-in for it,
// set up before the module (and store.ts under it) loads.
const mem = new Map<string, string>();
let refuse = false;
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (refuse) throw new Error("QuotaExceededError");
      mem.set(k, v);
    },
    removeItem: (k: string) => void mem.delete(k),
  },
});

const { addPlayer, createTournament, start, updateSettings } = await import("@runout/domain/engine");
const { createTeamEvent } = await import("@runout/domain/teams");
const { listLocal, loadLocal, saveLocal } = await import("../lib/store.ts");
const { lastTimeFor, localToday, startRunAgain } = await import("../lib/repeat.ts");
type Tournament = import("@runout/domain/engine").Tournament;

/** Last week's event as the director's phone holds it: started, with a key and undo steps. */
function storeLastWeek(): { t: Tournament; key: string } {
  let t = createTournament({ name: "Friday 9-Ball Lives", date: "2026-12-11", entryFee: 25, tables: 3 });
  t = updateSettings(t, { houseFee: 4, firstPct: 65, depositToHold: true });
  t = addPlayer(t, { name: "Ann Lee", rating: 640, paid: true, registrationId: "reg-1" });
  t = addPlayer(t, { name: "Cara Diaz", rating: null, lives: 5 });
  const setup = t;
  t = start(t);
  const key = "old-director-key";
  assert.ok(saveLocal({ t, key, undo: [setup], rev: 4, unsent: false }));
  return { t, key };
}

test("run again stores a new event on this device with a new id and key, and leaves the old one alone", () => {
  mem.clear();
  const old = storeLastWeek();
  const before = mem.get(`runout:t:${old.t.id}`);

  const result = startRunAgain(old.t.id, "2026-12-16");
  assert.ok(result.ok);
  assert.notEqual(result.id, old.t.id);

  const saved = loadLocal<Tournament>(result.id);
  assert.ok(saved);
  assert.notEqual(saved.key, old.key);
  assert.ok(saved.key.length > 0);
  // Unsent and never saved to the database, like any event made on the home screen.
  assert.deepEqual([saved.rev, saved.unsent, saved.undo], [0, true, []]);
  assert.equal(saved.synced, undefined);
  assert.equal(saved.saveId, undefined);
  const t = saved.t;
  assert.deepEqual(
    [t.name, t.date, t.tables, t.entryFee, t.houseFee, t.firstPct, t.depositToHold, t.status],
    ["Friday 9-Ball Lives", "2026-12-18", 3, 25, 4, 65, true, "setup"],
  );
  assert.notEqual(t.seed, old.t.seed);
  assert.deepEqual([t.players, t.matches, t.draws], [[], [], []]);
  // On the home screen's list.
  assert.ok(listLocal().some((e) => e.id === result.id && e.name === "Friday 9-Ball Lives"));
  // The old event is exactly as it was.
  assert.equal(mem.get(`runout:t:${old.t.id}`), before);
});

test("the new event offers last time's players by name and rating, with nothing private", () => {
  mem.clear();
  const old = storeLastWeek();
  const result = startRunAgain(old.t.id, "2026-12-16");
  assert.ok(result.ok);
  assert.deepEqual(lastTimeFor(result.id), [
    { name: "Ann Lee", rating: 640, lives: 1 },
    // Unrated: the chart's 3, not the 5 the director gave last time.
    { name: "Cara Diaz", rating: null, lives: 3 },
  ]);
  // The only thing stored about the old event is its id, under the new event's.
  assert.equal(mem.get(`runout:again:${result.id}`), old.t.id);
  // Nothing about the old event is inside the new event, which is what gets published.
  const stored = mem.get(`runout:t:${result.id}`) ?? "";
  for (const leak of [old.t.id, old.key, "reg-1", "Ann Lee"]) assert.equal(stored.includes(leak), false, leak);
});

test("no list for an event not made with run again, or when the old event is gone from this device", () => {
  mem.clear();
  const old = storeLastWeek();
  assert.equal(lastTimeFor(old.t.id), null);
  const result = startRunAgain(old.t.id, "2026-12-16");
  assert.ok(result.ok);
  mem.delete(`runout:t:${old.t.id}`);
  assert.equal(lastTimeFor(result.id), null);
});

test("run again refuses an event that isn't on this device, or isn't a lives tournament", () => {
  mem.clear();
  const missing = startRunAgain("nothere1", "2026-12-16");
  assert.equal(missing.ok, false);
  const team = createTeamEvent({ name: "Teams", date: "2026-12-11" });
  saveLocal({ t: team, key: "k", undo: [], rev: 0 });
  const refused = startRunAgain(team.id, "2026-12-16");
  assert.equal(refused.ok, false);
  assert.equal(listLocal().length, 1);
});

test("run again says so when the phone can't store the new event", () => {
  mem.clear();
  const old = storeLastWeek();
  refuse = true;
  try {
    const result = startRunAgain(old.t.id, "2026-12-16");
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error, /could not save/);
  } finally {
    refuse = false;
  }
});

test("today is read from the device's own calendar", () => {
  assert.equal(localToday(new Date(2026, 0, 5, 23, 30)), "2026-01-05");
});
