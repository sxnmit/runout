// PR 382 review minors (comment 8052976821), stacked follow-up: the share and copy steps for a
// join link (components/leagues/join-link-share.ts, shared by the captain's Join link card and
// the "team is in" screen) and the team page's Leave card words (captain.ts, leaveWords).
// The screens themselves are pressed in fix-368-captain-tools and fix-368b-qa.
import assert from "node:assert/strict";
import test from "node:test";
import { leaveWords } from "../components/leagues/captain.ts";
import { copyJoinLink, isDismissed, JOIN_LINK_COPIED, JOIN_LINK_COPY_BY_HAND, joinLinkMessage, shareJoinLink } from "../components/leagues/join-link-share.ts";

const LINK = "https://runout-dev.vercel.app/leagues/team/join#Abc_def-1234";

function copier(answer: "copied" | "failed" = "copied") {
  const got: string[] = [];
  return { got, copy: async (t: string) => (got.push(t), answer) };
}

test("share: an opened sheet says nothing and copies nothing", async () => {
  const c = copier();
  const sent: unknown[] = [];
  assert.equal(await shareJoinLink(async () => void sent.push(joinLinkMessage("Break Point", LINK)), LINK, c.copy), null);
  assert.deepEqual(c.got, []);
  assert.deepEqual(sent, [{ message: `Join Break Point on Runout: ${LINK}`, url: LINK, title: "Join Break Point" }]);
});

test("share: closing the browser's share sheet (AbortError) copies nothing and says nothing", async () => {
  const c = copier();
  const closed = new DOMException("Share canceled", "AbortError");
  assert.equal(await shareJoinLink(() => Promise.reject(closed), LINK, c.copy), null);
  assert.equal(await shareJoinLink(() => Promise.reject(Object.assign(new Error("x"), { name: "AbortError" })), LINK, c.copy), null);
  assert.deepEqual(c.got, []);
  assert.equal(isDismissed(closed), true);
  for (const other of [new Error("Share is not supported in this browser"), new DOMException("no", "NotAllowedError"), "AbortError", null, undefined, { name: "abort" }]) {
    assert.equal(isDismissed(other), false, String(other));
  }
});

test("share: with no share sheet (or one the browser refuses) it copies the link once and says so", async () => {
  const c = copier();
  assert.equal(await shareJoinLink(() => Promise.reject(new Error("Share is not supported in this browser")), LINK, c.copy), JOIN_LINK_COPIED);
  assert.equal(await shareJoinLink(() => Promise.reject(new DOMException("no", "NotAllowedError")), LINK, c.copy), JOIN_LINK_COPIED);
  assert.deepEqual(c.got, [LINK, LINK]);
  const f = copier("failed");
  assert.equal(await shareJoinLink(() => Promise.reject(new Error("none")), LINK, f.copy), JOIN_LINK_COPY_BY_HAND);
  assert.equal(await copyJoinLink(LINK, f.copy), JOIN_LINK_COPY_BY_HAND);
  assert.equal(await copyJoinLink(LINK, copier().copy), JOIN_LINK_COPIED);
});

test("leave: the card names the player who joined on this phone, never 'yourself' or 'you'", () => {
  const named = leaveWords("Break Point", "Bo");
  assert.equal(named.about, "Take Bo off this team's roster. Bo joined on this phone.");
  assert.equal(named.ask, "Take Bo off Break Point? Bo joined on this phone. To come back they need a new invite from the captain.");
  assert.deepEqual([named.open, named.confirm, named.busy], ["Take Bo off the team", "Take Bo off Break Point", "Taking Bo off"], "the buttons say what the words say");
  const unnamed = leaveWords("Break Point", null);
  assert.equal(unnamed.about, "Take the player who joined on this phone off this team's roster.");
  assert.equal(unnamed.ask, "Take the player who joined on this phone off Break Point? To come back they need a new invite from the captain.");
  assert.deepEqual([unnamed.open, unnamed.confirm, unnamed.busy], ["Leave the team", "Leave Break Point", "Leaving"]);
  for (const w of [named, unnamed].flatMap((x) => Object.values(x))) {
    assert.doesNotMatch(w, /\byou(rself|r)?\b/i, w);
  }
});

// The team page's Leave card itself is drawn and pressed in fix-368b-qa ("leave card").
