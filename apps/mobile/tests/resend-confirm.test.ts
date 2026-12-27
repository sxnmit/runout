// "Send the confirm email again" on the phone (decision 0033 D-A11): lib/account-auth.ts
// resendConfirm over a stand-in for supabase-js's auth.resend, the ResendConfirm part pressed for
// real (transpiled with small stand-ins for React Native and a one-file useState), and where the
// screens offer it. Nothing here reaches Supabase or sends an email.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { memoryResendLog, RESEND_OFFLINE, RESEND_SENT } from "@runout/domain/accounts";
import { CONFIRM_LINK, resendConfirm, type ResendApi } from "../lib/account-auth.ts";
import { ME_ROUTES } from "../lib/account.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const T0 = Date.parse("2026-12-27T15:00:00.000Z");

type FakeError = { code?: string; status?: number; name?: string; message?: string };

/** supabase-js 2.x auth.resend's answer when no HTTP reply came (offline): an error with status 0 and no code, not a throw. */
const OFFLINE: FakeError = { name: "AuthRetryableFetchError", message: "Network request failed", status: 0 };

function fakeResend(error: FakeError | null = null) {
  const calls: unknown[] = [];
  const auth: ResendApi = {
    resend: async (input) => {
      calls.push(input);
      return { error };
    },
  };
  return { auth, calls };
}

test("resend: asks for a new sign-up confirm link back to the web account page (the first email's link), for the email trimmed and lower case", async () => {
  const f = fakeResend();
  assert.deepEqual(await resendConfirm(f.auth, { email: " Ann@Example.com " }, memoryResendLog(), T0), { ok: true, message: RESEND_SENT });
  assert.deepEqual(f.calls, [{ type: "signup", email: "ann@example.com", options: { emailRedirectTo: CONFIRM_LINK } }]);
});

test("resend: the same words for no account, a confirmed one and a waiting one; within a minute nothing is sent", async () => {
  for (const error of [null, { code: "user_not_found", status: 404 }, { code: "email_exists", status: 422 }, { code: "over_email_send_rate_limit", status: 429 }]) {
    assert.deepEqual(await resendConfirm(fakeResend(error).auth, { email: "ann@example.com" }, memoryResendLog(), T0), { ok: true, message: RESEND_SENT });
  }
  const log = memoryResendLog();
  const f = fakeResend();
  await resendConfirm(f.auth, { email: "ann@example.com" }, log, T0);
  const again = await resendConfirm(f.auth, { email: "bob@example.com" }, log, T0 + 15_000);
  assert.ok(!again.ok && /Wait 45 seconds/.test(again.message));
  assert.equal(f.calls.length, 1);
});

test("resend offline: the client's no-reply answer says it couldn't reach Runout and isn't counted, so the next tap goes at once", async () => {
  const log = memoryResendLog();
  const off = fakeResend(OFFLINE);
  assert.deepEqual(await resendConfirm(off.auth, { email: "ann@example.com" }, log, T0), { ok: false, message: RESEND_OFFLINE, field: null });
  assert.equal(off.calls.length, 1);
  assert.deepEqual(log.read(), []);
  const on = fakeResend();
  assert.deepEqual(await resendConfirm(on.auth, { email: "ann@example.com" }, log, T0 + 1_000), { ok: true, message: RESEND_SENT });
  assert.deepEqual(log.read(), [T0 + 1_000]);
});

// ---------------------------------------------------------------------------
// The ResendConfirm part, pressed
// ---------------------------------------------------------------------------

type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
type Hooks = { slots: unknown[]; i: number };
let loads = 0;

/** Loads components/account/resend-confirm.tsx with stand-ins, and a fresh lib/account-auth.ts (its own resend log). */
async function loadPart(auth: ResendApi | null) {
  const src = readFileSync(join(root, "components/account/resend-confirm.tsx"), "utf8");
  const out = ts.transpileModule(src, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const dir = mkdtempSync(join(tmpdir(), "resend-part-"));
  const hooks: Hooks = { slots: [], i: 0 };
  const key = `__resendHooks${++loads}`;
  (globalThis as Record<string, unknown>)[key] = { hooks, auth };
  const stub = join(dir, "stub.mjs");
  writeFileSync(
    stub,
    [
      `const h = globalThis[${JSON.stringify(key)}];`,
      "export function useState(init) { const k = h.hooks.i++; if (!(k in h.hooks.slots)) h.hooks.slots[k] = typeof init === 'function' ? init() : init; return [h.hooks.slots[k], (v) => { h.hooks.slots[k] = typeof v === 'function' ? v(h.hooks.slots[k]) : v; }]; }",
      "export function resendAuth() { return h.auth; }",
      ...["Field", "StatusLine", "Button", "Text"].map((n) => `export function ${n}() { return null; }`),
    ].join("\n"),
  );
  const req = createRequire(join(root, "package.json"));
  const real: Record<string, string> = { "@/lib/account-auth": `${pathToFileURL(join(root, "lib/account-auth.ts")).href}?load=${loads}` };
  const stubbed = new Set(["react", "@/components/account/parts", "@/components/ui/button", "@/components/ui/text", "@/lib/use-account"]);
  const unknown: string[] = [];
  const code = out.replace(/from\s+["']([^"']+)["']/g, (_m, spec: string) => {
    if (spec === "react/jsx-runtime") return `from ${JSON.stringify(pathToFileURL(req.resolve("react/jsx-runtime")).href)}`;
    if (real[spec]) return `from ${JSON.stringify(real[spec])}`;
    if (stubbed.has(spec)) return `from ${JSON.stringify(pathToFileURL(stub).href)}`;
    unknown.push(spec);
    return `from ${JSON.stringify(spec)}`;
  });
  assert.deepEqual(unknown, [], "resend-confirm.tsx imports something this test doesn't stand in for");
  const file = join(dir, "part.mjs");
  writeFileSync(file, code);
  const mod = (await import(pathToFileURL(file).href)) as { ResendConfirm: (p: Record<string, unknown>) => El };
  const draw = (props: Record<string, unknown>) => {
    hooks.i = 0;
    return mod.ResendConfirm(props);
  };
  return { draw, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function all(el: unknown, out: El[] = []): El[] {
  if (!el || typeof el !== "object") return out;
  if (Array.isArray(el)) {
    for (const c of el) all(c, out);
    return out;
  }
  const e = el as El;
  out.push(e);
  all(e.props?.children, out);
  return out;
}
const byName = (tree: El, name: string) => all(tree).filter((e) => typeof e.type === "function" && (e.type as { name: string }).name === name);
const press = async (tree: El) => {
  const [button] = byName(tree, "Button");
  await (button.props.onPress as () => Promise<void> | void)();
  await new Promise((r) => setTimeout(r, 0));
};

test("part: with the email from sign-up it is one button; a press sends one resend for that email and shows the same words", async () => {
  const f = fakeResend();
  const p = await loadPart(f.auth);
  try {
    let tree = p.draw({ email: "ann@example.com" });
    assert.equal(byName(tree, "Field").length, 0, "no email box: it's the one just typed");
    const [button] = byName(tree, "Button");
    assert.equal(button.props.disabled, false);
    assert.match(JSON.stringify(button.props.children), /Send the confirm email again/);
    await press(tree);
    assert.deepEqual(f.calls, [{ type: "signup", email: "ann@example.com", options: { emailRedirectTo: CONFIRM_LINK } }]);
    tree = p.draw({ email: "ann@example.com" });
    assert.deepEqual(byName(tree, "StatusLine")[0].props.step, { ok: true, message: RESEND_SENT });
    // A second press straight after: the limit answers, nothing sent.
    await press(tree);
    assert.equal(f.calls.length, 1);
    tree = p.draw({ email: "ann@example.com" });
    const said = byName(tree, "StatusLine")[0].props.step as { ok: boolean; message: string };
    assert.ok(!said.ok && /You just asked/.test(said.message));
  } finally {
    p.cleanup();
  }
});

test("part pressed offline: the status line says it couldn't reach Runout, never that a link is on its way; back online the next tap sends", async () => {
  let error: FakeError | null = OFFLINE;
  const calls: unknown[] = [];
  const auth: ResendApi = { resend: async (input) => (calls.push(input), { error }) };
  const p = await loadPart(auth);
  try {
    let tree = p.draw({ email: "ann@example.com" });
    await press(tree);
    tree = p.draw({ email: "ann@example.com" });
    assert.deepEqual(byName(tree, "StatusLine")[0].props.step, { ok: false, message: RESEND_OFFLINE, field: null });
    assert.equal(byName(tree, "Button")[0].props.disabled, false, "the button can be pressed again");
    error = null;
    await press(tree);
    assert.equal(calls.length, 2, "not held back by the failed try");
    tree = p.draw({ email: "ann@example.com" });
    assert.deepEqual(byName(tree, "StatusLine")[0].props.step, { ok: true, message: RESEND_SENT });
  } finally {
    p.cleanup();
  }
});

test("part: a fast double tap before the screen redraws sends one resend", async () => {
  const f = fakeResend();
  const p = await loadPart(f.auth);
  try {
    const tree = p.draw({ email: "ann@example.com" });
    const [button] = byName(tree, "Button");
    const go = button.props.onPress as () => Promise<void>;
    await Promise.all([go(), go()]);
    assert.equal(f.calls.length, 1);
  } finally {
    p.cleanup();
  }
});

test("part: without an email it asks for one; a bad email sends nothing and says so by the box; a typed one is sent", async () => {
  const f = fakeResend();
  const p = await loadPart(f.auth);
  try {
    let tree = p.draw({});
    const [field] = byName(tree, "Field");
    assert.equal(field.props.label, "The email you signed up with");
    assert.equal(byName(tree, "Button")[0].props.disabled, true, "nothing to send yet");
    (field.props.onChangeText as (v: string) => void)("nope");
    tree = p.draw({});
    await press(tree);
    assert.equal(f.calls.length, 0);
    tree = p.draw({});
    assert.equal(byName(tree, "Field")[0].props.problem, "That doesn't look like an email address");
    assert.equal(byName(tree, "StatusLine")[0].props.step, null, "the problem shows by the box, not twice");
    (byName(tree, "Field")[0].props.onChangeText as (v: string) => void)("Bob@Example.com");
    tree = p.draw({});
    await press(tree);
    assert.deepEqual(f.calls, [{ type: "signup", email: "bob@example.com", options: { emailRedirectTo: CONFIRM_LINK } }]);
  } finally {
    p.cleanup();
  }
});

test("part: with accounts off (no Supabase project) the button can't be pressed and nothing is sent", async () => {
  const p = await loadPart(null);
  try {
    const tree = p.draw({ email: "ann@example.com" });
    assert.equal(byName(tree, "Button")[0].props.disabled, true);
    await press(tree);
  } finally {
    p.cleanup();
  }
});

// ---------------------------------------------------------------------------
// Where the screens offer it
// ---------------------------------------------------------------------------

test("screens: after sign-up the check-your-email screen offers it for the email typed; Sign in links the confirm screen, which asks for the email", () => {
  const signUp = readFileSync(join(root, "app/account/sign-up.tsx"), "utf8");
  assert.match(signUp, /<ResendConfirm email=\{sent\.email\} \/>/);
  assert.match(signUp, /setSent\(\{ message: made\.message, email: form\.email\.trim\(\) \}\);\n\s*setForm\(emptySignUp\(\)\);/, "the email is kept before the form is cleared");
  const signIn = readFileSync(join(root, "app/account/sign-in.tsx"), "utf8");
  assert.match(signIn, /<LinkRow label="Didn't get your confirm email\?" href=\{ME_ROUTES\.confirm\} \/>/);
  assert.equal(ME_ROUTES.confirm, "/account/confirm");
  const confirm = join(root, "app/account/confirm.tsx");
  assert.ok(existsSync(confirm));
  assert.match(readFileSync(confirm, "utf8"), /<ResendConfirm \/>/);
  for (const file of ["app/account/confirm.tsx", "components/account/resend-confirm.tsx"]) assert.doesNotMatch(readFileSync(join(root, file), "utf8"), /\bconsole\s*\./, `${file} logs`);
});
