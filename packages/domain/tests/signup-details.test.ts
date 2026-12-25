// A director's correction of a sign-up's or a team request's details: the
// checks are the sign-up form's own, and the changed fields are named (the
// audit log records the names, never the values).

import test from "node:test";
import assert from "node:assert/strict";
import { changedSignupDetails, checkSignupDetails, cleanSignupDetails, detailsOf } from "../src/signup.ts";
import { changedTeamRequest, requestInput } from "../src/team-signup.ts";
import { CORRECTION_WORDS, createCorrector, savedMessage, signupCorrector, teamRequestCorrector, signupDraft, teamDraft, withPlayerName } from "../src/director/correction.ts";
import type { Registration } from "../src/signup.ts";
import type { SendOutcome } from "../src/director/correction.ts";

const ann = { name: "Ann Lee", phone: "416-555-0101", email: "ann@example.com" };

test("corrected details are checked with the sign-up form's own words; the Fargo fields are not part of it", () => {
  assert.deepEqual(checkSignupDetails(ann), []);
  assert.deepEqual(checkSignupDetails({ name: "", phone: "", email: "" }), ["Enter your name", "Enter your phone number so the host can reach you"]);
  assert.deepEqual(checkSignupDetails({ name: "A".repeat(61), phone: "555", email: "nope" }), [
    "That name is too long",
    "That does not look like a phone number",
    "That does not look like an email address",
  ]);
  assert.equal(checkSignupDetails({ ...ann, name: "Ann\u200bLee" }).length, 1, "a hidden character is refused");
});

test("cleaned as a sign-up stores them: NFC name with spaces collapsed, phone trimmed with its key, a blank email as null", () => {
  assert.deepEqual(cleanSignupDetails({ name: "  Ann   Lee ", phone: " +1 (416) 555-0101 ", email: "  " }), {
    name: "Ann Lee",
    phone: "+1 (416) 555-0101",
    phoneKey: "4165550101",
    email: null,
  });
});

test("only the fields that change after cleaning are named, in the form's order", () => {
  assert.deepEqual(changedSignupDetails({ ...ann }, { name: " Ann  Lee ", phone: "416-555-0101 ", email: " ann@example.com" }), []);
  assert.deepEqual(changedSignupDetails({ ...ann, email: null }, { ...ann, email: "" }), []);
  assert.deepEqual(changedSignupDetails({ ...ann }, { name: "Ann B", phone: "416-555-0199", email: "" }), ["name", "phone", "email"]);
  assert.deepEqual(changedSignupDetails({ ...ann }, { ...ann, phone: "(416) 555-0101" }), ["phone"], "a phone typed another way is a change of what is shown");
  assert.deepEqual(detailsOf({ ...ann, email: null }), { ...ann, email: "" });
});

test("a team request starts its edit form as the captain sent it, and the changed fields are named", () => {
  const r = { teamName: "Rail Birds", captainName: "Marcus", phone: "416-555-0101", email: null, players: [{ name: "Ann", sl: 3 }, { name: "Bo", sl: 5 }] };
  const input = requestInput(r);
  assert.deepEqual(input, { teamName: "Rail Birds", captainName: "Marcus", captainPhone: "416-555-0101", email: "", players: [{ name: "Ann", sl: 3 }, { name: "Bo", sl: 5 }] });
  assert.notEqual(input.players, r.players, "a copy: editing the form never changes the list");
  assert.deepEqual(changedTeamRequest(r, { ...input, teamName: " Rail  Birds " }), []);
  assert.deepEqual(changedTeamRequest(r, { ...input, players: [{ name: "Ann", sl: 3 }, { name: "Bob", sl: 5 }] }), ["players"]);
  assert.deepEqual(changedTeamRequest(r, { teamName: "X", captainName: "Y", captainPhone: "416-555-0199", email: "a@b.co", players: [{ name: "Ann", sl: 4 }, { name: "Bo", sl: 5 }] }), [
    "teamName",
    "captainName",
    "phone",
    "email",
    "players",
  ]);
});

// ---------------------------------------------------------------------------
// The shared Edit / Save / Cancel flow (both Sign-ups tabs)
// ---------------------------------------------------------------------------


const reg = (over: Partial<Registration> = {}): Registration => ({
  id: "r1",
  playerId: "p1",
  name: "Ann Lee",
  phone: "416-555-0101",
  email: null,
  fargoId: null,
  fargoRating: 600,
  skill: 5,
  status: "confirmed",
  at: 1,
  ...over,
});

/** A send that waits to be answered, recording what it was asked. */
function heldSend<D>() {
  const calls: { id: string; draft: D; answer: (o: SendOutcome) => void }[] = [];
  const send = (id: string, draft: D) => new Promise<SendOutcome>((answer) => calls.push({ id, draft, answer }));
  return { calls, send };
}

test("Edit opens the form with what the row holds; Cancel closes it and sends nothing", async () => {
  const held = heldSend();
  const c = signupCorrector({ send: held.send });
  assert.equal(c.state(), null);
  c.open("r1", signupDraft(reg()));
  const start = { name: "Ann Lee", phone: "416-555-0101", email: "" };
  assert.deepEqual(c.state(), { id: "r1", start, draft: start, problems: [], message: null, saving: false });
  c.edit((d) => ({ ...d, name: "Ann B" }));
  assert.equal(c.state()?.draft.name, "Ann B");
  c.cancel();
  assert.equal(c.state(), null);
  assert.equal(held.calls.length, 0);
  assert.equal(await c.save(), "closed");
});

test("Save checks first: problems stay on the form and nothing is sent; nothing changed closes the form unsent", async () => {
  const held = heldSend();
  const c = signupCorrector({ send: held.send });
  c.open("r1", signupDraft(reg()));
  c.edit((d) => ({ ...d, phone: "12" }));
  assert.equal(await c.save(), "invalid");
  assert.deepEqual(c.state()?.problems, ["That does not look like a phone number"]);
  c.edit((d) => ({ ...d, phone: " 416-555-0101 " }));
  assert.equal(await c.save(), "unchanged");
  assert.equal(c.state(), null);
  assert.equal(held.calls.length, 0);
});

test("Save sends once: a second Save, an edit or a Cancel while it is on its way change nothing; the form closes when the server takes it", async () => {
  const held = heldSend<{ name: string; phone: string; email: string }>();
  const seen: unknown[] = [];
  const c = signupCorrector({ send: held.send });
  c.subscribe((s) => seen.push(s?.saving ?? null));
  c.open("r1", signupDraft(reg()));
  c.edit((d) => ({ ...d, email: "ann@example.com" }));
  const saving = c.save();
  assert.equal(c.state()?.saving, true);
  assert.equal(await c.save(), "busy");
  c.edit((d) => ({ ...d, name: "Changed while saving" }));
  c.cancel();
  assert.equal(c.state()?.draft.name, "Ann Lee");
  assert.equal(held.calls.length, 1);
  assert.deepEqual(held.calls[0].draft, { name: "Ann Lee", phone: "416-555-0101", email: "ann@example.com" });
  held.calls[0].answer({ ok: true });
  assert.equal(await saving, "saved");
  assert.equal(c.state(), null);
  assert.ok(seen.includes(true), "listeners heard the save start");
});

test("a refusal keeps the form open with what was typed and the server's words; the next edit clears them", async () => {
  const held = heldSend<{ name: string; phone: string; email: string }>();
  const c = signupCorrector({ send: held.send });
  c.open("r1", signupDraft(reg()));
  c.edit((d) => ({ ...d, phone: "416-555-0102" }));
  const saving = c.save();
  held.calls[0].answer({ ok: false, message: "Another sign-up for this event already has that phone number." });
  assert.equal(await saving, "refused");
  assert.deepEqual(c.state(), {
    id: "r1",
    start: { name: "Ann Lee", phone: "416-555-0101", email: "" },
    draft: { name: "Ann Lee", phone: "416-555-0102", email: "" },
    problems: [],
    message: "Another sign-up for this event already has that phone number.",
    saving: false,
  });
  c.edit((d) => ({ ...d, phone: "416-555-0103" }));
  assert.equal(c.state()?.message, null);
});

test("a team request's form edits players' names only, checks with the form's words, and sends only a change", async () => {
  const r = { id: "t1", teamName: "Rail Birds", captainName: "Marcus", phone: "416-555-0101", email: null, players: [{ name: "Ann", sl: 3 }, { name: "Bo", sl: 5 }], waitlist: false, status: "new" as const, at: 1 };
  const held = heldSend();
  const c = teamRequestCorrector({ send: held.send });
  c.open("t1", teamDraft(r));
  c.edit((d) => withPlayerName(d, 1, ""));
  assert.equal(await c.save(), "invalid");
  assert.deepEqual(c.state()?.problems, ["Player 2 needs a name"]);
  c.edit((d) => withPlayerName(d, 1, "Bo"));
  assert.equal(await c.save(), "unchanged");
  c.open("t1", teamDraft(r));
  c.edit((d) => withPlayerName(d, 1, "Bob"));
  void c.save();
  assert.deepEqual(held.calls.map((x) => x.draft), [{ teamName: "Rail Birds", captainName: "Marcus", captainPhone: "416-555-0101", email: "", players: [{ name: "Ann", sl: 3 }, { name: "Bob", sl: 5 }] }]);
  assert.deepEqual(r.players[1], { name: "Bo", sl: 5 }, "the list's request is never changed by the form");
});

test("a change is measured against what the form opened with, not a newer list", async () => {
  const held = heldSend<string>();
  const seen: [string, string][] = [];
  const c = createCorrector<string>({ check: () => [], changed: (start, draft) => (seen.push([start, draft]), start === draft ? [] : ["x"]), send: held.send });
  c.open("a", "old");
  assert.equal(await c.save(), "unchanged");
  c.open("a", "old");
  c.edit(() => "new");
  void c.save();
  assert.deepEqual(seen, [["old", "old"], ["old", "new"]]);
  assert.deepEqual(held.calls.map((x) => [x.id, x.draft]), [["a", "new"]]);
});

test("a save the server took with a note keeps the note for the tab's saved line; the next save clears it; a refusal has none", async () => {
  const held = heldSend<{ name: string; phone: string; email: string }>();
  const c = signupCorrector({ send: held.send });
  assert.equal(c.note(), null);
  c.open("r1", signupDraft(reg()));
  c.edit((d) => ({ ...d, phone: "416-555-0177" }));
  const first = c.save();
  held.calls[0].answer({ ok: true, note: CORRECTION_WORDS.phoneOnAnotherRecord });
  assert.equal(await first, "saved");
  assert.equal(c.note(), CORRECTION_WORDS.phoneOnAnotherRecord);
  assert.equal(
    savedMessage("Ann Lee", c.note()),
    "Saved Ann Lee's details. That phone number is also on another player's record. This sign-up stays with this player: nothing was moved or merged, and their results and ratings stay theirs.",
  );
  c.open("r1", signupDraft(reg()));
  c.edit((d) => ({ ...d, name: "Ann B" }));
  const second = c.save();
  assert.equal(c.note(), null, "cleared once the next save is on its way");
  held.calls[1].answer({ ok: true });
  assert.equal(await second, "saved");
  assert.equal(c.note(), null);
  assert.equal(savedMessage("Ann B", c.note()), "Saved Ann B's details.");
  c.open("r1", signupDraft(reg()));
  c.edit((d) => ({ ...d, name: "Ann C" }));
  const third = c.save();
  held.calls[2].answer({ ok: false, message: "No." });
  assert.equal(await third, "refused");
  assert.equal(c.note(), null);
});
