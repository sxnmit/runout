// The account pages' sign-in steps (lib/auth.ts) with a stand-in for
// supabase-js's auth: every step's happy path and its error paths, and that
// no step says whether an email has an account. Nothing here reaches Supabase
// or sends an email. Also which sign-ups on this device can be linked
// (lib/account-links.ts).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LINK_SENT, SIGNUP_SENT } from "@runout/domain/accounts";
import { accessToken, afterSignIn, linkBack, sendMagicLink, sendReset, setNewPassword, signIn, signOut, signUp, type AuthApi } from "../lib/auth.ts";
import { linkableSignups } from "../lib/account-links.ts";
import { MY_SIGNUPS_KEY, serializeMySignups, type KeyValue, type MySignupEntry } from "../lib/my-signups.ts";

type Err = { code?: string; status?: number } | null;
const ORIGIN = "https://runout-dev.example";

/** A stand-in auth that records every call and answers with `errors[method]`. */
function fakeAuth(errors: Partial<Record<keyof AuthApi, Err>> = {}, session: { access_token: string; user: { id: string } } | null = null) {
  const calls: { method: string; args: unknown[] }[] = [];
  const answer = (method: keyof AuthApi, args: unknown[]) => {
    calls.push({ method, args });
    const error = errors[method] ?? null;
    if (error && "throw" in (error as object)) throw new Error("network");
    return error;
  };
  const api: AuthApi = {
    signUp: async (...a) => ({ error: answer("signUp", a) }),
    signInWithPassword: async (...a) => {
      const error = answer("signInWithPassword", a);
      return { data: { session: error ? null : { access_token: "t", user: { id: "u" } } }, error };
    },
    signInWithOtp: async (...a) => ({ error: answer("signInWithOtp", a) }),
    resetPasswordForEmail: async (...a) => ({ error: answer("resetPasswordForEmail", a) }),
    updateUser: async (...a) => ({ error: answer("updateUser", a) }),
    signOut: async (...a) => ({ error: answer("signOut", a) }),
    getSession: async () => ({ data: { session } }),
  };
  return { api, calls };
}

test("sign up: checks the form first, sends a confirm link back to /account, and hides whether the email had an account", async () => {
  const { api, calls } = fakeAuth();
  assert.deepEqual(await signUp(api, { email: "nope", password: "long enough pw", origin: ORIGIN }), { ok: false, message: "That doesn't look like an email address", field: "email" });
  assert.equal((await signUp(api, { email: "a@b.co", password: "short", origin: ORIGIN })).ok, false);
  assert.equal(calls.length, 0, "nothing sent for a bad form");
  assert.deepEqual(await signUp(api, { email: " Ann@B.co ", password: "long enough pw", origin: ORIGIN }), { ok: true, message: SIGNUP_SENT });
  assert.deepEqual(calls[0].args[0], { email: "ann@b.co", password: "long enough pw", options: { emailRedirectTo: `${ORIGIN}/account` } });
  assert.deepEqual(await signUp(fakeAuth({ signUp: { code: "user_already_exists" } }).api, { email: "a@b.co", password: "long enough pw", origin: ORIGIN }), { ok: true, message: SIGNUP_SENT });
  const weak = await signUp(fakeAuth({ signUp: { code: "weak_password" } }).api, { email: "a@b.co", password: "password123", origin: ORIGIN });
  assert.ok(!weak.ok && weak.field === "password");
  const limited = await signUp(fakeAuth({ signUp: { status: 429 } }).api, { email: "a@b.co", password: "long enough pw", origin: ORIGIN });
  assert.ok(!limited.ok && /Too many/.test(limited.message));
  const thrown = await signUp(fakeAuth({ signUp: { throw: true } as Err }).api, { email: "a@b.co", password: "long enough pw", origin: ORIGIN });
  assert.ok(!thrown.ok && /went wrong/.test(thrown.message));
});

test("sign in: the same words for a wrong password and an unknown email", async () => {
  const ok = await signIn(fakeAuth().api, { email: "a@b.co", password: "x" });
  assert.deepEqual(ok, { ok: true, message: "Signed in." });
  const wrong = await signIn(fakeAuth({ signInWithPassword: { code: "invalid_credentials" } }).api, { email: "a@b.co", password: "x" });
  const unknown = await signIn(fakeAuth({ signInWithPassword: { code: "user_not_found" } }).api, { email: "a@b.co", password: "x" });
  assert.ok(!wrong.ok && !unknown.ok);
  assert.equal(wrong.message, unknown.message);
  assert.deepEqual(await signIn(fakeAuth().api, { email: "a@b.co", password: "" }), { ok: false, message: "Type your password", field: "password" });
  assert.equal((await signIn(fakeAuth().api, { email: "", password: "x" })).ok, false);
});

test("magic link: never makes an account, and answers the same for an email with none", async () => {
  const { api, calls } = fakeAuth();
  assert.deepEqual(await sendMagicLink(api, { email: "a@b.co", origin: ORIGIN }), { ok: true, message: LINK_SENT });
  assert.deepEqual(calls[0].args[0], { email: "a@b.co", options: { emailRedirectTo: `${ORIGIN}/account`, shouldCreateUser: false } });
  for (const error of [{ status: 422 }, { code: "otp_disabled" }, { code: "user_not_found" }, { code: "signup_disabled" }]) {
    assert.deepEqual(await sendMagicLink(fakeAuth({ signInWithOtp: error }).api, { email: "a@b.co", origin: ORIGIN }), { ok: true, message: LINK_SENT });
  }
  const limited = await sendMagicLink(fakeAuth({ signInWithOtp: { code: "over_email_send_rate_limit" } }).api, { email: "a@b.co", origin: ORIGIN });
  assert.ok(!limited.ok && /Too many/.test(limited.message));
  assert.equal((await sendMagicLink(api, { email: "bad", origin: ORIGIN })).ok, false);
});

test("password reset: link back to /account/reset; the new password needs a live reset session and two matching boxes", async () => {
  const { api, calls } = fakeAuth();
  assert.deepEqual(await sendReset(api, { email: "a@b.co", origin: ORIGIN }), { ok: true, message: LINK_SENT });
  assert.deepEqual(calls[0].args, ["a@b.co", { redirectTo: `${ORIGIN}/account/reset` }]);
  assert.deepEqual(await sendReset(fakeAuth({ resetPasswordForEmail: { code: "user_not_found" } }).api, { email: "a@b.co", origin: ORIGIN }), { ok: true, message: LINK_SENT });
  const live = { access_token: "t", user: { id: "u" } };
  assert.deepEqual(await setNewPassword(fakeAuth({}, live).api, { password: "a new password", again: "a new password" }), { ok: true, message: "Your password is changed. You're signed in." });
  assert.deepEqual(await setNewPassword(fakeAuth({}, live).api, { password: "a new password", again: "another one!!" }), { ok: false, message: "The two passwords don't match", field: "password" });
  const expired = await setNewPassword(fakeAuth({}, null).api, { password: "a new password", again: "a new password" });
  assert.ok(!expired.ok && /expired/.test(expired.message));
  const same = await setNewPassword(fakeAuth({ updateUser: { code: "same_password" } }, live).api, { password: "a new password", again: "a new password" });
  assert.ok(!same.ok && same.field === "password");
  assert.equal(linkBack(ORIGIN, "/account/reset"), `${ORIGIN}/account/reset`);
});

test("sign out: here or everywhere; a session already ended still counts as signed out", async () => {
  const { api, calls } = fakeAuth();
  assert.deepEqual(await signOut(api), { ok: true, message: "Signed out." });
  assert.deepEqual(await signOut(api, true), { ok: true, message: "Signed out on every device." });
  assert.deepEqual(calls.map((c) => c.args[0]), [{ scope: "local" }, { scope: "global" }]);
  assert.equal((await signOut(fakeAuth({ signOut: { code: "session_not_found" } }).api)).ok, true);
  assert.equal((await signOut(fakeAuth({ signOut: { status: 500 } }).api)).ok, false);
  // Signed out, this browser's sign-in email note goes (default: browser storage); not on a failed sign-out.
  const forgot: string[] = [];
  await signOut(api, false, () => forgot.push("here"));
  await signOut(api, true, () => forgot.push("everywhere"));
  await signOut(fakeAuth({ signOut: { code: "session_not_found" } }).api, false, () => forgot.push("ended"));
  await signOut(fakeAuth({ signOut: { status: 500 } }).api, false, () => forgot.push("failed"));
  assert.deepEqual(forgot, ["here", "everywhere", "ended"]);
  const kept = new Map([["runout.email-change", "{}"], ["runout:auth", "session"]]);
  const realWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } };
  try {
    assert.equal((await signOut(fakeAuth().api)).ok, true);
  } finally {
    (globalThis as { window?: unknown }).window = realWindow;
  }
  assert.deepEqual([...kept.keys()], ["runout:auth"], "only the note goes (Supabase clears its own session)");
  assert.equal(await accessToken(fakeAuth({}, { access_token: "tok", user: { id: "u" } }).api), "tok");
  assert.equal(await accessToken(fakeAuth().api), null);
});

function memory(initial: Record<string, string> = {}): KeyValue {
  const data = new Map(Object.entries(initial));
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

test("after a password sign-in: back to a page on this site from ?next=, never another site; /account otherwise", () => {
  assert.equal(afterSignIn("/leagues/6b0c7a8e-1d2f-4a3b-9c4d-5e6f7a8b9c0d/manage"), "/leagues/6b0c7a8e-1d2f-4a3b-9c4d-5e6f7a8b9c0d/manage");
  assert.equal(afterSignIn(null), "/account");
  assert.equal(afterSignIn(""), "/account");
  for (const bad of ["//evil.test/x", "/\\evil.test", "https://evil.test", "javascript:alert(1)", "leagues/x", "/leagues?x=1", "/a b", "/%2F%2Fevil.test", "/.."]) {
    assert.equal(afterSignIn(bad), "/account", bad);
  }
  const form = readFileSync(new URL("../components/account.tsx", import.meta.url), "utf8");
  assert.match(form, /router\.push\(afterSignIn\(new URLSearchParams\(window\.location\.search\)\.get\("next"\)\)\)/, "the sign-in form goes where ?next= says");
});

test("?next= refuses links to another site with no dot in the host, and slash or backslash tricks", () => {
  // Browsers read a leading // (or a backslash in place of a slash) as another host, so these must all land on /account.
  const bad = [
    "//2130706433",
    "//2130706433/leagues",
    "//localhost",
    "//localhost/leagues/x/manage",
    "///localhost",
    "//",
    "/\\localhost",
    "\\\\localhost",
    "\\/localhost",
    "/%2F%2Flocalhost",
    "/%5C%5Clocalhost",
    "https://x",
    "http:x",
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    " /leagues",
    "/leagues\n",
    "/leagues#x",
  ];
  for (const next of bad) assert.equal(afterSignIn(next), "/account", JSON.stringify(next));
  assert.equal(afterSignIn("/leagues"), "/leagues");
  assert.equal(afterSignIn("/leagues/6b0c7a8e-1d2f-4a3b-9c4d-5e6f7a8b9c0d/manage"), "/leagues/6b0c7a8e-1d2f-4a3b-9c4d-5e6f7a8b9c0d/manage");
  assert.equal(afterSignIn("/"), "/");
});

test("linkable sign-ups: only ones this device holds a valid code for, newest first", () => {
  const entry = (eventId: string, signedUpAt: number): MySignupEntry => ({ eventId, eventName: `Event ${eventId}`, eventDate: "2026-12-20", name: "Ann", signedUpAt, reply: "confirmed" });
  const entries = [entry("aaaaaa1", 1), entry("bbbbbb2", 2), entry("cccccc3", 3)];
  const store = memory({
    [MY_SIGNUPS_KEY]: serializeMySignups(entries),
    "runout:signup:aaaaaa1": "0123456789abcdef0123456789abcdef",
    "runout:signup:cccccc3": "fedcba9876543210fedcba9876543210",
    "runout:signup:bbbbbb2": "not-a-code",
  });
  assert.deepEqual(linkableSignups(store).map((l) => l.eventId), ["cccccc3", "aaaaaa1"]);
  assert.deepEqual(linkableSignups(null), []);
  const broken: KeyValue = { getItem: () => { throw new Error("blocked"); }, setItem: () => {}, removeItem: () => {} };
  assert.deepEqual(linkableSignups(broken, entries), []);
});
