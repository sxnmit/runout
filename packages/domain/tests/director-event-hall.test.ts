// The shared words and steps of a director's event at a hall (decision 0050).

import test from "node:test";
import assert from "node:assert/strict";
import {
  NO_ACCOUNT_HALL,
  REQUEST_DAYS,
  hallDay,
  hallsRun,
  pickLabel,
  NOT_DIRECTOR,
  answeredWords,
  askHall,
  askedWords,
  choiceNote,
  hallSummary,
  pickable,
  requestLine,
  unlinkHall,
  withdrawHall,
  type HallCalls,
  type HallChoice,
  type HallView,
} from "../src/director/event-hall.ts";

const day = (ms: number) => `day ${ms}`;
const SHY = { venueId: "v-shy", venueName: "Shy Lounge" };

test("the card says where the event is, what waits and what a hall said", () => {
  assert.deepEqual(hallSummary({ venue: null, request: null }, day).kind, "none");
  const at = hallSummary({ venue: SHY, request: null }, day);
  assert.equal(at.kind, "at");
  assert.equal(at.title, "At Shy Lounge");
  assert.match(at.detail, /member price/);
  const waiting = hallSummary({ venue: null, request: { ...SHY, status: "waiting", askedAt: 5, answeredAt: null } }, day);
  assert.deepEqual([waiting.kind, waiting.title], ["waiting", "Waiting for Shy Lounge"]);
  assert.match(waiting.detail, /Asked day 5\./);
  assert.ok(!waiting.detail.includes("stays at"));
  // Waiting on a move: it stays where it is until then.
  const moving = hallSummary({ venue: { venueId: "v-c", venueName: "Corner Pocket" }, request: { ...SHY, status: "waiting", askedAt: 5, answeredAt: null } }, day);
  assert.equal(moving.kind, "waiting");
  assert.match(moving.detail, /Until then it stays at Corner Pocket\./);
  const no = hallSummary({ venue: null, request: { ...SHY, status: "refused", askedAt: 5, answeredAt: 9 } }, day);
  assert.deepEqual([no.kind, no.title], ["refused", "Shy Lounge said no"]);
  assert.match(no.detail, /^On day 9\. Ask another hall/);
  // At a hall after another said no: the hall it's at wins.
  assert.equal(hallSummary({ venue: { venueId: "v-c", venueName: "Corner Pocket" }, request: { ...SHY, status: "refused", askedAt: 5, answeredAt: 9 } }, day).kind, "at");
});

test("only halls with a venue account can be picked, and they come first in the finder's order", () => {
  const a: HallChoice = { id: "p1", name: "No Account Billiards", city: "Toronto", addressLine: "", venueAccountId: null };
  const b: HallChoice = { id: "p2", name: "Shy Lounge", city: "Toronto", addressLine: "", venueAccountId: "v-shy" };
  const c: HallChoice = { id: "p3", name: "Corner Pocket", city: "Toronto", addressLine: "", venueAccountId: "v-c" };
  assert.deepEqual(pickable([a, b, c]).map((x) => x.id), ["p2", "p3", "p1"]);
  assert.equal(choiceNote(a), NO_ACCOUNT_HALL);
  assert.equal(choiceNote(b), null);
});

test("words after asking, answering, and on the hall's list", () => {
  assert.match(askedWords("linked", "Shy Lounge"), /straight there/);
  assert.match(askedWords("waiting", "Shy Lounge"), /Nobody is emailed or texted/);
  assert.match(askedWords("already", "Shy Lounge"), /already at Shy Lounge/);
  assert.deepEqual(requestLine({ eventId: "e1", name: "  ", date: "", askedAt: 3 }, day), { title: "An event", detail: "Asked day 3." });
  assert.deepEqual(requestLine({ eventId: "e1", name: "Friday 9-ball", date: "2027-02-06", askedAt: 3 }, day), { title: "Friday 9-ball", detail: "2027-02-06. Asked day 3." });
  assert.match(answeredWords(true, "Friday 9-ball", "Shy Lounge"), /^Friday 9-ball is at Shy Lounge now/);
  assert.match(answeredWords(false, "", "Shy Lounge"), /^Turned down\. The event's director sees that Shy Lounge said no\./);
});

/** Calls that log what was sent; state reads `view`. */
function fake(view: HallView, answers: Partial<Record<"ask" | "withdraw" | "unlink", { ok: false; message: string; status: number }>> = {}) {
  const sent: string[] = [];
  const calls: HallCalls = {
    async state() {
      sent.push("state");
      return { ok: true, data: view };
    },
    async ask(venueId) {
      sent.push(`ask ${venueId}`);
      return answers.ask ?? { ok: true, data: { status: "waiting", venueName: "Shy Lounge" } };
    },
    async withdraw() {
      sent.push("withdraw");
      return answers.withdraw ?? { ok: true, data: { status: "withdrawn" } };
    },
    async unlink() {
      sent.push("unlink");
      return answers.unlink ?? { ok: true, data: {} };
    },
  };
  return { calls, sent };
}

test("asking sends the hall's venue account, never its page id, then reads the card again", async () => {
  const view: HallView = { venue: null, request: { ...SHY, status: "waiting", askedAt: 1, answeredAt: null } };
  const { calls, sent } = fake(view);
  const r = await askHall(calls, { id: "page-shy", name: "Shy Lounge", city: "Toronto", addressLine: "", venueAccountId: "v-shy" });
  assert.deepEqual(sent, ["ask v-shy", "state"]);
  assert.equal(r.failed, false);
  assert.deepEqual(r.view, view);
  assert.match(r.said, /^Asked Shy Lounge/);
});

test("a hall with no venue account is never asked", async () => {
  const { calls, sent } = fake({ venue: null, request: null });
  const r = await askHall(calls, { id: "p1", name: "No Account Billiards", city: "", addressLine: "", venueAccountId: null });
  assert.deepEqual(sent, []);
  assert.equal(r.failed, true);
});

test("a refused step says why and still reads the card again; a wrong key reads as not the director", async () => {
  const { calls, sent } = fake({ venue: null, request: null }, { ask: { ok: false, message: "That hall turned this event down in the last day.", status: 409 } });
  const r = await askHall(calls, { id: "p", name: "Shy Lounge", city: "", addressLine: "", venueAccountId: "v-shy" });
  assert.deepEqual([r.failed, r.said], [true, "That hall turned this event down in the last day."]);
  assert.deepEqual(sent, ["ask v-shy", "state"]);
  const key = fake({ venue: SHY, request: null }, { unlink: { ok: false, message: "That is not this event's director key.", status: 403 } });
  assert.equal((await unlinkHall(key.calls, "Shy Lounge")).said, NOT_DIRECTOR);
  const w = fake({ venue: null, request: null });
  assert.match((await withdrawHall(w.calls, "Shy Lounge")).said, /Took the request to Shy Lounge back/);
  assert.deepEqual(w.sent, ["withdraw", "state"]);
});

test("an unanswered request expires after REQUEST_DAYS: the card says the hall didn't answer and offers the picker", () => {
  assert.equal(REQUEST_DAYS, 14);
  const s = hallSummary({ venue: null, request: { venueId: "v", venueName: "Shy Lounge", status: "expired", askedAt: Date.UTC(2027, 1, 1, 17), answeredAt: null } }, hallDay);
  assert.deepEqual(s, { kind: "none", title: "Shy Lounge didn't answer", detail: "Asked Feb 1. Requests wait 14 days. Ask them again, or ask another hall." });
  // At a hall, the hall it's at comes first.
  assert.equal(hallSummary({ venue: { venueId: "c", venueName: "Corner Pocket" }, request: { venueId: "v", venueName: "Shy Lounge", status: "expired", askedAt: 1, answeredAt: null } }, hallDay).kind, "at");
});

test("hallDay writes the day on Toronto's clock", () => {
  assert.equal(hallDay(Date.UTC(2027, 1, 2, 3, 30)).replace(".", ""), "Feb 1");
  assert.equal(hallDay(Date.UTC(2027, 1, 2, 5, 30)).replace(".", ""), "Feb 2");
  // Summer time: 03:30 UTC on Jul 2 is 23:30 on Jul 1.
  assert.equal(hallDay(Date.UTC(2027, 6, 2, 3, 30)).replace(".", ""), "Jul 1");
});

test("the picker says Put it here only for a hall the director owns or manages", () => {
  const runs = hallsRun([
    { venueId: "own", role: "owner" },
    { venueId: "man", role: "manager" },
    { venueId: "stf", role: "staff" },
  ]);
  assert.deepEqual([...runs].sort(), ["man", "own"]);
  const choice = (venueAccountId: string | null) => ({ id: "p", name: "Shy Lounge", city: "Toronto", addressLine: "", venueAccountId });
  assert.equal(pickLabel(choice("own"), runs), "Put it here");
  assert.equal(pickLabel(choice("man"), runs), "Put it here");
  assert.equal(pickLabel(choice("stf"), runs), "Ask Shy Lounge");
  assert.equal(pickLabel(choice(null), runs), "Ask Shy Lounge");
});
