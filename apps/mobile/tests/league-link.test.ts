// A shared /leagues/<league> link on the phone (audit gap: it opened the browser): the screen
// picks the season the web page would show and opens it, or lists the seasons, and ?team=new
// opens the register screen only for a season taking teams. The pure rule is
// components/leagues/league-link.ts; the screen is app/leagues/[leagueId]/index.tsx, drawn here
// with stand-ins for the kit and a fake league read.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { leagueLanding, pickSeason } from "../components/leagues/league-link.ts";
import type { LeagueSeason, PublicLeague } from "../components/leagues/types.ts";

const L = "0b7c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e51";
const id = (n: number) => `1b7c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e5${n}`;
const season = (n: number, status: LeagueSeason["status"], over: Partial<LeagueSeason> = {}): LeagueSeason =>
  ({
    id: id(n),
    leagueId: L,
    status,
    rev: 1,
    name: `Season ${n}`,
    gameType: "8-ball",
    startsOn: "2027-01-12",
    weekday: 2,
    divisions: [{ id: `d${n}`, seasonId: id(n), name: "A", sort: 0, teams: 2 }],
    teams: [],
    ...over,
  }) as unknown as LeagueSeason;
const league = (seasons: LeagueSeason[], archived = false): PublicLeague => ({ id: L, name: "Tuesday 8-ball", archived, createdAt: "2026-01-01", seasons });

test("the season the web would open: the named one, else the newest not cancelled; drafts never show", () => {
  const l = league([season(1, "done"), season(2, "running"), season(3, "cancelled"), season(4, "draft")]);
  assert.equal(pickSeason(l, id(1))?.id, id(1));
  assert.equal(pickSeason(l, null)?.id, id(2), "newest not cancelled");
  assert.equal(pickSeason(l, id(4))?.id, id(2), "a draft can't be named");
  assert.equal(pickSeason(league([season(3, "cancelled")]), null)?.id, id(3));
  assert.equal(pickSeason(league([season(4, "draft")]), null), null);
});

test("a link that names a season opens it; one season opens it; several list newest first; none says so", () => {
  const several = league([season(1, "done"), season(2, "running")]);
  assert.deepEqual(leagueLanding(several, { season: id(1).toUpperCase() }), { kind: "go", path: `/leagues/${L}/${id(1)}` });
  assert.deepEqual(leagueLanding(league([season(2, "running")]), {}), { kind: "go", path: `/leagues/${L}/${id(2)}` });
  const list = leagueLanding(several, {});
  assert.equal(list.kind, "list");
  assert.deepEqual(list.kind === "list" && [list.seasons.map((s) => s.id), list.current], [[id(2), id(1)], id(2)]);
  assert.deepEqual(leagueLanding(several, { season: "not-a-season" }).kind, "list", "an unknown season lists them");
  assert.deepEqual(leagueLanding(league([season(4, "draft")]), {}), { kind: "empty" });
});

test("?team=new opens the register screen only for a named season that takes teams", () => {
  const open = league([season(1, "open")]);
  assert.deepEqual(leagueLanding(open, { season: id(1), team: "new" }), { kind: "go", path: `/leagues/team/new?leagueId=${L}&seasonId=${id(1)}` });
  assert.deepEqual(leagueLanding(league([season(1, "running")]), { season: id(1), team: "new" }), { kind: "go", path: `/leagues/${L}/${id(1)}` });
  assert.deepEqual(leagueLanding(league([season(1, "open")], true), { season: id(1), team: "new" }), { kind: "go", path: `/leagues/${L}/${id(1)}` }, "archived");
  assert.deepEqual(leagueLanding(open, { team: "new" }), { kind: "go", path: `/leagues/${L}/${id(1)}` }, "no season named: just the season");
});

// ---- the screen ------------------------------------------------------------------------------

type El = { type: unknown; props: Record<string, unknown> };
type World = { slots: unknown[]; i: number; params: Record<string, string>; load: unknown; replaced: string[]; pushed: string[]; effects: (() => void)[]; sent: string[] };
const world: World = { slots: [], i: 0, params: {}, load: null, replaced: [], pushed: [], effects: [], sent: [] };
(globalThis as unknown as { __ll: World }).__ll = world;
const W = "globalThis.__ll";
const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const parts = (names: string[]) => names.map((n) => `export function ${n}() { return null; }`).join("\n");
const STUBS: Record<string, string> = {
  react: `export function useEffect(f) { ${W}.effects.push(f); }`,
  "react/jsx-runtime": `export const Fragment = "Fragment"; export function jsx(type, props) { return { type, props }; } export const jsxs = jsx;`,
  "react-native": `export const View = "View"; export const Pressable = "Pressable";`,
  "expo-router": `export const router = { replace: (p) => ${W}.replaced.push(p), push: (p) => ${W}.pushed.push(p) }; export function useLocalSearchParams() { return ${W}.params; }`,
  "@/components/screen": parts(["Screen"]),
  "@/components/ui/card": parts(["Card", "CardHeader", "CardTitle", "CardContent"]),
  "@/components/ui/text": parts(["Text"]),
  "@/components/leagues/app-deps": `export const appLeagueDeps = () => ({ api: null });`,
  "@/components/leagues/calls": `export const leagueCalls = () => ({ league: (lid) => { ${W}.sent.push(lid); return Promise.resolve(null); } });`,
  "@/components/leagues/parts": parts(["Notice"]),
  "@/components/leagues/use-load": `export function useLoad(read) { read(); return { load: ${W}.load, again: () => {} }; }`,
};
const REALS: Record<string, string> = {
  "@/components/leagues/league-link": pathToFileURL(join(here, "components/leagues/league-link.ts")).href,
  "@/components/leagues/view": pathToFileURL(join(here, "components/leagues/view.ts")).href,
};
const dir = mkdtempSync(join(tmpdir(), "league-link-"));
after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
const out = ts.transpileModule(readFileSync(join(here, "app/leagues/[leagueId]/index.tsx"), "utf8"), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const unknown: string[] = [];
const code = out.replace(/from\s+["'](@?[\w./\-\[\]]+)["']/g, (_m, spec: string) => {
  if (REALS[spec]) return `from ${JSON.stringify(REALS[spec])}`;
  if (STUBS[spec] === undefined) {
    unknown.push(spec);
    return `from ${JSON.stringify(spec)}`;
  }
  const f = join(dir, `stub-${n++}.mjs`);
  writeFileSync(f, STUBS[spec]);
  return `from ${JSON.stringify(pathToFileURL(f).href)}`;
});
assert.deepEqual(unknown, [], "the screen imports something this test doesn't stand in for");
const file = join(dir, "screen.mjs");
writeFileSync(file, code);
const screen = ((await import(pathToFileURL(file).href)) as { default: () => El }).default;

const isEl = (v: unknown): v is El => typeof v === "object" && v !== null && "props" in v && "type" in v;
function all(node: unknown, acc: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((x) => all(x, acc));
  else if (isEl(node)) {
    acc.push(node);
    for (const v of Object.values(node.props)) all(v, acc);
  }
  return acc;
}
function draw(params: Record<string, string>, load: unknown) {
  Object.assign(world, { params, load, replaced: [], pushed: [], effects: [], sent: [] });
  const tree = screen();
  for (const f of world.effects) f();
  return all(tree);
}

test("the screen reads the league named in the link, and opens the named season in place of itself", () => {
  draw({ leagueId: L, season: id(1) }, { state: "ready", data: { league: league([season(1, "done"), season(2, "running")]) } });
  assert.deepEqual(world.sent, [L]);
  assert.deepEqual(world.replaced, [`/leagues/${L}/${id(1)}`], "replace, so Back doesn't land here again");
});

test("with several seasons and none named it lists them; a tap opens that season", () => {
  const els = draw({ leagueId: L }, { state: "ready", data: { league: league([season(1, "done"), season(2, "running")]) } });
  assert.deepEqual(world.replaced, []);
  const rows = els.filter((e) => e.type === "Pressable");
  assert.deepEqual(rows.map((r) => r.props["aria-label"]), ["Season 2, In play", "Season 1, Finished"]);
  (rows[1].props.onPress as () => void)();
  assert.deepEqual(world.pushed, [`/leagues/${L}/${id(1)}`]);
});

test("a league that isn't on Runout says so, with no retry; nothing is opened", () => {
  const els = draw({ leagueId: L }, { state: "failed", code: "not-found", message: "There is no such league." });
  const notice = els.find((e) => typeof e.type === "function" && (e.type as { name: string }).name === "Notice");
  assert.equal(notice?.props.title, "This league isn't on Runout");
  assert.equal(notice?.props.onRetry, undefined);
  assert.deepEqual(world.replaced, []);
});
