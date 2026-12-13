import test from "node:test";
import assert from "node:assert/strict";
import { createTournament, removePlayer, start, toPublic, type Tournament } from "../src/engine.ts";
import {
  addRegistrations,
  canCancelSignup,
  cancelledByPlayers,
  cancelledInList,
  checkSignup,
  isEmail,
  isPhone,
  phoneKey,
  isSignupCode,
  registrationsToAdd,
  signupCodeIn,
  signupLink,
  spotsLeft,
  trimPhone,
  type Registration,
  type SignupInput,
} from "../src/signup.ts";

const input = (over: Partial<SignupInput> = {}): SignupInput => ({
  name: "Ann Lee",
  phone: "416-555-0101",
  email: "",
  fargoRating: null,
  skill: null,
  fargoId: "",
  ...over,
});

const registration = (over: Partial<Registration> = {}): Registration => ({
  id: "e1",
  playerId: "p1",
  name: "Ann Lee",
  phone: "416-555-0101",
  email: "ann@example.com",
  fargoId: null,
  fargoRating: null,
  skill: null,
  status: "confirmed",
  at: 1,
  ...over,
});

test("a name and a phone number are the only required fields", () => {
  assert.deepEqual(checkSignup(input()), []);
  assert.deepEqual(checkSignup(input({ phone: "(416) 555-0199", email: "ann@example.com" })), []);
  assert.match(checkSignup(input({ name: "  " }))[0], /name/);
  assert.match(checkSignup(input({ name: "x".repeat(61) }))[0], /too long/);
  assert.match(checkSignup(input({ phone: "" }))[0], /Enter your phone number/);
  assert.match(checkSignup(input({ phone: "", email: "ann@example.com" }))[0], /Enter your phone number/, "an email does not replace the phone");
  assert.match(checkSignup(input({ phone: "call me" }))[0], /does not look like a phone number/);
  assert.match(checkSignup(input({ email: "ann at example" }))[0], /does not look like an email/);
});

test("emails and phone numbers are told apart", () => {
  assert.ok(isEmail("a@b.co"));
  assert.ok(!isEmail("a@b"));
  assert.ok(!isEmail("a b@c.com"));
  assert.ok(!isEmail(`${"a".repeat(120)}@b.co`), "too long to store");
  assert.ok(isPhone("416-555-0199"));
  assert.ok(isPhone("+1 (416) 555 0199"));
  assert.ok(!isPhone("555-0199"), "too short to reach anyone");
  assert.ok(!isPhone("416-555-0199 ext abc"));
  assert.ok(!isPhone("1".repeat(16)), "longer than any phone number");
  assert.ok(!isPhone(`416${" ".repeat(30)}5550199`), "too long to store");
});

test("a phone is accepted exactly when the database would accept it", () => {
  // register_player allows plain spaces only and trims only plain spaces (btrim).
  assert.ok(isPhone("  416 555 0199  "));
  assert.equal(trimPhone("  416 555 0199  "), "416 555 0199", "what is sent is what was checked");
  assert.ok(!isPhone("416\u00a0555\u00a00199"), "a non-breaking space");
  assert.ok(!isPhone("416-555-0199\n"), "a trailing newline");
  assert.ok(!isPhone("416\t555 0199"), "a tab");
  assert.equal(trimPhone("416-555-0199\n"), "416-555-0199\n", "only plain spaces are trimmed");
  assert.match(checkSignup(input({ phone: "416-555-0199\n" }))[0], /does not look like a phone number/);
});

test("one phone number typed many ways is one player", () => {
  // Same cases as the database's phone_key in packages/db/tests/db.test.ts.
  for (const typed of ["(416) 555-0102", "+1 416 555 0102", "1-416-555-0102", "416.555.0102", "+1 (416) 555-0102 "]) {
    assert.equal(phoneKey(typed), "4165550102", typed);
  }
  assert.equal(phoneKey("+44 20 7946 0958"), "442079460958");
  assert.notEqual(phoneKey("416-555-0102"), phoneKey("416-555-0103"));
});

test("the optional rating, skill level and Fargo ID are checked only when given", () => {
  assert.deepEqual(checkSignup(input({ fargoRating: 540, skill: 5, fargoId: "12410" })), []);
  assert.match(checkSignup(input({ fargoRating: 54 }))[0], /100 to 999/);
  assert.match(checkSignup(input({ fargoRating: 540.5 }))[0], /100 to 999/);
  assert.match(checkSignup(input({ skill: 0 }))[0], /1 to 9/);
  assert.match(checkSignup(input({ skill: 10 }))[0], /1 to 9/);
  assert.match(checkSignup(input({ fargoId: "ab12" }))[0], /digits only/);
});

test("spots left counts down to zero and is unlimited without a cap", () => {
  assert.equal(spotsLeft(16, 10), 6);
  assert.equal(spotsLeft(16, 20), 0);
  assert.equal(spotsLeft(null, 20), null);
});

test("only confirmed registrations that are not in the list yet get added", () => {
  const t = createTournament({ name: "Night" });
  const registrations = [registration({ id: "a" }), registration({ id: "b", status: "waitlisted" }), registration({ id: "c", status: "withdrawn" }), registration({ id: "d" })];
  assert.deepEqual(registrationsToAdd(t, registrations).map((e) => e.id), ["a", "d"]);
  const once = addRegistrations(t, registrations);
  assert.equal(once.players.length, 2);
  // Adding the same registrations again changes nothing.
  assert.equal(addRegistrations(once, registrations).players.length, 2);
  assert.deepEqual(registrationsToAdd(once, registrations), []);
});

test("an added player keeps the rating they gave, starts unpaid, and sets lives from the chart", () => {
  const t = addRegistrations(createTournament({ name: "Night" }), [
    registration({ id: "hi", name: "Strong", fargoRating: 640 }),
    registration({ id: "mid", name: "Middle", fargoRating: 500 }),
    registration({ id: "none", name: "Unknown" }),
  ]);
  const byName = (n: string) => t.players.find((p) => p.name === n)!;
  assert.deepEqual([byName("Strong").rating, byName("Strong").lives], [640, 1]);
  assert.deepEqual([byName("Middle").rating, byName("Middle").lives], [500, 3]);
  assert.deepEqual([byName("Unknown").rating, byName("Unknown").lives], [null, 3]);
  assert.ok(t.players.every((p) => !p.paid));
  assert.deepEqual(t.players.map((p) => p.registrationId), ["hi", "mid", "none"]);
});

test("the player list stays locked once the tournament has started", () => {
  let t: Tournament = addRegistrations(createTournament({ name: "Night" }), [registration({ id: "a" }), registration({ id: "b", name: "Ben" })]);
  t = start(t);
  assert.throws(() => addRegistrations(t, [registration({ id: "c", name: "Late" })]), /locked/);
});

test("the link back to the registration is never published", () => {
  const t = addRegistrations(createTournament({ name: "Night" }), [registration({ id: "secret-registration" })]);
  assert.ok(!JSON.stringify(toPublic(t)).includes("secret-registration"));
});

test("a player's phone, email and Fargo ID never enter the tournament, not even the director's copy", () => {
  const t = addRegistrations(createTournament({ name: "Night" }), [
    registration({ phone: "(416) 555-0199", email: "ann-private@example.com", fargoId: "4242" }),
  ]);
  const saved = JSON.stringify(t);
  for (const secret of ["0199", "ann-private", "4242"]) assert.ok(!saved.includes(secret), `the tournament holds ${secret}`);
});

const CODE = "0123456789abcdef0123456789abcdef";

test("a sign-up code is 32 lower-case hex characters, read only from the link's fragment", () => {
  assert.ok(isSignupCode(CODE));
  for (const bad of [CODE.toUpperCase(), CODE.slice(1), `${CODE}0`, "", null, 42, "416-555-0101"]) assert.ok(!isSignupCode(bad), String(bad));
  assert.equal(signupCodeIn(`#c=${CODE}`), CODE);
  assert.equal(signupCodeIn(`c=${CODE}`), CODE);
  assert.equal(signupCodeIn(`#x=1&c=${CODE}`), CODE);
  assert.equal(signupCodeIn(""), null);
  assert.equal(signupCodeIn("#c=nope"), null);
  assert.equal(signupCodeIn(`#k=${CODE}`), null, "a director key fragment is not a sign-up code");
  const link = signupLink("https://runout.example", "abc123", CODE);
  assert.equal(link, `https://runout.example/join/abc123#c=${CODE}`);
  assert.equal(signupCodeIn(new URL(link).hash), CODE);
});

test("a player can cancel while on the list and before the start, and not after", () => {
  assert.ok(canCancelSignup("confirmed", false));
  assert.ok(canCancelSignup("waitlisted", false));
  assert.ok(!canCancelSignup("withdrawn", false), "already off the list");
  assert.ok(!canCancelSignup("confirmed", true), "the tournament has started");
  assert.ok(!canCancelSignup("waitlisted", true));
});

test("the director sees who cancelled, latest first, apart from people the director removed", () => {
  const registrations = [
    registration({ id: "a", name: "Ann", status: "withdrawn", cancelledAt: 100 }),
    registration({ id: "b", name: "Ben", status: "withdrawn", cancelledAt: null }),
    registration({ id: "c", name: "Cat", status: "withdrawn", cancelledAt: 300 }),
    registration({ id: "d", name: "Dan", status: "confirmed" }),
    // A database without the cancel script sends no cancelledAt at all.
    registration({ id: "e", name: "Eve", status: "withdrawn" }),
  ];
  assert.deepEqual(cancelledByPlayers(registrations).map((r) => r.name), ["Cat", "Ann"]);
});

test("a cancel after the director added the player is flagged on that player, and the list is left for the director", () => {
  const t = addRegistrations(createTournament({ name: "Night" }), [
    registration({ id: "a", name: "Ann" }),
    registration({ id: "b", name: "Ben" }),
  ]);
  const later = [
    registration({ id: "a", name: "Ann", status: "withdrawn", cancelledAt: 500 }),
    registration({ id: "b", name: "Ben", status: "confirmed" }),
  ];
  const flagged = cancelledInList(t, later);
  const ann = t.players.find((p) => p.name === "Ann")!;
  assert.deepEqual([...flagged.keys()], [ann.id]);
  assert.equal(flagged.get(ann.id)?.cancelledAt, 500);
  // Nothing is taken off the list until the director removes her, and then the flag goes.
  assert.equal(t.players.length, 2);
  assert.equal(cancelledInList(removePlayer(t, ann.id), later).size, 0);
  // A player the director removed from the sign-ups is not flagged as a cancel.
  assert.equal(cancelledInList(t, [registration({ id: "a", status: "withdrawn", cancelledAt: null })]).size, 0);
});
