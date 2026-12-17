// Check-in at the door (#252): the pure helpers behind the director's check-in view and the
// Start confirm. Each test names the acceptance criterion it covers.
import test from "node:test";
import assert from "node:assert/strict";
import { addPlayer, createTournament, livesForRating, setPaid, start, type Tournament } from "../src/engine.ts";
import { SameNameError } from "../src/names.ts";
import {
  addRegistrations,
  checkIn,
  checkInCount,
  checkInNeedsNote,
  checkInRows,
  foldForSearch,
  hereLabel,
  isRepeatTap,
  nameMatches,
  NOT_CONFIRMED_MESSAGE,
  registrationsToAdd,
  REPEAT_TAP_MS,
  startWithoutMessage,
  undoCheckIn,
  type Registration,
} from "../src/signup.ts";

const registration = (over: Partial<Registration> = {}): Registration => ({
  id: "r1",
  playerId: "p1",
  name: "Ann Lee",
  phone: "416-555-0101",
  email: "ann@example.com",
  fargoId: "12410",
  fargoRating: null,
  skill: null,
  status: "confirmed",
  at: 1,
  ...over,
});

const fourteen = (): Registration[] =>
  Array.from({ length: 14 }, (_, i) =>
    registration({ id: `r${String(i).padStart(2, "0")}`, playerId: `p${i}`, name: `Player ${String.fromCharCode(78 - i)}`, fargoRating: 400 + i * 20, at: i }),
  );

test("14 confirmed sign-ups and no players: 0 of 14 here; one tap adds the player and makes it 1 of 14", () => {
  const regs = fourteen();
  const t0 = createTournament({ name: "Night" });
  assert.equal(hereLabel(checkInCount(t0, regs)), "0 of 14 here");
  const t1 = checkIn(t0, regs[3]);
  assert.equal(t1.players.length, 1);
  assert.equal(hereLabel(checkInCount(t1, regs)), "1 of 14 here");
});

test("a checked-in player keeps the registration link, the rating and the lives the chart gives", () => {
  const r = registration({ id: "r7", name: "Bo Diaz", fargoRating: 640 });
  const t = checkIn(createTournament(), r);
  const [p] = t.players;
  assert.equal(p.registrationId, "r7");
  assert.equal(p.name, "Bo Diaz");
  assert.equal(p.rating, 640);
  assert.equal(p.lives, livesForRating(640));
  // The same add as "Add to players": the player starts unpaid and nothing private is copied.
  assert.equal(p.paid, false);
  const copy = JSON.stringify(t);
  for (const secret of ["416-555-0101", "ann@example.com", "12410"]) assert.ok(!copy.includes(secret), `the saved copy holds ${secret}`);
  // Matches "Add to players" exactly, apart from the random player id.
  const viaAdd = addRegistrations(createTournament(), [r]).players[0];
  assert.deepEqual({ ...p, id: "" }, { ...viaAdd, id: "" });
});

test("an unrated sign-up checks in on the default lives", () => {
  const t = checkIn(createTournament(), registration({ fargoRating: null }));
  assert.equal(t.players[0].rating, null);
  assert.equal(t.players[0].lives, livesForRating(null));
});

test("no player is added twice: checking in again changes nothing", () => {
  const r = registration();
  const t1 = checkIn(createTournament(), r);
  const t2 = checkIn(t1, r);
  assert.equal(t2, t1, "a second check-in returns the same copy");
  assert.equal(t2.players.length, 1);
  // Nor after "Add to players" or "Add all" got there first.
  const viaAdd = addRegistrations(createTournament(), [r]);
  assert.equal(checkIn(viaAdd, r).players.length, 1);
});

test("a second tap on the same row within the guard time is ignored, so a double tap neither undoes nor repeats", () => {
  assert.equal(isRepeatTap(undefined, 1000), false, "the first tap on a row always counts");
  assert.equal(isRepeatTap(1000, 1000 + 80), true, "a double tap");
  assert.equal(isRepeatTap(1000, 1000 + REPEAT_TAP_MS - 1), true);
  assert.equal(isRepeatTap(1000, 1000 + REPEAT_TAP_MS), false, "a deliberate second tap undoes");
  assert.equal(isRepeatTap(5000, 1000), false, "a clock that went back never blocks a tap");
});

test("search finds a player by any part of the name, ignoring case and accents", () => {
  assert.equal(nameMatches("José Álvarez", "jose"), true);
  assert.equal(nameMatches("José Álvarez", "ALV"), true);
  assert.equal(nameMatches("José Álvarez", "sé ál"), true, "across the space");
  assert.equal(nameMatches("Zoë O'Neil", "zoe"), true);
  assert.equal(nameMatches("Bjørn Ødegård", "bjorn ode"), true);
  assert.equal(nameMatches("Łukasz Kowalczyk", "lukasz"), true);
  assert.equal(nameMatches("Ann Lee", "ee"), true, "the middle or end of a name");
  assert.equal(nameMatches("Ann Lee", "  "), true, "an empty search shows everyone");
  assert.equal(nameMatches("Ann Lee", "bob"), false);
  // Typed with the accent when the name has none, or as a precomposed or combining accent.
  assert.equal(nameMatches("Rene", "René"), true);
  assert.equal(nameMatches("René", "rené"), true);
  assert.equal(foldForSearch("  Ann   LEE "), "ann lee");

  const regs = [registration({ id: "a", name: "José Álvarez" }), registration({ id: "b", name: "Ann Lee" }), registration({ id: "c", name: "Joe Park" })];
  assert.deepEqual(checkInRows(createTournament(), regs, "jo").confirmed.map((r) => r.name), ["Joe Park", "José Álvarez"]);
});

test("the list is every confirmed sign-up sorted by name; withdrawn are never in it; waiting rows are kept apart in line order", () => {
  const regs = [
    registration({ id: "a", name: "cal" }),
    registration({ id: "b", name: "Ann", status: "withdrawn" }),
    registration({ id: "c", name: "Ben" }),
    registration({ id: "d", name: "Dee", status: "waitlisted", at: 9 }),
    registration({ id: "e", name: "Abe", status: "waitlisted", at: 5 }),
    registration({ id: "f", name: "Ádám" }),
  ];
  const { confirmed, waiting } = checkInRows(createTournament(), regs);
  assert.deepEqual(confirmed.map((r) => r.name), ["Ádám", "Ben", "cal"], "sorted by name, ignoring case and accents");
  assert.deepEqual(waiting.map((r) => r.name), ["Abe", "Dee"], "the waiting list in the order they joined it");
  assert.ok(waiting.every((r) => r.status === "waitlisted" && !r.here));
  // Waiting and withdrawn sign-ups don't count toward "of".
  assert.deepEqual(checkInCount(createTournament(), regs), { here: 0, of: 3 });
});

test("a waiting-list or withdrawn sign-up can't be checked in until it is confirmed", () => {
  assert.throws(() => checkIn(createTournament(), registration({ status: "waitlisted" })), { message: NOT_CONFIRMED_MESSAGE });
  assert.throws(() => checkIn(createTournament(), registration({ status: "withdrawn" })), { message: NOT_CONFIRMED_MESSAGE });
});

test("rows show only the name, rating and lives: no phone, email or Fargo ID", () => {
  const regs = [registration({ fargoRating: 520 })];
  for (const t of [createTournament(), checkIn(createTournament(), regs[0])]) {
    const shown = JSON.stringify(checkInRows(t, regs));
    for (const secret of ["416-555-0101", "ann@example.com", "12410"]) assert.ok(!shown.includes(secret), `a row holds ${secret}`);
  }
});

test("a checked-in row shows the player's own lives and paid flag, so Paid at the door is the existing flag", () => {
  const r = registration({ fargoRating: 520 });
  let t = checkIn(createTournament(), r);
  const pid = t.players[0].id;
  t = setPaid(t, pid, true);
  const [row] = checkInRows(t, [r]).confirmed;
  assert.equal(row.here, true);
  assert.equal(row.playerId, pid);
  assert.equal(row.paid, true);
  assert.equal(row.lives, t.players[0].lives);
});

test("tapping a checked-in row before the start takes the player off the list again", () => {
  const regs = fourteen();
  const t1 = checkIn(checkIn(createTournament(), regs[0]), regs[1]);
  const t2 = undoCheckIn(t1, regs[0].id);
  assert.deepEqual(t2.players.map((p) => p.registrationId), [regs[1].id]);
  assert.equal(hereLabel(checkInCount(t2, regs)), "1 of 14 here");
  // A sign-up that is not here: nothing changes.
  assert.equal(undoCheckIn(t2, regs[5].id), t2);
  // A player added by hand, with no sign-up, is never touched.
  const walkIn = addPlayer(t2, { name: "Walk In", rating: 500, lives: 3 });
  assert.equal(undoCheckIn(walkIn, regs[1].id).players.map((p) => p.name).join(), "Walk In");
});

test("after the start, check-in rows are locked: taking a check-in back throws, and the list is unchanged", () => {
  const regs = fourteen();
  let t: Tournament = checkIn(checkIn(createTournament(), regs[0]), regs[1]);
  t = start(t, () => 0.5);
  assert.throws(() => undoCheckIn(t, regs[0].id), /late player/);
  // Checking in a new sign-up after the start goes through the late-player path instead.
  assert.throws(() => checkIn(t, regs[2]), /locked/);
});

test("Start's confirm counts the confirmed sign-ups not checked in, and has nothing to ask when there are none", () => {
  const regs = fourteen();
  let t = createTournament();
  for (const r of regs.slice(0, 9)) t = checkIn(t, r);
  assert.equal(registrationsToAdd(t, regs).length, 5);
  assert.equal(startWithoutMessage(registrationsToAdd(t, regs).length), "5 signed up but not checked in. Start without them?");
  for (const r of regs.slice(9)) t = checkIn(t, r);
  assert.equal(registrationsToAdd(t, regs).length, 0);
  // Waiting-list sign-ups don't hold up the start.
  assert.equal(registrationsToAdd(t, [...regs, registration({ id: "w", status: "waitlisted" })]).length, 0);
});

// Same names (#166, #278): check-in is an add, so a sign-up whose name is already on the
// player list is refused like any add. The check-in view asks for a note on that row first.

test("checking in a sign-up whose name is on the list needs a note; with one it is added, shown with the note", () => {
  let t = addPlayer(createTournament({ name: "Thursday" }, () => 0.5), { name: "Ann Lee" }, () => 0.3);
  const other = registration({ id: "r9", playerId: "p9", name: "ann  LEE" });
  assert.equal(checkInNeedsNote(t, other)?.name, "Ann Lee");
  assert.throws(() => checkIn(t, other), SameNameError);
  assert.throws(() => checkIn(t, other, "   "), SameNameError, "a blank note is no note");
  t = checkIn(t, other, "blue shirt");
  assert.deepEqual(
    t.players.map((p) => [p.name, p.registrationId ?? null]),
    [
      ["Ann Lee", null],
      ["ann LEE (blue shirt)", "r9"],
    ],
  );
  // Here now: no note asked, and a second tap changes nothing.
  assert.equal(checkInNeedsNote(t, other), undefined);
  assert.equal(checkIn(t, other), t);
  // Undo takes them off like any check-in.
  assert.deepEqual(undoCheckIn(t, "r9").players.map((p) => p.name), ["Ann Lee"]);
  // Once started the list is locked, so no note is asked for.
  assert.equal(checkInNeedsNote({ ...t, status: "running" }, registration({ id: "r10", name: "Ann Lee" })), undefined);
});

test("a sign-up with no clash is checked in with no note, and needs none", () => {
  const t = createTournament({ name: "Thursday" }, () => 0.5);
  assert.equal(checkInNeedsNote(t, registration()), undefined);
  assert.deepEqual(checkIn(t, registration()).players.map((p) => p.name), ["Ann Lee"]);
});
