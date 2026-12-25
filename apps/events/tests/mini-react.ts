// A small React stand-in for pressing web screens in Node (not a test file:
// turbo runs tests/*.test.ts only). Each function component keeps its own
// hooks, keyed by where it sits in the tree, so a list that grows or shrinks
// doesn't shift another component's state. Effects run after each render,
// again only when their deps change, with cleanups; useSyncExternalStore
// subscribes once per component and draws again when the store says so.
// Files are transpiled with TypeScript and their imports swapped for stubs
// (data: URLs) or real files.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

export type El = { type: unknown; props: Record<string, unknown> };
type Effect = { deps?: unknown[]; cleanup?: void | (() => void) };
type Instance = { slots: unknown[]; at: number; alive: boolean };

const same = (a: unknown[] | undefined, b: unknown[] | undefined) => !!a && !!b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));

export class Mini {
  instances = new Map<string, Instance>();
  cur: Instance | null = null;
  pending: { inst: Instance; slot: number; run: () => void | (() => void); deps?: unknown[] }[] = [];
  tree: unknown = null;
  rendering = false;
  again = false;
  root: () => El;
  constructor(root: () => El) {
    this.root = root;
  }

  private slot<T>(init: () => T): { inst: Instance; i: number; value: T } {
    const inst = this.cur;
    assert.ok(inst, "a hook was called outside a component");
    const i = inst.at++;
    if (!(i in inst.slots)) inst.slots[i] = init();
    return { inst, i, value: inst.slots[i] as T };
  }

  useState<T>(init: T | (() => T)): [T, (v: T | ((p: T) => T)) => void] {
    const { inst, i, value } = this.slot(() => (typeof init === "function" ? (init as () => T)() : init));
    const set = (v: T | ((p: T) => T)) => {
      if (!inst.alive) return;
      const next = typeof v === "function" ? (v as (p: T) => T)(inst.slots[i] as T) : v;
      if (Object.is(next, inst.slots[i])) return;
      inst.slots[i] = next;
      this.render();
    };
    return [value, set];
  }
  useRef<T>(init: T) {
    return this.slot(() => ({ current: init })).value;
  }
  useMemo<T>(make: () => T, deps: unknown[]): T {
    const { inst, i, value } = this.slot<{ deps?: unknown[]; v?: T }>(() => ({}));
    if (same(value.deps, deps)) return value.v as T;
    const v = make();
    inst.slots[i] = { deps, v };
    return v;
  }
  useCallback<T>(fn: T, deps: unknown[]): T {
    return this.useMemo(() => fn, deps);
  }
  useEffect(run: () => void | (() => void), deps?: unknown[]) {
    const { inst, i, value } = this.slot<Effect>(() => ({}));
    if (deps && same(value.deps, deps)) return;
    this.pending.push({ inst, slot: i, run, deps });
  }
  useSyncExternalStore<T>(subscribe: (l: () => void) => () => void, get: () => T): T {
    const { value } = this.slot<{ unsub?: () => void }>(() => ({}));
    if (!value.unsub) value.unsub = subscribe(() => this.render());
    return get();
  }

  render() {
    if (this.rendering) {
      this.again = true;
      return;
    }
    this.rendering = true;
    try {
      do {
        this.again = false;
        this.pending = [];
        const seen = new Set<string>();
        this.tree = this.expand(this.root(), "r", seen);
        for (const [k, inst] of this.instances) {
          if (seen.has(k)) continue;
          inst.alive = false;
          for (const s of inst.slots) {
            const e = s as Effect & { unsub?: () => void };
            if (e && typeof e === "object" && typeof e.cleanup === "function") e.cleanup();
            if (e && typeof e === "object" && typeof e.unsub === "function") e.unsub();
          }
          this.instances.delete(k);
        }
        for (const p of this.pending) {
          const held = p.inst.slots[p.slot] as Effect;
          if (typeof held.cleanup === "function") held.cleanup();
          p.inst.slots[p.slot] = { deps: p.deps, cleanup: p.run() };
        }
      } while (this.again);
    } finally {
      this.rendering = false;
    }
  }

  private expand(node: unknown, path: string, seen: Set<string>): unknown {
    if (Array.isArray(node)) return node.map((c, i) => this.expand(c, `${path}[${isEl(c) && c.props.key !== undefined ? `k${String(c.props.key)}` : i}]`, seen));
    if (!isEl(node)) return node;
    if (typeof node.type === "function") {
      const fn = node.type as (p: Record<string, unknown>) => unknown;
      // A key changes who this is, as in React: a new key starts a new component, in a list or not.
      const key = `${path}/${fn.name}${node.props.key !== undefined ? `#${String(node.props.key)}` : ""}`;
      seen.add(key);
      let inst = this.instances.get(key);
      if (!inst) this.instances.set(key, (inst = { slots: [], at: 0, alive: true }));
      const prev = this.cur;
      this.cur = inst;
      inst.at = 0;
      let out: unknown;
      try {
        out = fn(node.props);
      } finally {
        this.cur = prev;
      }
      return this.expand(out, key, seen);
    }
    return { type: node.type, props: { ...node.props, children: this.expand(node.props.children, `${path}/${String(node.type)}`, seen) } };
  }
}

export const isEl = (v: unknown): v is El => typeof v === "object" && v !== null && "type" in v && "props" in v;

export function nodes(n: unknown, out: El[] = []): El[] {
  if (Array.isArray(n)) n.forEach((c) => nodes(c, out));
  else if (isEl(n)) {
    out.push(n);
    nodes(n.props.children, out);
  }
  return out;
}
export function text(n: unknown): string {
  if (n === null || n === undefined || typeof n === "boolean") return "";
  if (typeof n === "string" || typeof n === "number") return String(n);
  if (Array.isArray(n)) return n.map(text).join("");
  return isEl(n) ? text(n.props.children) : "";
}

export const settle = async (rounds = 8) => {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
};

const root = new URL("..", import.meta.url).pathname;
export const dataUrl = (body: string) => `data:text/javascript,${encodeURIComponent(body)}`;
export const fileUrl = (rel: string) => pathToFileURL(join(root, rel)).href;

let mounts = 0;
/** A react stub whose hooks go to whichever Mini `holder.current` is. */
export function reactStub(holder: { current: Mini | null }): Record<string, string> {
  const n = ++mounts;
  (globalThis as Record<string, unknown>)[`__mini${n}`] = holder;
  const M = `globalThis.__mini${n}.current`;
  return {
    react: dataUrl(
      ["useState", "useRef", "useMemo", "useCallback", "useEffect", "useSyncExternalStore"].map((h) => `export const ${h} = (...a) => ${M}.${h}(...a);`).join("\n"),
    ),
    "react/jsx-runtime": dataUrl(`export const jsx = (type, props, key) => ({ type, props: key === undefined ? props : { ...props, key } }); export const jsxs = jsx; export const Fragment = function Fragment(p) { return p.children; };`),
    "next/link": dataUrl(`export default function Link(props) { return { type: "a", props }; }`),
  };
}

/** Transpiles a .tsx/.ts file and swaps every import for one in `stubs`; an unknown import fails the test. */
export async function loadModule<T>(rel: string, stubs: Record<string, string>): Promise<T> {
  return (await import(await moduleUrl(rel, stubs))) as T;
}

/** Like loadModule, but gives the module's data: URL, so another file can import it. */
export async function moduleUrl(rel: string, stubs: Record<string, string>): Promise<string> {
  const src = readFileSync(join(root, rel), "utf8");
  const js = ts.transpileModule(src, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: false } }).outputText;
  const wired = js.replace(/(from\s+|import\s+)"([^"]+)"/g, (whole, lead: string, spec: string) => {
    assert.ok(spec in stubs, `${rel} imports ${spec}, which the harness doesn't know`);
    return `${lead}"${stubs[spec]}"`;
  });
  return dataUrl(wired);
}
