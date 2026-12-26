// "Leagues near me" on the phone (audit gap: only the web's /leagues had it). The phone's words
// agree with the web's (apps/events/lib/leagues/near.ts), the read is public and sends the
// location rounded to about a kilometre, and the screen (app/leagues/near.tsx) shows only the
// newest search's answer and opens each season's next step.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import * as web from "../../events/lib/leagues/near.ts";
import { loadNear } from "../components/leagues/calls.ts";
import { addPage, distanceText, hallAddress, nearPath, nearStatus, seasonNext, seasonStart, seasonTag, seasonTeams, seasonWhen, type FoundLeague, type FoundSeason, type LeaguesNearReply } from "../components/leagues/near.ts";
import { createApi } from "../lib/api.ts";

const L = "0b7c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e51";
const S = "1b7c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e51";
const season = (over: Partial<FoundSeason> = {}): FoundSeason => ({ id: S, name: "Winter 2027", gameType: "8-ball", status: "open", startsOn: "2027-01-12", weekday: 2, rosterMin: 3, rosterMax: 5, teams: 4, ...over });
const found = (over: Partial<FoundLeague> = {}): FoundLeague => ({
  id: L,
  name: "Tuesday 8-ball",
  distanceKm: 4.24,
  hall: { id: "h1", name: "Shy Lounge", addressLine: "123 Queen St W", city: "Toronto", region: "ON", country: "CA" },
  seasons: [season()],
  ...over,
});
const reply = (results: FoundLeague[], nextOffset: number | null = null): LeaguesNearReply => ({ mode: "city", city: "Toronto", limit: 10, offset: 0, nextOffset, results });

test("the phone says what the web says about each league and season", () => {
  for (const s of [season(), season({ status: "running", teams: 1 }), season({ teams: 0, rosterMin: 4, rosterMax: 4 }), season({ weekday: 9 })]) {
    assert.equal(seasonStart(s), web.seasonStart(s));
    assert.equal(seasonWhen(s), web.seasonWhen(s));
    assert.equal(seasonTeams(s), web.seasonTeams(s));
    assert.equal(seasonTag(s), web.seasonTag(s));
    assert.equal(seasonNext(L, s).label, web.seasonNext(L, s).label);
  }
  for (const l of [found(), found({ distanceKm: null }), found({ hall: { ...found().hall, addressLine: " " } })]) {
    assert.equal(distanceText(l), web.distanceText(l));
    assert.equal(hallAddress(l), web.hallAddress(l));
  }
  for (const r of [reply([]), reply([found()], 10), { ...reply([found(), found({ id: "x" })]), mode: "near" as const, latitude: 1, longitude: 2, radiusKm: 25 }]) {
    assert.equal(nearStatus(r, r.results.length), web.nearStatus(r, r.results.length));
  }
  assert.deepEqual(addPage([found()], [found(), found({ id: "x" })]).map((l) => l.id), web.addPage([found()], [found(), found({ id: "x" })]).map((l) => l.id));
});

test("a city search asks the route what the web asks; near me sends the location rounded to about a kilometre", () => {
  assert.equal(nearPath({ kind: "city", city: " Toronto " }), `/leagues${web.nearPath({ city: " Toronto " })}`);
  assert.equal(nearPath({ kind: "city", city: "Toronto" }, 10), `/leagues${web.nearPath({ city: "Toronto" }, 10)}`);
  const q = new URLSearchParams(nearPath({ kind: "near", latitude: 43.653226, longitude: -79.383184, radiusKm: 25 }).split("?")[1]);
  assert.deepEqual([q.get("latitude"), q.get("longitude"), q.get("radiusKm"), q.get("limit")], ["43.65", "-79.38", "25", "10"]);
});

test("each season's next step: an open one registers a team with it filled; one in play opens its standings", () => {
  assert.deepEqual(seasonNext(L, season()), { label: "Register a team", path: `/leagues/team/new?leagueId=${L}&seasonId=${S}`, primary: true });
  assert.deepEqual(seasonNext(L, season({ status: "running" })), { label: "See standings", path: `/leagues/${L}/${S}`, primary: false });
});

test("privacy: the read is public, so it sends no sign-in even when someone is signed in", async () => {
  const sent: { url: string; headers: Record<string, string> }[] = [];
  const api = createApi({
    baseUrl: "https://runout-dev.vercel.app",
    getToken: async () => "signed-in-token",
    fetch: (async (url: string, init: RequestInit) => {
      sent.push({ url: String(url), headers: { ...(init.headers as Record<string, string>) } });
      return new Response(JSON.stringify({ data: reply([]) }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch,
  });
  const r = await loadNear(api, { kind: "city", city: "Toronto" });
  assert.equal(r.ok, true);
  assert.equal(sent[0].url, "https://runout-dev.vercel.app/api/v1/leagues/near?city=Toronto&limit=10");
  assert.equal(Object.keys(sent[0].headers).some((h) => h.toLowerCase() === "authorization"), false);
});

// ---- the screen ------------------------------------------------------------------------------

type El = { type: unknown; props: Record<string, unknown> };
type World = { slots: unknown[]; i: number; asks: { search: unknown; offset: number; answer: (a: unknown) => void }[]; pushed: string[] };
const world: World = { slots: [], i: 0, asks: [], pushed: [] };
(globalThis as unknown as { __ln: World }).__ln = world;
const W = "globalThis.__ln";
const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const parts = (names: string[]) => names.map((n) => `export function ${n}() { return null; }`).join("\n");
const slot = `const s = ${W}; const k = s.i++;`;
const STUBS: Record<string, string> = {
  react: `export function useState(init) { ${slot} if (!(k in s.slots)) s.slots[k] = typeof init === "function" ? init() : init; return [s.slots[k], (v) => { s.slots[k] = typeof v === "function" ? v(s.slots[k]) : v; }]; }
export function useRef(init) { ${slot} if (!(k in s.slots)) s.slots[k] = { current: init }; return s.slots[k]; }
export function useCallback(f) { ${slot} if (!(k in s.slots)) s.slots[k] = f; return s.slots[k]; }
export function useEffect() {}`,
  "react/jsx-runtime": `export const Fragment = "Fragment"; export function jsx(type, props) { return { type, props }; } export const jsxs = jsx;`,
  "react-native": `export const View = "View";`,
  "expo-router": `export const router = { push: (p) => ${W}.pushed.push(p) };`,
  "@/components/finder/search-panel": parts(["SearchPanel"]),
  "@/components/finder/states": parts(["Empty", "Loading", "Problem"]),
  "@/components/finder/badge": parts(["Badge"]),
  "@/components/screen": parts(["Screen"]),
  "@/components/ui/button": parts(["Button"]),
  "@/components/ui/card": parts(["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent"]),
  "@/components/ui/text": parts(["Text"]),
  "@/components/leagues/app-deps": `export const appLeagueDeps = () => ({ api: "app-api" });`,
  "@/components/leagues/calls": `export const loadNear = (api, search, offset = 0) => new Promise((answer) => ${W}.asks.push({ search, offset, answer }));`,
};
const REALS: Record<string, string> = { "@/components/leagues/near": pathToFileURL(join(here, "components/leagues/near.ts")).href };
const dir = mkdtempSync(join(tmpdir(), "leagues-near-"));
after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
const compiled = ts.transpileModule(readFileSync(join(here, "app/leagues/near.tsx"), "utf8"), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const unknown: string[] = [];
const code = compiled.replace(/from\s+["'](@?[\w./\-[\]]+)["']/g, (_m, spec: string) => {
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
const kind = (e: El) => (typeof e.type === "function" ? (e.type as { name: string }).name : String(e.type));
/** Draws the screen, expanding its own LeagueCard so its buttons are in the tree. */
function draw(): El[] {
  world.i = 0;
  const out: El[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!isEl(node)) return;
    if (kind(node) === "LeagueCard") return walk((node.type as (p: unknown) => unknown)(node.props));
    out.push(node);
    for (const v of Object.values(node.props)) walk(v);
  };
  walk(screen());
  return out;
}
const words = (node: unknown): string =>
  typeof node === "string" || typeof node === "number" ? String(node) : Array.isArray(node) ? node.map(words).join("") : isEl(node) ? words(node.props.children) : "";
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
const ok = (data: unknown) => ({ ok: true, data, status: 200 });

test("the screen searches from the panel, shows each league's seasons, and opens a season's next step", async () => {
  Object.assign(world, { slots: [], asks: [], pushed: [] });
  const panel = draw().find((e) => kind(e) === "SearchPanel")!;
  (panel.props.onSearch as (s: unknown) => void)({ kind: "city", city: "Toronto" });
  assert.deepEqual(world.asks.map((a) => [a.search, a.offset]), [[{ kind: "city", city: "Toronto" }, 0]]);
  world.asks[0].answer(ok(reply([found({ seasons: [season(), season({ id: "s2", name: "Fall", status: "running" })] })], 10)));
  await settle();
  const els = draw();
  const all = words(els.map((e) => e.props.children));
  assert.match(all, /1 league in Toronto, more below\./);
  assert.match(all, /Tuesday 8-ball/);
  const buttons = els.filter((e) => kind(e) === "Button");
  const register = buttons.find((b) => words(b.props.children) === "Register a team")!;
  (register.props.onPress as () => void)();
  const standings = buttons.find((b) => words(b.props.children) === "See standings")!;
  (standings.props.onPress as () => void)();
  assert.deepEqual(world.pushed, [`/leagues/team/new?leagueId=${L}&seasonId=${S}`, `/leagues/${L}/s2`]);

  // Show more reads the next page of the same search and adds it below.
  const more = buttons.find((b) => words(b.props.children) === "Show more leagues")!;
  void (more.props.onPress as () => Promise<void>)();
  assert.deepEqual([world.asks[1].search, world.asks[1].offset], [{ kind: "city", city: "Toronto" }, 10]);
  world.asks[1].answer(ok({ ...reply([found({ id: "other", name: "Thursday 9-ball" })]), offset: 10 }));
  await settle();
  const after = words(draw().map((e) => e.props.children));
  assert.match(after, /Thursday 9-ball/);
  assert.match(after, /2 leagues in Toronto\./);
});

test("a late answer to an older search is never shown over the newer one", async () => {
  Object.assign(world, { slots: [], asks: [], pushed: [] });
  const search = draw().find((e) => kind(e) === "SearchPanel")!.props.onSearch as (s: unknown) => void;
  search({ kind: "city", city: "Hamilton" });
  search({ kind: "city", city: "Toronto" });
  world.asks[1].answer(ok(reply([found({ name: "Toronto league" })])));
  await settle();
  world.asks[0].answer(ok({ ...reply([found({ name: "Hamilton league" })]), city: "Hamilton" }));
  await settle();
  const all = words(draw().map((e) => e.props.children));
  assert.match(all, /Toronto league/);
  assert.doesNotMatch(all, /Hamilton league/);
});

test("nothing near says so and offers the hall finder; a server without the route says it isn't on yet", async () => {
  Object.assign(world, { slots: [], asks: [], pushed: [] });
  const search = draw().find((e) => kind(e) === "SearchPanel")!.props.onSearch as (s: unknown) => void;
  search({ kind: "city", city: "Nowhere" });
  world.asks[0].answer(ok({ ...reply([]), city: "Nowhere" }));
  await settle();
  const els = draw();
  assert.match(words(els.map((e) => e.props.children)), /No leagues in Nowhere with a season taking teams or in play\./);
  (els.find((e) => kind(e) === "Button" && words(e.props.children) === "Find a place to play")!.props.onPress as () => void)();
  assert.deepEqual(world.pushed, ["/venues"]);

  search({ kind: "city", city: "Toronto" });
  world.asks[1].answer({ ok: false, code: "use-legacy", message: "x", status: 404 });
  await settle();
  const problem = draw().find((e) => kind(e) === "Problem")!;
  assert.equal(problem.props.message, "Finding leagues isn't switched on here yet.");
});
