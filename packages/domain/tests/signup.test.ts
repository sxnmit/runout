import test from "node:test";
import assert from "node:assert/strict";
import { createTournament, removePlayer, start, toPublic, type Tournament } from "../src/engine.ts";
import {
  addRegistrations,
  canCancelSignup,
  cancelledByPlayers,
  cancelledInList,
  checkSignup,
  cleanName,
  cleanSignup,
  decideSignup,
  hasHiddenCharacter,
  hasHiddenCharacters,
  hasStarted,
  HIDDEN_CHARACTER_MESSAGE,
  MAX_SIGNUP_ROWS,
  refusalMessage,
  SIGNUP_REFUSALS,
  type SignupState,
  isEmail,
  isPhone,
  phoneKey,
  isSignupCode,
  problemsMessage,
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
  const registrations = [registration({ id: "a" }), registration({ id: "b", status: "waitlisted" }), registration({ id: "c", status: "withdrawn" }), registration({ id: "d", name: "Dee Ray" })];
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

// ---------------------------------------------------------------------------
// Names: cleaned, counted like the database, and hidden characters refused
// ---------------------------------------------------------------------------

test("a name is stored cleaned: one space between words, trimmed, in one Unicode form", () => {
  assert.equal(cleanName("  Ann   Lee  "), "Ann Lee");
  assert.equal(cleanName("Ann\tLee\n"), "Ann Lee", "tabs and line breaks become spaces, so they are never hidden in a name");
  assert.equal(cleanName("Ann\u00a0\u3000Lee"), "Ann Lee", "Unicode spaces too");
  assert.equal(cleanName("Jose\u0301"), "Jos\u00e9", "an accent typed as two characters is stored as one");
  assert.equal(cleanName("Jos\u00e9"), "Jos\u00e9");
});

test("a name is at most 60 characters, counted as the database counts them (an emoji is one)", () => {
  assert.deepEqual(checkSignup(input({ name: "x".repeat(60) })), []);
  assert.deepEqual(checkSignup(input({ name: "\u{1F3B1}".repeat(60) })), [], "60 pool-ball emoji are 60 characters, as register_player counts them");
  assert.deepEqual(checkSignup(input({ name: "\u{1F3B1}".repeat(61) })), ["That name is too long"]);
  assert.deepEqual(checkSignup(input({ name: `  ${"x".repeat(60)}  ` })), [], "spaces at the ends do not count");
});

test("a name with a hidden character is refused: controls, direction overrides, zero-width space, byte-order mark", () => {
  const hidden = ["\u0000", "\u0007", "\u007f", "\u0085", "\u061c", "\u200b", "\u200e", "\u200f", "\u202a", "\u202e", "\u2066", "\u2069", "\ufeff", "\ud800"];
  for (const c of hidden) {
    const name = `Ann${c}Lee`;
    assert.ok(hasHiddenCharacters(name), `U+${c.charCodeAt(0).toString(16)}`);
    assert.deepEqual(checkSignup(input({ name })), ["That name has a hidden character. Try typing it instead of pasting it."], `U+${c.charCodeAt(0).toString(16)}`);
  }
  // A right-to-left override makes "Ann" read as "nnA" on the page.
  assert.deepEqual(checkSignup(input({ name: "\u202eAnn" })), ["That name has a hidden character. Try typing it instead of pasting it."]);
  // Not hidden: accents, other scripts, emoji, including those joined with a zero-width joiner.
  for (const name of ["Ren\u00e9e", "\u738b\u5c0f\u660e", "\u0639\u0644\u064a", "\u{1F3B1} Ace", "\u{1F468}\u200d\u{1F469}\u200d\u{1F467} Fam"]) {
    assert.ok(!hasHiddenCharacters(name), name);
    assert.deepEqual(checkSignup(input({ name })), [], name);
  }
  assert.deepEqual(checkSignup(input({ name: "\u200b" })), ["That name has a hidden character. Try typing it instead of pasting it."], "a name of only a hidden character");
});

test("an email or phone with a control or hidden character is refused in the form's own words (#221: a NUL in the email was a 500)", () => {
  // C0 (NUL, BEL, ESC), DEL, C1 (U+0080, U+0085, U+009F), and the name's hidden-character list, anywhere in the address.
  const controls = ["\u0000", "\u0007", "\u001b", "\u007f", "\u0080", "\u0085", "\u009f", "\u061c", "\u200b", "\u200e", "\u202e", "\u2066", "\ufeff", "\ud800", "\udc00"];
  for (const c of controls) {
    const hex = `U+${c.charCodeAt(0).toString(16)}`;
    assert.ok(hasHiddenCharacter(`a${c}b`), hex);
    // A byte-order mark at either end is trimmed off (JavaScript's trim, as the stored email is), so only inside it counts.
    const ends = c === "\ufeff" ? [] : [`${c}ann@b.co`, `ann@b.co${c}`];
    for (const email of [`a${c}@b.co`, `ann@b${c}.co`, ...ends]) {
      assert.ok(!isEmail(email), `${hex} in ${JSON.stringify(email)}`);
      assert.deepEqual(checkSignup(input({ email })), ["That does not look like an email address"], `${hex} in ${JSON.stringify(email)}`);
    }
    for (const phone of [`416-555-0101${c}`, `416${c}555-0101`, `${c}416-555-0101`]) {
      assert.deepEqual(checkSignup(input({ phone })), ["That does not look like a phone number"], `${hex} in ${JSON.stringify(phone)}`);
    }
  }
  assert.ok(isEmail("ann.lee+pool@example.co.uk"), "a plain address still passes");
  assert.ok(isEmail("ren\u00e9e@example.com"), "an accent is not hidden");
  assert.ok(isEmail("  ann@example.com\ufeff"), "a byte-order mark at the end is trimmed off, as the stored email is");
  assert.equal(cleanSignup(input({ email: "  ann@example.com\ufeff" })).email, "ann@example.com");
});

test("the hidden-character message is the same words and punctuation on the form and the server", () => {
  assert.equal(HIDDEN_CHARACTER_MESSAGE, "That name has a hidden character. Try typing it instead of pasting it.");
  // The form shows the first problem as written; the server joins every problem as sentences.
  assert.equal(problemsMessage([HIDDEN_CHARACTER_MESSAGE]), HIDDEN_CHARACTER_MESSAGE);
  assert.equal(
    problemsMessage([HIDDEN_CHARACTER_MESSAGE, "That does not look like a phone number"]),
    "That name has a hidden character. Try typing it instead of pasting it. That does not look like a phone number.",
  );
  assert.equal(problemsMessage(["Enter your name", "A Fargo ID is made of digits only"]), "Enter your name. A Fargo ID is made of digits only.", "as the old action joined them");
});

test("what a sign-up stores: the cleaned name, the trimmed phone and its key, blanks as null", () => {
  assert.deepEqual(cleanSignup(input({ name: " Ann  Lee ", phone: "  +1 (416) 555-0101 ", email: "  ann@example.com ", fargoId: " 12410 ", fargoRating: 540, skill: 5 })), {
    name: "Ann Lee",
    phone: "+1 (416) 555-0101",
    phoneKey: "4165550101",
    email: "ann@example.com",
    fargoRating: 540,
    skill: 5,
    fargoId: "12410",
  });
  const blank = cleanSignup(input({ email: "  ", fargoId: "" }));
  assert.equal(blank.email, null);
  assert.equal(blank.fargoId, null);
});

// ---------------------------------------------------------------------------
// decideSignup: register_player's decision, in its order
// ---------------------------------------------------------------------------

const state = (over: Partial<SignupState> = {}): SignupState => ({
  settings: { open: true, cap: 16 },
  status: "setup",
  rows: 0,
  confirmed: 0,
  existing: null,
  ...over,
});

test("every refusal, in register_player's words and order", () => {
  assert.deepEqual(decideSignup(state({ settings: null })), { kind: "refused", refusal: "not-open" });
  assert.deepEqual(decideSignup(state({ settings: { open: false, cap: 16 } })), { kind: "refused", refusal: "closed" });
  assert.deepEqual(decideSignup(state({ status: "running" })), { kind: "refused", refusal: "started" });
  assert.deepEqual(decideSignup(state({ status: undefined })), { kind: "refused", refusal: "started" }, "no status is not setup, as SQL's 'is distinct from'");
  assert.deepEqual(decideSignup(state({ rows: MAX_SIGNUP_ROWS })), { kind: "refused", refusal: "full" });
  // Checked in order: a closed event that has also started says closed.
  assert.deepEqual(decideSignup(state({ settings: { open: false, cap: 1 }, status: "done", rows: 500 })), { kind: "refused", refusal: "closed" });
  assert.deepEqual(decideSignup(state({ status: "done", rows: 500 })), { kind: "refused", refusal: "finished" }, "a finished event says it is over (#197)");
  assert.deepEqual(decideSignup(state({ status: "running", rows: 500 })), { kind: "refused", refusal: "started" });
  assert.equal(refusalMessage("finished"), "This event is over.");
  // The row limit comes before the phone check: a phone already listed on a full event is refused too, as before.
  assert.deepEqual(decideSignup(state({ rows: 400, existing: { status: "confirmed" } })), { kind: "refused", refusal: "full" });

  assert.deepEqual(
    (Object.keys(SIGNUP_REFUSALS) as (keyof typeof SIGNUP_REFUSALS)[]).map(refusalMessage),
    ["Sign-ups are not open for this event.", "Sign-ups are closed.", "This tournament has already started.", "This event is over.", "This event has reached its sign-up limit."],
    "word for word what the page has always shown, and the join page's words for a finished event",
  );
});

test("the 400-row limit counts every sign-up, withdrawn ones included", () => {
  assert.equal(MAX_SIGNUP_ROWS, 400);
  assert.deepEqual(decideSignup(state({ settings: { open: true, cap: null }, rows: 399, confirmed: 10 })), { kind: "join", status: "confirmed", returning: false });
  assert.deepEqual(decideSignup(state({ settings: { open: true, cap: null }, rows: 400, confirmed: 10 })), { kind: "refused", refusal: "full" });
});

test("spots: confirmed until the cap is exactly reached, then waitlisted; no cap means always confirmed", () => {
  assert.deepEqual(decideSignup(state({ confirmed: 15 })), { kind: "join", status: "confirmed", returning: false }, "the 16th spot");
  assert.deepEqual(decideSignup(state({ confirmed: 16 })), { kind: "join", status: "waitlisted", returning: false }, "cap exactly reached");
  assert.deepEqual(decideSignup(state({ confirmed: 20 })), { kind: "join", status: "waitlisted", returning: false }, "a director confirmed past the cap");
  assert.deepEqual(decideSignup(state({ settings: { open: true, cap: null }, confirmed: 399, rows: 399 })), { kind: "join", status: "confirmed", returning: false });
});

test("a phone already on the list is 'listed', whatever its status: the answer never reveals a spot", () => {
  const confirmed = decideSignup(state({ existing: { status: "confirmed" } }));
  const waitlisted = decideSignup(state({ existing: { status: "waitlisted" }, confirmed: 16 }));
  assert.deepEqual(confirmed, { kind: "listed" });
  assert.deepEqual(waitlisted, confirmed, "the same answer for a confirmed and a waitlisted phone");
  assert.deepEqual(Object.keys(confirmed), ["kind"], "nothing else rides along");
});

test("returning after withdrawing reuses the row and goes to the back: confirmed only if a spot is free", () => {
  assert.deepEqual(decideSignup(state({ existing: { status: "withdrawn" }, confirmed: 3 })), { kind: "join", status: "confirmed", returning: true });
  assert.deepEqual(decideSignup(state({ existing: { status: "withdrawn" }, confirmed: 16 })), { kind: "join", status: "waitlisted", returning: true });
});

test("started means anything but setup", () => {
  assert.equal(hasStarted("setup"), false);
  for (const status of ["running", "done", "", null, undefined, 1]) assert.equal(hasStarted(status), true, String(status));
});
