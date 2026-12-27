// "Send the confirm email again" on the web (decision 0033 D-A11): lib/auth.ts resendConfirm over a
// stand-in for supabase-js's auth.resend, this browser's resend log, and where the pages offer it.
// Nothing here reaches Supabase or sends an email.

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { RESEND_SENT } from "@runout/domain/accounts";
import { browserResendLog, linkBack, RESEND_LOG_KEY, resendConfirm, type ResendApi } from "../lib/auth.ts";
import { memoryResendLog } from "@runout/domain/accounts";

const ORIGIN = "https://runout-dev.example";
const T0 = Date.parse("2026-12-27T15:00:00.000Z");

/** A stand-in auth.resend that records each call and answers with `error`. */
function fakeResend(error: { code?: string; status?: number } | null = null) {
  const calls: unknown[] = [];
  const api: ResendApi = {
    resend: async (input) => {
      calls.push(input);
      return { error };
    },
  };
  return { api, calls };
}

/** A Storage stand-in. */
function storage(start: Record<string, string> = {}) {
  const values = new Map(Object.entries(start));
  return { values, getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => void values.set(k, v) };
}

test("resend: asks Supabase Auth for a new sign-up confirm link, back to /account, for the email as typed (trimmed, lower case)", async () => {
  const f = fakeResend();
  const r = await resendConfirm(f.api, { email: "  Ann@Example.com ", origin: ORIGIN }, memoryResendLog(), T0);
  assert.deepEqual(r, { ok: true, message: RESEND_SENT });
  assert.deepEqual(f.calls, [{ type: "signup", email: "ann@example.com", options: { emailRedirectTo: linkBack(ORIGIN, "/account") } }]);
  assert.equal(linkBack(ORIGIN, "/account"), `${ORIGIN}/account`, "the same link as the first confirm email");
});

test("resend: no account, a confirmed one and a waiting one all read the same", async () => {
  const answers = [];
  for (const error of [null, { code: "user_not_found", status: 404 }, { code: "email_exists", status: 422 }, { code: "over_email_send_rate_limit", status: 429 }, { code: "unexpected_failure", status: 500 }]) {
    answers.push(await resendConfirm(fakeResend(error).api, { email: "ann@example.com", origin: ORIGIN }, memoryResendLog(), T0));
  }
  for (const a of answers) assert.deepEqual(a, { ok: true, message: RESEND_SENT });
});

test("resend: a bad email sends nothing; a second ask within a minute sends nothing, even after a reload", async () => {
  const f = fakeResend();
  const store = storage();
  const bad = await resendConfirm(f.api, { email: "nope", origin: ORIGIN }, browserResendLog(store), T0);
  assert.ok(!bad.ok && bad.field === "email");
  assert.equal(f.calls.length, 0);
  assert.ok((await resendConfirm(f.api, { email: "ann@example.com", origin: ORIGIN }, browserResendLog(store), T0)).ok);
  // A reload makes a new log over the same storage.
  const again = await resendConfirm(f.api, { email: "bob@example.com", origin: ORIGIN }, browserResendLog(store), T0 + 30_000);
  assert.ok(!again.ok && again.field === null && /Wait 30 seconds/.test(again.message));
  assert.equal(f.calls.length, 1);
});

test("resend log: keeps only times under its own key, never the email; junk reads as empty; no storage keeps them in memory", async () => {
  const store = storage();
  await resendConfirm(fakeResend().api, { email: "ann@example.com", origin: ORIGIN }, browserResendLog(store), T0);
  assert.deepEqual([...store.values.keys()], [RESEND_LOG_KEY]);
  assert.equal(store.values.get(RESEND_LOG_KEY), JSON.stringify([T0]));
  assert.doesNotMatch(store.values.get(RESEND_LOG_KEY)!, /ann|@/);
  for (const junk of ["not json", "{}", '"x"', '["a", null]']) assert.deepEqual(browserResendLog(storage({ [RESEND_LOG_KEY]: junk })).read(), [], junk);
  const mem = browserResendLog(null);
  mem.write([T0]);
  assert.deepEqual(mem.read(), [T0]);
  // Storage that refuses to save (private browsing): the send still goes.
  const full = { getItem: () => null, setItem: () => { throw new Error("quota"); } };
  const f = fakeResend();
  assert.ok((await resendConfirm(f.api, { email: "ann@example.com", origin: ORIGIN }, browserResendLog(full), T0)).ok);
  assert.equal(f.calls.length, 1);
});

test("pages: the sign-up page offers to send it again to the email typed; sign-in links /account/confirm, which asks for the email", () => {
  const src = readFileSync(new URL("../components/account.tsx", import.meta.url), "utf8");
  assert.match(src, /<ResendConfirm email=\{email\} \/>/, "after sign-up: one button for the email just typed");
  assert.match(src, /<Link href="\/account\/confirm">Didn&apos;t get your confirm email\?<\/Link>/);
  assert.match(src, /void run\(\(\) => resendConfirm\(auth\.auth, \{ email, origin: window\.location\.origin \}\)\)/);
  assert.match(src, /export function ResendForm\(\)[\s\S]*<ResendConfirm \/>/);
  const page = new URL("../app/account/confirm/page.tsx", import.meta.url);
  assert.ok(existsSync(page));
  assert.match(readFileSync(page, "utf8"), /return <ResendForm \/>;/);
  assert.match(readFileSync(page, "utf8"), /robots: \{ index: false \}/);
});
