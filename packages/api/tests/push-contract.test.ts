// The push notification contract (PH8) shared by the server and the phone
// app: the bodies the token route takes, and what a tap's data may be.

import test from "node:test";
import assert from "node:assert/strict";
import { ExpoPushToken, isPushData, PUSH_TOKEN_PATH, pushPath, PushTokenBody, PushTokenDeleteBody } from "../src/push-contract.ts";

const CODE = "0123456789abcdef0123456789abcdef";

test("isPushData takes the two kinds we send and nothing else", () => {
  assert.equal(isPushData({ kind: "table", eventId: "abc123", matchId: "r1-m2", table: 3 }), true);
  assert.equal(isPushData({ kind: "promoted", eventId: "abc123" }), true);
  const bad: unknown[] = [
    null,
    undefined,
    "table",
    42,
    [],
    {},
    { kind: "promoted" },
    { kind: "promoted", eventId: "ABC123" },
    { kind: "promoted", eventId: "abc" },
    { kind: "promoted", eventId: "abc123/../x" },
    { kind: "table", eventId: "abc123", table: 3 },
    { kind: "table", eventId: "abc123", matchId: "m1", table: 0 },
    { kind: "table", eventId: "abc123", matchId: "m1", table: 2.5 },
    { kind: "table", eventId: "abc123", matchId: "m1", table: "3" },
    { kind: "table", eventId: "abc123", matchId: "m 1", table: 3 },
    { kind: "table", eventId: "abc123", matchId: "x".repeat(41), table: 3 },
    { kind: "url", eventId: "abc123", url: "https://example.com" },
  ];
  for (const x of bad) assert.equal(isPushData(x), false, JSON.stringify(x));
});

test("pushPath opens the event, on the match for a table call, with ids encoded", () => {
  assert.equal(pushPath({ kind: "promoted", eventId: "abc123" }), "/event/abc123");
  assert.equal(pushPath({ kind: "table", eventId: "abc123", matchId: "r1-m2", table: 3 }), "/event/abc123?match=r1-m2");
  // Only ids that pass isPushData reach it from a tap, but it encodes whatever it gets.
  assert.equal(pushPath({ kind: "table", eventId: "a b?c", matchId: "x&y=z", table: 1 }), "/event/a%20b%3Fc?match=x%26y%3Dz");
});

test("the token route's bodies: a 32 hex code, an Expo token, nothing else", () => {
  assert.equal(PushTokenBody.safeParse({ code: CODE, token: "ExponentPushToken[abcdefghij_-0123]" }).success, true);
  assert.equal(PushTokenBody.safeParse({ code: CODE, token: "ExpoPushToken[abcdefghij]" }).success, true);
  for (const body of [
    { code: CODE },
    { code: CODE, token: "ExponentPushToken[abc]" },
    { code: CODE, token: "ExponentPushToken[abcdefghij] " },
    { code: CODE.toUpperCase(), token: "ExpoPushToken[abcdefghij]" },
    { code: CODE, token: "ExpoPushToken[abcdefghij]", extra: 1 },
  ]) {
    assert.equal(PushTokenBody.safeParse(body).success, false, JSON.stringify(body));
  }
  assert.equal(PushTokenDeleteBody.safeParse({ code: CODE }).success, true);
  assert.equal(PushTokenDeleteBody.safeParse({ code: CODE, token: "ExpoPushToken[abcdefghij]" }).success, false);
  assert.equal(ExpoPushToken.safeParse(`ExpoPushToken[${"a".repeat(186)}]`).success, false, "at most 200 characters");
  assert.deepEqual(PUSH_TOKEN_PATH.exec("/api/v1/events/abc123/signups/push-token")?.[1], "abc123");
});
