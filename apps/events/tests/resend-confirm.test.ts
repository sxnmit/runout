// "Send the confirm email again" on the web (decision 0033 D-A11): lib/auth.ts resendConfirm over a
// stand-in for supabase-js's auth.resend, this browser's resend log, and where the pages offer it.
// Nothing here reaches Supabase or sends an email.

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { RESEND_OFFLINE, RESEND_SENT } from "@runout/domain/accounts";
import { browserResendLog, linkBack, RESEND_LOG_KEY, resendConfirm, type ResendApi } from "../lib/auth.ts";
import { memoryResendLog } from "@runout/domain/accounts";
import { fileUrl, loadModule, Mini, nodes, reactStub, settle, text, dataUrl, type El } from "./mini-react.ts";

const ORIGIN = "https://runout-dev.example";
const T0 = Date.parse("2026-12-27T15:00:00.000Z");

type FakeError = { code?: string; status?: number; name?: string; message?: string };

/** supabase-js 2.x auth.resend's answer when no HTTP reply came (offline): an error with status 0 and no code, not a throw. */
const OFFLINE: FakeError = { name: "AuthRetryableFetchError", message: "fetch failed", status: 0 };

/** A stand-in auth.resend that records each call and answers with `error`. */
function fakeResend(error: FakeError | null = null) {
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

// ---------------------------------------------------------------------------
// Offline: supabase-js returns an error with status 0, it doesn't throw
// ---------------------------------------------------------------------------

test("resend offline: the client's no-reply answer says it couldn't reach Runout, and the try isn't counted (a reload can ask at once)", async () => {
  const store = storage();
  const off = fakeResend(OFFLINE);
  const r = await resendConfirm(off.api, { email: "ann@example.com", origin: ORIGIN }, browserResendLog(store), T0);
  assert.deepEqual(r, { ok: false, message: RESEND_OFFLINE, field: null });
  assert.equal(off.calls.length, 1);
  assert.equal(store.values.get(RESEND_LOG_KEY), "[]", "nothing was sent, so nothing is counted");
  const on = fakeResend();
  assert.deepEqual(await resendConfirm(on.api, { email: "ann@example.com", origin: ORIGIN }, browserResendLog(store), T0 + 2_000), { ok: true, message: RESEND_SENT });
  assert.equal(store.values.get(RESEND_LOG_KEY), JSON.stringify([T0 + 2_000]));
});

test("resend offline: the real supabase-js client over a fetch that fails gives the offline words, not 'on its way' (no network is used)", async () => {
  const urls: string[] = [];
  const client = createClient("https://runout-test.invalid", "test-anon-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (input: RequestInfo | URL) => {
        urls.push(String(input instanceof Request ? input.url : input));
        throw new TypeError("fetch failed");
      },
    },
  });
  const store = storage();
  const r = await resendConfirm(client.auth, { email: "ann@example.com", origin: ORIGIN }, browserResendLog(store), T0);
  assert.deepEqual(r, { ok: false, message: RESEND_OFFLINE, field: null });
  assert.ok(urls.length >= 1, "the real client went through the stand-in fetch");
  for (const u of urls) assert.ok(u.startsWith("https://runout-test.invalid/auth/v1/resend"), u);
  assert.equal(store.values.get(RESEND_LOG_KEY), "[]", "not counted");
  // Answered requests still read the same as sent, through the real client too (a 500 is a failed send: a real waiting account).
  for (const [status, body] of [[200, {}], [500, { code: "unexpected_failure", msg: "x" }], [429, { code: "over_email_send_rate_limit", msg: "x" }]] as const) {
    const answered = createClient("https://runout-test.invalid", "test-anon-key", {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-supabase-api-version": "2024-01-01" } }) },
    });
    assert.deepEqual(await resendConfirm(answered.auth, { email: "ann@example.com", origin: ORIGIN }, memoryResendLog(), T0), { ok: true, message: RESEND_SENT }, String(status));
  }
});

// ---------------------------------------------------------------------------
// The ResendConfirm part in components/account.tsx, pressed
// ---------------------------------------------------------------------------

type PartMod = { ResendConfirm: (p: Record<string, unknown>) => El | null };
const none = (...names: string[]) => dataUrl(names.map((n) => `export function ${n}() { return null; }`).join("\n"));

/** Loads components/account.tsx with stand-ins, its resend going through the real lib/auth.ts resendConfirm to `api`. */
async function drawPart(api: ResendApi, props: Record<string, unknown>) {
  const holder: { current: Mini | null } = { current: null };
  const key = `__resendApi${Math.random().toString(36).slice(2)}`;
  (globalThis as Record<string, unknown>)[key] = api;
  const auth = dataUrl(
    [
      `export { resendConfirm } from ${JSON.stringify(fileUrl("lib/auth.ts"))};`,
      `export function authClient() { return { auth: globalThis[${JSON.stringify(key)}] }; }`,
      ...["afterSignIn", "sendMagicLink", "sendReset", "setNewPassword", "signIn", "signOut", "signUp"].map((n) => `export function ${n}() { throw new Error("${n} pressed"); }`),
    ].join("\n"),
  );
  const mod = await loadModule<PartMod>("components/account.tsx", {
    ...reactStub(holder),
    "next/navigation": dataUrl("export function useRouter() { return { push() {}, replace() {} }; }"),
    "@runout/ui": none("Logo"),
    "@runout/domain/accounts": import.meta.resolve("@runout/domain/accounts"),
    "@runout/api/account-consent": import.meta.resolve("@runout/api/account-consent"),
    "@/lib/auth": auth,
    "@/lib/account-links": none("linkableSignups"),
    "@/lib/marketing": none("sendMarketing"),
    "@/lib/use-account": none("useAccount"),
    "@/components/sign-in-email": none("SignInEmail"),
    "@/lib/venue-invite": none("waitingInvite"),
    "@/lib/admin/links": none("adminLinks"),
    "@/app/account.css": dataUrl(""),
    "./claim-past-results": none("ClaimPastResults"),
    "./consent-banner": none("ConsentBanner"),
    "./device-access": none("DeviceAccess"),
    "./finish-profile": none("FinishProfile"),
  });
  const m = new Mini(() => ({ type: mod.ResendConfirm, props }));
  holder.current = m;
  m.render();
  const form = () => nodes(m.tree).find((x) => x.type === "form")!;
  const submit = async () => {
    (form().props.onSubmit as (e: { preventDefault(): void }) => void)({ preventDefault() {} });
    await settle(20);
  };
  return { m, submit, said: () => text(m.tree) };
}

/** A browser window stand-in for the press: this site's address and a storage the resend log writes to. */
function withWindow<T>(fn: (store: ReturnType<typeof storage>) => Promise<T>): Promise<T> {
  const g = globalThis as Record<string, unknown>;
  const had = "window" in g;
  const before = g.window;
  const store = storage();
  g.window = { location: { origin: ORIGIN }, localStorage: store };
  return fn(store).finally(() => {
    if (had) g.window = before;
    else delete g.window;
  });
}

test("web part pressed: after sign-up, one button sends a resend for the email just typed, back to /account, and shows the same words", async () => {
  await withWindow(async (store) => {
    const f = fakeResend();
    const p = await drawPart(f.api, { email: " Ann@Example.com " });
    assert.equal(nodes(p.m.tree).filter((x) => x.type === "input").length, 0, "no email box: it's the one just typed");
    assert.match(p.said(), /Send the confirm email again/);
    await p.submit();
    assert.deepEqual(f.calls, [{ type: "signup", email: "ann@example.com", options: { emailRedirectTo: `${ORIGIN}/account` } }]);
    assert.match(p.said(), new RegExp(RESEND_SENT.slice(0, 40)));
    assert.equal(store.values.get(RESEND_LOG_KEY)?.startsWith("["), true, "counted in this browser's storage");
    // Pressed again straight away: the limit answers, nothing sent.
    await p.submit();
    assert.equal(f.calls.length, 1);
    assert.match(p.said(), /You just asked/);
  });
});

test("web part pressed: on /account/confirm it sends the email typed in the box", async () => {
  await withWindow(async () => {
    const f = fakeResend();
    const p = await drawPart(f.api, {});
    const input = nodes(p.m.tree).find((x) => x.type === "input")!;
    (input.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "Bob@Example.com" } });
    await p.submit();
    assert.deepEqual(f.calls, [{ type: "signup", email: "bob@example.com", options: { emailRedirectTo: `${ORIGIN}/account` } }]);
  });
});

test("web part pressed offline: it says it couldn't reach Runout, never that a link is on its way, and the next press goes at once", async () => {
  await withWindow(async (store) => {
    let error: FakeError | null = OFFLINE;
    const calls: unknown[] = [];
    const api: ResendApi = { resend: async (input) => (calls.push(input), { error }) };
    const p = await drawPart(api, { email: "ann@example.com" });
    await p.submit();
    assert.match(p.said(), new RegExp(RESEND_OFFLINE.slice(0, 30)));
    assert.doesNotMatch(p.said(), /on its way/);
    assert.equal(store.values.get(RESEND_LOG_KEY), "[]");
    error = null;
    await p.submit();
    assert.equal(calls.length, 2, "back online, not held back by the failed try");
    assert.match(p.said(), new RegExp(RESEND_SENT.slice(0, 40)));
  });
});
