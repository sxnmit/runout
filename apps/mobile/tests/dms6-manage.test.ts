// DMS6 test-first (tests/dms6-contract.md), A7: the manage screen's menu is the web's "This
// event" section (event-actions.tsx EventActions), the left-running banner's End early opens the
// end-early question, and Remove from this phone asks the web's question first and then takes the
// copy, the key and the Still playing time off the phone, sending nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { createStillPlaying, stillPlayingName } from "../components/director/finish/left-running.ts";
import { MENU_LABEL, cancelStep, manageMenu, removeHere, removeQuestion, removedLine, startQuestion } from "../components/director/manage/manage-view.ts";
import { keyName } from "../lib/director/store.ts";
import { consoleOutput, everything } from "./dms1-fakes.ts";
import { event, phone, playDownTo, started } from "./dms5-fixtures.ts";

const ids = (t: Parameters<typeof manageMenu>[0]) => manageMenu(t).map((m) => m.id);

test("A7: the menu's heading and labels are the web's", () => {
  assert.equal(MENU_LABEL, "This event");
  const running = started(event(4));
  assert.deepEqual(
    manageMenu(running).map(({ id, label, danger }) => ({ id, label, danger })),
    [
      { id: "finish", label: "Finish the tournament", danger: false },
      { id: "end", label: "End early", danger: false },
      { id: "cancel", label: "Cancel the event", danger: false },
      { id: "remove", label: "Remove from this phone", danger: false },
      { id: "delete", label: "Delete the event", danger: true },
    ],
  );
  assert.equal(manageMenu(cancelStep("")(running))[0].label, "Reopen the event");
});

test("A7: which buttons show, by state, as the web's", () => {
  const setup = event(4);
  const running = started(event(4));
  const done = playDownTo(started(event(3)), 1);
  assert.equal(done.status, "done");
  assert.deepEqual(ids(setup), ["cancel", "remove", "delete"]);
  assert.deepEqual(ids(running), ["finish", "end", "cancel", "remove", "delete"]);
  assert.deepEqual(ids(done), ["remove", "delete"], "nothing left to call off once finished");
  assert.deepEqual(ids(cancelStep("Snow")(setup)), ["reopen", "remove", "delete"]);
  assert.deepEqual(ids(cancelStep("Snow")(running)), ["reopen", "remove", "delete"]);
});

test("A7: Finish goes to DMS5's Finish screen; the other buttons open a question here", () => {
  const running = started(event(4));
  const menu = manageMenu(running);
  assert.equal(menu.find((m) => m.id === "finish")?.href, `/director/${encodeURIComponent(running.id)}/finish`);
  for (const m of menu.filter((x) => x.id !== "finish")) assert.equal(m.href, null, m.id);
});

test("A7: ?ask=end (the left-running banner's End early) opens the end-early question when the event can be ended", () => {
  const running = started(event(4));
  assert.equal(startQuestion(running, "end"), "end");
  assert.equal(startQuestion(running, undefined), "menu");
  assert.equal(startQuestion(running, "delete"), "menu", "only End early can be asked for from outside");
  assert.equal(startQuestion(running, "cancel"), "menu");
  assert.equal(startQuestion(event(4), "end"), "menu", "setup can't be ended early");
  assert.equal(startQuestion(cancelStep("")(running), "end"), "menu", "cancelled can't be ended early");
  assert.equal(startQuestion(playDownTo(started(event(3)), 1), "end"), "menu");
});

test("A7: Remove asks the web's question: online it stays online, and the director link is offered first", () => {
  const t = event(3);
  assert.deepEqual(removeQuestion({ t, rev: 3, unsent: false }), {
    heading: "Remove Thursday Lives from this phone?",
    onlyHere: false,
    lines: ["It stays online: players' links keep working, and the director link opens it again on any phone. Copy that link first if you don't have it."],
    warnings: [],
    offerLink: true,
    confirm: "Remove from this phone",
    keep: "Keep it",
  });
  assert.deepEqual(removeQuestion({ t, rev: 3, unsent: true }).warnings, ["Your latest changes haven't reached the server yet. Removing it now loses them."]);
});

test("A7: an event the server never had is only on this phone: removing it loses it for good", () => {
  const t = event(3);
  for (const rev of [0, undefined]) {
    const q = removeQuestion({ t, rev, unsent: true });
    assert.equal(q.onlyHere, true);
    assert.deepEqual(q.warnings, ["This event is only on this phone. Removing it here loses it for good."]);
    assert.deepEqual(q.lines, []);
    assert.equal(q.offerLink, false);
  }
});

test("A7: Remove takes the copy, the key, the list line and the Still playing time off the phone, and sends nothing", async () => {
  const p = await phone(started(event(4)));
  await createStillPlaying(p.copies).say(p.id, 1_766_000_000_000);
  const calls = p.fake.saves().length;
  let line = "";
  const printed = await consoleOutput(async () => {
    line = await removeHere({ store: p.store }, p.id);
  });
  assert.equal(line, removedLine("Thursday Lives"));
  assert.equal(removedLine("Thursday Lives"), "Thursday Lives was removed from this phone.");
  assert.equal(await p.store.load(p.id), null);
  assert.equal(p.keys.map.has(keyName(p.id)), false);
  assert.equal(p.copies.map.has(stillPlayingName(p.id)), false);
  assert.deepEqual((await p.store.list()).map((r) => r.id), []);
  assert.equal(p.fake.saves().length, calls, "nothing was sent");
  assert.equal(p.fake.rows.get(p.id)?.deleted, false, "the server's copy is not touched");
  assert.equal(everything(p.copies, p.keys).includes(p.key), false);
  assert.equal(printed.includes(p.key), false);
});
