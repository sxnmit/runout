// Decision 0048 D-N03 (Reviewer, PR 402 r4): when a captain leaves with their own leave code the team
// gets a new captain code that nobody is handed, so the operator gives the team a new one, shown
// once, to pass to the captains who stay. This presses the real operator Teams list and its New
// captain code button (compiled from manage.tsx, with a small hook runtime and stand-ins for the
// app's network and frame): it asks first, sends the operator's step with the operator key, shows
// the code on that team's row with Copy and Done, writes nothing on this device and reads nothing again.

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
type World = { slots: unknown[]; at: number; sent: Sent[]; reply: (s: Sent) => Reply; writes: string[] };
const g = globalThis as unknown as { __op: World; window?: unknown; localStorage?: unknown };

const REACT = moduleUrl(`
  const w = () => globalThis.__op;
  export function useState(init) {
    const t = w(), i = t.at++;
    if (!(i in t.slots)) t.slots[i] = typeof init === "function" ? init() : init;
    return [t.slots[i], (v) => { t.slots[i] = typeof v === "function" ? v(t.slots[i]) : v; }];
  }
  export function useMemo(fn) { w().at++; return fn(); }
  export const useCallback = (fn) => fn;
  export const useId = () => "id";
  export function useEffect() {}
`);
const JSX = moduleUrl(`const el = (type, props, key) => ({ type, props: props ?? {}, key }); export const jsx = el, jsxs = el, Fragment = "Fragment";`);
const API = moduleUrl(`
  export const teamPath = (l, s, t) => "/api/v1/leagues/" + l + "/seasons/" + s + "/teams/" + t;
  export const leaguePath = (l) => "/api/v1/leagues/" + l; export const seasonPath = (l, s) => leaguePath(l) + "/seasons/" + s;
  export const fixturePath = () => "/f"; export const errorsOf = () => ({});
  export async function leagueCall(method, path, o = {}) { const t = globalThis.__op; const s = { method, path, key: o.key, body: o.body }; t.sent.push(s); return t.reply(s); }
`);
const SAVED = moduleUrl(`
  const no = (what) => () => { globalThis.__op.writes.push(what); };
  export const deviceStore = () => ({}); export const forgetLeague = no("forgetLeague"); export const saveLeague = no("saveLeague");
  export const leagueKeyOf = () => null; export const readSaved = () => ({ leagues: [], teams: [] });
`);
const SHARED = moduleUrl(`
  export const Problem = ({ text }) => ({ type: "p", props: { role: "alert", children: text ?? "" } });
  export const CopyButton = ({ text, label }) => ({ type: "button", props: { "data-copy": text, children: label } });
  export const LeagueFrame = ({ children }) => children; export const StandingsTables = () => null; export const Bracket = () => null; export const ScheduleList = () => null;
  export const useLeagueRead = () => ({}); export const useSeasonViews = () => ({});
`);
const NONE = (names: string[]) => moduleUrl(names.map((n) => `export const ${n} = () => null;`).join("\n"));

async function load() {
  const out = ts.transpileModule(readFileSync(join(here, "app/leagues/(operator)/manage.tsx"), "utf8"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const code =
    out
      .replace(/^"use client";$/m, "")
      .replace(/^import Link from "next\/link";$/m, `const Link = ({ children }) => children;`)
      .replace(/^import \{ useRouter \} from "next\/navigation";$/m, `const useRouter = () => ({ push() {}, replace() {} });`)
      .replace(/from "react\/jsx-runtime"/g, `from "${JSX}"`)
      .replace(/from "react"/g, `from "${REACT}"`)
      .replace(/from "@\/lib\/leagues\/api"/g, `from "${API}"`)
      .replace(/from "@\/lib\/leagues\/saved"/g, `from "${SAVED}"`)
      .replace(/from "@\/lib\/leagues\/view"/g, `from "${fileUrl(join(here, "lib/leagues/view.ts"))}"`)
      .replace(/from "\.\.\/new-team"/g, `from "${NONE(["MadeTeam", "NewTeamForm"])}"`)
      .replace(/from "\.\/hall-picker"/g, `from "${NONE(["HallPicker"])}"`)
      .replace(/from "\.\/next-season"/g, `from "${NONE(["NewCaptainCodes", "NextSeason"])}"`)
      .replace(/from "@runout\/domain\/league-carry"/g, `from "${fileUrl(join(repo, "packages/domain/src/league-carry.ts"))}"`)
      .replace(/from "\.\.\/shared"/g, `from "${SHARED}"`) + "\nexport { Teams, NewCodeButton };\n";
  assert.doesNotMatch(code, /from "@\/|from "next|from "\.\.?\//, "every app import has a stand-in");
  return (await import(moduleUrl(code))) as { Teams: (p: Record<string, unknown>) => unknown; NewCodeButton: (p: Record<string, unknown>) => unknown };
}
const parts = load();

/** Draws only the named function components (their hooks come after the parent's, which are all at its top). */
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
/** The shared stand-ins (CopyButton, Problem) stay undrawn: read them by name and props. */
const named = (tree: unknown, name: string) => all(tree, (n) => typeof n.type === "function" && n.type.name === name);
const text = (node: unknown): string =>
  Array.isArray(node) ? node.map(text).join("") : node && typeof node === "object" && "props" in node ? text((node as Node).props.children) : node == null || node === false || node === true ? "" : String(node);

const KEY = "0f1e2d3c-4b5a-4968-8776-655443322110";
const CODE = "1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e";
const season = (status: string, withdrawn = false) => ({
  id: "s1",
  status,
  divisions: [{ id: "d1", name: "A", sort: 0, teams: 1 }],
  teams: [{ id: "t1", seasonId: "s1", divisionId: "d1", name: "Sharks", withdrawn, players: 3 }],
});

function world(reply: (s: Sent) => Reply): World {
  const writes: string[] = [];
  const storage = { getItem: () => null, setItem: (k: string) => void writes.push(`setItem ${k}`), removeItem: (k: string) => void writes.push(`removeItem ${k}`) };
  g.window = { location: { origin: "https://runout.test" }, localStorage: storage };
  g.localStorage = storage;
  g.__op = { slots: [], at: 0, sent: [], reply, writes };
  return g.__op;
}

async function mount(props: Record<string, unknown>) {
  const { Teams, NewCodeButton } = await parts;
  const w = g.__op;
  const ks = new Set([NewCodeButton]);
  const render = () => {
    w.at = 0;
    return expand(Teams(props), ks);
  };
  let tree = render();
  const buttons = () => all(tree, (n) => n.type === "button").map((n) => text(n.props.children));
  return {
    tree: () => tree,
    buttons,
    async press(words: string) {
      const found = all(tree, (n) => n.type === "button" && text(n.props.children) === words);
      assert.equal(found.length, 1, `one "${words}" button in: ${buttons().join(", ")}`);
      assert.notEqual(found[0].props.disabled, true);
      await (found[0].props.onClick as () => unknown)();
      await new Promise((r) => setImmediate(r));
      tree = render();
    },
  };
}

test("New captain code: asks first, Keep sends nothing; the operator's step goes once with the operator key and its code is shown on the row with Copy and Done", async () => {
  const w = world(() => ({ ok: true, data: { captainCode: CODE } }));
  let acted = 0;
  let refreshed = 0;
  const t = await mount({ leagueId: "l1", season: season("running"), act: async () => (acted++, { ok: true, data: null }), refresh: async () => void refreshed++, operatorKey: KEY });
  assert.ok(t.buttons().includes("New captain code"), t.buttons().join(", "));
  await t.press("New captain code");
  assert.deepEqual(w.sent, [], "the first press sends nothing");
  assert.ok(text(t.tree()).includes(CARRY_WORDS.operatorAsk("Sharks")));
  await t.press("Keep the code");
  assert.deepEqual(w.sent, []);
  assert.ok(!text(t.tree()).includes(CARRY_WORDS.operatorAsk("Sharks")));

  await t.press("New captain code");
  await t.press("Make a new code");
  assert.deepEqual(w.sent, [{ method: "POST", path: "/api/v1/leagues/l1/seasons/s1/teams/t1/captain-code", key: KEY, body: undefined }]);
  const shown = all(t.tree(), (n) => n.props["aria-label"] === "Sharks's new captain code").map((n) => text(n.props.children));
  assert.deepEqual(shown, [CODE], "the code is shown once on the team's row");
  assert.ok(text(t.tree()).includes(CARRY_WORDS.operatorShown("Sharks")));
  assert.deepEqual(named(t.tree(), "CopyButton").map((n) => n.props.text), [CODE], "one copy button, for the new code");
  assert.ok(t.buttons().includes("New captain code"), "the row's buttons are back");
  assert.deepEqual([acted, refreshed], [0, 0], "nothing else is changed or read again, so the code can't be lost");
  assert.deepEqual(w.writes, [], "nothing written on this device");
  await t.press("Done");
  assert.ok(!text(t.tree()).includes(CODE), "gone on Done");
});

test("New captain code: a refusal shows on the row and no code; no button for a withdrawn team or a season that's over", async () => {
  world(() => ({ ok: false, error: { code: "refused", message: "This league is archived." } }));
  const t = await mount({ leagueId: "l1", season: season("open"), act: async () => ({ ok: true, data: null }), refresh: async () => {}, operatorKey: KEY });
  await t.press("New captain code");
  await t.press("Make a new code");
  assert.deepEqual(named(t.tree(), "Problem").map((n) => n.props.text), ["This league is archived."]);
  assert.equal(named(t.tree(), "CopyButton").length, 0);
  world(() => ({ ok: true, data: {} }));
  const empty = await mount({ leagueId: "l1", season: season("open"), act: async () => ({ ok: true, data: null }), refresh: async () => {}, operatorKey: KEY });
  await empty.press("New captain code");
  await empty.press("Make a new code");
  assert.deepEqual(named(empty.tree(), "Problem").map((n) => n.props.text), ["The server didn't send a new code. Try again."]);
  for (const s of [season("done"), season("cancelled"), season("running", true)]) {
    world(() => assert.fail("nothing is sent"));
    const m = await mount({ leagueId: "l1", season: s, act: async () => ({ ok: true, data: null }), refresh: async () => {}, operatorKey: KEY });
    assert.ok(!m.buttons().includes("New captain code"), `${s.status}: ${m.buttons().join(", ")}`);
  }
});
