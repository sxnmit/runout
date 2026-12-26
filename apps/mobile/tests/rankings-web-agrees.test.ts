// The phone's rankings screens and the web's (My rankings, a hidden owner's page, the player's
// own appeals) say the same things and open the same record. The web keeps its own copy
// (apps/events/lib/my-rankings.ts) because the two apps can't import each other's screens;
// this test keeps them in step.

import assert from "node:assert/strict";
import test from "node:test";
import type { MyAppealReply } from "@runout/api/rankings";
import * as web from "../../events/lib/my-rankings.ts";
import { appealOutcome, MY_APPEALS_WORDS, STATUS_LABEL } from "../components/rankings/appeals.ts";
import { myPlayerId, NOT_LISTED, NOTHING_RATED_YET, ONLY_YOU } from "../components/rankings/model.ts";

test("the same words on both", () => {
  assert.equal(web.ONLY_YOU, ONLY_YOU);
  assert.equal(web.NOT_LISTED, NOT_LISTED);
  assert.equal(web.NOTHING_RATED_YET, NOTHING_RATED_YET);
  assert.deepEqual(web.STATUS_LABEL, STATUS_LABEL);
  for (const k of ["title", "open", "rejected", "upheldVoid", "upheldSame"] as const) assert.equal(web.MY_APPEALS_WORDS[k], MY_APPEALS_WORDS[k], k);
  assert.equal(web.MY_APPEALS_WORDS.upheldWinner("Ann"), MY_APPEALS_WORDS.upheldWinner("Ann"));
});

test("both open the same record, and word each appeal the same way", () => {
  const links = [
    { playerId: "b", linkedAt: "2026-12-20T00:00:00Z" },
    { playerId: "a", linkedAt: "2026-11-01T00:00:00Z" },
  ];
  assert.equal(web.myPlayerId(links), myPlayerId(links));
  assert.equal(web.myPlayerId([]), myPlayerId([]));
  const base: MyAppealReply = {
    id: "ap",
    matchId: "m",
    status: "open",
    reason: "r",
    openedAt: 1,
    player: { id: "p", name: "Ann" },
    match: { id: "m", playedAt: 1, venueId: "v", gameType: "9-ball", a: { id: "p", name: "Ann" }, b: { id: null, name: "" }, winnerSide: "b", voided: false, corrected: false },
  };
  const cases: MyAppealReply[] = [
    base,
    { ...base, status: "rejected", note: "n" },
    { ...base, status: "upheld", note: "n", match: { ...base.match!, voided: true } },
    { ...base, status: "upheld", note: "n", match: { ...base.match!, corrected: true } },
    { ...base, status: "upheld", note: "n" },
  ];
  for (const a of cases) {
    const p = appealOutcome(a);
    assert.deepEqual(web.appealOutcome(a), { label: p.label, body: p.body, note: p.note }, JSON.stringify(a));
  }
});
