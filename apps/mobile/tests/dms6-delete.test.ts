// DMS6 test-first (tests/dms6-contract.md), A3 and A6: Delete asks the web's question and only
// goes ahead when the typed name matches (confirmsDelete); it deletes on the server first (the
// database's delete_event, as the web), then drops the copy and the key from the phone. With no
// connection it says so and does nothing: it is never queued. The key goes only into p_key.
import test from "node:test";
import assert from "node:assert/strict";
import { confirmsDelete } from "@runout/domain/lifecycle";
import { stillPlayingName, createStillPlaying } from "../components/director/finish/left-running.ts";
import { cancelStep, deleteQuestion } from "../components/director/manage/manage-view.ts";
import {
  DELETE_BUSY,
  DELETE_BUSY_SERVER,
  DELETE_NOT_SET_UP,
  DELETE_REFUSED,
  DELETE_UNREACHABLE,
  DELETE_WRONG_KEY,
  SAVE_WAIT_MS,
  SAVE_WAIT_TRIES,
  deleteEverywhere,
  deletedLine,
} from "../lib/director/delete.ts";
import { NOT_HERE } from "../lib/director/event-core.ts";
import { keyName } from "../lib/director/store.ts";
import { consoleOutput, everything } from "./dms1-fakes.ts";
import { event, phone, playDownTo, started } from "./dms5-fixtures.ts";
import { fakeDelete, noWait, savingFor } from "./dms6-fixtures.ts";

test("A3: the web's words for every way a delete ends", () => {
  assert.equal(DELETE_UNREACHABLE, "Couldn't reach the server, so nothing was deleted. Check the connection and try again.");
  assert.equal(DELETE_BUSY_SERVER, "The server was busy with another change to this event, so nothing was deleted. Try again in a minute.");
  assert.equal(DELETE_REFUSED, "The server couldn't delete the event, so nothing was deleted. Try again, and if it keeps failing, cancel the event instead.");
  assert.equal(DELETE_BUSY, "Still saving your last change. Try the delete again in a moment.");
  assert.equal(DELETE_WRONG_KEY, "This device is not the director of this event, so nothing was deleted.");
  assert.equal(DELETE_NOT_SET_UP, "Deleting isn't set up on the database yet. Nothing was deleted.");
  assert.equal(deletedLine("Thursday Lives"), "Thursday Lives was deleted.");
  assert.equal(SAVE_WAIT_MS, 250);
  assert.equal(SAVE_WAIT_TRIES, 40);
});

test("A3: the question uses the web's words, and Delete forever is ready only when the typed name matches", () => {
  const t = event(3);
  const q = deleteQuestion({ t, rev: 2, unsent: false }, "");
  assert.equal(q.heading, "Delete Thursday Lives for everyone?");
  assert.equal(q.text, "This takes down the live page, the board and the sign-up link, and deletes every sign-up with the names, phone numbers and emails players gave. It can't be undone.");
  assert.equal(q.confirmLabel, "Type the event name to confirm: Thursday Lives");
  assert.deepEqual([q.button, q.busyButton, q.keep], ["Delete forever", "Deleting", "Keep it"]);
  const typed: [string, boolean][] = [
    ["", false],
    ["Thursday", false],
    ["Thursday Lives", true],
    ["  thursday lives ", true],
    ["THURSDAY LIVES", true],
    ["Thursday  Lives", false],
    ["Thursday Lives!", false],
  ];
  for (const [text, ready] of typed) {
    assert.equal(deleteQuestion({ t, rev: 2, unsent: false }, text).ready, ready, JSON.stringify(text));
    assert.equal(ready, confirmsDelete(t.name, text), "the rule is confirmsDelete's");
  }
});

test("A3: the question warns about money taken and unsent changes, and suggests cancelling instead, as the web", () => {
  const paid = event(3, { entryFee: 20 }, { paid: 2 });
  assert.deepEqual(deleteQuestion({ t: paid, rev: 2, unsent: false }, "").warnings, [
    "You've recorded $40 taken. Runout doesn't refund anyone, so settle that with players yourself.",
  ]);
  assert.deepEqual(deleteQuestion({ t: event(3), rev: 2, unsent: false }, "").warnings, []);
  assert.deepEqual(deleteQuestion({ t: event(3), rev: 2, unsent: true }, "").notes, ["Changes not sent yet are deleted with it.", "If you might run it later, cancel it instead."]);
  assert.deepEqual(deleteQuestion({ t: event(3), rev: 0, unsent: true }, "").notes, ["If you might run it later, cancel it instead."], "never published: nothing unsent to lose");
  assert.deepEqual(deleteQuestion({ t: cancelStep("")(event(3)), rev: 2, unsent: false }, "").notes, [], "already cancelled");
  assert.deepEqual(deleteQuestion({ t: playDownTo(started(event(3)), 1), rev: 2, unsent: false }, "").notes, [], "finished: nothing left to call off");
});

test("A3: a delete reaches delete_event once with the id and key, then the phone drops the copy, key and Still playing", async () => {
  const p = await phone(started(event(4)));
  await createStillPlaying(p.copies).say(p.id, 1_766_000_000_000);
  const del = fakeDelete(p.fake);
  const { wait } = noWait();
  const result = await deleteEverywhere({ store: p.store, sync: p.sync, rpc: del.rpc, wait }, p.id);
  assert.deepEqual(result, { ok: true, message: "Thursday Lives was deleted." });
  assert.deepEqual(del.calls, [{ fn: "delete_event", args: { p_id: p.id, p_key: p.key } }]);
  assert.equal(p.fake.rows.get(p.id)?.deleted, true, "the server's event is gone, so the live link says it was deleted");
  assert.equal(await p.store.load(p.id), null);
  assert.equal(p.keys.map.has(keyName(p.id)), false);
  assert.equal(p.copies.map.has(stillPlayingName(p.id)), false);
  assert.deepEqual(await p.store.list(), []);
  const saves = p.fake.saves().length;
  await p.sync.flushAll();
  assert.equal(p.fake.saves().length, saves, "nothing of the event is sent again after the delete");
});

test("A6: with no connection the delete says so and does nothing, and it is never queued", async () => {
  for (const mode of ["down", "no-code"] as const) {
    const p = await phone(started(event(4)));
    const del = fakeDelete(p.fake);
    del.state.mode = mode;
    const result = await deleteEverywhere({ store: p.store, sync: p.sync, rpc: del.rpc, wait: noWait().wait }, p.id);
    assert.deepEqual(result, { ok: false, message: DELETE_UNREACHABLE }, mode);
    assert.notEqual(await p.store.load(p.id), null, "the copy stays");
    assert.equal(p.keys.map.has(keyName(p.id)), true, "the key stays");
    del.state.mode = "up";
    await p.sync.flushAll();
    await p.sync.check(p.id);
    assert.equal(del.calls.length, 1, "coming back online sends no delete");
    assert.equal(p.fake.rows.get(p.id)?.deleted, false);
  }
});

test("A6: a build with no database address can't delete, and says it couldn't reach the server", async () => {
  const p = await phone(event(3));
  assert.deepEqual(await deleteEverywhere({ store: p.store, sync: p.sync, rpc: null, wait: noWait().wait }, p.id), { ok: false, message: DELETE_UNREACHABLE });
  assert.notEqual(await p.store.load(p.id), null);
});

test("A3: the database's refusals keep everything and say why, in the web's words", async () => {
  const cases: ["not-set-up" | "refused", string][] = [
    ["not-set-up", DELETE_NOT_SET_UP],
    ["refused", DELETE_REFUSED],
  ];
  for (const [mode, message] of cases) {
    const p = await phone(event(3));
    const del = fakeDelete(p.fake);
    del.state.mode = mode;
    assert.deepEqual(await deleteEverywhere({ store: p.store, sync: p.sync, rpc: del.rpc, wait: noWait().wait }, p.id), { ok: false, message }, mode);
    assert.notEqual(await p.store.load(p.id), null);
    assert.equal(del.calls.length, 1, `${mode} is not tried again`);
  }
});

test("A3: a key the server doesn't take deletes nothing anywhere", async () => {
  const p = await phone(event(3));
  const del = fakeDelete(p.fake);
  const row = p.fake.rows.get(p.id);
  assert.ok(row);
  p.fake.rows.set(p.id, { ...row, key: "another-directors-key-0000" });
  assert.deepEqual(await deleteEverywhere({ store: p.store, sync: p.sync, rpc: del.rpc, wait: noWait().wait }, p.id), { ok: false, message: DELETE_WRONG_KEY });
  assert.notEqual(await p.store.load(p.id), null);
  assert.equal(p.fake.rows.get(p.id)?.deleted, false);
});

test("A3: an event the server never had (no such event) is only on this phone, so it is removed here", async () => {
  const p = await phone(event(3));
  p.fake.rows.delete(p.id);
  const del = fakeDelete(p.fake);
  assert.deepEqual(await deleteEverywhere({ store: p.store, sync: p.sync, rpc: del.rpc, wait: noWait().wait }, p.id), { ok: true, message: "Thursday Lives was deleted." });
  assert.equal(await p.store.load(p.id), null);
  assert.equal(p.keys.map.has(keyName(p.id)), false);
});

test("A3: a busy database is tried once more straight away, as the web", async () => {
  const once = await phone(event(3));
  const del1 = fakeDelete(once.fake);
  del1.state.mode = "busy";
  del1.state.busy = 1;
  assert.equal((await deleteEverywhere({ store: once.store, sync: once.sync, rpc: del1.rpc, wait: noWait().wait }, once.id)).ok, true);
  assert.equal(del1.calls.length, 2);

  const twice = await phone(event(3));
  const del2 = fakeDelete(twice.fake);
  del2.state.mode = "busy";
  del2.state.busy = 5;
  assert.deepEqual(await deleteEverywhere({ store: twice.store, sync: twice.sync, rpc: del2.rpc, wait: noWait().wait }, twice.id), { ok: false, message: DELETE_BUSY_SERVER });
  assert.equal(del2.calls.length, 2, "only one more try");
  assert.notEqual(await twice.store.load(twice.id), null);
});

test("A3: a save on its way lands first: the delete waits for it, and gives up with the web's words after 40 x 250 ms", async () => {
  const p = await phone(event(3));
  const del = fakeDelete(p.fake);
  const short = noWait();
  assert.equal((await deleteEverywhere({ store: p.store, sync: savingFor(3), rpc: del.rpc, wait: short.wait }, p.id)).ok, true);
  assert.deepEqual(short.asked, [250, 250, 250]);

  const q = await phone(event(3));
  const del2 = fakeDelete(q.fake);
  const long = noWait();
  assert.deepEqual(await deleteEverywhere({ store: q.store, sync: savingFor(1000), rpc: del2.rpc, wait: long.wait }, q.id), { ok: false, message: DELETE_BUSY });
  assert.equal(long.asked.length, 40);
  assert.equal(del2.calls.length, 0, "nothing was sent");
  assert.notEqual(await q.store.load(q.id), null);
});

test("A3: an event that isn't on this phone sends nothing", async () => {
  const p = await phone(event(3));
  const del = fakeDelete(p.fake);
  assert.deepEqual(await deleteEverywhere({ store: p.store, sync: p.sync, rpc: del.rpc, wait: noWait().wait }, "zz99zz99"), { ok: false, message: NOT_HERE });
  assert.equal(del.calls.length, 0);
});

test("K: the key reaches delete_event only as p_key, and is never printed or left in plain storage", async () => {
  const p = await phone(started(event(4)));
  const del = fakeDelete(p.fake);
  const printed = await consoleOutput(async () => {
    del.state.mode = "down";
    await deleteEverywhere({ store: p.store, sync: p.sync, rpc: del.rpc, wait: noWait().wait }, p.id);
    del.state.mode = "refused";
    await deleteEverywhere({ store: p.store, sync: p.sync, rpc: del.rpc, wait: noWait().wait }, p.id);
    del.state.mode = "up";
    await deleteEverywhere({ store: p.store, sync: p.sync, rpc: del.rpc, wait: noWait().wait }, p.id);
  });
  assert.equal(printed.includes(p.key), false);
  assert.equal(everything(p.copies).includes(p.key), false);
  for (const c of del.calls) {
    assert.equal(c.fn, "delete_event");
    assert.deepEqual(Object.keys(c.args).sort(), ["p_id", "p_key"]);
    assert.equal(c.args.p_id.includes(p.key), false);
  }
});
