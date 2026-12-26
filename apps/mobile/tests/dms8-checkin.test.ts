// DMS8 test-first (tests/dms8-contract.md), part A: check-in at the door on the phone, the web's
// check-in (apps/events/components/checkin.tsx, PR 264, decision 0017) with the same rules from
// @runout/domain/signup: "here" is "in the player list", closed once the tournament starts or is
// cancelled, a double tap counts once, and a row never shows a phone, email or Fargo ID.
import test from "node:test";
import assert from "node:assert/strict";
import { addPlayer, endEarly, livesForRating, start, updateSettings, type Tournament } from "@runout/domain/engine";
import { cancelEvent, CANCELLED } from "@runout/domain/lifecycle";
import { checkIn, hereLabel, REPEAT_TAP_MS, startWithoutMessage, type Registration, type RegistrationStatus } from "@runout/domain/signup";
import { startQuestion } from "../components/director/round/round-view.ts";
import {
  CHECK_IN,
  CHECKING,
  START_CHECK_MS,
  checkInEntry,
  checkInPath,
  checkInStep,
  checkInView,
  createTapGuard,
  listForStart,
  noMatchLine,
  paidStep,
  readRegistrations,
  showWaitingLabel,
  startPrompt,
} from "../lib/director/check-in.ts";
import { createEventController } from "../lib/director/event-core.ts";
import { createDirectorStore } from "../lib/director/store.ts";
import { createDirectorSync } from "../lib/director/sync.ts";
import { directorKey, fakeServer, lives, memCopyStore, memKeyStore, saveIds } from "./dms1-fakes.ts";
import { fakeSignupServer, person, privateBits, type Person } from "./dms3-fakes.ts";

let n = 0;
/** A sign-up as the director's list holds it, with contact details nobody else has. */
function reg(name: string, status: RegistrationStatus = "confirmed", rating: number | null = 520): Registration & { who: Person } {
  const who = person(name, rating);
  const i = ++n;
  return {
    id: `5e800000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    playerId: `5e810000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    ...who,
    status,
    at: 1_766_500_000_000 + i * 1000,
    cancelledAt: null,
    who,
  };
}

const bits = (rs: (Registration & { who: Person })[]) => privateBits(rs.map((r) => r.who));

/** Zoe, Ann and Bjørn confirmed (in sign-up order), Cy and Di waiting. */
function door() {
  const zoe = reg("Zoe");
  const ann = reg("Ann", "confirmed", null);
  const bjorn = reg("Bjørn", "confirmed", 640);
  const cy = reg("Cy", "waitlisted");
  const di = reg("Di", "waitlisted");
  return { regs: [zoe, ann, bjorn, cy, di], zoe, ann, bjorn, cy, di };
}

/** A phone holding `t` on DMS1's real store, sync and controller. */
async function phone(t: Tournament) {
  const fake = fakeServer();
  const key = directorKey();
  const copies = memCopyStore();
  const store = createDirectorStore({ copies, keys: memKeyStore() });
  const newSaveId = saveIds();
  const sync = createDirectorSync({ store, server: fake.server, newSaveId });
  fake.seed(t, key, 1);
  await store.save({ t, key, undo: [], rev: 1, unsent: false });
  const event = createEventController<Tournament>({ id: t.id, store, sync, newSaveId });
  await event.open();
  const held = () => {
    const copy = event.current();
    if (!copy) throw new Error("no copy");
    return copy.t;
  };
  return { fake, key, copies, store, sync, event, held };
}

test("A1: the web's words", () => {
  assert.deepEqual(CHECK_IN, {
    title: "Check in at the door",
    help: "Tap a name when they arrive and they join the player list. Tap again to take them off before you start.",
    closed: "The tournament has started, so check-in is closed. Anyone who arrives now joins as a late player.",
    walkIn: "Add a walk-in",
    latePlayer: "Add a late player",
    back: "Back to sign-ups",
    search: "Search sign-ups by name",
    nobodyConfirmed: "Nobody is confirmed yet.",
    waitingNote: "People on the waiting list can be checked in once you confirm them on the Sign-ups tab.",
    hideWaiting: "Hide waiting list",
    noWaitingMatch: "Nobody on the waiting list matches.",
  });
  assert.equal(showWaitingLabel(2), "Show waiting list (2)");
  assert.equal(noMatchLine("  zed ", false), "Nobody signed up matches \u201czed\u201d. Add them as a walk-in.");
  assert.equal(noMatchLine("zed", true), "Nobody signed up matches \u201czed\u201d. Add them as a late player.");
});

test("A1: the Sign-ups tab's Check in button says how many are here; it is hidden on a cancelled event", () => {
  const { regs, ann } = door();
  const t = checkIn(lives("Thursday Lives", ["Walk In"]), ann);
  assert.deepEqual(checkInEntry(t, regs), { label: "Check in at the door", count: hereLabel({ here: 1, of: 3 }) });
  assert.equal(checkInEntry(t, regs)?.count, "1 of 3 here");
  assert.deepEqual(checkInEntry(start(addPlayer(t, { name: "Bo", rating: 500 })), regs)?.count, "1 of 3 here", "still shown once started");
  assert.equal(checkInEntry(cancelEvent(t, "Power cut"), regs), null);
});

test("A1: confirmed sign-ups sorted by name with rating and lives; Here rows carry the Paid button", () => {
  const { regs, ann, bjorn, zoe } = door();
  const t = checkIn(lives("Thursday Lives"), bjorn);
  const v = checkInView(t, regs);
  assert.equal(v.count, "1 of 3 here");
  assert.equal(v.locked, false);
  assert.equal(v.help, CHECK_IN.help);
  assert.equal(v.walkInLabel, "Add a walk-in");
  assert.deepEqual(
    v.confirmed.map((r) => r.name),
    ["Ann", "Bjørn", "Zoe"],
  );
  const [a, b, z] = v.confirmed;
  const player = t.players.find((p) => p.registrationId === bjorn.id);
  assert.ok(player);
  assert.deepEqual(a, {
    registrationId: ann.id,
    name: "Ann",
    line: `No rating · ${livesForRating(null)} ${livesForRating(null) === 1 ? "life" : "lives"}`,
    state: "Tap when here",
    here: false,
    pressed: false,
    disabled: false,
    paid: null,
  });
  assert.deepEqual(b, {
    registrationId: bjorn.id,
    name: "Bjørn",
    line: `Fargo 640 · ${player.lives} ${player.lives === 1 ? "life" : "lives"}`,
    state: "Here",
    here: true,
    pressed: true,
    disabled: false,
    paid: { playerId: player.id, label: "Not paid", paid: false },
  });
  assert.equal(z.registrationId, zoe.id);
  assert.equal(v.empty, null);
});

test("A1: search ignores case and accents; nobody matching gives the walk-in line", () => {
  const { regs } = door();
  const t = lives("Thursday Lives");
  assert.deepEqual(
    checkInView(t, regs, "BJORN").confirmed.map((r) => r.name),
    ["Bjørn"],
  );
  assert.deepEqual(
    checkInView(t, regs, "an").confirmed.map((r) => r.name),
    ["Ann"],
  );
  const none = checkInView(t, regs, " zed ");
  assert.deepEqual(none.confirmed, []);
  assert.equal(none.empty, noMatchLine(" zed ", false));
  assert.equal(checkInView(t, [reg("Cy", "waitlisted")]).empty, CHECK_IN.nobodyConfirmed);
});

test("A1: the waiting list is hidden until asked for, in line order, and can't be checked in", () => {
  const { regs, cy, di } = door();
  const t = lives("Thursday Lives");
  const hidden = checkInView(t, regs);
  assert.equal(hidden.waiting, null);
  assert.equal(hidden.waitingCount, 2);
  assert.equal(hidden.waitingToggle, "Show waiting list (2)");
  const shown = checkInView(t, regs, "", true);
  assert.equal(shown.waitingToggle, CHECK_IN.hideWaiting);
  assert.deepEqual(
    shown.waiting?.map((r) => [r.registrationId, r.state, r.pressed, r.disabled, r.paid]),
    [
      [cy.id, "Waiting list", null, true, null],
      [di.id, "Waiting list", null, true, null],
    ],
  );
  assert.equal(shown.waitingEmpty, null);
  assert.equal(checkInView(t, regs, "zed", true).waitingEmpty, CHECK_IN.noWaitingMatch);
  assert.equal(checkInView(t, [reg("Solo")]).waitingToggle, null, "nobody waiting: no toggle");
  const row = shown.waiting?.[0];
  assert.ok(row);
  assert.equal(checkInStep(row, regs), null);
});

test("A1: a tap checks a confirmed sign-up in with the domain's checkIn, a second tap takes them off", () => {
  const { regs, ann } = door();
  let t = lives("Thursday Lives");
  const row = () => {
    const r = checkInView(t, regs).confirmed.find((x) => x.registrationId === ann.id);
    assert.ok(r);
    return r;
  };
  const inStep = checkInStep(row(), regs);
  assert.ok(inStep);
  t = inStep(t);
  const shape = (x: Tournament) => x.players.map((q) => ({ name: q.name, rating: q.rating, lives: q.lives, paid: q.paid, registrationId: q.registrationId }));
  assert.deepEqual(shape(t), shape(checkIn(lives("Thursday Lives"), ann)), "the same add as the web's");
  assert.equal(row().here, true);
  const outStep = checkInStep(row(), regs);
  assert.ok(outStep);
  t = outStep(t);
  assert.deepEqual(t.players, []);
  const stranger = { ...row(), registrationId: "5e800000-0000-4000-8000-999999999999" };
  assert.equal(checkInStep(stranger, regs), null, "a row whose sign-up isn't in the list does nothing");
});

test("A1: two taps on one row closer than REPEAT_TAP_MS count once; other rows and later taps count", () => {
  const guard = createTapGuard();
  assert.equal(guard.allow("a", 1000), true);
  assert.equal(guard.allow("a", 1000 + REPEAT_TAP_MS - 1), false);
  assert.equal(guard.allow("b", 1000 + 10), true, "another row");
  assert.equal(guard.allow("a", 1000 + REPEAT_TAP_MS + 5), true, "a deliberate second tap");
});

test("A1: the Paid button flips paid on a player who is here", () => {
  const { regs, ann } = door();
  const t = checkIn(lives("Thursday Lives"), ann);
  const row = checkInView(t, regs).confirmed.find((r) => r.here);
  assert.ok(row?.paid);
  const paid = paidStep(row.paid.playerId, row.paid.paid)(t);
  assert.equal(paid.players[0].paid, true);
  assert.equal(checkInView(paid, regs).confirmed.find((r) => r.here)?.paid?.label, "Paid");
  assert.equal(paidStep(row.paid.playerId, true)(paid).players[0].paid, false);
});

test("the door shows why a finished payment at the previous entry price is locked", () => {
  const { regs, ann, zoe } = door();
  const both = checkIn(checkIn(lives("Thursday Lives"), ann), zoe);
  const paid = paidStep(both.players[0].id, false)(both);
  const running = start(updateSettings(paid, { entryFee: paid.entryFee + 10 }));
  const done = endEarly(running, "");
  const view = checkInView(done, regs);
  assert.equal(view.walkInLabel, null);
  assert.match(view.help, /finished/);
  assert.equal(checkInView(done, regs, "zed").empty, "Nobody signed up matches “zed”.");
  assert.match(view.confirmed.find((r) => r.name === "Ann")?.paid?.lockedNote ?? "", /locked/);
  assert.equal(view.confirmed.find((r) => r.name === "Zoe")?.paid?.lockedNote, undefined);
});

test("A2: once started, check-in is closed: rows locked, 'Not here', late player wording, no step", () => {
  const { regs, ann, zoe } = door();
  const t = start(addPlayer(checkIn(lives("Thursday Lives"), ann), { name: "Walk In", rating: 500 }));
  const v = checkInView(t, regs);
  assert.equal(v.locked, true);
  assert.equal(v.help, CHECK_IN.closed);
  assert.equal(v.walkInLabel, CHECK_IN.latePlayer);
  const z = v.confirmed.find((r) => r.registrationId === zoe.id);
  assert.deepEqual([z?.state, z?.disabled], ["Not here", true]);
  assert.equal(v.confirmed.find((r) => r.registrationId === ann.id)?.state, "Here");
  for (const r of v.confirmed) assert.equal(checkInStep(r, regs), null, r.name);
  assert.equal(checkInView(t, regs, "zed").empty, noMatchLine("zed", true));
});

test("A2: on a cancelled event check-in is locked, and a check-in sent anyway is refused with the domain's words", async () => {
  const { regs, ann } = door();
  const t = cancelEvent(lives("Thursday Lives"), "Power cut");
  const v = checkInView(t, regs);
  assert.equal(v.locked, true);
  assert.equal(v.walkInLabel, null);
  assert.match(v.help, /cancelled/);
  for (const r of v.confirmed) assert.equal(checkInStep(r, regs), null);
  const p = await phone(t);
  assert.deepEqual(await p.event.apply((x) => checkIn(x, ann)), { ok: false, message: CANCELLED });
  assert.deepEqual(p.held().players, []);
});

test("A2: a check-in saves through DMS1's queue and Undo takes it back; no contact detail reaches the copy", async () => {
  const { regs, ann } = door();
  const p = await phone(lives("Thursday Lives"));
  const row = checkInView(p.held(), regs).confirmed.find((r) => r.registrationId === ann.id);
  assert.ok(row);
  const step = checkInStep(row, regs);
  assert.ok(step);
  assert.deepEqual(await p.event.apply(step), { ok: true });
  await p.sync.flushAll();
  assert.equal(p.sync.state(p.held().id).status, "saved");
  assert.deepEqual(
    p.held().players.map((x) => x.registrationId),
    [ann.id],
  );
  const everything = [...p.copies.map.values()].join("\n") + JSON.stringify(p.fake.rows.get(p.held().id));
  for (const bit of bits(regs)) assert.equal(everything.includes(bit), false, `${bit} reached a copy`);
  assert.equal(await p.event.undo(), true);
  assert.deepEqual(p.held().players, []);
});

test("P: the check-in view and the button never hold a phone, email or Fargo ID", () => {
  const { regs, ann } = door();
  const t = checkIn(lives("Thursday Lives"), ann);
  const text = JSON.stringify([checkInView(t, regs, "", true), checkInView(t, regs, "a", true), checkInEntry(t, regs)]);
  for (const bit of bits(regs)) assert.equal(text.includes(bit), false, bit);
});

test("A3: Start asks about confirmed sign-ups not checked in, with Back to check-in", () => {
  const { regs, ann } = door();
  const t = addPlayer(checkIn(lives("Thursday Lives"), ann), { name: "Walk In", rating: 500 });
  assert.deepEqual(startPrompt(t, regs), { text: startWithoutMessage(2), start: "Start", back: "Back to check-in", backTo: "check-in" });
  assert.equal(startPrompt(t, regs).text, "2 signed up but not checked in. Start without them?");
});

test("A3: with everyone here, or no list read, Start asks the phone's own question", () => {
  const { ann } = door();
  const t = addPlayer(checkIn(lives("Thursday Lives"), ann), { name: "Walk In", rating: 500 });
  const plain = { text: startQuestion(t), start: "Start", back: "Back", backTo: null };
  assert.deepEqual(startPrompt(t, [ann]), plain);
  assert.deepEqual(startPrompt(t, null), plain);
  assert.deepEqual(startPrompt(t, [reg("Cy", "waitlisted")]), plain, "the waiting list doesn't count");
});

test("A3: Back to check-in opens the Sign-ups tab on check-in", () => {
  assert.equal(checkInPath("thu2412ab"), "/director/thu2412ab/signups?view=check-in");
  assert.equal(checkInPath("a b"), "/director/a%20b/signups?view=check-in");
});

test("A3: Start reads the list once through DMS3's server; refused or offline reads give no list", async () => {
  const fake = fakeSignupServer();
  const key = directorKey();
  const t = lives("Thursday Lives");
  fake.seed(t.id, key, { open: true, cap: null });
  fake.signUp(t.id, person("Ann"));
  const got = await readRegistrations(fake.server, t.id, key);
  assert.deepEqual(
    got?.map((r) => r.name),
    ["Ann"],
  );
  assert.equal(await readRegistrations(fake.server, t.id, directorKey()), null, "wrong key");
  fake.state.mode = "down";
  assert.equal(await readRegistrations(fake.server, t.id, key), null, "offline");
  assert.equal(fake.lists().length, 3);
});

test("A3: Start waits at most START_CHECK_MS for the list, then goes on without it", async () => {
  assert.equal(START_CHECK_MS, 4000);
  assert.equal(CHECKING, "Checking sign-ups");
  const { regs } = door();
  assert.deepEqual(await listForStart(async () => regs, 50), regs);
  const began = Date.now();
  assert.equal(await listForStart(() => new Promise<never>(() => undefined), 30), null);
  assert.ok(Date.now() - began < 1000, "a stalled read doesn't hold up the start");
  assert.equal(await listForStart(() => Promise.reject(new Error("offline")), 30), null);
});
