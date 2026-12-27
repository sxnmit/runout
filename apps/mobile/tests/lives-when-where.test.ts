// When and where on the phone (audit Dec 27, item 1): the event screen's facts line, Home's Next
// up, the create form's Start time field and the Payouts tab's Start time setting. The hall's own
// read is @runout/api/event-where (tested in packages/api); here, what the phone does with it.
import assert from "node:assert/strict";
import test from "node:test";
import type { SignupSummary } from "@runout/api/contract";
import { hallOfReply } from "@runout/api/event-where";
import { createTournament, toPublic, updateSettings } from "@runout/domain/engine";
import { formatStartTime, START_TIME_SHAPE } from "@runout/domain/start-time";
import { secureRandom } from "@runout/domain/random";
import { info } from "../components/live/model.ts";
import { nextUp } from "../components/home/model.ts";
import { createDefaults, readCreateForm } from "../components/director/create/create-event.ts";
import { startTimeChange, startTimeShown } from "../components/director/payouts/payouts-view.ts";
import type { ApiCall } from "../lib/api.ts";
import type { SignupCode } from "../lib/signup-codes.ts";

const summary = (over: Partial<SignupSummary> = {}): SignupSummary => ({
  open: true,
  cap: 16,
  name: "Thursday 9-Ball",
  date: "2026-12-31",
  entryFee: 30,
  started: false,
  confirmed: [],
  waitlisted: 0,
  ...over,
});

test("the event screen shows the start time from the public copy first, then the sign-up summary, and none when unset", () => {
  const t = toPublic(createTournament({ name: "Thursday 9-Ball", date: "2026-12-31", startTime: "19:30" }, secureRandom));
  assert.equal(info(t, null).startTime, formatStartTime("19:30"));
  assert.equal(info(null, summary({ startTime: "20:00" })).startTime, formatStartTime("20:00"));
  assert.equal(info(t, summary({ startTime: "20:00" })).startTime, formatStartTime("19:30"), "the public copy is the newer read");
  assert.equal(info(null, summary()).startTime, "");
  assert.equal(info(null, summary({ startTime: "7:30 PM" })).startTime, "", "a time in another shape is never shown");
});

test("Next up carries a start time only when the director set one", () => {
  const code = (eventId: string): SignupCode => ({ eventId, code: "c".repeat(32), name: "Ann", status: "confirmed", at: "2026-12-20T00:00:00Z" }) as SignupCode;
  const ok = (s: SignupSummary): ApiCall<SignupSummary | null> => ({ ok: true, data: s, status: 200 });
  const items = nextUp(
    [code("aaaaaa"), code("bbbbbb")],
    new Map([
      ["aaaaaa", ok(summary({ startTime: "19:30" }))],
      ["bbbbbb", ok(summary({ date: "2027-01-02" }))],
    ]),
    "2026-12-27",
  );
  assert.equal(items[0].startTime, "19:30");
  assert.equal("startTime" in items[1], false);
});

test("the create form reads a typed start time and refuses one it can't read, naming the field", () => {
  const fields = { ...createDefaults(new Date(2026, 11, 27)), startTime: "7:30 pm" };
  const read = readCreateForm(fields);
  assert.equal(read.ok && read.init.startTime, "19:30");
  const none = readCreateForm(createDefaults(new Date(2026, 11, 27)));
  assert.equal(none.ok && none.init.startTime, "", "no time by default");
  const bad = readCreateForm({ ...fields, startTime: "7" });
  assert.equal(bad.ok, false);
  if (!bad.ok) {
    assert.equal(bad.errors.startTime, START_TIME_SHAPE);
    assert.equal(bad.first, "startTime", "the first problem takes the focus");
  }
});

test("the Payouts tab's Start time sets, changes and clears the time through updateSettings, once", () => {
  const t = createTournament({ name: "Thursday 9-Ball" }, secureRandom);
  assert.equal(startTimeShown(t), "");
  const set = startTimeChange(t, "7:30 PM");
  assert.equal(set.kind, "save");
  const timed = set.kind === "save" ? set.step(t) : t;
  assert.equal(timed.startTime, "19:30");
  assert.equal(startTimeShown(timed), formatStartTime("19:30"));
  // The same time again is no change, so no second save or Undo step.
  assert.deepEqual(startTimeChange(timed, "19:30"), { kind: "none" });
  assert.deepEqual(startTimeChange(timed, formatStartTime("19:30", "en-US")), { kind: "none" });
  // Emptied, the time comes off.
  const clear = startTimeChange(timed, "");
  assert.equal(clear.kind === "save" && "startTime" in clear.step(timed), false);
  assert.deepEqual(startTimeChange(timed, "late"), { kind: "error", error: START_TIME_SHAPE });
  // Never locked: a finished event's time can still change, and its money stays as it was.
  const done = { ...updateSettings(timed, {}), status: "done" as const };
  const later = startTimeChange(done, "20:00");
  assert.equal(later.kind === "save" && later.step(done).startTime, "20:00");
});

test("the phone reads the hall the same way the web does, and only a well-formed one", () => {
  const hall = { id: "0c000000-0000-4000-8000-00000000a347", name: "Shy Lounge", addressLine: "1 King St W", city: "Toronto", region: "ON" };
  // The phone's api hands back the reply's data, which the hook wraps again.
  assert.deepEqual(hallOfReply({ data: { hall } }), { status: "hall", hall });
  assert.deepEqual(hallOfReply({ data: { hall: null } }), { status: "hall", hall: null });
  assert.deepEqual(hallOfReply({ data: null }), { status: "none" });
  assert.deepEqual(hallOfReply({ data: { hall: { ...hall, id: "x" } } }), { status: "none" });
});
