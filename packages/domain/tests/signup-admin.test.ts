// The director's side of sign-ups (logic migration slice 4): which waiting
// players come off the list, the cap, team events, and what each status
// change leads to. The route tests (packages/api/tests/signup-admin.test.ts)
// run the same cases through the database.

import test from "node:test";
import assert from "node:assert/strict";
import {
  CAP_MESSAGE,
  isCap,
  isRegistrationStatus,
  MAX_CAP,
  REGISTRATION_STATUSES,
  settingsRefusal,
  TEAM_SIGNUP_REFUSAL,
  toPromote,
  type InLine,
} from "../src/signup.ts";

/** A waiting list: each id joined the line at the given microsecond. */
const line = (...entries: [string, number][]): InLine[] => entries.map(([id, at]) => ({ id, at }));

test("promotion takes the oldest first, however the waiting list is given", () => {
  const waiting = line(["c", 3_000], ["a", 1_000], ["b", 2_000]);
  assert.deepEqual(toPromote(3, 1, waiting), ["a", "b"]);
  assert.deepEqual(toPromote(3, 2, waiting), ["a"]);
  assert.deepEqual(toPromote(10, 0, waiting), ["a", "b", "c"], "never more than are waiting");
});

test("two who joined in the same microsecond go in id order, as the director's list shows them", () => {
  const waiting = line(["9b1d3c1e-0000-4000-8000-000000000002", 5], ["1f00aa00-0000-4000-8000-000000000001", 5], ["00000000-0000-4000-8000-000000000003", 6]);
  assert.deepEqual(toPromote(2, 0, waiting), ["1f00aa00-0000-4000-8000-000000000001", "9b1d3c1e-0000-4000-8000-000000000002"]);
});

test("the line is by when they joined, to the microsecond, not by the millisecond", () => {
  const waiting = line(["later", 1_700_000_000_000_001], ["earlier", 1_700_000_000_000_000]);
  assert.deepEqual(toPromote(1, 0, waiting), ["earlier"]);
});

test("raising the cap lets that many more off the waiting list; no cap lets everyone off", () => {
  const waiting = line(["d", 4], ["e", 5], ["f", 6]);
  // 3 confirmed at a cap of 3, three waiting.
  assert.deepEqual(toPromote(3, 3, waiting), [], "a full event frees nobody");
  assert.deepEqual(toPromote(5, 3, waiting), ["d", "e"], "two more spots, the two oldest");
  assert.deepEqual(toPromote(null, 3, waiting), ["d", "e", "f"]);
});

test("lowering the cap frees nobody and moves nobody back: those already in keep their spots", () => {
  const waiting = line(["d", 4]);
  assert.deepEqual(toPromote(2, 3, waiting), []);
  assert.deepEqual(toPromote(1, 3, waiting), []);
});

test("an empty waiting list promotes nobody", () => {
  assert.deepEqual(toPromote(5, 0, []), []);
  assert.deepEqual(toPromote(null, 0, []), []);
});

// Each status change, as set_registration_status runs it: the change, then
// promotion with the counts after it. A cap of 2, Ann and Ben confirmed, Cy
// and Di waiting (Cy first).
const WAITING = line(["cy", 3], ["di", 4]);

test("removing a confirmed player brings in the next one waiting, and only one", () => {
  // Ann withdrawn: 1 confirmed, both still waiting.
  assert.deepEqual(toPromote(2, 1, WAITING), ["cy"]);
});

test("confirming a waiting player past the cap is the director's call, and brings in nobody else", () => {
  // Di confirmed by hand: 3 confirmed at a cap of 2, Cy still waiting.
  assert.deepEqual(toPromote(2, 3, line(["cy", 3])), []);
});

test("removing a waiting player brings in nobody: the spots were already full", () => {
  assert.deepEqual(toPromote(2, 2, line(["di", 4])), []);
});

test("moving a confirmed player to the waiting list frees their spot, and the oldest waiting takes it, which may be them", () => {
  // Ann (joined first) waitlisted: 1 confirmed; Ann is now the oldest waiting, as promote_waitlist found her too.
  assert.deepEqual(toPromote(2, 1, line(["ann", 1], ...WAITING.map((w): [string, number] => [w.id, w.at]))), ["ann"]);
  // Ben (joined second) waitlisted while Ann was already waiting would have been after her.
  assert.deepEqual(toPromote(2, 1, line(["ben", 2], ...WAITING.map((w): [string, number] => [w.id, w.at]))), ["ben"]);
});

test("restoring a removed player puts them back in the line where they first joined", () => {
  // A removed player who joined first, restored to the waiting list, is the oldest waiting.
  assert.deepEqual(toPromote(2, 1, line(["di", 4], ["ann", 1])), ["ann"]);
  assert.deepEqual(toPromote(2, 2, line(["di", 4], ["ann", 1])), [], "no free spot: they wait");
});

test("sign-ups are refused for a team event and allowed for a lives tournament, in set_signup's words", () => {
  assert.equal(settingsRefusal("team"), TEAM_SIGNUP_REFUSAL);
  assert.equal(TEAM_SIGNUP_REFUSAL, "Sign-ups are for single-player events.");
  assert.equal(settingsRefusal(undefined), null, "a lives tournament has no kind");
  assert.equal(settingsRefusal(null), null);
  assert.equal(settingsRefusal("lives"), null);
});

test("a cap is 1 to 200, or none", () => {
  assert.equal(MAX_CAP, 200);
  for (const ok of [null, 1, 16, 200]) assert.equal(isCap(ok), true, String(ok));
  for (const bad of [0, -1, 201, 1.5, "8", undefined, Number.NaN]) assert.equal(isCap(bad), false, String(bad));
  assert.equal(CAP_MESSAGE, "Spots must be between 1 and 200, or no limit.");
});

test("a sign-up's status is confirmed, waitlisted or withdrawn, nothing else", () => {
  assert.deepEqual(REGISTRATION_STATUSES, ["confirmed", "waitlisted", "withdrawn"]);
  for (const s of REGISTRATION_STATUSES) assert.equal(isRegistrationStatus(s), true);
  for (const s of ["paid", "Confirmed", "", null, undefined]) assert.equal(isRegistrationStatus(s), false, String(s));
});
