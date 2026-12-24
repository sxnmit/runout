// DMS3 test-first (apps/mobile/tests/dms3-contract.md, "Moves"): apps/events/tests/signup-settings.test.ts
// as it stands on dev, pointed at the moved rule. The Builder deletes the web copy of this test
// when apps/events/lib/signup-settings.ts stops holding the rule.
import test from "node:test";
import assert from "node:assert/strict";
import { CAP_MESSAGE } from "../src/signup.ts";
import { capFromSpots, settingsSender, spotsRefused, toggleOpen, type SignupSettings } from "../src/director/signup-settings.ts";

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

// A double tap on "Tap to open" on slow wifi: the screen still shows closed
// when the second tap lands, because the first save has not come back.
test("two open taps before the first save comes back leave sign-ups open", async () => {
  const db = database(closed, [30, 5]);
  const shownOpen = false;
  const first = db.change(toggleOpen(shownOpen, null));
  const second = db.change(toggleOpen(shownOpen, null));
  await Promise.all([first, second]);
  assert.deepEqual(db.saves, [
    { open: true, cap: null },
    { open: true, cap: null },
  ]);
  assert.deepEqual(db.stored(), { open: true, cap: null });
});

test("a double tap after typing the spots keeps them and leaves sign-ups open", async () => {
  const db = database(closed, [30, 30, 5]);
  // The field's save as it loses focus, then two taps while it is on its way.
  const typed = db.change((s) => ({ ...s, cap: capFromSpots(2) }));
  const taps = [db.change(toggleOpen(false, null)), db.change(toggleOpen(false, null))];
  await Promise.all([typed, ...taps]);
  assert.deepEqual(db.stored(), { open: true, cap: 2 });
  assert.equal(db.mostAtOnce(), 1);
});

test("once the screen shows open, the next tap closes and keeps the spots", async () => {
  const db = database({ open: true, cap: 4 });
  await db.change(toggleOpen(true, null));
  assert.deepEqual(db.stored(), { open: false, cap: 4 });
  await db.change(toggleOpen(false, 6));
  assert.deepEqual(db.stored(), { open: true, cap: 6 });
});

test("a save that throws does not leave its settings behind for the next change", async () => {
  const sender = settingsSender();
  sender.loaded({ open: false, cap: 4 });
  const saves: SignupSettings[] = [];
  let fail = true;
  const io = {
    save: async (s: SignupSettings) => {
      saves.push(s);
      if (fail) throw new Error("network gone");
      return { ok: true as const };
    },
    reload: async () => {},
  };
  await assert.rejects(sender.change((s) => ({ ...s, cap: 9 }), io));
  fail = false;
  await sender.change(toggleOpen(false, null), io);
  assert.deepEqual(saves.at(-1), { open: true, cap: 4 });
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

test("only a refusal of the spots counts as the field's problem, on either path", () => {
  // The server's words, and set_signup's as signup-api.ts words them.
  assert.equal(spotsRefused(CAP_MESSAGE), true);
  assert.equal(spotsRefused("Spots must be between 1 and 200"), true);
  // No connection or the wrong device is not about the field, so the focus stays where it is.
  assert.equal(spotsRefused("Could not reach the server. Check your connection and try again."), false);
  assert.equal(spotsRefused("This device is not the director of this event."), false);
  assert.equal(spotsRefused("Sign-ups are still loading. Try again in a moment."), false);
});
