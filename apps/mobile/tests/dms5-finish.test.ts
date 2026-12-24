// DMS5 test-first (tests/dms5-contract.md), A4 and A5: finishing by hand names the real winner
// and runner-up with the engine's rules and words (finishRefusal, finishWith), previews places
// and money before the confirm, and the result reaches the live view and a player's My sign-ups.
import test from "node:test";
import assert from "node:assert/strict";
import { cancelTournament, finishRefusal, finishWith, payouts, standings, toPublic, type Tournament } from "@runout/domain/engine";
import { CANCELLED, REASON_MAX } from "@runout/domain/lifecycle";
import { myState } from "@runout/domain/my-signups";
import { liveView } from "../lib/standings.ts";
import {
  FINISH_INTRO,
  NOTE_LABEL,
  NOTE_PLACEHOLDER,
  UNDO_NOTE,
  finishHeading,
  finishPick,
  finishPreview,
  finishStep,
  resultView,
  runnerUpLabel,
  winnerLabel,
} from "../components/director/finish/finish-view.ts";
import { event, held, idOf, phone, play, playDownTo, publishedCopy, serverCopy, started, stillIn } from "./dms5-fixtures.ts";

/** A running event, 6 players, $20 entry, $5 cut, 70%: prize $90, 1st $63, 2nd $27. Two results in, nobody out. */
const night = (money: { firstPct?: number } = {}): Tournament => play(started(event(6, { entryFee: 20, houseFee: 5, firstPct: 70, ...money }, { paid: 6 })), 2);

test("A4: the preview is the web's: players still in by name, 1st and 2nd from payouts, the last one out", () => {
  const t = night();
  const preview = finishPreview(t);
  assert.ok(preview);
  assert.deepEqual(preview.players.map((p) => p.name), ["Ann", "Bo", "Cy", "Di", "Ed", "Flo"]);
  assert.deepEqual(preview.players[0], { id: idOf(t, "Ann"), name: "Ann" });
  assert.equal(preview.first, payouts(t).first);
  assert.equal(preview.second, payouts(t).second);
  assert.deepEqual([preview.first, preview.second], [63, 27]);
  assert.equal(preview.lastOut, null, "nobody is out yet");
  assert.equal(winnerLabel(63), "Winner, 1st place ($63)");
  assert.equal(runnerUpLabel(27), "Runner-up, 2nd place ($27)");
  assert.equal(finishHeading("Thursday Lives"), "Finish Thursday Lives?");
  assert.equal(FINISH_INTRO, "Pick who won at the hall. Matches still on a table or waiting aren't played.");
  assert.equal(NOTE_LABEL, "Note, shown to players (optional)");
  assert.equal(NOTE_PLACEHOLDER, "Final played at the bar, not entered");
  assert.equal(UNDO_NOTE, "Undo takes it back if you tap this by mistake.");
});

test("A4: no preview when the event can't be finished by hand: setup, done or cancelled", () => {
  assert.equal(finishPreview(event(3)), null);
  assert.equal(finishPreview(playDownTo(started(event(3, {}, { lives: 1 })), 1)), null);
  const t = night();
  assert.equal(finishPreview({ ...t, cancelled: { at: 1, reason: "" } }), null);
});

test("A4: the preview's refusal is finishRefusal, word for word, for every pick", () => {
  const t = night();
  const preview = finishPreview(t);
  assert.ok(preview);
  const ids = [null, "nobody", ...t.players.map((p) => p.id)];
  for (const w of ids) for (const r of ids) assert.equal(preview.refusal(w, r), finishRefusal(t, w, r), `${w} / ${r}`);
});

test("A4: a winner who isn't in the event, or is out, is refused with finishRefusal's words, and nothing saves", async () => {
  const t = playDownTo(started(event(6, { entryFee: 20, houseFee: 5 }, { paid: 6, lives: 1 })), 3);
  const out = t.players.find((p) => p.lives === 0);
  assert.ok(out);
  const preview = finishPreview(t);
  assert.ok(preview);
  const someone = idOf(t, stillIn(t)[0]);
  assert.equal(finishPick(preview, "nobody", someone).problem, "Pick a winner who is still in.");
  assert.equal(finishPick(preview, out.id, someone).problem, "Pick a winner who is still in.");
  assert.equal(finishPick(preview, out.id, someone).canFinish, false);
  const p = await phone(t);
  assert.deepEqual(await p.event.apply(finishStep("nobody", someone, "")), { ok: false, message: "Pick a winner who is still in" });
  assert.deepEqual(await p.event.apply(finishStep(out.id, someone, "")), { ok: false, message: "Pick a winner who is still in" });
  assert.equal(p.fake.saves().length, 0);
  assert.equal(held(p).status, "running");
});

test("A4: a runner-up when 2nd place pays nothing is refused with finishRefusal's words; the card asks for none", async () => {
  const t = night({ firstPct: 100 });
  const preview = finishPreview(t);
  assert.ok(preview);
  assert.equal(preview.second, 0);
  const [ann, bo] = [idOf(t, "Ann"), idOf(t, "Bo")];
  const pick = finishPick(preview, ann, bo);
  assert.equal(pick.asksRunnerUp, false);
  assert.equal(pick.runnerUp, null, "as the web: with no 2nd place the card saves no runner-up");
  assert.equal(pick.problem, null);
  assert.equal(pick.canFinish, true);
  assert.equal(finishRefusal(t, ann, bo), "There's no runner-up to pick");
  const p = await phone(t);
  assert.deepEqual(await p.event.apply(finishStep(ann, bo, "")), { ok: false, message: "There's no runner-up to pick" });
  assert.equal(p.fake.saves().length, 0);
});

test("A4: the runner-up rules: needed when 2nd pays, not the winner, still in", () => {
  const t = playDownTo(started(event(6, { entryFee: 20, houseFee: 5 }, { paid: 6, lives: 1 })), 3);
  const preview = finishPreview(t);
  assert.ok(preview);
  const [a, b] = stillIn(t).map((n) => idOf(t, n));
  const out = t.players.find((p) => p.lives === 0)?.id ?? "";
  assert.equal(finishPick(preview, a, null).problem, "Pick the runner-up.");
  assert.equal(finishPick(preview, a, null).asksRunnerUp, true);
  assert.equal(finishPick(preview, a, a).problem, "The runner-up has to be someone other than the winner.");
  assert.equal(finishPick(preview, a, out).problem, "Pick a runner-up who is still in.");
  assert.deepEqual(finishPick(preview, a, b), { winner: a, runnerUp: b, asksRunnerUp: true, onlyLine: null, problem: null, canFinish: true });
});

test("A4: nothing picked yet shows no problem, but Finish it can't be tapped", () => {
  const preview = finishPreview(night());
  assert.ok(preview);
  assert.deepEqual(finishPick(preview, null, null), { winner: null, runnerUp: null, asksRunnerUp: true, onlyLine: null, problem: null, canFinish: false });
});

test("A4: setup and cancelled are refused with the engine's words", async () => {
  const setup = event(3);
  assert.equal(finishRefusal(setup, idOf(setup, "Ann"), null), "The tournament hasn't started. Cancel or delete it instead");
  const off = cancelTournament(night(), "Power cut", 5);
  const p = await phone(off);
  assert.deepEqual(await p.event.apply(finishStep(idOf(off, "Ann"), idOf(off, "Bo"), "")), { ok: false, message: CANCELLED });
  assert.equal(p.fake.saves().length, 0);
});

test("A4: with one player left the card picks nobody: they win, and the last one out is 2nd (web's sentence)", () => {
  // A copy left running with one player still in (a withdrawal at the hall, or an older copy):
  // Flo is in, the others are out in order Ann, Bo, Cy, Di, Ed, so Ed was the last one out.
  const t0 = night();
  const order = ["Ann", "Bo", "Cy", "Di", "Ed"];
  const one: Tournament = {
    ...t0,
    players: t0.players.map((p) => (p.name === "Flo" ? p : { ...p, lives: 0, out: order.indexOf(p.name) + 1 })),
    matches: t0.matches.filter((m) => m.winner != null),
    outSeq: 5,
  };
  assert.equal(one.status, "running");
  const preview = finishPreview(one);
  assert.ok(preview);
  assert.deepEqual(preview.players.map((p) => p.name), ["Flo"]);
  assert.equal(preview.lastOut, "Ed");
  assert.deepEqual([preview.first, preview.second], [63, 27]);
  const pick = finishPick(preview, null, null);
  assert.equal(pick.winner, idOf(one, "Flo"));
  assert.equal(pick.runnerUp, null);
  assert.equal(pick.asksRunnerUp, false);
  assert.equal(pick.onlyLine, "Flo is the only player still in, so they win $63. Ed, the last one out, is runner-up and gets $27.");
  assert.equal(pick.problem, null);
  assert.equal(pick.canFinish, true);
  const free = finishPreview({ ...one, firstPct: 100 });
  assert.ok(free);
  assert.equal(finishPick(free, null, null).onlyLine, "Flo is the only player still in, so they win $90.", "no runner-up sentence when 2nd pays nothing");
});

test("A4: a note longer than REASON_MAX is refused with the engine's words", async () => {
  const t = night();
  const p = await phone(t);
  const long = "x".repeat(REASON_MAX + 1);
  assert.deepEqual(await p.event.apply(finishStep(idOf(t, "Ann"), idOf(t, "Bo"), long)), { ok: false, message: `Keep the reason to ${REASON_MAX} characters` });
  assert.equal(p.fake.saves().length, 0);
});

test("A5: finish saves once through DMS1 as finishWith does: done, the named places, open matches dropped", async () => {
  const t = night();
  const [cy, ed] = [idOf(t, "Cy"), idOf(t, "Ed")];
  const p = await phone(t);
  assert.deepEqual(await p.event.apply(finishStep(cy, ed, "  Final   played at the bar ")), { ok: true });
  assert.equal(p.fake.saves().length, 1);
  const saved = serverCopy(p.fake, p.id);
  const reference = finishWith(t, cy, ed, "  Final   played at the bar ", saved.updatedAt);
  assert.deepEqual(saved, reference, "the same copy finishWith makes");
  assert.equal(saved.status, "done");
  assert.deepEqual({ winner: saved.finished?.winner, runnerUp: saved.finished?.runnerUp, note: saved.finished?.note }, { winner: cy, runnerUp: ed, note: "Final played at the bar" });
  assert.equal(saved.matches.every((m) => m.winner != null), true);
  const places = standings(saved).filter((r) => r.place != null).map((r) => [r.player.name, r.place]);
  assert.deepEqual(places.slice(0, 2), [["Cy", 1], ["Ed", 2]]);
  assert.equal(p.event.canUndo(), true, "Undo takes a finish back, as on the web");
});

test("A5: after finish the live view shows the winner and runner-up, and a player's My sign-ups calls it finished", async () => {
  const t = night();
  const [cy, ed] = [idOf(t, "Cy"), idOf(t, "Ed")];
  const p = await phone(t);
  await p.event.apply(finishStep(cy, ed, "Final played at the bar"));
  const published = publishedCopy(p.fake, p.id);
  assert.equal(published.status, "done");
  const view = liveView(published);
  assert.ok(view && view.kind === "lives");
  assert.equal(view.status, "done");
  assert.deepEqual(view.rows.filter((r) => r.note === "Winner" || r.note === "2nd").map((r) => [r.name, r.note]), [["Cy", "Winner"], ["Ed", "2nd"]]);
  assert.equal(view.notice, "Final played at the bar");
  // A player who signed up and was confirmed: the event moves to past ("finished") on their phone.
  const mine = myState({ name: "Cy", reply: "confirmed" }, { open: false, started: true, confirmed: ["Cy"], waitlisted: 0 }, published.status as "done");
  assert.deepEqual(mine, { kind: "finished" });
});

test("A5: the result panel is the web's WinnerBanner: winner, runner-up, note; or the early split", () => {
  const t = night();
  const done = finishWith(t, idOf(t, "Cy"), idOf(t, "Ed"), "At the bar", 5);
  assert.deepEqual(resultView(toPublic(done)), { kind: "winner", winner: "Cy", runnerUp: "Ed", note: "At the bar" });
  const noNote = finishWith(t, idOf(t, "Cy"), idOf(t, "Ed"), "", 5);
  assert.deepEqual(resultView(toPublic(noNote)), { kind: "winner", winner: "Cy", runnerUp: "Ed", note: null });
  assert.equal(resultView(toPublic(t)), null, "running: nothing");
  assert.equal(resultView(toPublic({ ...done, cancelled: { at: 6, reason: "" } })), null, "cancelled: nothing");
});
