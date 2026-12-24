// The request limits' rules without a database (limits.ts, rev-memo.ts):
// windows, callers, which counters a save adds to, when a count refuses and
// for how long, the secret's checks, and the revision memo. Every rule takes
// the time as a number, so these pass their own clock.

import test from "node:test";
import assert from "node:assert/strict";
import type { Store } from "@runout/db/server";
import {
  blockedRefusal,
  callerKey,
  callerOf,
  check,
  clientAddress,
  keyBlock,
  limitsFromEnv,
  overLimit,
  pastWrongKeyLimit,
  saveLimits,
  secondsUntil,
  startsBlock,
  waitInWords,
  windowAt,
  wrongKeyCounter,
} from "../src/server/limits.ts";
import {
  CREATES_PER_DAY,
  CREATES_PER_HOUR,
  MIN_SECRET_LENGTH,
  SAVES_PER_MINUTE,
  SWEEP_BATCH,
  WRONG_KEY_BLOCK_MS,
  WRONG_KEYS_PER_MINUTE,
} from "../src/server/limit-numbers.ts";
import { revMemo } from "../src/server/rev-memo.ts";

const SECRET = "s".repeat(MIN_SECRET_LENGTH);
const AT = Date.parse("2026-12-14T21:37:42.500Z");
const iso = (d: Date) => d.toISOString();

test("the numbers are the plan's: 10 new events an hour and 30 a day, 120 saves a minute, 10 wrong keys a minute then 5 minutes", () => {
  assert.deepEqual([CREATES_PER_HOUR, CREATES_PER_DAY, SAVES_PER_MINUTE, WRONG_KEYS_PER_MINUTE, WRONG_KEY_BLOCK_MS], [10, 30, 120, 10, 300_000]);
});

test("windows are fixed and aligned to UTC minutes, hours and days", () => {
  assert.deepEqual(
    [60_000, 3_600_000, 86_400_000].map((ms) => windowAt(AT, ms)).map((w) => [iso(w.windowStart), iso(w.windowEnd)]),
    [
      ["2026-12-14T21:37:00.000Z", "2026-12-14T21:38:00.000Z"],
      ["2026-12-14T21:00:00.000Z", "2026-12-14T22:00:00.000Z"],
      ["2026-12-14T00:00:00.000Z", "2026-12-15T00:00:00.000Z"],
    ],
  );
  const edge = Date.parse("2026-12-14T22:00:00.000Z");
  assert.equal(iso(windowAt(edge, 3_600_000).windowStart), "2026-12-14T22:00:00.000Z", "a window starts at its first millisecond");
  assert.equal(iso(windowAt(edge - 1, 3_600_000).windowStart), "2026-12-14T21:00:00.000Z");
});

test("Retry-After is whole seconds to the end, never 0, and the wait reads plainly", () => {
  assert.equal(secondsUntil(AT + 17_500, AT), 18);
  assert.equal(secondsUntil(AT, AT), 1);
  assert.equal(secondsUntil(AT - 5_000, AT), 1);
  assert.deepEqual([1, 60, 61, 300, 7_139, 7_200, 9_000].map(waitInWords), [
    "in a minute",
    "in a minute",
    "in 2 minutes",
    "in 5 minutes",
    "in 119 minutes",
    "in 2 hours",
    "in 3 hours",
  ]);
});

test("the client address is Vercel's x-real-ip, else the first x-forwarded-for entry; anything that is not an address is ignored", () => {
  const h = (init: Record<string, string>) => new Headers(init);
  assert.equal(clientAddress(h({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.1" })), "203.0.113.7");
  assert.equal(clientAddress(h({ "x-forwarded-for": "198.51.100.1, 10.0.0.1" })), "198.51.100.1");
  assert.equal(clientAddress(h({ "x-real-ip": "not an address", "x-forwarded-for": " 2001:db8::1 " })), "2001:db8::1");
  assert.equal(clientAddress(h({ "x-real-ip": "fe80::1%eth0" })), "fe80::1");
  assert.equal(clientAddress(h({})), null);
  assert.equal(clientAddress(h({ "x-forwarded-for": "unknown" })), null);
});

test("a caller is an IPv4 address, an IPv6 /64 network, or 'unknown'", () => {
  assert.equal(callerKey("203.0.113.7"), "203.0.113.7");
  assert.equal(callerKey("2001:db8:aa:bb:1:2:3:4"), "2001:db8:aa:bb::/64");
  assert.equal(callerKey("2001:DB8:AA:BB:ffff:ffff:ffff:ffff"), "2001:db8:aa:bb::/64", "the rest of the /64 is the same caller");
  assert.equal(callerKey("2001:db8:aa:bc::1"), "2001:db8:aa:bc::/64", "the next /64 is another caller");
  assert.equal(callerKey("2001:db8::"), "2001:db8:0:0::/64");
  assert.equal(callerKey("::1"), "0:0:0:0::/64");
  assert.equal(callerKey("::ffff:203.0.113.7"), "203.0.113.7", "IPv4 written as IPv6 is the IPv4 caller");
  assert.equal(callerKey("::ffff:cb00:7107"), "203.0.113.7");
  assert.equal(callerKey("64:ff9b::1:2:3:4"), "64:ff9b:0:0::/64");
  assert.equal(callerKey(null), "unknown");
});

test("the stored caller is an HMAC of the caller with the secret: stable, keyed, and never the address", () => {
  const from = (ip: string) => new Headers({ "x-real-ip": ip });
  const a = callerOf(from("203.0.113.7"), SECRET);
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(callerOf(from("203.0.113.7"), SECRET), a);
  assert.notEqual(callerOf(from("203.0.113.8"), SECRET), a);
  assert.notEqual(callerOf(from("203.0.113.7"), "t".repeat(MIN_SECRET_LENGTH)), a, "another secret, another hash");
  assert.equal(callerOf(from("2001:db8:aa:bb::1"), SECRET), callerOf(from("2001:db8:aa:bb::2"), SECRET));
  for (const part of ["203", "113", "0.113.7"]) assert.ok(!a.includes(part));
});

test("a save adds to its event's minute; a first save also adds to the caller's hour and day", () => {
  const plain = saveLimits("event001", "caller", AT, false);
  assert.deepEqual(
    plain.map((l) => [l.bucket, iso(l.windowStart), l.max]),
    [["save:event001", "2026-12-14T21:37:00.000Z", 120]],
  );
  const creating = saveLimits("event001", "caller", AT, true);
  assert.deepEqual(
    creating.map((l) => [l.bucket, iso(l.windowStart), iso(l.windowEnd), l.max]),
    [
      ["save:event001", "2026-12-14T21:37:00.000Z", "2026-12-14T21:38:00.000Z", 120],
      ["create-hour:caller", "2026-12-14T21:00:00.000Z", "2026-12-14T22:00:00.000Z", 10],
      ["create-day:caller", "2026-12-14T00:00:00.000Z", "2026-12-15T00:00:00.000Z", 30],
    ],
  );
});

test("a count over its limit refuses until the window ends; with several over, the wait is the longest", () => {
  const limits = saveLimits("event001", "caller", AT, true);
  assert.equal(overLimit(limits, [120, 10, 30], AT), null, "exactly at every limit is still allowed");
  assert.deepEqual(overLimit(limits, [121, 1, 1], AT), {
    message: "This event is being saved too often. Nothing was saved. Try again in a minute.",
    retryAfter: 18,
  });
  assert.deepEqual(overLimit(limits, [1, 11, 11], AT), {
    message: "Too many new events were made from this connection. Nothing was saved. Try again in 23 minutes.",
    retryAfter: 1338,
  });
  const day = overLimit(limits, [121, 11, 31], AT);
  assert.equal(day?.retryAfter, Math.ceil((Date.parse("2026-12-15T00:00:00Z") - AT) / 1000), "the day's end, the longest wait");
  assert.match(day?.message ?? "", /new events.*in 3 hours/);
});

test("wrong keys are counted per event and caller each minute; the 10th starts a 5-minute block on wrong keys, and the 11th on are refused", () => {
  const counter = wrongKeyCounter("event001", "caller", AT);
  assert.deepEqual([counter.bucket, iso(counter.windowStart), iso(counter.windowEnd)], ["wrong-key:event001:caller", "2026-12-14T21:37:00.000Z", "2026-12-14T21:38:00.000Z"]);
  assert.deepEqual([1, 9, 10, 11, 50].map(startsBlock), [false, false, true, false, false], "only the 10th writes the block: one row");
  assert.deepEqual([1, 9, 10, 11, 50].map(pastWrongKeyLimit), [false, false, false, true, true], "the 10th is still 403; the 11th on are 429");
  const block = keyBlock("event001", "caller", AT);
  assert.deepEqual([block.bucket, iso(block.windowStart), iso(block.windowEnd)], ["key-block:event001:caller", "2026-12-14T21:37:42.500Z", "2026-12-14T21:42:42.500Z"]);
  assert.deepEqual(blockedRefusal(block.windowEnd, AT, false), {
    message: "Too many wrong director keys were tried for this event from this connection. Try again in 5 minutes.",
    retryAfter: 300,
  });
  assert.match(blockedRefusal(block.windowEnd, AT + 290_000, true).message, /from this connection\. Nothing was saved\. Try again in a minute\.$/);
});

test("every check carries the clean-up: rows an hour past their window go, a batch at a time", () => {
  const c = check(AT, [], ["key-block:x"]);
  assert.deepEqual([iso(c.now), iso(c.sweepBefore), c.sweepBatch, c.blocks], ["2026-12-14T21:37:42.500Z", "2026-12-14T20:37:42.500Z", SWEEP_BATCH, ["key-block:x"]]);
});

test("the secret: missing or short turns the routes off with one fixed log line that never holds the value", () => {
  const warnings: unknown[][] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => void warnings.push(args);
  const short = "short-secret-value";
  try {
    assert.equal(limitsFromEnv({}), null);
    assert.equal(limitsFromEnv({ RUNOUT_LIMITS_SECRET: short }), null);
    assert.equal(limitsFromEnv({ RUNOUT_LIMITS_SECRET: "" }), null);
  } finally {
    console.warn = original;
  }
  assert.deepEqual(warnings, [["RUNOUT_LIMITS_SECRET is not set: the /api/v1 routes answer use-legacy and reach no database."]], "once per process");
  assert.ok(!JSON.stringify(warnings).includes(short));
  assert.deepEqual(limitsFromEnv({ RUNOUT_LIMITS_SECRET: SECRET }), { secret: SECRET });
});

test("the secret is trimmed before its length is checked: spaces and line breaks at the ends do not count", () => {
  const original = console.warn;
  console.warn = () => {};
  try {
    assert.equal(limitsFromEnv({ RUNOUT_LIMITS_SECRET: " ".repeat(MIN_SECRET_LENGTH) }), null, "32 spaces is not a secret");
    assert.equal(limitsFromEnv({ RUNOUT_LIMITS_SECRET: "\n\t ".repeat(20) }), null, "nor are line breaks and tabs");
    const short = "s".repeat(MIN_SECRET_LENGTH - 1);
    assert.equal(limitsFromEnv({ RUNOUT_LIMITS_SECRET: `  ${short}  \n` }), null, "31 characters padded to 36 is still short");
  } finally {
    console.warn = original;
  }
  assert.deepEqual(limitsFromEnv({ RUNOUT_LIMITS_SECRET: ` ${SECRET}\n` }), { secret: SECRET }, "a pasted value's surrounding spaces and line break are dropped");
});

/** A store whose readRev is counted and answered by `answer`; nothing else is called. */
function revStore(answer: (id: string) => Promise<number | null>) {
  const reads: string[] = [];
  const never = () => {
    throw new Error("not called");
  };
  const store: Store = {
    readRev: (id) => {
      reads.push(id);
      return answer(id);
    },
    loadEvent: never,
    withEventLocked: never,
    limit: never,
    readSignupSummary: never,
    withSignupLocked: never,
    loadSignups: never,
    withSignupAdmin: never,
    createVenue: never,
    withVenueLocked: never,
    withInviteLocked: never,
  };
  return { store, reads };
}

test("the revision memo: requests during a read share it, the answer is reused for a second, then read again", async () => {
  let clock = AT;
  const now = () => clock;
  let release: (rev: number) => void = () => {};
  const { store, reads } = revStore(() => new Promise((resolve) => (release = resolve)));
  const memo = revMemo(store);
  const waiting = Array.from({ length: 50 }, () => memo.read("event001", now));
  release(7);
  assert.deepEqual(await Promise.all(waiting), Array(50).fill(7));
  assert.equal(reads.length, 1, "fifty requests at once, one read");
  clock += 999;
  assert.equal(await memo.read("event001", now), 7);
  assert.equal(reads.length, 1, "within the second, no read");
  clock += 1;
  const again = memo.read("event001", now);
  release(8);
  assert.equal(await again, 8);
  assert.equal(reads.length, 2, "after the second, a new read");
});

test("the revision memo forgets an event this instance saved, never keeps a failed read, and holds a bounded number of events", async () => {
  const clock = AT;
  const now = () => clock;
  let fail = false;
  const { store, reads } = revStore(async () => {
    if (fail) throw new Error("down");
    return 3;
  });
  const memo = revMemo(store, { ttlMs: 1000, maxEvents: 2 });
  await memo.read("a", now);
  memo.forget("a");
  await memo.read("a", now);
  assert.equal(reads.length, 2, "forgotten after a save, read again");

  fail = true;
  await assert.rejects(memo.read("b", now));
  fail = false;
  assert.equal(await memo.read("b", now), 3);
  assert.deepEqual(reads, ["a", "a", "b", "b"], "a failed read is read again by the next request");

  await memo.read("c", now);
  await memo.read("a", now);
  assert.deepEqual(reads.slice(4), ["c", "a"], "with room for two, the oldest (a) was dropped when c came");
});

test("a read that ends after a save on this instance does not put back the older number", async () => {
  let clock = AT;
  const now = () => clock;
  const answers: ((rev: number) => void)[] = [];
  const { store } = revStore(() => new Promise((resolve) => answers.push(resolve)));
  const memo = revMemo(store);
  const old = memo.read("event001", now);
  memo.forget("event001");
  const fresh = memo.read("event001", now);
  answers[1](5);
  answers[0](4);
  assert.deepEqual([await old, await fresh], [4, 5]);
  clock += 10;
  assert.equal(await memo.read("event001", now), 5);
});

test("the revision memo dates an entry from when its read started, so a slow read is not kept for a second after it lands", async () => {
  let clock = AT;
  const now = () => clock;
  let release: (rev: number) => void = () => {};
  const { store, reads } = revStore(() => new Promise((resolve) => (release = resolve)));
  const memo = revMemo(store, { ttlMs: 1000, maxEvents: 10 });
  const slow = memo.read("event001", now);
  clock += 700; // the read takes 0.7 s
  release(4);
  assert.equal(await slow, 4);
  clock += 299;
  assert.equal(await memo.read("event001", now), 4);
  assert.equal(reads.length, 1, "0.999 s after the read started, the number is reused");
  clock += 1;
  const next = memo.read("event001", now);
  release(5);
  assert.equal(await next, 5);
  assert.equal(reads.length, 2, "1 s after the read started (0.3 s after it landed), a new read");
});
