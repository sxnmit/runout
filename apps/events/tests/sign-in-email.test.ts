// The account page's "Sign-in email" card (decision 0041): the wiring to the account client
// and this browser's storage (lib/sign-in-email.ts), and the card itself, drawn from a
// transpiled copy of components/sign-in-email.tsx with a stand-in JSX runtime so its buttons
// can be pressed in Node. Nothing here reaches a server or Supabase, or sends an email.

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import type { AccountClient } from "@runout/api/account-client";
import { EMAIL_CHANGE_SENT, EMAIL_NOTE_KEY, emailView, loadEmail, NOTHING_CHANGES_YET, sendEmailChange, type EmailSaid, type EmailView } from "@runout/domain/email-change";
import { webEmailDeps, type NoteStorage } from "../lib/sign-in-email.ts";

const ANN = "00000000-0000-4000-8000-0000000000a1";
const NOW = Date.parse("2026-12-25T12:00:00Z");

function fakeClient() {
  const calls: string[] = [];
  const data = { email: "ann@example.com", pending: null as { email: string; sentAt: string } | null };
  const client = {
    signInEmail: async () => (calls.push("read"), { ok: true as const, data }),
    changeEmail: async (email: string) => (calls.push(`change ${email}`), { ok: true as const, data: { ...data, pending: { email, sentAt: new Date(NOW).toISOString() } } }),
    cancelEmailChange: async () => (calls.push("cancel"), { ok: true as const, data }),
  } as unknown as AccountClient;
  return { client, calls };
}

function memoryStorage(): NoteStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

test("webEmailDeps runs the shared steps over the account client and keeps the note under its key in this browser only", async () => {
  const { client, calls } = fakeClient();
  const storage = memoryStorage();
  const deps = webEmailDeps(client, ANN, storage, () => NOW);
  const sent = await sendEmailChange(deps, "New@Example.com", "ann@example.com");
  assert.ok(sent.ok);
  assert.deepEqual(calls, ["change new@example.com"]);
  assert.deepEqual(JSON.parse(storage.map.get(EMAIL_NOTE_KEY)!), { userId: ANN, email: "new@example.com", at: new Date(NOW).toISOString() });
  // Reload: the server marks nothing waiting (as for a taken address); the note still shows it.
  const loaded = await loadEmail(deps);
  assert.ok(loaded.ok && loaded.view.pending?.email === "new@example.com");
  // Without storage (private mode) the steps still run.
  const bare = webEmailDeps(client, ANN, null, () => NOW);
  assert.ok((await sendEmailChange(bare, "other@example.com", "ann@example.com")).ok);
  assert.equal(await bare.note.get(), null);
});

// ---------------------------------------------------------------------------
// The card, pressed
// ---------------------------------------------------------------------------

type Node = { type: unknown; props: Record<string, unknown> & { children?: unknown } };

const here = new URL("..", import.meta.url);
const domainUrl = pathToFileURL(join(new URL("../../../packages/domain/src/email-change.ts", import.meta.url).pathname)).href;

async function loadCard() {
  const source = readFileSync(new URL("components/sign-in-email.tsx", here), "utf8");
  let js = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const dir = mkdtempSync(join(tmpdir(), "sign-in-email-"));
  const stub = (name: string, text: string) => {
    const file = join(dir, name);
    writeFileSync(file, text);
    return pathToFileURL(file).href;
  };
  const runtime = stub("jsx.mjs", "export const Fragment = 'fragment'; export const jsx = (type, props) => ({ type, props }); export const jsxs = jsx;");
  const react = stub("react.mjs", "export const useState = (v) => [v, () => {}]; export const useEffect = () => {}; export const useRef = (v) => ({ current: v });");
  const lib = stub("lib.mjs", "export const browserStorage = () => null; export const webEmailDeps = () => ({});");
  js = js
    .replace(/from "react\/jsx-runtime"/g, `from "${runtime}"`)
    .replace(/from "react"/g, `from "${react}"`)
    .replace(/from "@runout\/domain\/email-change"/g, `from "${domainUrl}"`)
    .replace(/from "@\/lib\/sign-in-email"/g, `from "${lib}"`);
  assert.ok(!/from "[@.][^"]*"/.test(js.replace(/from "file:[^"]*"/g, "")), "every import is replaced");
  const card = stub("card.mjs", js);
  return (await import(card)) as { EmailCard: (props: Record<string, unknown>) => Node };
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
  const found = all(tree).find((n) => n.type === "button" && text(n.props.children) === label);
  assert.ok(found, `a "${label}" button`);
  return found!;
};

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

test("the card shows the sign-in email and a form; Send is off until an address is typed, and the form sends once", async () => {
  const { EmailCard } = await loadCard();
  let { p, pressed } = props();
  let tree = EmailCard(p);
  assert.match(text(tree), /You sign in with ann@example\.com\./);
  assert.equal(button(tree, "Send confirm link").props.disabled, true);
  ({ p, pressed } = props({ typed: "new@example.com" }));
  tree = EmailCard(p);
  assert.equal(button(tree, "Send confirm link").props.disabled, false);
  const input = all(tree).find((n) => n.type === "input")!;
  (input.props.onChange as (e: unknown) => void)({ target: { value: "x@y.co" } });
  const form = all(tree).find((n) => n.type === "form")!;
  let prevented = 0;
  (form.props.onSubmit as (e: unknown) => void)({ preventDefault: () => prevented++ });
  assert.deepEqual(pressed, ["type x@y.co", "send"]);
  assert.equal(prevented, 1);
  assert.equal(all(tree).some((n) => n.type === "button" && text(n.props.children) === "Cancel this change"), false);
  // Busy: Send is off and says so.
  assert.equal(button(EmailCard(props({ typed: "new@example.com", busy: true }).p), "Sending").props.disabled, true);
});

test("a waiting change shows the address, says nothing changes yet, and Cancel calls cancel once; no form meanwhile", async () => {
  const { EmailCard } = await loadCard();
  const view = emailView({ email: "ann@example.com", pending: { email: "new@example.com", sentAt: new Date(NOW).toISOString() } }, null, NOW);
  const { p, pressed } = props({ view, said: { ok: true, message: EMAIL_CHANGE_SENT, field: null } });
  const tree = EmailCard(p);
  const words = text(tree);
  assert.match(words, /Waiting for you to confirm new@example\.com/);
  assert.ok(words.includes(NOTHING_CHANGES_YET));
  assert.ok(words.includes(EMAIL_CHANGE_SENT));
  assert.equal(all(tree).some((n) => n.type === "form"), false);
  (button(tree, "Cancel this change").props.onClick as () => void)();
  assert.deepEqual(pressed, ["cancel"]);
  assert.equal(button(EmailCard(props({ view, busy: true }).p), "Cancel this change").props.disabled, true);
});

test("a problem with the address shows by the field; other refusals and a failed read show as alerts with Try again", async () => {
  const { EmailCard } = await loadCard();
  let tree = EmailCard(props({ typed: "ann@example.com", said: { ok: false, message: "That's already the email you sign in with.", field: "email" } }).p);
  const input = all(tree).find((n) => n.type === "input")!;
  assert.equal(input.props["aria-invalid"], true);
  const alerts = all(tree).filter((n) => n.props.role === "alert");
  assert.deepEqual(alerts.map((a) => text(a.props.children)), ["That's already the email you sign in with."]);

  tree = EmailCard(props({ said: { ok: false, message: "You just asked for a link. Try again in 2 minutes.", field: null } }).p);
  assert.deepEqual(all(tree).filter((n) => n.props.role === "alert").map((a) => text(a.props.children)), ["You just asked for a link. Try again in 2 minutes."]);

  const { p, pressed } = props({ view: null, failed: "Couldn't reach Runout." });
  tree = EmailCard(p);
  assert.equal(all(tree).some((n) => n.type === "form"), false);
  (button(tree, "Try again").props.onClick as () => void)();
  assert.deepEqual(pressed, ["retry"]);
  assert.match(text(EmailCard(props({ view: null }).p)), /Loading/);
});
