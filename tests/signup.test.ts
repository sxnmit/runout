import test from "node:test";
import assert from "node:assert/strict";
import { createTournament, start, toPublic, type Tournament } from "../lib/engine.ts";
import { addEntries, checkSignup, entriesToAdd, isEmail, isPhone, spotsLeft, type Entry, type SignupInput } from "../lib/signup.ts";

const input = (over: Partial<SignupInput> = {}): SignupInput => ({
  name: "Ann Lee",
  contact: "ann@example.com",
  fargoRating: null,
  skill: null,
  fargoId: "",
  ...over,
});

const entry = (over: Partial<Entry> = {}): Entry => ({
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

test("only confirmed entries that are not in the list yet get added", () => {
  const t = createTournament({ name: "Night" });
  const entries = [entry({ id: "a" }), entry({ id: "b", status: "waitlisted" }), entry({ id: "c", status: "withdrawn" }), entry({ id: "d" })];
  assert.deepEqual(entriesToAdd(t, entries).map((e) => e.id), ["a", "d"]);
  const once = addEntries(t, entries);
  assert.equal(once.players.length, 2);
  // Adding the same entries again changes nothing.
  assert.equal(addEntries(once, entries).players.length, 2);
  assert.deepEqual(entriesToAdd(once, entries), []);
});

test("an added player keeps the rating they gave, starts unpaid, and sets lives from the chart", () => {
  const t = addEntries(createTournament({ name: "Night" }), [
    entry({ id: "hi", name: "Strong", fargoRating: 640 }),
    entry({ id: "mid", name: "Middle", fargoRating: 500 }),
    entry({ id: "none", name: "Unknown" }),
  ]);
  const byName = (n: string) => t.players.find((p) => p.name === n)!;
  assert.deepEqual([byName("Strong").rating, byName("Strong").lives], [640, 1]);
  assert.deepEqual([byName("Middle").rating, byName("Middle").lives], [500, 3]);
  assert.deepEqual([byName("Unknown").rating, byName("Unknown").lives], [null, 3]);
  assert.ok(t.players.every((p) => !p.paid));
  assert.deepEqual(t.players.map((p) => p.entryId), ["hi", "mid", "none"]);
});

test("the player list stays locked once the tournament has started", () => {
  let t: Tournament = addEntries(createTournament({ name: "Night" }), [entry({ id: "a" }), entry({ id: "b", name: "Ben" })]);
  t = start(t);
  assert.throws(() => addEntries(t, [entry({ id: "c", name: "Late" })]), /locked/);
});

test("the link back to the sign-up is never published", () => {
  const t = addEntries(createTournament({ name: "Night" }), [entry({ id: "secret-entry" })]);
  assert.ok(!JSON.stringify(toPublic(t)).includes("secret-entry"));
});
