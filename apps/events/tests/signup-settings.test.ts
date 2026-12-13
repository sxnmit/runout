import test from "node:test";
import assert from "node:assert/strict";
import { capFromSpots, settingsSender, type SignupSettings } from "../lib/signup-settings.ts";

// #161: typing the spots and tapping open straight away must keep the spots.
// A stand-in database that answers each save after a delay, so the director's
// next tap lands while the last save is still on its way.

function database(start: SignupSettings, delays: number[] = []) {
  let stored = { ...start };
  const saves: SignupSettings[] = [];
  let inFlight = 0;
  let mostAtOnce = 0;
  const sender = settingsSender();
  sender.loaded(start);
  const io = {
    save: async (s: SignupSettings) => {
      inFlight++;
      mostAtOnce = Math.max(mostAtOnce, inFlight);
      saves.push(s);
      await new Promise((r) => setTimeout(r, delays[saves.length - 1] ?? 5));
      inFlight--;
      if (s.cap != null && s.cap < 0) return { ok: false as const, error: "No such number of spots" };
      stored = { ...s };
      return { ok: true as const };
    },
    reload: async () => sender.loaded(stored),
  };
  const change = (fn: (s: SignupSettings) => SignupSettings) => sender.change(fn, io);
  return { change, saves, stored: () => stored, mostAtOnce: () => mostAtOnce };
}

const closed: SignupSettings = { open: false, cap: null };
const toggle = (s: SignupSettings): SignupSettings => ({ ...s, open: !s.open });

test("the spots field's save and the open tap that follows it both keep the typed spots", async () => {
  const db = database(closed, [30, 5]);
  // The field loses focus as the button is pressed: its save first, then the tap's.
  const typed = db.change((s) => ({ ...s, cap: capFromSpots(2) }));
  const tapped = db.change(toggle);
  await Promise.all([typed, tapped]);
  assert.deepEqual(db.saves, [
    { open: false, cap: 2 },
    { open: true, cap: 2 },
  ]);
  assert.deepEqual(db.stored(), { open: true, cap: 2 });
  assert.equal(db.mostAtOnce(), 1, "one save at a time, so a slow first save cannot land last");
});

test("tapping open before the spots field is left sends the typed spots with it", async () => {
  const db = database({ open: false, cap: 5 });
  const typedSpots = 2;
  await db.change((s) => ({ open: !s.open, cap: capFromSpots(typedSpots) }));
  assert.deepEqual(db.stored(), { open: true, cap: 2 });
});

test("closing keeps the spots that were loaded", async () => {
  const db = database({ open: true, cap: 5 });
  await db.change(toggle);
  assert.deepEqual(db.saves, [{ open: false, cap: 5 }]);
});

test("after a refused save, the next change builds on what the database holds", async () => {
  const db = database({ open: true, cap: 4 });
  const refused = await db.change((s) => ({ ...s, cap: -1 }));
  assert.equal(refused.ok, false);
  await db.change(toggle);
  assert.deepEqual(db.stored(), { open: false, cap: 4 });
});

test("nothing is sent while the settings are still loading", async () => {
  const saves: SignupSettings[] = [];
  const io = {
    save: async (s: SignupSettings) => {
      saves.push(s);
      return { ok: true as const };
    },
    reload: async () => {},
  };
  const result = await settingsSender().change(toggle, io);
  assert.equal(result.ok, false);
  assert.deepEqual(saves, []);
});

test("0 spots means no limit", () => {
  assert.equal(capFromSpots(0), null);
  assert.equal(capFromSpots(12), 12);
});
