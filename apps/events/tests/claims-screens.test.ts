// Claiming past results on the web (decision 0046): the director's claim code on a
// walk-in's Players tab row (components/claim-code.tsx), the player's claim form on the
// account page (components/claim-past-results.tsx) and an admin's "Remove link" on an
// audit entry (components/remove-link.tsx), each drawn by a small harness (the .tsx is
// transpiled, React's hooks are stand-ins in slots, JSX comes back as { type, props })
// and pressed the way a person would. It pins what source checks can't: a code that
// can't be one is never sent, one tap on a remove only asks, a code leaves the screen on
// Done and when it runs out, and where focus lands. The wiring is read from the source.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import {
  ADMIN_LINK_GONE,
  ADMIN_LINK_REMOVED,
  CLAIM_CODE_HOW,
  CLAIM_LINK_REMOVED,
  CLAIM_REMOVE_CONFIRM,
  CLAIM_WRONG,
  claimAlready,
  claimLinked,
} from "@runout/domain/claims";
import { linkInEntry, REMOVE_LINK_QUESTION } from "../lib/admin/audit.ts";
import type { AuditEntry } from "@runout/api/account-contract";

// A shown code clears itself when it runs out (15 minutes): those timers must not keep this file running.
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
  const t = realSetTimeout(fn, ms, ...rest);
  if ((ms ?? 0) > 1000) (t as unknown as { unref?: () => void }).unref?.();
  return t;
}) as typeof setTimeout;

const root = new URL("..", import.meta.url).pathname;
const read = (path: string) => readFileSync(join(root, path), "utf8");

type Node = { type: unknown; props: Record<string, unknown> };
type Effect = { deps: unknown[] | undefined; run: () => void | (() => void) };

/** React stand-in: hooks in slots, a render that runs changed effects after it. */
class Harness {
  slots: unknown[] = [];
  at = 0;
  pending: { slot: number; effect: Effect }[] = [];
  tree: Node | null = null;
  focused: string | null = null;
  rendering = false;
  again = false;
  draw: () => Node | null;
  constructor(draw: () => Node | null) {
    this.draw = draw;
  }

  useState<T>(init: T | (() => T)): [T, (v: T | ((p: T) => T)) => void] {
    const slot = this.at++;
    if (!(slot in this.slots)) this.slots[slot] = typeof init === "function" ? (init as () => T)() : init;
    const set = (v: T | ((p: T) => T)) => {
      this.slots[slot] = typeof v === "function" ? (v as (p: T) => T)(this.slots[slot] as T) : v;
      this.render();
    };
    return [this.slots[slot] as T, set];
  }
  useMemo<T>(make: () => T, deps: unknown[]): T {
    const slot = this.at++;
    const held = this.slots[slot] as { deps: unknown[]; value: T } | undefined;
    if (held && same(held.deps, deps)) return held.value;
    const value = make();
    this.slots[slot] = { deps, value };
    return value;
  }
  useRef<T>(init: T): { current: T } {
    const slot = this.at++;
    if (!(slot in this.slots)) this.slots[slot] = { current: init };
    return this.slots[slot] as { current: T };
  }
  useEffect(run: Effect["run"], deps?: unknown[]) {
    const slot = this.at++;
    const held = this.slots[slot] as { deps: unknown[] | undefined } | undefined;
    if (!held || !deps || !same(held.deps ?? [], deps)) this.pending.push({ slot, effect: { deps, run } });
  }

  render() {
    if (this.rendering) {
      this.again = true;
      return;
    }
    this.rendering = true;
    do {
      this.again = false;
      this.at = 0;
      this.pending = [];
      this.tree = this.draw();
      this.attachRefs(this.tree);
      for (const { slot, effect } of this.pending) {
        this.slots[slot] = { deps: effect.deps };
        effect.run();
      }
    } while (this.again);
    this.rendering = false;
  }

  /** Gives each ref a stand-in element whose focus() records what got focus. */
  attachRefs(n: unknown) {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach((c) => this.attachRefs(c));
    const node = n as Node;
    const ref = node.props?.ref;
    if (ref) {
      const el = { focus: () => (this.focused = label(node)) };
      if (typeof ref === "function") ref(el);
      else (ref as { current: unknown }).current = el;
    }
    this.attachRefs(node.props?.children);
  }
}

const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x, i) => Object.is(x, b[i]));

/** Every node in the tree, depth first. */
function nodes(n: unknown, out: Node[] = []): Node[] {
  if (!n || typeof n !== "object") return out;
  if (Array.isArray(n)) {
    n.forEach((c) => nodes(c, out));
    return out;
  }
  out.push(n as Node);
  nodes((n as Node).props?.children, out);
  return out;
}
function text(n: unknown): string {
  if (n === null || n === undefined || typeof n === "boolean") return "";
  if (typeof n === "string" || typeof n === "number") return String(n);
  if (Array.isArray(n)) return n.map(text).join("");
  return text((n as Node).props?.children);
}
/** How a focused element is named in asserts: "button:<its label or text>" or "h2#<id>". */
function label(n: Node): string {
  if (n.type === "button") return `button:${String(n.props["aria-label"] ?? text(n))}`;
  return `${String(n.type)}#${String(n.props.id ?? "")}`;
}


let loads = 0;
/** Loads one component file with stand-ins for react, its CSS and the calls named in `calls`. */
async function load<T>(file: string, h: { current: Harness | null }, calls: Record<string, string> = {}): Promise<T> {
  const js = ts.transpileModule(read(file), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const g = globalThis as unknown as Record<string, unknown>;
  const n = ++loads;
  g[`__claimHarness${n}`] = h;
  const mod = (body: string) => `data:text/javascript,${encodeURIComponent(body)}`;
  const H = `globalThis.__claimHarness${n}.current`;
  const stubs: Record<string, string> = {
    react: mod(
      `export const useState = (i) => ${H}.useState(i); export const useMemo = (f, d) => ${H}.useMemo(f, d); export const useRef = (i) => ${H}.useRef(i); export const useEffect = (f, d) => ${H}.useEffect(f, d);`,
    ),
    "react/jsx-runtime": mod(`export const jsx = (type, props) => ({ type, props }); export const jsxs = jsx; export const Fragment = "fragment";`),
    "@/app/claims.css": mod(""),
    "@runout/domain/claims": pathToFileURL(join(root, "../../packages/domain/src/claims.ts")).href,
    "@/lib/admin/audit": pathToFileURL(join(root, "lib/admin/audit.ts")).href,
    ...Object.fromEntries(Object.entries(calls).map(([spec, body]) => [spec, mod(body.replaceAll("$N", String(n)))])),
  };
  const wired = js.replace(/from\s+"([^"]+)"/g, (whole, spec: string) => {
    assert.ok(spec in stubs, `${file} imports ${spec}, which the harness doesn't know`);
    return `from "${stubs[spec]}"`;
  }).replace(/^import\s+"([^"]+)";$/gm, (whole, spec: string) => {
    assert.ok(spec in stubs, `${file} imports ${spec}, which the harness doesn't know`);
    return `import "${stubs[spec]}";`;
  });
  return (await import(mod(wired))) as T;
}

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

function screen(h: Harness) {
  const buttons = (words: string) => nodes(h.tree).filter((n) => n.type === "button" && text(n) === words);
  const press = async (words: string) => {
    const found = buttons(words);
    assert.equal(found.length, 1, `one "${words}" button`);
    assert.notEqual(found[0].props.disabled, true, `"${words}" is disabled`);
    (found[0].props.onClick as () => void)();
    await settle();
  };
  return { buttons, press, all: () => text(h.tree) };
}

// ---------------------------------------------------------------------------
// The player's claim form
// ---------------------------------------------------------------------------

type ClaimAnswer = { ok: true; data: { playerId: string; name: string; already: boolean } } | { ok: false; code: string; message: string; field: string | null; status: number };

async function claimForm(answers: ClaimAnswer[], opts: { hold?: boolean } = {}) {
  const sent: string[] = [];
  let linked = 0;
  let release: () => void = () => {};
  const claim = async (code: string) => {
    sent.push(code);
    if (opts.hold) await new Promise<void>((r) => (release = r));
    return answers.length > 1 ? (answers.shift() as ClaimAnswer) : answers[0];
  };
  const ref: { current: Harness | null } = { current: null };
  const { ClaimPastResults, NOT_A_CODE } = await load<{ ClaimPastResults: (p: object) => Node; NOT_A_CODE: string }>("components/claim-past-results.tsx", ref);
  const h = new Harness(() => ClaimPastResults({ claim, onLinked: () => linked++ }));
  ref.current = h;
  h.render();
  const input = () => nodes(h.tree).find((n) => n.type === "input") as Node;
  const type = (value: string) => (input().props.onChange as (e: { target: { value: string } }) => void)({ target: { value } });
  const submit = async () => {
    const form = nodes(h.tree).find((n) => n.type === "form") as Node;
    (form.props.onSubmit as (e: { preventDefault(): void }) => void)({ preventDefault() {} });
    await settle();
  };
  return { h, sent, linked: () => linked, input, type, submit, release: () => release(), NOT_A_CODE, ...screen(h) };
}

const WILL = { playerId: "33333333-3333-4333-8333-333333333333", name: "Walk In Will", already: false };

test("the claim form: a code that can't be one is never sent; a good one is sent once as typed, and the record shows", async () => {
  const f = await claimForm([{ ok: true, data: WILL }]);
  assert.equal(f.buttons("Claim")[0].props.disabled, true, "nothing typed: Claim is off");
  f.type("ABCD-EFG0");
  await f.submit();
  assert.deepEqual(f.sent, [], "a 0 can't be in a code: not sent");
  assert.match(f.all(), new RegExp(f.NOT_A_CODE));
  assert.equal(f.input().props["aria-invalid"], true);

  f.type("abcd-efgh");
  await f.submit();
  assert.deepEqual(f.sent, ["abcd-efgh"], "sent once, as typed (the server reads case and dashes the same)");
  assert.match(f.all(), new RegExp(claimLinked("Walk In Will").replace(/[.']/g, ".")));
  assert.equal(f.input().props.value, "", "the box is cleared");
  assert.equal(f.linked(), 1, "the account is read again");
  assert.doesNotMatch(f.all(), new RegExp(f.NOT_A_CODE));
});

test("the claim form: the server's refusal is shown, nothing is read again; already yours says so", async () => {
  const f = await claimForm([{ ok: false, code: "not-found", message: CLAIM_WRONG, field: "code", status: 404 }, { ok: true, data: { ...WILL, already: true } }]);
  f.type("ZZZZ-ZZZZ");
  await f.submit();
  assert.match(f.all(), /That code doesn't work/);
  assert.equal(f.linked(), 0);
  assert.equal(f.input().props.value, "ZZZZ-ZZZZ", "kept, to fix a typo");
  await f.submit();
  assert.match(f.all(), new RegExp(claimAlready("Walk In Will")));
});

test("the claim form: a second submit while the first is on its way sends nothing", async () => {
  const f = await claimForm([{ ok: true, data: WILL }], { hold: true });
  f.type("ABCDEFGH");
  await f.submit();
  await f.submit();
  assert.deepEqual(f.sent, ["ABCDEFGH"]);
  assert.equal(f.buttons("Claiming…")[0].props.disabled, true);
  f.release();
  await settle();
  assert.equal(f.linked(), 1);
});

// ---------------------------------------------------------------------------
// The director's claim code
// ---------------------------------------------------------------------------

type DirectorAnswer = { ok: true; value: unknown } | { ok: false; error: string };

async function claimCode(opts: { make?: DirectorAnswer[]; remove?: DirectorAnswer[] } = {}) {
  const g = globalThis as unknown as Record<string, unknown>;
  const sent: string[] = [];
  const make = opts.make ?? [{ ok: true, value: { code: "ABCDEFGH", name: "Walk In Will", expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() } }];
  const remove = opts.remove ?? [{ ok: true, value: { removed: true } }];
  const next = (q: DirectorAnswer[]) => (q.length > 1 ? (q.shift() as DirectorAnswer) : q[0]);
  const id = String(++loads + 1000);
  g[`__claimCalls${id}`] = {
    make: async (...a: string[]) => (sent.push(`make ${a.join(" ")}`), next(make)),
    remove: async (...a: string[]) => (sent.push(`remove ${a.join(" ")}`), next(remove)),
  };
  const ref: { current: Harness | null } = { current: null };
  const { ClaimCode, CODE_RAN_OUT } = await load<{ ClaimCode: (p: object) => Node; CODE_RAN_OUT: string }>("components/claim-code.tsx", ref, {
    "@/lib/signup-api": `export const makeClaimCode = (...a) => globalThis.__claimCalls${id}.make(...a); export const removeClaim = (...a) => globalThis.__claimCalls${id}.remove(...a);`,
  });
  const h = new Harness(() => ClaimCode({ eventId: "claim001", entryId: "p1", name: "Walk In Will", directorKey: "k".repeat(24) }));
  ref.current = h;
  h.render();
  return { h, sent, CODE_RAN_OUT, ...screen(h) };
}

test("the director's claim code: one tap makes a code, shown large with its words; focus goes to it", async () => {
  const d = await claimCode();
  assert.equal(d.buttons("Claim code")[0].props["aria-label"], "Claim code for Walk In Will");
  await d.press("Claim code");
  assert.deepEqual(d.sent, [`make claim001 ${"k".repeat(24)} p1`]);
  const code = nodes(d.h.tree).find((n) => n.props.className === "claim-code") as Node;
  assert.equal(text(code), "ABCD-EFGH");
  assert.equal(code.props["aria-label"], "Claim code A B C D E F G H", "read out one character at a time");
  assert.equal(d.h.focused, "p#");
  assert.ok(d.all().includes(CLAIM_CODE_HOW));
  assert.match(d.all(), /Works until /);
});

test("the director's claim code: Done takes the code off the screen and focus back to the button; New code asks again", async () => {
  const d = await claimCode({
    make: [
      { ok: true, value: { code: "ABCDEFGH", name: "Walk In Will", expiresAt: new Date(Date.now() + 900_000).toISOString() } },
      { ok: true, value: { code: "JKLMNPQR", name: "Walk In Will", expiresAt: new Date(Date.now() + 900_000).toISOString() } },
    ],
  });
  await d.press("Claim code");
  await d.press("New code");
  assert.match(d.all(), /JKLM-NPQR/);
  assert.doesNotMatch(d.all(), /ABCD-EFGH/);
  await d.press("Done");
  assert.doesNotMatch(d.all(), /JKLM-NPQR/, "gone from the screen");
  assert.equal(d.h.focused, "button:Claim code for Walk In Will");
  assert.equal(d.sent.length, 2);
});

test("the director's claim code: one tap on Remove account link only asks; Keep it sends nothing; yes removes once", async () => {
  const d = await claimCode();
  await d.press("Claim code");
  await d.press("Remove account link");
  assert.equal(d.sent.filter((s) => s.startsWith("remove")).length, 0, "the first tap only asks");
  assert.ok(d.all().includes(CLAIM_REMOVE_CONFIRM));
  await d.press("Keep it");
  assert.equal(d.sent.filter((s) => s.startsWith("remove")).length, 0);
  await d.press("Remove account link");
  await d.press("Yes, remove the link");
  assert.deepEqual(d.sent.filter((s) => s.startsWith("remove")), [`remove claim001 ${"k".repeat(24)} p1`]);
  assert.ok(d.all().includes(CLAIM_LINK_REMOVED));
  assert.doesNotMatch(d.all(), /ABCD-EFGH/, "the code goes too (the server stopped it)");
});

test("the director's claim code: a code that runs out leaves the screen; a refusal is shown as an alert", async () => {
  const d = await claimCode({ make: [{ ok: true, value: { code: "ABCDEFGH", name: "Walk In Will", expiresAt: new Date(Date.now() + 500).toISOString() } }] });
  await d.press("Claim code");
  assert.match(d.all(), /ABCD-EFGH/);
  await new Promise((r) => setTimeout(r, 650));
  await settle();
  assert.doesNotMatch(d.all(), /ABCD-EFGH/);
  assert.ok(d.all().includes(d.CODE_RAN_OUT));

  const refused = await claimCode({ make: [{ ok: false, error: "This player signed up with a phone." }] });
  await refused.press("Claim code");
  const alert = nodes(refused.h.tree).find((n) => n.props.role === "alert") as Node;
  assert.equal(text(alert), "This player signed up with a phone.");
});

// ---------------------------------------------------------------------------
// The admin's Remove link
// ---------------------------------------------------------------------------

async function removeLink(answer: { ok: true; data: unknown } | { ok: false; code: string; message: string }) {
  const sent: string[] = [];
  const ref: { current: Harness | null } = { current: null };
  const { RemoveLink } = await load<{ RemoveLink: (p: object) => Node }>("components/remove-link.tsx", ref);
  const client = { adminUnlinkPlayer: async (u: string, p: string) => (sent.push(`${u} ${p}`), answer) };
  const h = new Harness(() => RemoveLink({ client, link: { userId: "u1", playerId: "p1" } }));
  ref.current = h;
  h.render();
  return { h, sent, ...screen(h) };
}

test("an admin's Remove link: the first tap only asks; Keep it sends nothing; yes removes once and says so", async () => {
  const a = await removeLink({ ok: true, data: { removed: true } });
  await a.press("Remove link");
  assert.deepEqual(a.sent, []);
  assert.ok(a.all().includes(REMOVE_LINK_QUESTION));
  await a.press("Keep it");
  assert.deepEqual(a.sent, []);
  await a.press("Remove link");
  await a.press("Yes, remove it");
  assert.deepEqual(a.sent, ["u1 p1"]);
  assert.equal(a.all(), ADMIN_LINK_REMOVED);
  const gone = await removeLink({ ok: false, code: "not-found", message: "x" });
  await gone.press("Remove link");
  await gone.press("Yes, remove it");
  assert.equal(gone.all(), ADMIN_LINK_GONE);
});

test("linkInEntry: only a link or a claim entry, read from its own ids", () => {
  const entry = (action: string, subject: string | null, detail: unknown): AuditEntry => ({ id: 1, at: "2026-12-25T00:00:00Z", actor: null, subject, action, detail, actorName: null, subjectName: null });
  const U = "00000000-0000-4000-8000-0000000000A1";
  const P = "33333333-3333-4333-8333-333333333333";
  assert.deepEqual(linkInEntry(entry("player.claimed", U, { playerId: P, eventId: "e" })), { userId: U.toLowerCase(), playerId: P });
  assert.deepEqual(linkInEntry(entry("player.linked", U, { playerId: P })), { userId: U.toLowerCase(), playerId: P });
  for (const e of [
    entry("player.claim_code_issued", null, { playerId: P }),
    entry("player.link_removed", U, { playerId: P }),
    entry("player.claimed", null, { playerId: P }),
    entry("player.claimed", U, { playerId: "not an id" }),
    entry("player.claimed", U, null),
  ]) {
    assert.equal(linkInEntry(e), null, e.action);
  }
});

test("wiring: the Players tab shows a claim code only for typed-in walk-ins of an event on the server; the account and audit pages carry theirs", () => {
  const director = read("components/director.tsx");
  assert.match(director, /\{loadSignups && directorKey && isClaimableEntry\(p\) && <ClaimCode eventId=\{t\.id\} entryId=\{p\.id\} name=\{p\.name\} directorKey=\{directorKey\} \/>\}/);
  assert.match(director, /<PlayersTab\s+directorKey=\{saved\.key\}/);
  const account = read("components/account.tsx");
  assert.match(account, /<ClaimPastResults claim=\{client\.claimPlayer\} onLinked=/);
  const admin = read("components/admin.tsx");
  assert.match(admin, /\{linkInEntry\(e\) && <RemoveLink client=\{client\} link=\{linkInEntry\(e\)!\} \/>\}/);
  // The code is never kept on the device.
  for (const file of ["components/claim-code.tsx", "components/claim-past-results.tsx"]) {
    assert.doesNotMatch(read(file), /localStorage|sessionStorage|indexedDB/, file);
  }
});
