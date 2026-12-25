// The "Leagues listed at your hall" card itself (components/hall-leagues.tsx),
// drawn by a small harness: the .tsx is transpiled with TypeScript, React's
// hooks are stand-ins kept in slots, and JSX comes back as plain { type, props }
// objects, so a test can press the card's buttons the way an owner would.
// It pins what source checks can't: one tap on Remove only asks (nothing is
// sent until "Yes, remove it"), and where keyboard focus lands after each step.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import type { HallCall } from "../lib/leagues/hall.ts";
import { hallPath } from "../lib/leagues/hall.ts";
import { hallLeaguesPath, removeWarning, removedNote, type HallLeague } from "../lib/leagues/hall-leagues.ts";

const root = new URL("..", import.meta.url).pathname;

const HALL = "b0000000-0000-4000-8000-000000000001";
const TOKEN = "signed.in.token";
const aces: HallLeague = { id: "11111111-1111-4111-8111-111111111111", name: "Aces League", archived: false, through: "venue" };
const bankers: HallLeague = { id: "22222222-2222-4222-8222-222222222222", name: "Bankers Night", archived: false, through: "hall" };
const cutters: HallLeague = { id: "33333333-3333-4333-8333-333333333333", name: "Cutters", archived: false, through: "hall" };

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
/** Loads the card with stand-ins for react, next/link and the one server call. */
async function loadCard(h: { current: Harness | null }, call: HallCall) {
  const src = readFileSync(join(root, "components/hall-leagues.tsx"), "utf8");
  const js = ts.transpileModule(src, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const g = globalThis as unknown as Record<string, unknown>;
  const n = ++loads;
  g[`__hallHarness${n}`] = h;
  g[`__hallCall${n}`] = call;
  const mod = (body: string) => `data:text/javascript,${encodeURIComponent(body)}`;
  const H = `globalThis.__hallHarness${n}.current`;
  const stubs: Record<string, string> = {
    react: mod(
      `export const useState = (i) => ${H}.useState(i); export const useMemo = (f, d) => ${H}.useMemo(f, d); export const useRef = (i) => ${H}.useRef(i); export const useEffect = (f, d) => ${H}.useEffect(f, d);`,
    ),
    "react/jsx-runtime": mod(`export const jsx = (type, props) => ({ type, props }); export const jsxs = jsx; export const Fragment = "fragment";`),
    "next/link": mod(`export default function Link(props) { return { type: "a", props }; }`),
    "@/lib/leagues/hall": mod(`export const hallCall = (...a) => globalThis.__hallCall${n}(...a);`),
    "@/lib/leagues/hall-leagues": pathToFileURL(join(root, "lib/leagues/hall-leagues.ts")).href,
  };
  const wired = js.replace(/from\s+"([^"]+)"/g, (whole, spec: string) => {
    assert.ok(spec in stubs, `the card imports ${spec}, which the harness doesn't know`);
    return `from "${stubs[spec]}"`;
  });
  return (await import(mod(wired))) as { HallLeagues: (p: { hallId: string; token: string }) => Node | null };
}

type Answer = { ok: true; data: unknown } | { ok: false; code: string; message: string };
const list = (...leagues: HallLeague[]): Answer => ({ ok: true, data: { leagues } });
const LIST = `GET ${hallLeaguesPath(HALL)}`;
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

/**
 * Draws the card for an owner. Each method and path answers from a queue (the
 * last answer repeats); hold: true keeps the DELETE waiting until release().
 */
async function owner(answers: Record<string, Answer[]>, opts: { hold?: boolean } = {}) {
  const sent: string[] = [];
  let release: () => void = () => {};
  const call: HallCall = async <T,>(method: "GET" | "POST" | "DELETE", path: string, o: { signIn?: string | null }) => {
    sent.push(`${method} ${path}`);
    assert.equal(o.signIn, TOKEN);
    if (method === "DELETE" && opts.hold) await new Promise<void>((r) => (release = r));
    const queue = answers[`${method} ${path}`] ?? [{ ok: false, code: "internal", message: "no answer set" }];
    const a = queue.length > 1 ? (queue.shift() as Answer) : queue[0];
    if (!a.ok) return { ok: false, error: { code: a.code as "forbidden", message: a.message, fields: [] } };
    return { ok: true, data: a.data as T };
  };
  const ref: { current: Harness | null } = { current: null };
  const { HallLeagues } = await loadCard(ref, call);
  const h = new Harness(() => HallLeagues({ hallId: HALL, token: TOKEN }));
  ref.current = h;
  h.render();
  await settle();
  const buttons = () => nodes(h.tree).filter((n) => n.type === "button");
  /** The button with these words in the row of this league (or anywhere, with no league). */
  const button = (words: string, league?: HallLeague) => {
    const rows = nodes(h.tree).filter((n) => n.type === "li");
    const scope = league ? rows.find((r) => text(r).includes(league.name)) : h.tree;
    const found = nodes(scope).filter((n) => n.type === "button" && text(n) === words);
    assert.equal(found.length, 1, `one "${words}" button${league ? ` for ${league.name}` : ""}`);
    return found[0];
  };
  const press = async (words: string, league?: HallLeague) => {
    const b = button(words, league);
    assert.notEqual(b.props.disabled, true, `"${words}" is disabled`);
    (b.props.onClick as () => void)();
    await settle();
  };
  const shown = () => text(h.tree);
  return { h, sent, buttons, button, press, shown, release: () => release() };
}

test("one tap on Remove only asks: nothing is sent until Yes, remove it, and the question takes focus", async () => {
  const t = await owner({
    [LIST]: [list(aces, bankers), list(aces)],
    [`DELETE ${hallPath(bankers.id)}`]: [{ ok: true, data: { hall: null } }],
  });
  assert.deepEqual(t.sent, [LIST], "the card reads the list once it is drawn");
  assert.match(t.shown(), /Aces League/);
  assert.match(t.shown(), /Bankers Night/);

  await t.press("Remove", bankers);
  assert.deepEqual(t.sent, [LIST], "one tap on Remove sends nothing");
  assert.match(t.shown(), new RegExp(removeWarning("Bankers Night").replace(/[?.]/g, "\\$&")));
  assert.equal(t.h.focused, "button:Yes, remove it", "the question takes focus");
  t.button("Keep it", bankers);
  t.button("Remove", aces);

  await t.press("Yes, remove it", bankers);
  assert.deepEqual(t.sent, [LIST, `DELETE ${hallPath(bankers.id)}`, LIST], "the yes sends the clear once, then reads the list again");
  assert.doesNotMatch(t.shown(), /Yes, remove it/);
  assert.equal(t.h.focused, "button:Remove Aces League", "focus lands on the row that's left, not the page body");
  assert.match(t.shown(), new RegExp(removedNote("Bankers Night").replace(/\./g, "\\.")));
});

test("Keep it sends nothing and puts focus back on that league's Remove", async () => {
  const t = await owner({ [LIST]: [list(aces, bankers)] });
  await t.press("Remove", aces);
  await t.press("Keep it", aces);
  assert.deepEqual(t.sent, [LIST]);
  assert.equal(nodes(t.h.tree).filter((n) => n.type === "button" && text(n) === "Yes, remove it").length, 0, "the question is closed");
  assert.equal(t.h.focused, "button:Remove Aces League");
  t.button("Remove", aces);
});

test("after a remove, focus moves to the next row, else the row before, else the card's heading", async () => {
  const removing = async (before: HallLeague[], gone: HallLeague) => {
    const t = await owner({ [LIST]: [list(...before), list(...before.filter((l) => l !== gone))], [`DELETE ${hallPath(gone.id)}`]: [{ ok: true, data: { hall: null } }] });
    await t.press("Remove", gone);
    await t.press("Yes, remove it", gone);
    assert.doesNotMatch(t.shown(), new RegExp(`${gone.name}(?! is off)`), "the row is gone");
    return t;
  };
  assert.equal((await removing([aces, bankers, cutters], bankers)).h.focused, "button:Remove Cutters", "the row after the removed one");
  assert.equal((await removing([aces, bankers], bankers)).h.focused, "button:Remove Aces League", "the row before, when the removed one was last");
  const only = await removing([bankers], bankers);
  assert.match(only.shown(), /No league names your hall right now\./);
  assert.equal(only.h.focused, "h2#f-leagues", "no row left: the card's heading");
  const heading = nodes(only.h.tree).find((n) => n.type === "h2");
  assert.equal(heading?.props.tabIndex, -1, "the heading can take focus without joining the tab order");
});

test("a refused remove keeps the row and puts focus back on its Remove", async () => {
  const t = await owner({
    [LIST]: [list(aces, bankers)],
    [`DELETE ${hallPath(bankers.id)}`]: [{ ok: false, code: "forbidden", message: "Nothing was changed." }],
  });
  await t.press("Remove", bankers);
  await t.press("Yes, remove it", bankers);
  assert.deepEqual(t.sent, [LIST, `DELETE ${hallPath(bankers.id)}`]);
  assert.match(t.shown(), /Bankers Night/);
  assert.match(t.shown(), /Nothing was changed\./);
  assert.equal(t.h.focused, "button:Remove Bankers Night");
  t.button("Remove", bankers);
});

test("while a remove is on its way, every Remove and Keep it is disabled and the yes says Removing", async () => {
  const t = await owner({ [LIST]: [list(aces, bankers), list(aces)], [`DELETE ${hallPath(bankers.id)}`]: [{ ok: true, data: { hall: null } }] }, { hold: true });
  await t.press("Remove", bankers);
  const yes = t.button("Yes, remove it", bankers);
  (yes.props.onClick as () => void)();
  await settle();
  assert.equal(t.button("Removing", bankers).props.disabled, true);
  assert.equal(t.button("Keep it", bankers).props.disabled, true);
  assert.equal(t.button("Remove", aces).props.disabled, true, "no second question while one is sending");
  t.release();
  await settle();
  assert.deepEqual(t.sent, [LIST, `DELETE ${hallPath(bankers.id)}`, LIST]);
});
