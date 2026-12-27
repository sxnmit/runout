// The words an admin reads around a merge of duplicate player records (decision 0052),
// shared by the server's refusals and the web screen.

import test from "node:test";
import assert from "node:assert/strict";
import { DUPLICATE_REASONS, MERGE_AUDIT_ACTION, accountLinkWords, clashWords, moveLines } from "../src/player-merge.ts";

test("each clash reads as a plain sentence that says how to fix it", () => {
  assert.equal(
    clashWords({ kind: "same-event", eventId: "ev1", name: "Friday 9-ball", date: "2026-12-04" }),
    "Both are on the list for Friday 9-ball (2026-12-04). One person can't be in an event twice: ask that event's director to remove the wrong entry first.",
  );
  assert.match(clashWords({ kind: "same-event", eventId: "ev1", name: "", date: "" }), /list for an event\./);
  assert.match(clashWords({ kind: "played-each-other", count: 1 }), /in a rated match, so they're two people/);
  assert.match(clashWords({ kind: "played-each-other", count: 3 }), /in 3 rated matches/);
  assert.match(clashWords({ kind: "two-accounts" }), /Remove the wrong link first/);
  assert.match(clashWords({ kind: "same-season", league: "Tuesday 8-ball", season: "Winter" }), /Tuesday 8-ball, Winter/);
});

test("what moves lists only counts above zero, in the singular for one", () => {
  assert.deepEqual(moveLines({ signups: 1, matches: 0, ratedMatches: 4, leagueTeams: 1, appeals: 2 }), [
    "1 event sign-up",
    "4 rated matches (rating history)",
    "1 league team spot",
    "2 rating appeals",
  ]);
  assert.deepEqual(moveLines({ signups: 0, matches: 0, ratedMatches: 0, leagueTeams: 0, appeals: 0 }), []);
});

test("the account link's words warn what a moved link shows; reasons and the audit action are fixed", () => {
  assert.match(accountLinkWords("moves", "Bob Ray"), /^The link to Bob Ray moves to the kept record\. .*Download my data/);
  assert.match(accountLinkWords("moves", null), /an account/);
  assert.equal(accountLinkWords("same-account", null), "Both are linked to the same account: it keeps one link.");
  assert.deepEqual(Object.keys(DUPLICATE_REASONS), ["same-account", "same-email", "same-name"]);
  assert.match(DUPLICATE_REASONS["same-email"], /not shown/);
  assert.equal(MERGE_AUDIT_ACTION, "player.merged");
});
