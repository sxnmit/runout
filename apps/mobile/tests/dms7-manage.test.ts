// DMS7 test-first (tests/dms7-contract.md), A5: cancel, reopen, remove and delete work for a team
// event as the web team director wires EventActions (canCancel always, no End early, no Finish,
// money held = collected + held from teams that withdrew), and the results export is not offered
// (the web has none for team events: there are no results yet). Remove and delete are DMS6's own
// removeHere and deleteEverywhere, run on a team event.
import test from "node:test";
import assert from "node:assert/strict";
import { REASON_MAX, cancelEvent, reopenEvent } from "@runout/domain/lifecycle";
import { setWithdrawn, type TeamEvent } from "@runout/domain/teams";
import { cancelQuestion, cancelledBanner, deleteQuestion, removeHere, removeQuestion } from "../components/director/manage/manage-view.ts";
import { deleteEverywhere, deletedLine } from "../lib/director/delete.ts";
import {
  teamCancelQuestion,
  teamCancelStep,
  teamDeleteQuestion,
  teamManageMenu,
  teamRemoveQuestion,
  teamReopenStep,
} from "../components/director/team/team-manage.ts";
import { lives } from "./dms1-fakes.ts";
import { fakeDelete, noWait } from "./dms6-fixtures.ts";
import { held, phone, publishedCopy, serverCopy, shape, teamEvent, teamId, withTeams } from "./dms7-fixtures.ts";

const three = () => withTeams(teamEvent(), ["Breakers", "Rail Birds", "Side Pocket"], [180, 100, 0]);
const menu = (e: TeamEvent) => teamManageMenu(e).map((m) => [m.id, m.label, m.href, m.danger]);

test("A5: the menu is the web's for a team event: Cancel (even with money in), Remove, Delete; Reopen once cancelled", () => {
  assert.deepEqual(menu(three()), [
    ["cancel", "Cancel the event", null, false],
    ["remove", "Remove from this phone", null, false],
    ["delete", "Delete the event", null, true],
  ]);
  assert.deepEqual(menu(cancelEvent(three(), "")), [
    ["reopen", "Reopen the event", null, false],
    ["remove", "Remove from this phone", null, false],
    ["delete", "Delete the event", null, true],
  ]);
  for (const m of teamManageMenu(three())) assert.ok(m.id !== "finish" && m.id !== "end", "no Finish or End early for a team event");
});

test("A5: the cancel question is the web's, word for word the lives one", () => {
  const e = three();
  const q = teamCancelQuestion(e);
  assert.deepEqual(q, cancelQuestion(lives("Friday Teams")));
  assert.equal(q.heading, "Cancel Friday Teams?");
  assert.equal(q.reasonMax, REASON_MAX);
});

test("A5: cancel is cancelEvent with the reason cleaned, and reopen puts every team back as it was", () => {
  const e = three();
  const off = teamCancelStep("  Hall   flooded \n")(e);
  assert.equal(off.cancelled?.reason, "Hall flooded");
  assert.deepEqual(shape(off), shape(cancelEvent(e, "Hall flooded")));
  assert.throws(() => teamCancelStep("again")(off), { message: "This event is already cancelled" });
  assert.throws(() => teamCancelStep("x".repeat(REASON_MAX + 1))(e), { message: `Keep the reason to ${REASON_MAX} characters` });
  const back = teamReopenStep()(off);
  assert.deepEqual(shape(back), shape(reopenEvent(off)));
  assert.deepEqual(back.teams, e.teams);
  assert.equal(back.cancelled, undefined);
});

test("A5: a cancel saves once, the sign-up page's copy says cancelled with the reason, and the banner is DMS6's", async () => {
  const p = await phone(three());
  const before = p.fake.saves().length;
  assert.deepEqual(await p.event.apply(teamCancelStep("Hall flooded")), { ok: true });
  assert.equal(p.fake.saves().length, before + 1);
  assert.equal(serverCopy(p.fake, p.id).cancelled?.reason, "Hall flooded");
  assert.equal((publishedCopy(p.fake, p.id).cancelled as { reason: string } | undefined)?.reason, "Hall flooded");
  assert.equal(cancelledBanner(held(p))?.text, "Players see that it's cancelled: \u201cHall flooded\u201d. Sign-ups are closed and play is paused until you reopen it.");
  assert.deepEqual(await p.event.apply(teamReopenStep()), { ok: true });
  assert.equal(cancelledBanner(held(p)), null);
});

test("A5: offline, a cancel waits on the phone and saves on reconnect like any change", async () => {
  const p = await phone(three());
  p.fake.state.mode = "down";
  await p.event.apply(teamCancelStep("Snow"));
  assert.equal(p.sync.state(p.id).status, "offline");
  assert.equal(serverCopy(p.fake, p.id).cancelled, undefined);
  p.fake.state.mode = "up";
  await p.sync.flushAll();
  assert.equal(serverCopy(p.fake, p.id).cancelled?.reason, "Snow");
});

test("A5: the remove question is DMS6's words for the team event's copy", () => {
  const e = three();
  const t = lives("Friday Teams");
  for (const [rev, unsent] of [
    [0, true],
    [2, false],
    [2, true],
  ] as const) {
    assert.deepEqual(teamRemoveQuestion({ t: e, rev, unsent }), removeQuestion({ t, rev, unsent }), `rev ${rev} unsent ${unsent}`);
  }
});

test("A5: remove takes the team event off this phone only, with the web's line, and sends nothing", async () => {
  const p = await phone(three());
  const calls = p.fake.calls.length;
  assert.equal(await removeHere({ store: p.store }, p.id), "Friday Teams was removed from this phone.");
  assert.equal(await p.store.load(p.id), null);
  assert.deepEqual(await p.store.list(), []);
  assert.equal(p.fake.calls.length, calls);
  assert.ok(p.fake.rows.get(p.id) && !p.fake.rows.get(p.id)?.deleted, "it stays online");
});

test("A5: the delete question warns about all money recorded, held from withdrawn teams included", () => {
  const e = three();
  const q = teamDeleteQuestion({ t: e, rev: 2, unsent: false }, "");
  assert.equal(q.heading, "Delete Friday Teams for everyone?");
  assert.deepEqual(q.warnings, ["You've recorded $280 taken. Runout doesn't refund anyone, so settle that with players yourself."]);
  assert.deepEqual(q.notes, ["If you might run it later, cancel it instead."]);
  assert.equal(q.ready, false);
  assert.equal(teamDeleteQuestion({ t: e, rev: 2, unsent: false }, "Friday Teams").ready, true);

  const out = setWithdrawn(e, teamId(e, "Rail Birds"), true);
  assert.deepEqual(teamDeleteQuestion({ t: out, rev: 2, unsent: false }, "").warnings, [
    "You've recorded $280 taken. Runout doesn't refund anyone, so settle that with players yourself.",
  ]);
  const none = teamEvent();
  assert.deepEqual(teamDeleteQuestion({ t: none, rev: 2, unsent: false }, "").warnings, []);
});

test("A5: the delete question's other lines are DMS6's (same as a lives event with nothing taken)", () => {
  const e = teamEvent();
  const t = lives("Friday Teams");
  for (const [rev, unsent] of [
    [0, true],
    [2, true],
    [2, false],
  ] as const) {
    const team = teamDeleteQuestion({ t: e, rev, unsent }, "friday teams");
    const live = deleteQuestion({ t, rev, unsent }, "friday teams");
    assert.deepEqual(team, live, `rev ${rev} unsent ${unsent}`);
  }
  const off = teamDeleteQuestion({ t: cancelEvent(e, ""), rev: 2, unsent: false }, "");
  assert.deepEqual(off.notes, [], "no 'cancel it instead' once cancelled");
});

test("A5: delete for everyone runs DMS6's deleteEverywhere on the team event, then drops copy and key", async () => {
  const p = await phone(three());
  const del = fakeDelete(p.fake);
  const result = await deleteEverywhere({ store: p.store, sync: p.sync, rpc: del.rpc, wait: noWait().wait }, p.id);
  assert.deepEqual(result, { ok: true, message: deletedLine("Friday Teams") });
  assert.deepEqual(del.calls, [{ fn: "delete_event", args: { p_id: p.id, p_key: p.key } }]);
  assert.equal(await p.store.load(p.id), null);
  assert.equal(p.keys.map.size, 0, "the key is gone from the phone");
  assert.equal(p.fake.rows.get(p.id)?.deleted, true);
});

test("A5: delete while offline says it needs a connection and keeps everything", async () => {
  const p = await phone(three());
  const del = fakeDelete(p.fake);
  del.state.mode = "down";
  const result = await deleteEverywhere({ store: p.store, sync: p.sync, rpc: del.rpc, wait: noWait().wait }, p.id);
  assert.equal(result.ok, false);
  assert.ok(await p.store.load(p.id));
  assert.equal(p.fake.rows.get(p.id)?.deleted, false);
});
