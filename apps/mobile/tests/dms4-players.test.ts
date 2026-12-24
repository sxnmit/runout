// DMS4 test-first (tests/dms4-contract.md): the Players tab's form checks and engine steps
// (components/director/players/player-form.ts). Acceptance 5: adding a player after start is
// refused or allowed exactly as the engine says, with its words. Lives come from livesForRating.
import test from "node:test";
import assert from "node:assert/strict";
import { CANCELLED } from "@runout/domain/lifecycle";
import { addPlayer, alive, cancelTournament, currentMatches, livesForRating, reportWinner, start, type Tournament } from "@runout/domain/engine";
import {
  addPlayerStep,
  addTitle,
  canAddPlayers,
  canRemove,
  cleanLives,
  cleanRating,
  lateNote,
  livesHint,
  livesStep,
  NEED_LIVES,
  NEED_RATING,
  playerRows,
  removeStep,
  startLabel,
  type AddForm,
} from "../components/director/players/player-form.ts";
import { event, held, onTable, phone } from "./dms4-fixtures.ts";

const form = (f: Partial<AddForm>): AddForm => ({ name: "Zed", rating: "", unrated: false, lives: "3", paid: false, ...f });

/** The step, or fails the test with the form's message. */
function stepOf(f: Partial<AddForm>) {
  const check = addPlayerStep(form(f));
  if (!check.ok) assert.fail(check.message);
  return check.step;
}
const last = (t: Tournament) => t.players[t.players.length - 1];
/** A player without the random id, to compare two adds. */
function without(p: Tournament["players"][number]) {
  const rest: Partial<Tournament["players"][number]> = { ...p };
  delete rest.id;
  return rest;
}

test("a rated player gets lives from the rating chart, exactly as the web adds them", () => {
  const t = event(2, 1);
  for (const rating of [650, 600, 599, 530, 520, 460, 400, 399, 250]) {
    const mine = last(stepOf({ rating: String(rating) })(t));
    const web = last(addPlayer(t, { name: "Zed", rating, lives: livesForRating(rating), paid: false }));
    assert.deepEqual(without(mine), without(web), `rating ${rating}`);
    assert.equal(mine.lives, livesForRating(rating));
    assert.equal(mine.rating, rating);
  }
});

test("an unrated player gets the lives the director typed and no rating", () => {
  const mine = last(stepOf({ unrated: true, lives: "4", rating: "520" })(event(2, 1)));
  assert.equal(mine.rating, null);
  assert.equal(mine.lives, 4);
  assert.equal(mine.startLives, 4);
});

test("paid at the door goes to the engine as the web's checkbox does", () => {
  const t = event(2, 1);
  assert.deepEqual(without(last(stepOf({ rating: "520", paid: true })(t))), without(last(addPlayer(t, { name: "Zed", rating: 520, lives: 3, paid: true }))));
});

test("the form refuses what the web form refuses, with the web's words", () => {
  assert.deepEqual(addPlayerStep(form({ rating: "" })), { ok: false, message: NEED_RATING });
  assert.deepEqual(addPlayerStep(form({ unrated: true, lives: "0" })), { ok: false, message: NEED_LIVES });
  assert.deepEqual(addPlayerStep(form({ unrated: true, lives: "" })), { ok: false, message: NEED_LIVES });
  assert.equal(NEED_RATING, "Enter a Fargo rating, or tap “Don't have a Fargo rating?”");
  assert.equal(NEED_LIVES, "Lives must be at least 1");
});

test("a blank name is left to the engine, which answers with its own words", async () => {
  const p = await phone(event(2, 1));
  const check = addPlayerStep(form({ name: "   ", rating: "500" }));
  assert.equal(check.ok, true);
  if (!check.ok) return;
  assert.deepEqual(await p.event.apply(check.step), { ok: false, message: "Player needs a name" });
  assert.equal(p.fake.saves().length, 0);
});

test("the rating and lives fields keep digits only, as the web inputs do", () => {
  assert.equal(cleanRating("6a5x0"), "650");
  assert.equal(cleanRating("1234"), "123");
  assert.equal(cleanRating(" 5 2 0 "), "520");
  assert.equal(cleanRating("-500"), "500");
  assert.equal(cleanLives("12x3"), "12");
  assert.equal(cleanLives("3.5"), "35");
});

test("the line under the rating says what the chart gives, in the web's words", () => {
  assert.equal(livesHint(""), "Lives are set from the rating chart.");
  assert.equal(livesHint("650"), "Gives you 1 life based on the rating chart.");
  assert.equal(livesHint("520"), "Gives you 3 lives based on the rating chart.");
  assert.equal(livesHint("300"), "Gives you 5 lives based on the rating chart.");
});

test("A5: a late player is allowed while running: sits out this round, in the next draw", async () => {
  const p = await phone(start(event(6, 2)));
  const before = held(p);
  assert.equal(canAddPlayers(before), true);
  assert.equal(addTitle(before), "Add a late player");
  assert.equal(lateNote(before), "They sit out round 1 and are in the next draw.");
  assert.deepEqual(await p.event.apply(stepOf({ name: "Late Lou", rating: "480" })), { ok: true });
  const after = held(p);
  const lou = last(after);
  assert.equal(lou.name, "Late Lou");
  assert.equal(lou.lives, livesForRating(480));
  assert.equal(currentMatches(after).some((m) => m.a === lou.id || m.b === lou.id), false, "not in round 1's matches");
  // The engine's rule for a late player's byes: level with whoever has had the fewest.
  assert.equal(lou.byes, Math.min(...alive(before).map((x) => x.byes)));
  assert.equal(p.fake.writes.length, 1);
});

test("A5: in setup the form is a plain Add a player with no late note", () => {
  const t = event(2, 1);
  assert.equal(canAddPlayers(t), true);
  assert.equal(addTitle(t), "Add a player");
  assert.equal(lateNote(t), null);
});

test("A5: after the finish adding is refused with the engine's words", async () => {
  let t = start(event(2, 1, { rating: 650 }));
  const m = onTable(t, 1);
  t = reportWinner(t, m.id, m.a);
  assert.equal(t.status, "done");
  assert.equal(canAddPlayers(t), false);
  const p = await phone(t);
  assert.deepEqual(await p.event.apply(stepOf({ rating: "500" })), { ok: false, message: "This tournament is finished" });
  assert.equal(p.fake.saves().length, 0);
});

test("A5: while cancelled adding is refused with the engine's words", async () => {
  for (const t of [cancelTournament(event(3, 1), "Snow"), cancelTournament(start(event(4, 2)), "Snow")]) {
    assert.equal(canAddPlayers(t), false);
    const p = await phone(t);
    assert.deepEqual(await p.event.apply(stepOf({ rating: "500" })), { ok: false, message: CANCELLED });
  }
});

test("remove is offered in setup only, and the engine refuses it after the start with its words", async () => {
  const setup = event(3, 1);
  assert.equal(canRemove(setup), true);
  const p0 = await phone(setup);
  const cy = setup.players[2];
  assert.deepEqual(await p0.event.apply(removeStep(cy.id)), { ok: true });
  assert.deepEqual(
    held(p0).players.map((x) => x.name),
    ["Ann", "Bo"],
  );

  const running = start(event(4, 2));
  assert.equal(canRemove(running), false);
  const p = await phone(running);
  assert.deepEqual(await p.event.apply(removeStep(running.players[0].id)), { ok: false, message: "Players cannot be removed once the tournament starts" });
  assert.equal(canRemove(cancelTournament(event(3, 1), "Snow")), false);
});

test("lives: one more or one less is the engine's adjustLives, with its words", async () => {
  // Setup: never below 1, and the start lives move with it.
  const t = event(2, 1, { rating: 650 });
  const ann = t.players[0];
  assert.equal(livesStep(ann.id, -1)(t).players[0].lives, 1);
  assert.equal(livesStep(ann.id, 1)(t).players[0].startLives, 2);
  // Running: a player in a match on a table can't be taken to 0.
  const running = start(t);
  const m = onTable(running, 1);
  const p = await phone(running);
  assert.deepEqual(await p.event.apply(livesStep(m.a, -1)), { ok: false, message: "Finish this player's current match first" });
  assert.deepEqual(await p.event.apply(livesStep(m.a, 1)), { ok: true });
  assert.equal(held(p).players.find((x) => x.id === m.a)?.lives, 2);
});

test("the Start button says how many start, or that two are needed", () => {
  assert.equal(startLabel(event(0, 1)), "Add at least 2 players to start");
  assert.equal(startLabel(event(1, 1)), "Add at least 2 players to start");
  assert.equal(startLabel(event(2, 1)), "Start with 2 players");
  assert.equal(startLabel(event(9, 3)), "Start with 9 players");
});

test("player rows carry name, rating, lives and out, never what anyone paid", () => {
  const t = addPlayer(event(1, 1), { name: "Paid Pat", rating: 600, paid: true });
  const rows = playerRows(t);
  assert.deepEqual(rows, [
    { id: t.players[0].id, name: "Ann", rating: 500, lives: 3, out: false },
    { id: t.players[1].id, name: "Paid Pat", rating: 600, lives: 1, out: false },
  ]);
  assert.equal(JSON.stringify(rows).includes("paid"), false);
});
