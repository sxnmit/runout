// The same-name rule (#166): two players whose names look the same on the
// board are refused, unless the director adds a note that tells them apart.
import test from "node:test";
import assert from "node:assert/strict";
import { findSameName, nameKey, newSameNames, SameNameError, sameName, sameNameMessage, tidyName, withNote } from "../src/names.ts";
import { addPlayer, createTournament, removePlayer, start, toPublic, type Tournament } from "../src/engine.ts";
import { addRegistrations, decideSignup, sameNameSignups, type Registration, type SignupState } from "../src/signup.ts";
import { refuseSameNames, sameNameSaveMessage } from "../src/save.ts";
import { addTeam, createTeamEvent, validateTeam } from "../src/teams.ts";

const rng = () => 0.42;
const withPlayers = (...names: string[]): Tournament => names.reduce((t, name) => addPlayer(t, { name }, rng), createTournament({ name: "Night" }, rng));

// ---------------------------------------------------------------------------
// nameKey: what "looks the same" means
// ---------------------------------------------------------------------------

test("case and spaces do not make two names", () => {
  for (const other of ["alex testplayer", "ALEX TESTPLAYER", "  Alex Testplayer  ", "Alex   Testplayer", "Alex\tTestplayer", "Alex\nTestplayer", "Alex\u00a0Testplayer", "Alex\u3000Testplayer"]) {
    assert.ok(sameName("Alex Testplayer", other), JSON.stringify(other));
  }
  assert.ok(sameName("STRASSE", "Straße"), "ß folds to ss");
});

test("hidden characters do not make two names (#159)", () => {
  for (const hidden of ["\u200b", "\u200c", "\u200d", "\u2060", "\ufeff", "\u00ad", "\u202e", "\u2066", "\u200e", "\u0007", "\u0085", "\ufe0f"]) {
    assert.ok(sameName("Alex Testplayer", `Alex Test${hidden}player`), `U+${hidden.codePointAt(0)!.toString(16)}`);
    assert.ok(sameName("Alex Testplayer", `${hidden}Alex Testplayer${hidden}`), `U+${hidden.codePointAt(0)!.toString(16)} at the ends`);
  }
  assert.equal(nameKey("\u200b\u200b"), "", "a name of nothing but hidden characters is empty");
});

test("look-alike letters do not make two names: full-width, ligatures, Cyrillic and Greek", () => {
  assert.ok(sameName("Alex", "\uff21\uff4c\uff45\uff58"), "full-width Alex (NFKC)");
  assert.ok(sameName("Effie", "E\ufb00ie"), "the ff ligature (NFKC)");
  assert.ok(sameName("José", "Jose\u0301"), "é typed as e + accent (NFC and NFKC)");
  assert.ok(sameName("Alex Testplayer", "\u0410lex Testpl\u0430yer"), "Cyrillic capital A and small a");
  assert.ok(sameName("Bob Moore", "\u0392\u03bfb \u039c\u03bf\u03bfre"), "Greek capital B, M and small omicron");
  assert.ok(sameName("Pam Cox", "\u0420am \u0421\u043ex"), "Cyrillic P, C and o");
  assert.ok(sameName("Kim", "\u041aim"), "Cyrillic K");
});

test("different names stay different", () => {
  assert.ok(!sameName("José", "Jose"), "accents are kept");
  assert.ok(!sameName("Alex Smith", "Alex Smyth"));
  assert.ok(!sameName("Alex Smith", "AlexSmith"), "a space between words is part of the name");
  assert.ok(!sameName("Alex Smith", "Alex Smith (2)"));
  assert.ok(!sameName("\u0421\u0435\u0440\u0433\u0435\u0439", "\u0421\u0435\u0440\u0433\u0435\u0438"), "two Cyrillic names that differ stay different");
});

test("tidyName stores NFC with runs of space as one; withNote puts the note in brackets", () => {
  assert.equal(tidyName("  Alex \t  Smith "), "Alex Smith");
  assert.equal(tidyName("Jose\u0301"), "José");
  assert.equal(withNote(" Alex Smith ", " blue  shirt "), "Alex Smith (blue shirt)");
  assert.equal(withNote("Alex Smith", "(blue shirt)"), "Alex Smith (blue shirt)", "brackets typed by the director are not doubled");
  assert.equal(withNote("Alex Smith", "   "), "Alex Smith");
  assert.equal(withNote("Alex Smith"), "Alex Smith");
});

test("findSameName skips entries with no name and never matches an empty name", () => {
  const people = [{ name: null }, { name: 7 }, { name: "Ann Lee" }] as { name: unknown }[];
  assert.equal(findSameName(people, "ann  lee"), people[2]);
  assert.equal(findSameName(people, ""), undefined);
  assert.equal(findSameName([{ name: "" }], "\u200b"), undefined);
});

// ---------------------------------------------------------------------------
// addPlayer: the director's add, the late add, quick-add and MCP add_player
// ---------------------------------------------------------------------------

test("adding a name already on the list is refused, whatever the case, spaces or hidden characters", () => {
  const t = withPlayers("Alex Testplayer", "Ann Lee");
  for (const name of ["Alex Testplayer", "alex testplayer", "  ALEX   TESTPLAYER ", "\u0410lex Testplayer", "Alex Test\u200bplayer"]) {
    assert.throws(() => addPlayer(t, { name }, rng), (e: unknown) => e instanceof SameNameError && e.existing === "Alex Testplayer" && e.message === sameNameMessage("Alex Testplayer"), JSON.stringify(name));
  }
  assert.equal(t.players.length, 2, "nothing was added");
});

test("a note tells two real people apart, and the board shows it", () => {
  let t = withPlayers("Alex Testplayer");
  t = addPlayer(t, { name: "alex testplayer", note: "blue shirt" }, rng);
  assert.deepEqual(t.players.map((p) => p.name), ["Alex Testplayer", "alex testplayer (blue shirt)"]);
  assert.deepEqual(toPublic(t).players.map((p) => p.name), ["Alex Testplayer", "alex testplayer (blue shirt)"], "the public copy, which the draw and the board read");
  // The same note again is the same name again.
  assert.throws(() => addPlayer(t, { name: "Alex Testplayer", note: "Blue  Shirt" }, rng), (e: unknown) => e instanceof SameNameError && e.message === sameNameMessage("alex testplayer (blue shirt)", true));
  // A note on a name nobody has is kept too.
  assert.equal(addPlayer(t, { name: "Bo", note: "the elder" }, rng).players.at(-1)!.name, "Bo (the elder)");
});

test("a late player with a name already in the tournament is refused, an eliminated player's name too", () => {
  let t = start(withPlayers("Ann Lee", "Bo Diaz", "Cy Park"), rng);
  assert.throws(() => addPlayer(t, { name: "bo diaz" }, rng), SameNameError);
  t = addPlayer(t, { name: "Bo Diaz", note: "junior" }, rng);
  assert.equal(t.players.length, 4);
});

test("a removed player's name can be used again", () => {
  let t = withPlayers("Ann Lee");
  t = removePlayer(t, t.players[0].id);
  assert.equal(addPlayer(t, { name: "ann lee" }, rng).players.length, 1);
});

test("an empty name is still refused before the same-name check", () => {
  assert.throws(() => addPlayer(withPlayers("Ann"), { name: "   ", note: "x" }, rng), /needs a name/);
});

// ---------------------------------------------------------------------------
// addRegistrations: sign-ups brought into the player list
// ---------------------------------------------------------------------------

const registration = (over: Partial<Registration> = {}): Registration => ({
  id: "e1",
  playerId: "p1",
  name: "Ann Lee",
  phone: "416-555-0101",
  email: null,
  fargoId: null,
  fargoRating: null,
  skill: null,
  status: "confirmed",
  at: 1,
  ...over,
});

test("a sign-up with the name of a hand-added player is held back with the name it clashes with", () => {
  const t = withPlayers("Ann Lee");
  const regs = [registration({ id: "a", name: "ANN LEE" }), registration({ id: "b", name: "Bo Diaz" })];
  assert.deepEqual(sameNameSignups(t, regs).map((h) => [h.registration.id, h.existing]), [["a", "Ann Lee"]]);
  assert.throws(() => addRegistrations(t, regs), SameNameError, "the whole batch is refused rather than one dropped quietly");
  const added = addRegistrations(t, regs.filter((r) => r.id !== "a"));
  assert.deepEqual(added.players.map((p) => p.name), ["Ann Lee", "Bo Diaz"]);
  const noted = addRegistrations(added, regs, { a: "online" });
  assert.deepEqual(noted.players.map((p) => p.name), ["Ann Lee", "Bo Diaz", "ANN LEE (online)"]);
  assert.equal(noted.players.at(-1)!.registrationId, "a");
});

test("two sign-ups with the same name: the first is added, the second held back", () => {
  const t = createTournament({ name: "Night" }, rng);
  const regs = [registration({ id: "a", name: "Cy Park" }), registration({ id: "b", name: "cy\u00a0park" }), registration({ id: "c", name: "Di" })];
  assert.deepEqual(sameNameSignups(t, regs).map((h) => [h.registration.id, h.existing]), [["b", "Cy Park"]]);
  assert.deepEqual(addRegistrations(t, [regs[0], regs[2]]).players.map((p) => p.name), ["Cy Park", "Di"]);
});

// ---------------------------------------------------------------------------
// decideSignup: the public sign-up route
// ---------------------------------------------------------------------------

const state = (over: Partial<SignupState> = {}): SignupState => ({ settings: { open: true, cap: 16 }, status: "setup", rows: 3, confirmed: 3, existing: null, confirmedNames: ["Ann Lee", "Bo Diaz"], ...over });

test("a sign-up with a confirmed player's name is asked for an initial; the same phone is still just listed", () => {
  assert.deepEqual(decideSignup(state(), "ann  LEE"), { kind: "same-name", existing: "Ann Lee" });
  assert.deepEqual(decideSignup(state(), "\u0410nn Lee"), { kind: "same-name", existing: "Ann Lee" }, "a Cyrillic A");
  assert.deepEqual(decideSignup(state(), "Ann Lee B"), { kind: "join", status: "confirmed", returning: false });
  assert.deepEqual(decideSignup(state({ existing: { status: "confirmed" } }), "Ann Lee"), { kind: "listed" }, "a phone already listed is told so, never asked to change its name");
  assert.deepEqual(decideSignup(state({ settings: { open: false, cap: 16 } }), "Ann Lee"), { kind: "refused", refusal: "closed" }, "refusals come first");
  assert.deepEqual(decideSignup(state({ confirmedNames: undefined }), "Ann Lee"), { kind: "join", status: "confirmed", returning: false }, "no names read, no check");
  assert.deepEqual(decideSignup(state()), { kind: "join", status: "confirmed", returning: false }, "no name given, no check");
});

// ---------------------------------------------------------------------------
// refuseSameNames: the save route
// ---------------------------------------------------------------------------

const stored = (t: Tournament) => t.players.map((p) => ({ id: p.id, name: p.name }));
// What an older app, or a hand-made request, could send: a second player pushed in with no check.
const pushed = (t: Tournament, id: string, name: string): Tournament => ({ ...t, players: [...t.players, { ...t.players[0], id, name, registrationId: undefined }] });

test("a save that adds a player with a name already on the list is refused", () => {
  const t = withPlayers("Ann Lee", "Bo Diaz");
  for (const name of ["Ann Lee", "ann lee", "Ann\u200b Lee", "\u0410nn Lee", "\uff21nn Lee"]) {
    assert.deepEqual(refuseSameNames(stored(t), pushed(t, "new1", name)), { field: "event.players", message: sameNameSaveMessage("Ann Lee") }, JSON.stringify(name));
  }
  assert.equal(refuseSameNames(stored(t), pushed(t, "new1", "Ann Lee (2)")), null, "a note makes it a different name");
  assert.equal(refuseSameNames(stored(t), t), null, "a save that adds nobody");
});

test("a save that renames a player onto another's name is refused", () => {
  const t = withPlayers("Ann Lee", "Bo Diaz");
  const renamed = { ...t, players: t.players.map((p) => (p.name === "Bo Diaz" ? { ...p, name: "ANN LEE" } : p)) };
  assert.ok(refuseSameNames(stored(t), renamed));
});

test("names already shared in the stored copy are left alone, so an older event still saves", () => {
  const t = pushed(withPlayers("Ann Lee"), "old2", "Ann Lee");
  assert.equal(refuseSameNames(stored(t), t), null);
  assert.equal(refuseSameNames(stored(t), { ...t, round: 2 }), null, "any other change still saves");
  assert.ok(refuseSameNames(stored(t), pushed(t, "new3", "ann lee")), "a third one is still refused");
});

test("a save that makes the event is checked against nobody but itself", () => {
  assert.ok(refuseSameNames(null, pushed(withPlayers("Ann Lee"), "x", "ann lee")));
  assert.equal(refuseSameNames(null, withPlayers("Ann Lee", "Bo Diaz")), null);
});

test("players with no name or a broken name do not throw", () => {
  const t = withPlayers("Ann Lee");
  const broken = { ...t, players: [...t.players, { ...t.players[0], id: "b1", name: 42 as unknown as string }, { ...t.players[0], id: "b2", name: null as unknown as string }] };
  assert.equal(refuseSameNames(stored(t), broken), null);
  assert.deepEqual(newSameNames([{ id: null, name: null }], [{ id: "a", name: "X" }, { id: "b", name: "x" }]), ["X"]);
});

test("team events are left to validateTeam, which now compares names the same way", () => {
  let e = createTeamEvent({ teamSize: 2, slCap: 20 }, rng);
  e = addTeam(e, { name: "Sharks", players: [{ name: "Ann Lee", sl: 5 }, { name: "Bo Diaz", sl: 5 }] }, 0, rng);
  assert.equal(refuseSameNames(null, e), null);
  assert.ok(validateTeam(e, { name: "SHARKS", players: [{ name: "Cy", sl: 3 }, { name: "Di", sl: 3 }] }).includes("Another team already has that name"));
  assert.ok(validateTeam(e, { name: "Jets", players: [{ name: "ann\u200b lee", sl: 3 }, { name: "Di", sl: 3 }] }).includes("ann\u200b lee is already on Sharks"));
  assert.ok(validateTeam(e, { name: "Jets", players: [{ name: "Cy", sl: 3 }, { name: "\u0421y", sl: 3 }] }).some((m) => m.endsWith("is listed twice")));
});
