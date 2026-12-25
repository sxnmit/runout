// The Account screen's "Sign-in email" card on the phone (decision 0042): the wiring to the
// server's /account/email routes through the app's own Api and to the secure store
// (lib/sign-in-email.ts), and the card itself, drawn from a transpiled copy of
// components/account/sign-in-email.tsx with stand-ins for the kit and React, so its buttons
// can be pressed in Node. Nothing here reaches a server or Supabase, or sends an email.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { EMAIL_CHANGE_SENT, EMAIL_NOTE_KEY, emailView, loadEmail, NOTHING_CHANGES_YET, sendEmailChange, cancelEmail, type EmailSaid, type EmailView } from "@runout/domain/email-change";
import { ACCOUNT_SECTIONS } from "../lib/account.ts";
import { createApi } from "../lib/api.ts";
import type { KeyStore } from "../lib/session-store.ts";
import { phoneEmailDeps } from "../lib/sign-in-email.ts";

const ANN = "00000000-0000-4000-8000-0000000000a1";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const NOW = Date.parse("2026-12-25T12:00:00Z");
const BASE = "https://runout-dev.example";

function memoryStore(): KeyStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItemAsync: async (k) => map.get(k) ?? null,
    setItemAsync: async (k, v) => void map.set(k, v),
    deleteItemAsync: async (k) => void map.delete(k),
  };
}

test("phoneEmailDeps calls GET, POST and DELETE /api/v1/account/email with the sign-in and keeps the note in the secure store", async () => {
  const seen: { method: string; url: string; auth: string | null; body: string | null }[] = [];
  let pending: { email: string; sentAt: string } | null = null;
  const fetch = (async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    seen.push({ method: init.method ?? "GET", url, auth: headers.get("authorization"), body: typeof init.body === "string" ? init.body : null });
    if (init.method === "POST") pending = { email: JSON.parse(String(init.body)).email, sentAt: new Date(NOW).toISOString() };
    if (init.method === "DELETE") pending = null;
    return new Response(JSON.stringify({ data: { email: "ann@example.com", pending: init.method === "GET" ? null : pending } }), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof globalThis.fetch;
  const api = createApi({ baseUrl: BASE, getToken: async () => "tok", fetch });
  const store = memoryStore();
  const deps = phoneEmailDeps(api, ANN, store, () => NOW);

  const sent = await sendEmailChange(deps, "New@Example.com", "ann@example.com");
  assert.ok(sent.ok);
  assert.deepEqual(sent.said?.message, EMAIL_CHANGE_SENT);
  assert.deepEqual(JSON.parse(store.map.get(EMAIL_NOTE_KEY)!), { userId: ANN, email: "new@example.com", at: new Date(NOW).toISOString() });
  // The server's reread shows nothing waiting (as for a taken address): the note still does.
  const loaded = await loadEmail(deps);
  assert.ok(loaded.ok && loaded.view.pending?.email === "new@example.com");
  const cancelled = await cancelEmail(deps);
  assert.ok(cancelled.ok && cancelled.view.pending === null);
  assert.equal(store.map.size, 0);
  assert.deepEqual(
    seen.map((s) => [s.method, s.url, s.auth, s.body]),
    [
      ["POST", `${BASE}/api/v1/account/email`, "Bearer tok", JSON.stringify({ email: "new@example.com" })],
      ["GET", `${BASE}/api/v1/account/email`, "Bearer tok", null],
      ["DELETE", `${BASE}/api/v1/account/email`, "Bearer tok", null],
    ],
  );

  // Signed out: nothing is sent (the Api refuses without a token), and the words say why.
  const out = phoneEmailDeps(createApi({ baseUrl: BASE, getToken: async () => null, fetch }), ANN, memoryStore(), () => NOW);
  const before = seen.length;
  const r = await sendEmailChange(out, "new@example.com", "ann@example.com");
  assert.equal(r.ok, false);
  assert.equal(seen.length, before);
});

test("the Account screen has the Sign-in email section right after what Runout keeps", () => {
  assert.deepEqual(ACCOUNT_SECTIONS.slice(0, 2), ["facts", "email"]);
  const screen = readFileSync(join(root, "app/account/index.tsx"), "utf8");
  assert.match(screen, /email: <SignInEmail key="email" userId=\{account\.userId\} \/>/);
});

// ---------------------------------------------------------------------------
// The card, pressed
// ---------------------------------------------------------------------------

type Node = { type: unknown; props: Record<string, unknown> & { children?: unknown } };

const domainUrl = pathToFileURL(join(root, "../../packages/domain/src/email-change.ts")).href;

async function loadCard() {
  const source = readFileSync(join(root, "components/account/sign-in-email.tsx"), "utf8");
  let js = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const dir = mkdtempSync(join(tmpdir(), "phone-sign-in-email-"));
  const stub = (name: string, text: string) => {
    const file = join(dir, name);
    writeFileSync(file, text);
    return pathToFileURL(file).href;
  };
  const names = (list: string[]) => list.map((n) => `export const ${n} = "${n}";`).join(" ");
  const stubs: Record<string, string> = {
    "react/jsx-runtime": stub("jsx.mjs", "export const Fragment = 'fragment'; export const jsx = (type, props) => ({ type, props }); export const jsxs = jsx;"),
    react: stub("react.mjs", "export const useState = (v) => [v, () => {}]; export const useEffect = () => {}; export const useRef = (v) => ({ current: v });"),
    "react-native": stub("rn.mjs", names(["View"])),
    "@runout/domain/email-change": domainUrl,
    "@/components/account/parts": stub("parts.mjs", names(["Field", "StatusLine"])),
    "@/components/ui/button": stub("button.mjs", names(["Button"])),
    "@/components/ui/card": stub("card.mjs", names(["Card", "CardContent", "CardDescription", "CardHeader", "CardTitle"])),
    "@/components/ui/text": stub("text.mjs", names(["Text"])),
    "@/lib/api": stub("api.mjs", "export const api = {};"),
    "@/lib/device-store": stub("store.mjs", "export const deviceStore = () => ({});"),
    "@/lib/sign-in-email": stub("lib.mjs", "export const phoneEmailDeps = () => ({});"),
  };
  js = js.replace(/from "([^"]+)"/g, (whole, spec: string) => {
    assert.ok(stubs[spec], `a stand-in for ${spec}`);
    return `from "${stubs[spec]}"`;
  });
  return (await import(stub("sign-in-email-card.mjs", js))) as { EmailCard: (props: Record<string, unknown>) => Node };
}

const kids = (n: unknown): unknown[] => {
  if (n === null || n === undefined || n === false) return [];
  if (Array.isArray(n)) return n.flatMap(kids);
  return [n];
};
function all(n: unknown): Node[] {
  return kids(n).flatMap((c) => (typeof c === "object" ? [c as Node, ...all((c as Node).props.children)] : []));
}
const text = (n: unknown): string => kids(n).map((c) => (typeof c === "string" || typeof c === "number" ? String(c) : typeof c === "object" ? text((c as Node).props.children) : "")).join("");
const button = (tree: Node, label: string) => {
  const found = all(tree).find((n) => n.type === "Button" && text(n.props.children) === label);
  assert.ok(found, `a "${label}" button`);
  return found!;
};
const has = (tree: Node, label: string) => all(tree).some((n) => n.type === "Button" && text(n.props.children) === label);

function props(over: Partial<{ view: EmailView | null; failed: string | null; said: EmailSaid | null; busy: boolean; typed: string }> = {}) {
  const pressed: string[] = [];
  return {
    pressed,
    p: {
      view: emailView({ email: "ann@example.com", pending: null }, null, NOW),
      failed: null,
      said: null,
      busy: false,
      typed: "",
      onType: (v: string) => pressed.push(`type ${v}`),
      onSend: () => pressed.push("send"),
      onCancel: () => pressed.push("cancel"),
      onRetry: () => pressed.push("retry"),
      ...over,
    },
  };
}

test("the card shows the sign-in email and a field; Send is off until an address is typed and sends once, from the button or Return", async () => {
  const { EmailCard } = await loadCard();
  let tree = EmailCard(props().p);
  assert.match(text(tree), /You sign in with ann@example\.com\./);
  assert.equal(button(tree, "Send confirm link").props.disabled, true);
  const { p, pressed } = props({ typed: "new@example.com" });
  tree = EmailCard(p);
  const field = all(tree).find((n) => n.type === "Field")!;
  assert.equal(field.props.label, "New email");
  assert.equal(field.props.keyboardType, "email-address");
  assert.equal(field.props.autoCapitalize, "none");
  (field.props.onChangeText as (v: string) => void)("x@y.co");
  const send = button(tree, "Send confirm link");
  assert.equal(send.props.disabled, false);
  (send.props.onPress as () => void)();
  (field.props.onSubmitEditing as () => void)();
  assert.deepEqual(pressed, ["type x@y.co", "send", "send"]);
  assert.equal(has(tree, "Cancel this change"), false);
  assert.equal(button(EmailCard(props({ typed: "new@example.com", busy: true }).p), "Sending").props.disabled, true);
});

test("a waiting change shows the address, says nothing changes yet, and Cancel calls cancel once; no field meanwhile", async () => {
  const { EmailCard } = await loadCard();
  const view = emailView({ email: "ann@example.com", pending: { email: "new@example.com", sentAt: new Date(NOW).toISOString() } }, null, NOW);
  const { p, pressed } = props({ view, said: { ok: true, message: EMAIL_CHANGE_SENT, field: null } });
  const tree = EmailCard(p);
  assert.match(text(tree), /Waiting for you to confirm new@example\.com/);
  assert.ok(text(tree).includes(NOTHING_CHANGES_YET));
  assert.deepEqual(all(tree).find((n) => n.type === "StatusLine")?.props.step, { ok: true, message: EMAIL_CHANGE_SENT });
  assert.equal(all(tree).some((n) => n.type === "Field"), false);
  (button(tree, "Cancel this change").props.onPress as () => void)();
  assert.deepEqual(pressed, ["cancel"]);
  assert.equal(button(EmailCard(props({ view, busy: true }).p), "Cancel this change").props.disabled, true);
});

test("a problem with the address shows under the field; other refusals on the status line; a failed read offers Try again", async () => {
  const { EmailCard } = await loadCard();
  let tree = EmailCard(props({ typed: "ann@example.com", said: { ok: false, message: "That's already the email you sign in with.", field: "email" } }).p);
  assert.equal(all(tree).find((n) => n.type === "Field")?.props.problem, "That's already the email you sign in with.");
  assert.equal(all(tree).find((n) => n.type === "StatusLine")?.props.step, null);

  tree = EmailCard(props({ said: { ok: false, message: "You just asked for a link. Try again in 2 minutes.", field: null } }).p);
  assert.equal(all(tree).find((n) => n.type === "Field")?.props.problem, null);
  assert.deepEqual(all(tree).find((n) => n.type === "StatusLine")?.props.step, { ok: false, message: "You just asked for a link. Try again in 2 minutes." });

  const { p, pressed } = props({ view: null, failed: "Couldn't reach Runout." });
  tree = EmailCard(p);
  assert.equal(all(tree).some((n) => n.type === "Field"), false);
  (button(tree, "Try again").props.onPress as () => void)();
  assert.deepEqual(pressed, ["retry"]);
  assert.match(text(EmailCard(props({ view: null }).p)), /Loading/);
});
