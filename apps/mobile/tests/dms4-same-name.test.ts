// QA F2 (director QA round 1, Dec 23): the phone's Players tab let the director add "alpha qa"
// next to "Alpha QA" with no word. The web's rule (#166, @runout/domain/names) refuses a name
// that looks the same as a listed player and asks for a note to tell them apart; the phone
// now asks the same question with the same words.
import test from "node:test";
import assert from "node:assert/strict";
import { addPlayer, type Tournament } from "@runout/domain/engine";
import { sameNameMessage } from "@runout/domain/names";
import { addPlayerStep, sameNameView, type AddForm } from "../components/director/players/player-form.ts";
import { event, held, phone } from "./dms4-fixtures.ts";

const form = (f: Partial<AddForm>): AddForm => ({ name: "Zed", rating: "500", unrated: false, lives: "3", paid: false, ...f });
const withAlpha = (): Tournament => addPlayer(event(2, 1), { name: "Alpha QA", rating: 550 });

test("a name that differs only in case is refused with the web's words, and nothing is saved", async () => {
  const p = await phone(withAlpha());
  const before = held(p).players.length;
  const check = addPlayerStep(form({ name: "alpha qa" }));
  assert.equal(check.ok, true);
  if (!check.ok) return;
  assert.deepEqual(await p.event.apply(check.step), {
    ok: false,
    message: "Alpha QA is already on the player list. If this is someone else, add a note to tell them apart.",
  });
  assert.equal(held(p).players.length, before);
  assert.equal(p.fake.saves().length, 0);
});

test("spaces and look-alike letters count as the same name too", () => {
  for (const name of ["  ALPHA   QA ", "\u0410lpha QA", "Alpha\u200b QA"]) {
    const check = addPlayerStep(form({ name, unrated: true, lives: "2" }));
    assert.equal(check.ok, true);
    if (!check.ok) continue;
    assert.throws(() => check.step(withAlpha()), { name: "SameNameError", message: sameNameMessage("Alpha QA") }, JSON.stringify(name));
  }
});

test("a note tells them apart: the player is listed with it, as the web lists them", async () => {
  const p = await phone(withAlpha());
  const check = addPlayerStep(form({ name: "alpha qa", note: "blue shirt" }));
  assert.equal(check.ok, true);
  if (!check.ok) return;
  assert.deepEqual(await p.event.apply(check.step), { ok: true });
  const names = held(p).players.map((x) => x.name);
  assert.deepEqual(names.slice(-2), ["Alpha QA", "alpha qa (blue shirt)"]);
});

test("a note that still clashes, or only holds hidden characters, is refused", () => {
  const t = addPlayer(withAlpha(), { name: "Alpha QA (blue shirt)" });
  const again = addPlayerStep(form({ name: "alpha qa", note: "Blue Shirt" }));
  assert.equal(again.ok, true);
  if (again.ok) assert.throws(() => again.step(t), { message: sameNameMessage("Alpha QA (blue shirt)", true) });
  const hidden = addPlayerStep(form({ name: "alpha qa", note: "\u200b" }));
  assert.equal(hidden.ok, true);
  if (hidden.ok) assert.throws(() => hidden.step(withAlpha()), { message: "That note has a hidden character. Try typing it instead of pasting it." });
});

test("a different name is added as typed, and a note is ignored when nothing clashes", () => {
  const check = addPlayerStep(form({ name: "Alpha QB", note: "ignored" }));
  assert.equal(check.ok, true);
  if (!check.ok) return;
  assert.equal(check.step(withAlpha()).players.at(-1)?.name, "Alpha QB");
});

test("the form's line under the name: the warning while it clashes, then how it will be listed", () => {
  const t = withAlpha();
  assert.deepEqual(sameNameView(t, "Zed"), { needsNote: false, clash: false, listedAs: "Zed", message: null });
  assert.deepEqual(sameNameView(t, ""), { needsNote: false, clash: false, listedAs: "", message: null });
  assert.deepEqual(sameNameView(t, "alpha qa"), {
    needsNote: true,
    clash: true,
    listedAs: "alpha qa",
    message: "Alpha QA is already on the player list. If this is someone else, add a note to tell them apart.",
  });
  assert.deepEqual(sameNameView(t, "alpha qa", "blue shirt"), {
    needsNote: true,
    clash: false,
    listedAs: "alpha qa (blue shirt)",
    message: "Listed as alpha qa (blue shirt).",
  });
});
