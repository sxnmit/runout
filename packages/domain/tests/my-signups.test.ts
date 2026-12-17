import test from "node:test";
import assert from "node:assert/strict";
import { myState, needsStatus, stateAtSignup, type PublicSignups } from "../src/my-signups.ts";

const summary = (over: Partial<PublicSignups> = {}): PublicSignups => ({ open: true, started: false, confirmed: [], waitlisted: 0, ...over });
const ann = { name: "Ann Lee", reply: "confirmed" as const };

test("a player whose name is on the confirmed list is in, with where the event is", () => {
  assert.deepEqual(myState(ann, summary({ confirmed: ["Bo Diaz", "Ann Lee"] }), null), { kind: "in", phase: "open" });
  assert.deepEqual(myState(ann, summary({ open: false, confirmed: ["Ann Lee"] }), null), { kind: "in", phase: "closed" });
  assert.deepEqual(myState(ann, summary({ open: false, started: true, confirmed: ["Ann Lee"] }), "running"), { kind: "in", phase: "started" });
});

test("the name is matched the way the database stores it: spacing, case and Unicode form don't matter", () => {
  const typed = { name: "  ann   lee ", reply: "confirmed" as const };
  assert.equal(myState(typed, summary({ confirmed: ["Ann Lee"] }), null)?.kind, "in");
  const composed = { name: "Zoé", reply: "confirmed" as const };
  assert.equal(myState(composed, summary({ confirmed: ["Zoé"] }), null)?.kind, "in");
});

test("a player on the waiting list sees how many are waiting; their name on the confirmed list is only a maybe", () => {
  const waiting = { name: "Ann Lee", reply: "waitlisted" as const };
  assert.deepEqual(myState(waiting, summary({ confirmed: ["Bo Diaz"], waitlisted: 3 }), null), { kind: "waiting", phase: "open", waiting: 3 });
  // The host may have moved them up, or another Ann Lee signed up: the page can't tell which.
  assert.deepEqual(myState(waiting, summary({ confirmed: ["Bo Diaz", "Ann Lee"], waitlisted: 2 }), null), { kind: "maybe", phase: "open" });
});

test("two players with the same name never see each other's 'You're in'", () => {
  // Ann was put on the waiting list; another Ann Lee holds a confirmed spot.
  const waitingAnn = { name: "Ann Lee", reply: "waitlisted" as const };
  assert.deepEqual(myState(waitingAnn, summary({ confirmed: ["Ann Lee"], waitlisted: 1 }), null), { kind: "maybe", phase: "open" });
  assert.deepEqual(myState(waitingAnn, summary({ open: false, started: true, confirmed: ["ann  lee"], waitlisted: 1 }), "running"), { kind: "maybe", phase: "started" });
  // Both were confirmed: the name is on the list twice, so neither is told for sure.
  assert.deepEqual(myState(ann, summary({ confirmed: ["Ann Lee", "Bo Diaz", "ANN LEE"] }), null), { kind: "maybe", phase: "open" });
  // Ann was confirmed, the host took her off (this device saw it), then another Ann Lee signed up.
  const removedAnn = { ...ann, last: { state: { kind: "off" as const, phase: "open" as const } } };
  assert.deepEqual(myState(removedAnn, summary({ confirmed: ["Ann Lee"] }), null), { kind: "maybe", phase: "open" });
  // ...and it stays a maybe at the next check, rather than flipping back to "in".
  const stillUnsure = { ...ann, last: { state: { kind: "maybe" as const, phase: "open" as const } } };
  assert.deepEqual(myState(stillUnsure, summary({ confirmed: ["Ann Lee"] }), null), { kind: "maybe", phase: "open" });
});

test("'in' needs this device's own confirmed answer, one match and nothing seen since that says otherwise", () => {
  const sawIn = { ...ann, last: { state: { kind: "in" as const, phase: "open" as const } } };
  assert.deepEqual(myState(sawIn, summary({ confirmed: ["Ann Lee", "Bo Diaz"] }), null), { kind: "in", phase: "open" });
  const sawClosed = { ...ann, last: { state: { kind: "in" as const, phase: "closed" as const } } };
  assert.deepEqual(myState(sawClosed, summary({ open: false, confirmed: ["Ann Lee"] }), null), { kind: "in", phase: "closed" });
});

test("a player taken off both lists is told they are not on the list, never that they are in", () => {
  // Signed up as confirmed; the host removed them.
  assert.deepEqual(myState(ann, summary({ confirmed: ["Bo Diaz"] }), null), { kind: "off", phase: "open" });
  // Signed up to wait; nobody is waiting now and they are not confirmed.
  assert.deepEqual(myState({ name: "Ann Lee", reply: "waitlisted" }, summary({ confirmed: ["Bo Diaz"], waitlisted: 0 }), null), { kind: "off", phase: "open" });
});

test("'already on the list' stays unsure, even with the name on the confirmed list", () => {
  const listed = { name: "Ann Lee", reply: "listed" as const };
  assert.deepEqual(myState(listed, summary({ waitlisted: 1 }), null), { kind: "listed", phase: "open", waiting: 1 });
  assert.equal(myState(listed, summary({ confirmed: ["Ann Lee"] }), null)?.kind, "maybe");
});

test("a finished event says so, whatever the lists say", () => {
  assert.deepEqual(myState(ann, summary({ started: true, confirmed: ["Ann Lee"] }), "done"), { kind: "finished" });
  assert.deepEqual(myState(ann, null, "done"), { kind: "finished" });
});

test("a deleted event says it is gone", () => {
  assert.deepEqual(myState(ann, null, "missing"), { kind: "gone" });
});

test("an event that no longer takes sign-ups leaves the player off the list", () => {
  assert.deepEqual(myState(ann, null, "setup"), { kind: "off", phase: "closed" });
  assert.deepEqual(myState(ann, null, "running"), { kind: "off", phase: "started" });
});

test("when nothing could be read, there is no new state, so the last one known stays", () => {
  assert.equal(myState(ann, null, null), null);
});

test("the public copy is read only when it can change the answer", () => {
  assert.equal(needsStatus(null), true);
  assert.equal(needsStatus(summary({ started: true })), true);
  assert.equal(needsStatus(summary()), false);
  assert.equal(needsStatus(summary({ open: false })), false);
});

test("right after signing up, the list shows what the sign-up page said", () => {
  assert.deepEqual(stateAtSignup("confirmed", 0), { kind: "in", phase: "open" });
  assert.deepEqual(stateAtSignup("waitlisted", 2), { kind: "waiting", phase: "open", waiting: 3 });
  assert.deepEqual(stateAtSignup("listed", 1), { kind: "listed", phase: "open", waiting: 1 });
});
