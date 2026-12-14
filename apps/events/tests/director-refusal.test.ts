import { test } from "node:test";
import assert from "node:assert/strict";
import { NOT_DIRECTOR, refusal } from "../lib/director-refusal.ts";

test("a missing or wrong key on a director sign-up route reads as the old path's sentence, and stops the tab asking", () => {
  assert.deepEqual(refusal("no-key", "This needs the event's director key."), { error: NOT_DIRECTOR, notDirector: true });
  assert.deepEqual(refusal("wrong-key", "That is not the director key for this event."), { error: NOT_DIRECTOR, notDirector: true });
});

test("too many wrong keys still reads as not the director: on these routes only a wrong key is ever blocked", () => {
  // The server's own words for the block, as the Sign-ups tab would get them after a minute of 6-second polls.
  const blocked = "Too many wrong director keys were tried for this event from this connection. Try again in 5 minutes.";
  assert.deepEqual(refusal("rate-limited", blocked), { error: NOT_DIRECTOR, notDirector: true });
  assert.equal(NOT_DIRECTOR, "This device is not the director of this event.");
});

test("any other refusal keeps the server's own words, and the tab keeps asking", () => {
  assert.deepEqual(refusal("not-found", "There is no such sign-up for this event."), { error: "There is no such sign-up for this event.", notDirector: false });
  assert.deepEqual(refusal("refused", "Team events take sign-ups by team."), { error: "Team events take sign-ups by team.", notDirector: false });
  assert.deepEqual(refusal("invalid", "Spots are a whole number from 1 to 200."), { error: "Spots are a whole number from 1 to 200.", notDirector: false });
});
