// Decision 0048 D-N03 (Reviewer, PR 402): any captain taken off, stepping down or leaving gives the
// team a new captain code, answered once to whoever made the change. These press the real team
// page components (compiled from the .tsx, with a small hook runtime and stand-ins for the app's
// network and frame), so the code is kept on this device and shown once where it should be, and
// a captain who leaves by themselves is shown none (the operator hands it to the ones who stay).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { CARRY_WORDS } from "@runout/domain/league-carry";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(here, "..", "..");
const moduleUrl = (code: string) => `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
const fileUrl = (p: string) => pathToFileURL(p).href;

type Node = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
type Reply = { ok: true; data: Record<string, unknown> } | { ok: false; error: { code: string; message: string } };
type Sent = { method: string; path: string; key: string | undefined; body: unknown };
type World = { slots: unknown[]; at: number; dirty: boolean; effects: (() => void)[]; sent: Sent[]; reply: (s: Sent) => Reply; store: Map<string, string> };
const g = globalThis as unknown as { __tp: World; window?: unknown };

// One component's hooks, kept between renders by call order (Captain's and LeaveTeam's hooks are all at the top).
const REACT = moduleUrl(`
  const w = () => globalThis.__tp;
  export function useState(init) {
    const t = w(), i = t.at++;
    if (!(i in t.slots)) t.slots[i] = typeof init === "function" ? init() : init;
    return [t.slots[i], (v) => { t.slots[i] = typeof v === "function" ? v(t.slots[i]) : v; t.dirty = true; }];
  }
  export const useCallback = (fn) => fn;
  export const useId = () => "id";
  export function useEffect(fn) { const t = w(); if (!t.ran) t.effects.push(fn); }
`);
const JSX = moduleUrl(`const el = (type, props, key) => ({ type, props: props ?? {}, key }); export const jsx = el, jsxs = el, Fragment = "Fragment";`);
const API = moduleUrl(`
  export const teamPath = (l, s, t) => "/api/v1/leagues/" + l + "/seasons/" + s + "/teams/" + t;
  export const leaguePath = (l) => "/api/v1/leagues/" + l; export const fixturePath = () => "/f";
  export async function leagueCall(method, path, o = {}) { const t = globalThis.__tp; const s = { method, path, key: o.key, body: o.body }; t.sent.push(s); return t.reply(s); }
`);
const SHARED = moduleUrl(`
  export const Problem = ({ text }) => ({ type: "p", props: { role: "alert", children: text ?? "" } });
  export const CopyButton = ({ text, label }) => ({ type: "button", props: { "data-copy": text, children: label } });
  export const LeagueFrame = ({ children }) => children; export const StandingsTables = () => null;
  export const useLeagueRead = () => ({}); export const useSeasonViews = () => null;
`);

async function load() {
  const out = ts.transpileModule(readFileSync(join(here, "app/leagues/team/team-page.tsx"), "utf8"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const code =
    out
      .replace(/^"use client";$/m, "")
      .replace(/^import Link from "next\/link";$/m, `const Link = ({ children }) => children;`)
      .replace(/from "react\/jsx-runtime"/g, `from "${JSX}"`)
      .replace(/from "react"/g, `from "${REACT}"`)
      .replace(/from "@\/lib\/leagues\/api"/g, `from "${API}"`)
      .replace(/from "@\/lib\/leagues\/saved"/g, `from "${fileUrl(join(here, "lib/leagues/saved.ts"))}"`)
      .replace(/from "@\/lib\/leagues\/view"/g, `from "${fileUrl(join(here, "lib/leagues/view.ts"))}"`)
      .replace(/from "@\/lib\/leagues\/next-season"/g, `from "${fileUrl(join(here, "lib/leagues/next-season.ts"))}"`)
      .replace(/from "@runout\/domain\/league-carry"/g, `from "${fileUrl(join(repo, "packages/domain/src/league-carry.ts"))}"`)
      .replace(/from "\.\.\/shared"/g, `from "${SHARED}"`) + "\nexport { Captain, LeaveTeam, NewCaptainCode };\n";
  assert.doesNotMatch(code, /from "@\/|from "next/, "every app import has a stand-in");
  return (await import(moduleUrl(code))) as {
    Captain: (p: Record<string, unknown>) => unknown;
    LeaveTeam: (p: Record<string, unknown>) => unknown;
    NewCaptainCode: (p: Record<string, unknown>) => unknown;
  };
}
const parts = load();

/** Draws only the named function components; any other child component stays a plain node (it has its own hooks). */
function expand(node: unknown, keep: Set<unknown>): unknown {
  if (Array.isArray(node)) return node.map((c) => expand(c, keep));
  if (!node || typeof node !== "object" || !("type" in node)) return node;
  const n = node as Node;
  if (typeof n.type === "function" && keep.has(n.type)) return expand((n.type as (p: unknown) => unknown)(n.props), keep);
  return { ...n, props: { ...n.props, children: expand(n.props.children, keep) } };
}
function all(node: unknown, pick: (n: Node) => boolean, found: Node[] = []): Node[] {
  if (Array.isArray(node)) node.forEach((c) => all(c, pick, found));
  else if (node && typeof node === "object" && "type" in node) {
    if (pick(node as Node)) found.push(node as Node);
    all((node as Node).props.children, pick, found);
  }
  return found;
}
const text = (node: unknown): string =>
  Array.isArray(node) ? node.map(text).join("") : node && typeof node === "object" && "props" in node ? text((node as Node).props.children) : node == null || node === false || node === true ? "" : String(node);

const OLD = "a".repeat(36);
const NEW = "1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e";
const SAVED = { leagueId: "l1", seasonId: "s1", teamId: "t1", name: "Sharks", captainCode: OLD, joinCode: "j".repeat(12) };
const TEAM = (roles: [string, string, "captain" | "player"][]) => ({ id: "t1", name: "Sharks", withdrawn: false, roster: roles.map(([id, name, role]) => ({ id, name, role })) });

function world(reply: (s: Sent) => Reply): World {
  const store = new Map<string, string>();
  g.window = { location: { origin: "https://runout.test" }, localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } };
  g.__tp = { slots: [], at: 0, dirty: false, effects: [], sent: [], reply, store };
  return g.__tp;
}

/** Mounts a component with the hook runtime: render, run its first effects, and press buttons by their words. */
async function mount(component: (p: Record<string, unknown>) => unknown, props: Record<string, unknown>, keep: unknown[]) {
  const w = g.__tp;
  const ks = new Set(keep);
  const render = () => {
    w.at = 0;
    w.dirty = false;
    return expand(component(props), ks);
  };
  let tree = render();
  (w as World & { ran?: boolean }).ran = true;
  for (const fn of w.effects.splice(0)) await fn();
  await new Promise((r) => setImmediate(r));
  tree = render();
  return {
    tree: () => tree,
    async press(words: string) {
      const found = all(tree, (n) => n.type === "button" && text(n.props.children) === words);
      assert.equal(found.length >= 1, true, `a "${words}" button in: ${text(tree)}`);
      await (found[0].props.onClick as () => unknown)();
      await new Promise((r) => setImmediate(r));
      tree = render();
    },
  };
}
const codeShown = (tree: unknown) => all(tree, (n) => n.props["aria-label"] === "The team's new captain code").map((n) => text(n.props.children));
const savedCode = (w: World) => (JSON.parse(w.store.values().next().value ?? "{}").teams ?? []).find((t: { teamId: string }) => t.teamId === "t1")?.captainCode;

test("Step down on a captain: the new code replaces this device's old one and is shown once with Copy and Done", async () => {
  const { Captain, NewCaptainCode } = await parts;
  const w = world((s) =>
    s.method === "GET"
      ? { ok: true, data: { team: TEAM([["r1", "Ann", "captain"], ["r2", "Bo", "captain"]]) } }
      : { ok: true, data: { team: TEAM([["r1", "Ann", "player"], ["r2", "Bo", "captain"]]), captainCode: NEW } },
  );
  let saved = 0;
  const c = await mount(Captain, { league: { id: "l1" }, season: { id: "s1", status: "running", rosterMin: 2, rosterMax: 4 }, saved: SAVED, onChange: async () => {}, onSaved: () => void saved++ }, [NewCaptainCode]);
  assert.deepEqual(codeShown(c.tree()), []);
  await c.press("Step down");
  assert.deepEqual(w.sent.at(-1), { method: "PATCH", path: "/api/v1/leagues/l1/seasons/s1/teams/t1/players/r1", key: OLD, body: { role: "player" } });
  assert.deepEqual(codeShown(c.tree()), [NEW]);
  assert.equal(savedCode(w), NEW, "this device keeps the new code in place of the old one");
  assert.equal(saved, 1);
  const words = text(c.tree());
  assert.ok(words.includes(CARRY_WORDS.captainSteppedDown("Ann")), words);
  assert.ok(words.includes(CARRY_WORDS.codeKept));
  assert.deepEqual(all(c.tree(), (n) => n.props.text === NEW).map((n) => n.props.label), ["Copy the new captain code"], "one copy button for the new code");
  await c.press("Done");
  assert.deepEqual(codeShown(c.tree()), [], "gone on Done");
});

test("Remove a captain: the new code is kept and shown; removing an ordinary player shows none and keeps the old code", async () => {
  const { Captain, NewCaptainCode } = await parts;
  const w = world((s) =>
    s.method === "GET" ? { ok: true, data: { team: TEAM([["r1", "Ann", "captain"], ["r2", "Bo", "captain"], ["r3", "Cy", "player"]]) } } : s.path.endsWith("/r1") ? { ok: true, data: { left: true, captainCode: NEW } } : { ok: true, data: { left: true } },
  );
  const props = { league: { id: "l1" }, season: { id: "s1", status: "running", rosterMin: 2, rosterMax: 4 }, saved: SAVED, onChange: async () => {}, onSaved: () => {} };
  const c = await mount(Captain, props, [NewCaptainCode]);
  const removeButtons = () => all(c.tree(), (n) => n.type === "button" && text(n.props.children) === "Remove");
  // Cy (an ordinary player): the third Remove button.
  await (removeButtons()[2].props.onClick as () => Promise<void>)();
  await new Promise((r) => setImmediate(r));
  assert.equal(savedCode(w), undefined, "nothing saved for an ordinary player");
  await c.press("Remove");
  assert.equal(w.sent.at(-1)?.path, "/api/v1/leagues/l1/seasons/s1/teams/t1/players/r1");
  assert.deepEqual(codeShown(c.tree()), [NEW]);
  assert.equal(savedCode(w), NEW);
  assert.ok(text(c.tree()).includes(CARRY_WORDS.captainRemoved("Ann")));
});

// Reviewer, PR 402 r4 (LEAVER): a captain leaving by themselves is handed no code; the page says
// the code changed and that the captains who stay ask the league operator.
test("a captain leaving with their own leave code is told the code changed and shown no code; only Done says they left; a player leaves at once", async () => {
  const { LeaveTeam, NewCaptainCode } = await parts;
  const w = world(() => ({ ok: true, data: { left: true, captainCodeChanged: true } }));
  let left = 0;
  const l = await mount(LeaveTeam, { path: "/api/v1/leagues/l1/seasons/s1/teams/t1/players/r1", code: "leave-code", started: true, onLeft: () => void left++ }, [NewCaptainCode]);
  await l.press("Leave the team");
  await l.press("Leave the team");
  assert.deepEqual(w.sent.at(-1), { method: "DELETE", path: "/api/v1/leagues/l1/seasons/s1/teams/t1/players/r1", key: "leave-code", body: undefined });
  assert.equal(left, 0, "not gone yet: the words are on screen");
  assert.deepEqual(codeShown(l.tree()), [], "no code on screen");
  assert.equal(all(l.tree(), (n) => n.type === NewCaptainCode || n.props["data-copy"] !== undefined).length, 0, "no code card and nothing to copy");
  const words = text(l.tree());
  assert.ok(words.includes(CARRY_WORDS.captainLeft), words);
  assert.match(words, /ask the league operator for the new one/);
  assert.equal(w.store.size, 0, "nothing written on this device");
  await l.press("Done");
  assert.equal(left, 1);
  // A code in the answer (an older server) is never shown to the person leaving.
  const old = world(() => ({ ok: true, data: { left: true, captainCode: NEW } }));
  let oldLeft = 0;
  const o = await mount(LeaveTeam, { path: "/x/players/r1", code: "leave-code", started: true, onLeft: () => void oldLeft++ }, [NewCaptainCode]);
  await o.press("Leave the team");
  await o.press("Leave the team");
  assert.equal(oldLeft, 1);
  assert.ok(!text(o.tree()).includes(NEW));
  assert.equal(old.store.size, 0);

  const p = world(() => ({ ok: true, data: { left: true } }));
  let gone = 0;
  const pl = await mount(LeaveTeam, { path: "/x/players/r9", code: "leave-code", started: false, onLeft: () => void gone++ }, [NewCaptainCode]);
  await pl.press("Leave the team");
  await pl.press("Leave the team");
  assert.equal(gone, 1);
  assert.deepEqual(codeShown(pl.tree()), []);
  assert.equal(p.sent.length, 1);
});

test("a captain code this device holds that the team no longer takes says the code changed and to ask the league operator", async () => {
  const { Captain, NewCaptainCode } = await parts;
  world(() => ({ ok: false, error: { code: "wrong-key", message: "That isn't this team's captain code." } }));
  const c = await mount(Captain, { league: { id: "l1" }, season: { id: "s1", status: "running", rosterMin: 2, rosterMax: 4 }, saved: SAVED, onChange: async () => {}, onSaved: () => {} }, [NewCaptainCode]);
  const problems = (tree: unknown) => all(tree, (n) => typeof n.type === "function" && n.type.name === "Problem").map((n) => n.props.text);
  const alerts = problems(c.tree());
  assert.deepEqual(alerts, [CARRY_WORDS.codeChanged]);
  // Any other failure keeps the server's words.
  world(() => ({ ok: false, error: { code: "unavailable", message: "Could not reach the database." } }));
  const d = await mount(Captain, { league: { id: "l1" }, season: { id: "s1", status: "running", rosterMin: 2, rosterMax: 4 }, saved: SAVED, onChange: async () => {}, onSaved: () => {} }, [NewCaptainCode]);
  assert.deepEqual(problems(d.tree()), ["Could not reach the database."]);
});
