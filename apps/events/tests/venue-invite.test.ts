// A venue invite waiting on this device (lib/venue-invite.ts): kept for a
// day while its person signs in, read back from the link's fragment first,
// dropped when stale or malformed.

import test from "node:test";
import assert from "node:assert/strict";
import { parseInviteToken } from "@runout/domain/venue-access";
import { dropInvite, inviteFrom, keepInvite, KEEP_MS, waitingInvite, type KeyValue } from "../lib/venue-invite.ts";

const memory = (): KeyValue & { map: Map<string, string> } => {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
};
const T1 = parseInviteToken("a".repeat(43))!;
const T2 = parseInviteToken("b".repeat(43))!;

test("a kept invite comes back until a day has passed, then it is dropped", () => {
  const store = memory();
  keepInvite(store, T1, 1_000);
  assert.equal(waitingInvite(store, 1_000 + KEEP_MS), T1);
  assert.equal(waitingInvite(store, 1_001 + KEEP_MS), null);
  assert.equal(store.map.size, 0);
});

test("the link's fragment wins over a kept invite; no fragment falls back to it", () => {
  const store = memory();
  keepInvite(store, T1, 0);
  assert.equal(inviteFrom(`#${T2}`, store, 10), T2);
  assert.equal(inviteFrom("", store, 10), T1);
  dropInvite(store);
  assert.equal(inviteFrom("", store, 10), null);
  assert.equal(inviteFrom("#nope", null, 10), null);
});

test("anything malformed in storage is dropped, and blocked storage is no error", () => {
  const store = memory();
  for (const raw of ["not json", JSON.stringify({ token: "short", at: 0 }), JSON.stringify({ token: T1 }), JSON.stringify({ token: T1, at: 10_000_000 })]) {
    store.map.set("runout:venue-invite", raw);
    assert.equal(waitingInvite(store, 0), null, raw);
  }
  const blocked: KeyValue = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {
      throw new Error("blocked");
    },
  };
  keepInvite(blocked, T1, 0);
  assert.equal(waitingInvite(blocked, 0), null);
  dropInvite(blocked);
});
