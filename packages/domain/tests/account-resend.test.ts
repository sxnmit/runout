// "Send the confirm email again" (decision 0033 D-A11) and the marketing box's versioned words
// (D-A12), in @runout/domain/accounts. The send is a stand-in: nothing here reaches Supabase or
// sends an email.

import test from "node:test";
import assert from "node:assert/strict";
import {
  CURRENT_VERSIONS,
  MARKETING_BOX,
  MARKETING_WORDING,
  RESEND_GAP_SECONDS,
  RESEND_PER_HOUR,
  RESEND_OFFLINE,
  RESEND_SENT,
  keptResends,
  memoryResendLog,
  noAnswer,
  resendAnswer,
  resendConfirmEmail,
  resendWait,
  type ResendLog,
} from "../src/accounts.ts";

const T0 = Date.parse("2026-12-27T15:00:00.000Z");
const MIN = 60_000;

type FakeError = { code?: string; status?: number; name?: string; message?: string };

/**
 * What supabase-js 2.x auth.resend gives back when the request gets no HTTP reply (offline, a lost
 * connection): it doesn't throw, it returns this error (auth-js lib/fetch.js _request wraps the
 * failed fetch in AuthRetryableFetchError with status 0 and no code; resend returns it as `error`).
 */
const OFFLINE: FakeError = { name: "AuthRetryableFetchError", message: "fetch failed", status: 0 };

/** A send stand-in that records each email and answers with `error` (or throws). */
function fakeSend(error: FakeError | null | "throw" = null) {
  const sent: string[] = [];
  const send = async (email: string) => {
    sent.push(email);
    if (error === "throw") throw new Error("network down");
    return { error };
  };
  return { send, sent };
}

test("resend limit: one a minute from this device, whatever email; the wait is whole seconds rounded up", () => {
  assert.deepEqual(resendWait([], T0), { ok: true });
  const just = resendWait([T0], T0 + 500);
  assert.ok(!just.ok && just.seconds === RESEND_GAP_SECONDS && /Wait 60 seconds/.test(just.message));
  const later = resendWait([T0], T0 + 59_001);
  assert.ok(!later.ok && later.seconds === 1 && /Wait 1 second before/.test(later.message), "rounded up, singular");
  assert.deepEqual(resendWait([T0], T0 + RESEND_GAP_SECONDS * 1000), { ok: true }, "a full minute later it goes");
  // The wait message never says a link was sent (it may not have been: no account, or already confirmed).
  assert.doesNotMatch(just.ok ? "" : just.message, /sent|on its way|account/i);
});

test("resend limit: five an hour; the sixth waits until the oldest is an hour old", () => {
  const five = [0, 10, 20, 30, 40].map((m) => T0 + m * MIN);
  const sixth = resendWait(five, T0 + 41 * MIN);
  assert.ok(!sixth.ok);
  assert.ok(!sixth.ok && sixth.seconds === 19 * 60 && /Try again in 19 minutes/.test(sixth.message));
  assert.equal(RESEND_PER_HOUR, 5);
  // An hour after the first, one slot is free again.
  assert.deepEqual(resendWait(five, T0 + 60 * MIN), { ok: true });
  const oneMinute = resendWait(five, T0 + 59 * MIN + 30_000);
  assert.ok(!oneMinute.ok && /in 1 minute,/.test(oneMinute.message));
});

test("resend limit: old times, times after now (a clock moved back) and junk are dropped; at most five kept", () => {
  assert.deepEqual(keptResends([T0 - 61 * MIN, T0 + MIN, "x", null, Number.NaN, Infinity, T0 - 2 * MIN], T0), [T0 - 2 * MIN]);
  assert.deepEqual(resendWait([T0 + 10 * MIN], T0), { ok: true }, "a time in the future never locks the device out");
  const many = Array.from({ length: 9 }, (_, i) => T0 - (9 - i) * MIN);
  assert.equal(keptResends(many, T0).length, RESEND_PER_HOUR);
  assert.deepEqual(keptResends([T0 - MIN, T0 - 3 * MIN, T0 - 2 * MIN], T0), [T0 - 3 * MIN, T0 - 2 * MIN, T0 - MIN], "oldest first");
});

test("resend answer: every answer reads the same, so nobody learns whether an email has an account", () => {
  const sameAsSent = [
    null,
    undefined,
    { code: "user_not_found", status: 404 },
    { code: "email_exists", status: 422 },
    { code: "user_already_exists", status: 422 },
    { code: "email_not_confirmed", status: 400 },
    // Supabase's per-email limit only bites an email it just sent a link to: a real waiting account.
    { code: "over_email_send_rate_limit", status: 429 },
    { status: 429 },
    // A failed send is only tried for a real waiting account.
    { code: "unexpected_failure", status: 500 },
    { status: 500 },
    { code: "validation_failed", status: 400 },
    { code: "email_address_not_authorized", status: 400 },
    { code: "signup_disabled", status: 422 },
    { status: 422 },
  ];
  for (const error of sameAsSent) assert.deepEqual(resendAnswer(error), { ok: true, message: RESEND_SENT }, JSON.stringify(error));
  // A limit on this whole address counts every email alike, so it can be said.
  const limited = resendAnswer({ code: "over_request_rate_limit", status: 429 });
  assert.ok(!limited.ok && /Too many tries/.test(limited.message));
  assert.match(RESEND_SENT, /^If that email has an account that isn't confirmed yet/);
});

test("resend: a bad email sends nothing and isn't counted; a good one sends once, lower case, and is counted", async () => {
  const log = memoryResendLog();
  const f = fakeSend();
  assert.deepEqual(await resendConfirmEmail({ send: f.send, log, now: T0 }, "nope"), { ok: false, message: "That doesn't look like an email address", field: "email" });
  assert.deepEqual(await resendConfirmEmail({ send: f.send, log, now: T0 }, undefined), { ok: false, message: "Type your email", field: "email" });
  assert.deepEqual(f.sent, []);
  assert.deepEqual(log.read(), []);
  assert.deepEqual(await resendConfirmEmail({ send: f.send, log, now: T0 }, "  Ann@Example.COM "), { ok: true, message: RESEND_SENT });
  assert.deepEqual(f.sent, ["ann@example.com"]);
  assert.deepEqual(log.read(), [T0]);
});

test("resend: within a minute nothing is sent, for the same email or another (the limit tells nothing about either)", async () => {
  const log = memoryResendLog();
  const f = fakeSend();
  await resendConfirmEmail({ send: f.send, log, now: T0 }, "ann@example.com");
  const again = await resendConfirmEmail({ send: f.send, log, now: T0 + 20_000 }, "ann@example.com");
  const other = await resendConfirmEmail({ send: f.send, log, now: T0 + 20_000 }, "bob@example.com");
  assert.equal(f.sent.length, 1);
  assert.deepEqual(again, other, "the same answer for both emails");
  assert.ok(!again.ok && again.field === null && /Wait 40 seconds/.test(again.message));
  assert.deepEqual(await resendConfirmEmail({ send: f.send, log, now: T0 + MIN }, "bob@example.com"), { ok: true, message: RESEND_SENT });
  assert.deepEqual(f.sent, ["ann@example.com", "bob@example.com"]);
});

test("resend: the sixth in an hour sends nothing", async () => {
  const log = memoryResendLog();
  const f = fakeSend();
  for (let i = 0; i < RESEND_PER_HOUR; i++) assert.ok((await resendConfirmEmail({ send: f.send, log, now: T0 + i * 2 * MIN }, `p${i}@example.com`)).ok);
  const sixth = await resendConfirmEmail({ send: f.send, log, now: T0 + 11 * MIN }, "p9@example.com");
  assert.ok(!sixth.ok && /5 times this hour/.test(sixth.message));
  assert.equal(f.sent.length, RESEND_PER_HOUR);
});

test("resend: an account-revealing error reads as sent; a thrown call says it couldn't reach Runout and isn't counted", async () => {
  const unknown = fakeSend({ code: "user_not_found", status: 404 });
  const waiting = fakeSend(null);
  const a = await resendConfirmEmail({ send: unknown.send, log: memoryResendLog(), now: T0 }, "nobody@example.com");
  const b = await resendConfirmEmail({ send: waiting.send, log: memoryResendLog(), now: T0 }, "ann@example.com");
  assert.deepEqual(a, b);
  const log = memoryResendLog();
  const down = fakeSend("throw");
  const r = await resendConfirmEmail({ send: down.send, log, now: T0 }, "ann@example.com");
  assert.deepEqual(r, { ok: false, message: RESEND_OFFLINE, field: null });
  assert.deepEqual(log.read(), [], "nothing was sent, so the try is taken back");
  const limited = await resendConfirmEmail({ send: fakeSend({ code: "over_request_rate_limit", status: 429 }).send, log: memoryResendLog(), now: T0 }, "ann@example.com");
  assert.ok(!limited.ok && limited.field === null && /Too many tries/.test(limited.message));
});

test("resend offline: the real client's no-reply answer (status 0, no code) says it couldn't reach Runout, never that a link is on its way", async () => {
  assert.equal(noAnswer(OFFLINE), true);
  assert.deepEqual(resendAnswer(OFFLINE), { ok: false, message: RESEND_OFFLINE });
  // Answered requests are not "no answer": a 5xx is also an AuthRetryableFetchError, with its real status.
  for (const answered of [null, undefined, { name: "AuthRetryableFetchError", status: 503 }, { status: 500 }, { code: "over_request_rate_limit", status: 0 }, { status: 429 }]) {
    assert.equal(noAnswer(answered), false, JSON.stringify(answered));
  }
  assert.deepEqual(resendAnswer({ name: "AuthRetryableFetchError", status: 503 } as FakeError), { ok: true, message: RESEND_SENT }, "a failed send only happens for a real waiting account");
  const log = memoryResendLog();
  const f = fakeSend(OFFLINE);
  const r = await resendConfirmEmail({ send: f.send, log, now: T0 }, "ann@example.com");
  assert.deepEqual(r, { ok: false, message: RESEND_OFFLINE, field: null });
  assert.equal(f.sent.length, 1, "it did try");
  assert.deepEqual(log.read(), [], "the try isn't counted");
  assert.doesNotMatch(RESEND_OFFLINE, /on its way|sent|account/i);
});

test("resend offline: back online, the next tap goes at once; earlier tries stay counted, the five-an-hour limit still holds", async () => {
  const log = memoryResendLog();
  const ok = fakeSend();
  assert.ok((await resendConfirmEmail({ send: ok.send, log, now: T0 }, "ann@example.com")).ok);
  const off = fakeSend(OFFLINE);
  // A minute later, offline: tried, not counted, and the earlier send stays on the log.
  assert.deepEqual(await resendConfirmEmail({ send: off.send, log, now: T0 + MIN }, "ann@example.com"), { ok: false, message: RESEND_OFFLINE, field: null });
  assert.deepEqual(log.read(), [T0]);
  // Straight after, online: not held back by the failed try.
  assert.deepEqual(await resendConfirmEmail({ send: ok.send, log, now: T0 + MIN + 1_000 }, "ann@example.com"), { ok: true, message: RESEND_SENT });
  assert.deepEqual(log.read(), [T0, T0 + MIN + 1_000]);
  // Offline tries never fill the hour; four more real sends do.
  for (let i = 0; i < 8; i++) await resendConfirmEmail({ send: off.send, log, now: T0 + (3 + i) * MIN }, "ann@example.com");
  assert.deepEqual(log.read(), [T0, T0 + MIN + 1_000]);
  for (let i = 0; i < 3; i++) assert.ok((await resendConfirmEmail({ send: ok.send, log, now: T0 + (20 + i * 2) * MIN }, "ann@example.com")).ok);
  const sixth = await resendConfirmEmail({ send: ok.send, log, now: T0 + 30 * MIN }, "ann@example.com");
  assert.ok(!sixth.ok && /5 times this hour/.test(sixth.message));
});

test("resend offline: taking the try back leaves a try made meanwhile (a second tab) on the log", async () => {
  const log = memoryResendLog();
  let release: (v: { error: FakeError }) => void = () => {};
  const slow = (_email: string) => new Promise<{ error: FakeError }>((r) => (release = r));
  const pending = resendConfirmEmail({ send: slow, log, now: T0 }, "ann@example.com");
  // While it waits, another tab's send is written to the same log.
  log.write([T0, T0 + 500]);
  release({ error: OFFLINE });
  assert.deepEqual(await pending, { ok: false, message: RESEND_OFFLINE, field: null });
  assert.deepEqual(log.read(), [T0 + 500]);
});

test("resend: a log that can't be read or saved still lets the send go, and the log keeps times only, never the email", async () => {
  const broken: ResendLog = {
    read: () => {
      throw new Error("storage off");
    },
    write: () => {
      throw new Error("storage full");
    },
  };
  const f = fakeSend();
  assert.deepEqual(await resendConfirmEmail({ send: f.send, log: broken, now: T0 }, "ann@example.com"), { ok: true, message: RESEND_SENT });
  assert.equal(f.sent.length, 1);
  const written: unknown[] = [];
  const spy: ResendLog = { read: () => [], write: (t) => void written.push(t) };
  await resendConfirmEmail({ send: fakeSend().send, log: spy, now: T0 }, "ann@example.com");
  assert.deepEqual(written, [[T0]]);
  assert.doesNotMatch(JSON.stringify(written), /ann|@|example/);
});

test("marketing words: this build's box draws the words of the current version, and each version's words never change", () => {
  assert.equal(MARKETING_BOX.version, CURRENT_VERSIONS.marketing);
  assert.equal(MARKETING_BOX.label, MARKETING_WORDING[CURRENT_VERSIONS.marketing]);
  assert.ok(MARKETING_BOX.label.length > 0);
  // A record names a version; these are the words it agreed to. To change the words, add a new
  // version (and bump CURRENT_VERSIONS.marketing): never edit an existing entry.
  const known: Record<string, string> = { "2026-12-17-draft": "Email me about new events and features" };
  for (const [version, words] of Object.entries(known)) assert.equal(MARKETING_WORDING[version], words, `the words for ${version} changed`);
});
