import test from "node:test";
import assert from "node:assert/strict";
import { createTournament, start, toPublic, type Tournament } from "../src/engine.ts";
import { addRegistrations, checkSignup, registrationsToAdd, isEmail, isPhone, spotsLeft, type Registration, type SignupInput } from "../src/signup.ts";

const input = (over: Partial<SignupInput> = {}): SignupInput => ({
  name: "Ann Lee",
  contact: "ann@example.com",
  fargoRating: null,
  skill: null,
  fargoId: "",
  ...over,
});

const registration = (over: Partial<Registration> = {}): Registration => ({
  id: "e1",
  playerId: "p1",
  name: "Ann Lee",
  contact: "ann@example.com",
  fargoId: null,
  fargoRating: null,
  skill: null,
  status: "confirmed",
  at: 1,
  ...over,
});

test("a name and a way to reach the player are the only required fields", () => {
  assert.deepEqual(checkSignup(input()), []);
  assert.deepEqual(checkSignup(input({ contact: "(416) 555-0199" })), []);
  assert.match(checkSignup(input({ name: "  " }))[0], /name/);
  assert.match(checkSignup(input({ name: "x".repeat(61) }))[0], /too long/);
  assert.match(checkSignup(input({ contact: "" }))[0], /phone number or email/);
  assert.match(checkSignup(input({ contact: "call me" }))[0], /does not look like/);
});

test("emails and phone numbers are told apart", () => {
  assert.ok(isEmail("a@b.co"));
  assert.ok(!isEmail("a@b"));
  assert.ok(!isEmail("a b@c.com"));
  assert.ok(isPhone("416-555-0199"));
  assert.ok(isPhone("+1 (416) 555 0199"));
  assert.ok(!isPhone("555-0199"), "too short to reach anyone");
  assert.ok(!isPhone("416-555-0199 ext abc"));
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

test("the link back to the sign-up is never published", () => {
  const t = addRegistrations(createTournament({ name: "Night" }), [registration({ id: "secret-registration" })]);
  assert.ok(!JSON.stringify(toPublic(t)).includes("secret-registration"));
});
