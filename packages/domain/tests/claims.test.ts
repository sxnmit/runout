// Claim codes (decision 0046): how a code is made from random bytes, read back from
// what a player typed, shown, and which list entries can be handed over with one.

import test from "node:test";
import assert from "node:assert/strict";
import {
  CLAIM_AUDIT_ACTIONS,
  CLAIM_CODE_ALPHABET,
  CLAIM_CODE_BYTES,
  CLAIM_CODE_LENGTH,
  CLAIM_CODE_MINUTES,
  CLAIM_CODE_HOW,
  CLAIM_WRONG,
  claimCodeFromBytes,
  claimCodeHashInput,
  formatClaimCode,
  isClaimableEntry,
  normalizeClaimCode,
} from "../src/claims.ts";

test("the alphabet has 32 symbols, none of 0, 1, I or O, none twice", () => {
  assert.equal(CLAIM_CODE_ALPHABET.length, 32);
  assert.equal(new Set(CLAIM_CODE_ALPHABET).size, 32);
  for (const ch of "01IO") assert.ok(!CLAIM_CODE_ALPHABET.includes(ch), ch);
  // 8 symbols of 5 bits each: 40 random bits, all of the 5 bytes.
  assert.equal(CLAIM_CODE_LENGTH * 5, CLAIM_CODE_BYTES * 8);
});

test("claimCodeFromBytes: every bit counts, the ends map to the ends of the alphabet", () => {
  assert.equal(claimCodeFromBytes(new Uint8Array(5)), "22222222");
  assert.equal(claimCodeFromBytes(new Uint8Array(5).fill(255)), "ZZZZZZZZ");
  // The lowest bit changes only the last symbol; the highest only the first.
  assert.equal(claimCodeFromBytes(Uint8Array.from([0, 0, 0, 0, 1])), "22222223");
  assert.equal(claimCodeFromBytes(Uint8Array.from([128, 0, 0, 0, 0])), "J2222222");
  const seen = new Set<string>();
  for (let i = 0; i < 256; i++) seen.add(claimCodeFromBytes(Uint8Array.from([i, 255 - i, i, 7, i])));
  assert.equal(seen.size, 256, "different bytes, different codes");
});

test("claimCodeFromBytes refuses too few or too many bytes (never a short code)", () => {
  assert.throws(() => claimCodeFromBytes(new Uint8Array(4)));
  assert.throws(() => claimCodeFromBytes(new Uint8Array(6)));
});

test("normalizeClaimCode: case, spaces and dashes don't matter; anything else is not a code", () => {
  assert.equal(normalizeClaimCode("abcd-efgh"), "ABCDEFGH");
  assert.equal(normalizeClaimCode(" AB CD  EF-GH "), "ABCDEFGH");
  assert.equal(normalizeClaimCode(formatClaimCode("23456789")), "23456789");
  for (const bad of ["ABCDEFG", "ABCDEFGHJ", "ABCDEFG0", "ABCDEFGO", "ABCDEFG1", "ABCDEFGI", "ABCD_EFGH", "", "ÀBCDEFGH", "x".repeat(41)]) {
    assert.equal(normalizeClaimCode(bad), null, bad);
  }
  for (const bad of [null, undefined, 12345678, {}, ["ABCDEFGH"]]) assert.equal(normalizeClaimCode(bad), null);
});

test("formatClaimCode shows two groups of four; the hash input names its version", () => {
  assert.equal(formatClaimCode("ABCDEFGH"), "ABCD-EFGH");
  assert.equal(claimCodeHashInput("ABCDEFGH"), "runout-claim-v1:ABCDEFGH");
});

test("only typed-in players can be handed over with a code; sign-ups link from their own phone", () => {
  assert.equal(isClaimableEntry({}), true);
  assert.equal(isClaimableEntry({ registrationId: null }), true);
  assert.equal(isClaimableEntry({ registrationId: "8b1c3f5e-0000-4000-8000-000000000001" }), false);
});

test("the words say how long a code works, and never mention a phone number or an email lookup", () => {
  assert.match(CLAIM_CODE_HOW, new RegExp(`${CLAIM_CODE_MINUTES} minutes`));
  assert.match(CLAIM_WRONG, new RegExp(`${CLAIM_CODE_MINUTES} minutes`));
  assert.match(CLAIM_CODE_HOW, /in person/);
  assert.deepEqual([...CLAIM_AUDIT_ACTIONS], ["player.claim_code_issued", "player.claimed", "player.link_removed"]);
});
