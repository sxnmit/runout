import assert from "node:assert/strict";
import test from "node:test";
import {
  buildRows,
  canCancel,
  canClear,
  cancelLabel,
  checkedWords,
  dateWords,
  eventFacts,
  needsCheck,
  rowStatus,
  sections,
  sectionOf,
  wordsFor,
  type EventFacts,
  type Reads,
  type RowStatus,
  type Seen,
} from "../lib/my-signups.ts";

const facts = (over: Partial<EventFacts> = {}): EventFacts => ({ name: "Friday 9-Ball", date: "2026-12-27", status: "setup", calledOff: false, ...over });
const found = (status: "confirmed" | "waitlisted" | "withdrawn", withdrawnBy: "player" | "director" | null = null): Reads["mine"] => ({
  kind: "found",
  signup: { name: "Ann Lee", status, withdrawnBy },
});
const event = (over: Partial<EventFacts> = {}): Reads["event"] => ({ kind: "found", facts: facts(over) });

test("eventFacts reads name, date, status and called off from the public copy", () => {
  assert.deepEqual(eventFacts({ name: " Friday ", date: "2026-12-27", status: "setup" }), { name: "Friday", date: "2026-12-27", status: "setup", calledOff: false });
  assert.equal(eventFacts({ name: "x", status: "done" })?.status, "done");
  // Team events carry no status: read as under way, as the server's cancel does.
  assert.equal(eventFacts({ kind: "team", name: "Teams", date: "" })?.status, "running");
  assert.equal(eventFacts({ name: "", date: "" })?.name, "Untitled event");
  assert.equal(eventFacts({ name: "x", date: "" })?.date, null);
  assert.equal(eventFacts({ name: "x", cancelled: { at: 1, reason: "rain" } })?.calledOff, true);
  assert.equal(eventFacts(null), null);
  assert.equal(eventFacts([1]), null);
  assert.equal(eventFacts({ name: "y".repeat(500) })?.name.length, 200);
});

test("rowStatus: each status the list shows (acceptance 1)", () => {
  const cases: [Reads, RowStatus | null][] = [
    [{ mine: found("confirmed"), event: event() }, "confirmed"],
    [{ mine: found("waitlisted"), event: event() }, "waiting"],
    [{ mine: found("confirmed"), event: event({ status: "running" }) }, "playing"],
    // L4: the event started before a spot opened.
    [{ mine: found("waitlisted"), event: event({ status: "running" }) }, "no-spot"],
    [{ mine: found("withdrawn", "player"), event: event() }, "cancelled"],
    [{ mine: found("withdrawn", "director"), event: event() }, "removed"],
    [{ mine: found("confirmed"), event: event({ status: "done" }) }, "finished"],
    [{ mine: found("withdrawn", "player"), event: event({ status: "done" }) }, "cancelled"],
    [{ mine: found("confirmed"), event: event({ calledOff: true }) }, "called-off"],
    // Acceptance 4: the host deleted the event.
    [{ mine: { kind: "no-match" }, event: { kind: "deleted" } }, "gone"],
    [{ mine: { kind: "error" }, event: { kind: "deleted" } }, "gone"],
    [{ mine: { kind: "no-match" }, event: { kind: "missing" } }, "gone"],
    [{ mine: { kind: "no-match" }, event: event() }, "not-found"],
    [{ mine: { kind: "error" }, event: event({ status: "done" }) }, "finished"],
    // Offline: nothing to say, keep the last known status.
    [{ mine: { kind: "error" }, event: { kind: "error" } }, null],
    [{ mine: { kind: "error" }, event: event() }, null],
    [{ mine: { kind: "no-match" }, event: { kind: "error" } }, null],
  ];
  for (const [reads, want] of cases) assert.equal(rowStatus(reads), want, JSON.stringify(reads));
});

test("rowStatus: L2 moved up from the waiting list shows You're in", () => {
  assert.equal(rowStatus({ mine: found("confirmed"), event: event() }, "waiting"), "confirmed");
  assert.equal(wordsFor("confirmed").label, "You're in");
});

test("rowStatus: without the public copy, a start already seen is kept", () => {
  assert.equal(rowStatus({ mine: found("confirmed"), event: { kind: "error" } }, "playing"), "playing");
  assert.equal(rowStatus({ mine: found("waitlisted"), event: { kind: "error" } }, "no-spot"), "no-spot");
  assert.equal(rowStatus({ mine: found("waitlisted"), event: { kind: "error" } }, "waiting"), "waiting");
});

test("sections, cancel and clear follow the status", () => {
  for (const s of ["confirmed", "waiting", "playing"] as const) assert.equal(sectionOf(s), "upcoming");
  for (const s of ["no-spot", "cancelled", "removed", "called-off", "finished", "gone", "not-found"] as const) {
    assert.equal(sectionOf(s), "past");
    assert.equal(canClear(s), true);
    assert.equal(canCancel(s), false);
  }
  assert.equal(sectionOf(null), "upcoming");
  assert.equal(canCancel("confirmed"), true);
  assert.equal(canCancel("waiting"), true);
  assert.equal(canCancel("playing"), false);
  assert.equal(canClear(null), false);
  assert.equal(cancelLabel("waiting"), "Leave the waiting list");
  assert.equal(cancelLabel("confirmed"), "Cancel sign-up");
  assert.equal(wordsFor("gone").detail, "This event was removed.");
  assert.equal(wordsFor(null).label, "Checking");
});

const seen = (eventId: string, status: RowStatus, over: Partial<Seen> = {}): Seen => ({
  eventId,
  eventName: eventId,
  date: null,
  playerName: "Ann",
  status,
  checkedAt: null,
  ...over,
});
const code = (eventId: string, at: string) => ({ eventId, code: "a".repeat(32), name: "Ann", at });

test("buildRows: one row per saved code, plus sign-ups cancelled here", () => {
  const rows = buildRows(
    [code("e1", "2026-12-20T00:00:00Z"), code("e2", "2026-12-21T00:00:00Z")],
    [seen("e1", "confirmed"), seen("e3", "cancelled"), seen("e4", "removed"), seen("e5", "confirmed")],
  );
  assert.deepEqual(
    rows.map((r) => [r.eventId, r.code !== null, r.seen?.status ?? null]),
    [
      ["e1", true, "confirmed"],
      ["e2", true, null],
      ["e3", false, "cancelled"],
      ["e4", false, "removed"],
    ],
  );
  assert.equal(needsCheck(rows[0]), true);
  assert.equal(needsCheck(rows[2]), false);
  assert.equal(needsCheck({ ...rows[0], seen: seen("e1", "finished") }), false);
  assert.equal(needsCheck({ ...rows[0], seen: seen("e1", "gone") }), false);
});

test("sections: upcoming soonest first, past latest first", () => {
  const rows = buildRows(
    [code("a", "2026-12-01T00:00:00Z"), code("b", "2026-12-02T00:00:00Z"), code("c", "2026-12-03T00:00:00Z"), code("d", "2026-12-04T00:00:00Z")],
    [seen("a", "confirmed", { date: "2027-01-10" }), seen("b", "waiting", { date: "2026-12-30" }), seen("c", "finished", { date: "2026-11-01" }), seen("d", "finished", { date: "2026-12-01" })],
  );
  const { upcoming, past } = sections(rows);
  assert.deepEqual(upcoming.map((r) => r.eventId), ["b", "a"]);
  assert.deepEqual(past.map((r) => r.eventId), ["d", "c"]);
});

test("dateWords and checkedWords", () => {
  const now = new Date("2026-12-22T20:00:00");
  assert.equal(dateWords("2026-12-27", now), "Sun, Dec 27");
  assert.equal(dateWords("2027-01-02", now), "Sat, Jan 2, 2027");
  assert.equal(dateWords("next Friday", now), "next Friday");
  assert.equal(dateWords(null, now), null);
  assert.match(checkedWords(new Date("2026-12-22T09:42:00").toISOString(), now) ?? "", /^Checked 9:42\sAM$/);
  assert.equal(checkedWords(new Date("2026-12-21T09:42:00").toISOString(), now), "Checked Dec 21");
  assert.equal(checkedWords(null, now), null);
  assert.equal(checkedWords("not a date", now), null);
});
