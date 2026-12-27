// Counter check (audit Dec 27, item 6): finding a member by name over the list staff already
// have, and the member pass that says what that list says.
import assert from "node:assert/strict";
import test from "node:test";
import {
  clockText,
  cleanSearch,
  COUNTER_WORDS,
  counterWord,
  MAX_SEARCH,
  memberPass,
  nameFits,
  nameKey,
  PASS_FRESH_MS,
  passCheck,
  passDay,
  searchLine,
  searchMembers,
  showsPass,
  STAFF_STATUS_WORDS,
  staffLine,
  type PassMembership,
} from "../src/member-check.ts";
import { MEMBERSHIP_STATUSES } from "../src/membership.ts";

const NOW = Date.UTC(2026, 11, 27, 20);
const DAY = 86_400_000;
const mem = (over: Partial<PassMembership> = {}): PassMembership => ({
  id: "m-1",
  planId: "p-1",
  venueId: "v-1",
  userId: "u-1",
  status: "active",
  priceCents: 3000,
  startedAt: NOW - 10 * DAY,
  periodEnd: NOW + 20 * DAY,
  cancelAt: null,
  planName: "Monthly",
  venueName: "Shy Lounge",
  ...over,
});

const ROWS = [
  { id: 1, name: "Ann Lee" },
  { id: 2, name: "Zoë Ng" },
  { id: 3, name: "Sean O'Brien" },
  { id: 4, name: null },
  { id: 5, name: "Anna-Marie Diaz" },
  { id: 6, name: "Bo  LEE" },
  { id: 7, name: "Renée Côté" },
];

test("C1: a name search matches the start of any name word, any case, accents ignored, in the list's order", () => {
  const ids = (q: string) => searchMembers(ROWS, q).map((r) => r.id);
  assert.deepEqual(ids("ann"), [1, 5]);
  assert.deepEqual(ids("lee"), [1, 6]);
  assert.deepEqual(ids("ANN L"), [1]);
  assert.deepEqual(ids("zoe"), [2], "accents ignored");
  assert.deepEqual(ids("zoë n"), [2]);
  assert.deepEqual(ids("renee cote"), [7], "an accent inside a word, typed without it");
  assert.deepEqual(ids("Renée"), [7]);
  assert.deepEqual(ids("o'brien"), [3]);
  assert.deepEqual(ids("brien"), [3]);
  assert.deepEqual(ids("marie"), [5], "a hyphenated name's second part");
  assert.deepEqual(ids("nn"), [], "the middle of a word is not a match");
  assert.deepEqual(ids("ann zzz"), [], "every word typed has to match");
  assert.deepEqual(ids("  "), [1, 2, 3, 4, 5, 6, 7], "an empty search shows everyone, the nameless row too");
  assert.deepEqual(ids("a player"), [], "a member with no name is never found by the words on screen");
});

test("C2: the search never adds, changes or reorders a row", () => {
  const rows = ROWS.map((r) => ({ ...r }));
  const before = JSON.stringify(rows);
  const out = searchMembers(rows, "lee");
  assert.equal(JSON.stringify(rows), before);
  for (const r of out) assert.ok(rows.includes(r), "the same row objects, nothing new");
});

test("C3: a pasted wall of text is cut to MAX_SEARCH and odd marks don't break the match", () => {
  assert.equal(cleanSearch("x".repeat(500)).length, MAX_SEARCH);
  assert.equal(nameKey("  Ann   (Lee)! "), "ann lee");
  assert.equal(nameFits("Ann Lee", "ann.*"), true, "regex characters are plain text");
  assert.equal(nameFits("Ann Lee", "("), true, "only punctuation is an empty search");
});

test("C4: the line under the search counts what fits, or says what to do", () => {
  assert.equal(searchLine(6, 6, ""), null);
  assert.equal(searchLine(6, 6, "  "), null);
  assert.equal(searchLine(2, 6, "ann"), '2 of 6 members fit "ann".');
  assert.equal(searchLine(1, 1, "ann"), '1 of 1 member fit "ann".');
  assert.match(searchLine(0, 6, "zed") as string, /^Nobody on this list is called "zed"\. .*member pass/);
});

test("C5: the pass says what the staff row says: the same line, the same word, the same name", () => {
  const m = mem();
  const pass = memberPass(m, "Ann Lee", NOW);
  assert.equal(pass.venue, "Shy Lounge");
  assert.equal(pass.holder, "Ann Lee");
  assert.equal(pass.plan, "Monthly");
  assert.equal(pass.headline, COUNTER_WORDS.member);
  assert.equal(pass.member, true);
  assert.equal(pass.line, staffLine(m.status, m.periodEnd));
  assert.equal(pass.line, `Active, paid through ${passDay(m.periodEnd as number)}`);
  assert.equal(pass.paidThrough, passDay(m.periodEnd as number));
  assert.equal(counterWord(m, NOW).word, pass.headline);
});

test("C6: every status has staff words, and the pass is Member only while member prices apply", () => {
  for (const s of MEMBERSHIP_STATUSES) assert.ok(STAFF_STATUS_WORDS[s].length > 0, s);
  const cases: [Partial<PassMembership>, boolean][] = [
    [{ status: "active" }, true],
    [{ status: "cancelling", cancelAt: NOW + 20 * DAY }, true],
    [{ status: "past_due", periodEnd: NOW + DAY }, true],
    [{ status: "past_due", periodEnd: NOW - DAY }, false],
    [{ status: "active", periodEnd: NOW - 1 }, false],
    [{ status: "pending", periodEnd: null, startedAt: null }, false],
    [{ status: "cancelled", periodEnd: NOW - DAY }, false],
  ];
  for (const [over, member] of cases) {
    const m = mem(over);
    const pass = memberPass(m, "Ann Lee", NOW);
    assert.equal(pass.member, member, JSON.stringify(over));
    assert.equal(pass.headline, member ? COUNTER_WORDS.member : COUNTER_WORDS.not, JSON.stringify(over));
    assert.equal(counterWord(m, NOW).member, member);
    assert.equal(showsPass(m, NOW), member, "the pass button shows only while it counts");
    assert.ok(pass.note.length > 0);
  }
  assert.equal(memberPass(mem({ status: "pending", periodEnd: null }), "Ann", NOW).paidThrough, null);
});

test("C7: the pass shows the account's name as the staff list does, or A player with none", () => {
  assert.equal(memberPass(mem(), null, NOW).holder, "A player");
  assert.equal(memberPass(mem(), "   ", NOW).holder, "A player");
  assert.equal(memberPass(mem(), "  Ann Lee ", NOW).holder, "Ann Lee");
  assert.equal(memberPass(mem({ venueName: "", planName: "" }), "Ann", NOW).venue, "Venue");
});

test("C8: the pass carries no id, user id, price or Stripe detail", () => {
  const text = JSON.stringify(memberPass(mem({ id: "m-secret-1", userId: "u-secret-2", planId: "p-secret-3", venueId: "v-secret-4", priceCents: 4242 }), "Ann Lee", NOW));
  for (const bit of ["secret", "4242", "42.42"]) assert.ok(!text.includes(bit), bit);
});

test("C9: how current the pass is: just now, at a time, then check again; never checked asks staff", () => {
  const clock = (ms: number) => `T${ms - NOW}`;
  assert.deepEqual(passCheck(NOW, NOW + 5_000, clock), { fresh: true, words: `Checked with Runout just now (${clock(NOW)})` });
  assert.deepEqual(passCheck(NOW, NOW + 2 * 60_000, clock), { fresh: true, words: `Checked with Runout at ${clock(NOW)}` });
  const old = passCheck(NOW, NOW + PASS_FRESH_MS, clock);
  assert.equal(old.fresh, false);
  assert.match(old.words, /Check again/);
  assert.equal(passCheck(null, NOW, clock).fresh, false);
  assert.match(passCheck(null, NOW, clock).words, /look you up by name/);
  assert.equal(passCheck(NOW + 10_000, NOW, clock).fresh, true, "a clock a little behind is not stale");
  assert.match(clockText(NOW), /\d{1,2}.\d{2}.\d{2}/, "the live clock shows seconds");
});
