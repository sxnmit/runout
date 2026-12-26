// The operator screens' guards on the phone (docs/decisions/0043 D-P02, D-P05), pressed for real:
// the gate component itself (loading, Sign in, "doesn't run this league", Key stopped and its two
// buttons), both screens turning a wrong-key answer into the Key stopped step (a step on either
// screen, and the hall read), the captain codes staying on screen when the reload after "Add a
// team" fails, the access hooks never handing the previous account's key or list to a render
// after a switch or a sign-out, and use-session carrying the Supabase user id.
//
// Files are compiled with TypeScript and loaded with stand-ins for React (a slot-per-call
// useState, effects run by hand), React Native, expo-router, the kit and the stores;
// operator.ts, calls.ts and view.ts are the real ones.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const L = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const D = "33333333-3333-4333-8333-333333333333";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const KEY = `rk1_${"K".repeat(43)}`;

type Answer = { ok: boolean; [k: string]: unknown };
type World = {
  slots: unknown[];
  i: number;
  effects: (() => unknown)[];
  calls: { method: string; path: string }[];
  answer: (method: string, path: string) => Answer | null;
  load: unknown;
  access: unknown;
  session: unknown;
  held: Record<string, unknown>;
  storeReads: string[];
  nav: string[];
  authListener: ((event: string, session: unknown) => void) | null;
  authSession: unknown;
};
const world: World = { slots: [], i: 0, effects: [], calls: [], answer: () => null, load: { state: "loading" }, access: null, session: null, held: {}, storeReads: [], nav: [], authListener: null, authSession: null };
(globalThis as unknown as { __opGate: World }).__opGate = world;
const W = "globalThis.__opGate";

const component = (names: string[]) => names.map((n) => `export function ${n}() { return null; }`).join("\n");
const REACT = `export function useState(init) { const k = ${W}.i++; if (!(k in ${W}.slots)) ${W}.slots[k] = typeof init === "function" ? init() : init; return [${W}.slots[k], (v) => { ${W}.slots[k] = typeof v === "function" ? v(${W}.slots[k]) : v; }]; }
export function useCallback(f) { return f; }
export function useMemo(f) { return f(); }
export function useRef(v) { return { current: v }; }
export function useEffect(f) { ${W}.effects.push(f); }`;
const KIT: Record<string, string> = {
  react: REACT,
  "react/jsx-runtime": `export const Fragment = "Fragment"; export function jsx(type, props) { return { type, props }; } export const jsxs = jsx;`,
  "react-native": `export const View = "View"; export const Pressable = "Pressable";`,
  "expo-router": `export const router = { push(p) { ${W}.nav.push("push " + p); }, replace(p) { ${W}.nav.push("replace " + p); } }; export function useLocalSearchParams() { return { leagueId: "${L}", seasonId: "${S}" }; } export function Link() { return null; }`,
  "@/components/finder/badge": component(["Badge"]),
  "@/components/screen": component(["Screen"]),
  "@/components/ui/button": component(["Button"]),
  "@/components/ui/card": component(["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent", "CardFooter"]),
  "@/components/ui/text": component(["Text"]),
};
const SCREEN: Record<string, string> = {
  ...KIT,
  "@/components/leagues/app-deps": `const rec = (method) => async (path) => { ${W}.calls.push({ method, path }); return ${W}.answer(method, path) ?? { ok: false, code: "offline", message: "offline", field: null, status: 0 }; };
export const appLeagueDeps = () => ({ api: { get: rec("GET"), post: rec("POST"), patch: rec("PATCH"), delete: rec("DELETE") }, codes: { list: async () => [], get: async () => null } });`,
  "@/components/leagues/operator-app": `export const operatorKeys = () => ({ rename: async () => null, get: async () => null, list: async () => [], remove: async () => {} });`,
  "@/components/leagues/operator-gate": `export function gateScreen(access, stopped) { return access.state === "ready" && !stopped ? null : { type: "Gate", props: { state: access.state, stopped } }; }`,
  "@/components/leagues/operator-tools": component(["HallCard", "LeagueCard", "SeasonEditor", "SeasonCard", "DivisionsCard", "TeamsCard", "TeamForCaptain", "CaptainCodesCard", "NightTools", "MatchRow"]),
  "@/components/leagues/parts": component(["Notice", "Said", "Choice"]),
  "@/components/leagues/playoffs-tab": component(["PlayoffsTab"]),
  "@/components/leagues/standings-table": component(["StandingsTable"]),
  "@/components/leagues/use-load": `export function useLoad() { return { load: ${W}.load, again() {} }; }`,
  "@/components/leagues/use-operator": `export function useOperatorKey() { return { access: ${W}.access, forget: async () => {} }; }`,
  "@/components/leagues/next-season-operator": component(["StartNextCard", "NextSeasonPicker", "NewCaptainCodesCard"]),
};
const real = (p: string) => pathToFileURL(join(here, p)).href;
const REAL: Record<string, string> = {
  "@/components/leagues/calls": real("components/leagues/calls.ts"),
  "@/components/leagues/operator": real("components/leagues/operator.ts"),
  "./operator.ts": real("components/leagues/operator.ts"),
  "@/components/leagues/view": real("components/leagues/view.ts"),
  "./operator-keys.ts": real("components/leagues/operator-keys.ts"),
  "./sign-in-key.ts": real("lib/sign-in-key.ts"),
  "@runout/domain/league-carry": import.meta.resolve("@runout/domain/league-carry"),
};

const dir = mkdtempSync(join(tmpdir(), "operator-gate-"));
after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;

async function load(file: string, stubs: Record<string, string>): Promise<Record<string, unknown>> {
  const out = ts.transpileModule(readFileSync(join(here, file), "utf8"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: false },
  }).outputText;
  const unknown: string[] = [];
  const code = out.replace(/from\s+["']([^"']+)["']/g, (_m, spec: string) => {
    if (REAL[spec]) return `from ${JSON.stringify(REAL[spec])}`;
    if (stubs[spec] !== undefined) {
      const f = join(dir, `stub-${n++}.mjs`);
      writeFileSync(f, stubs[spec]);
      return `from ${JSON.stringify(pathToFileURL(f).href)}`;
    }
    unknown.push(spec);
    return `from ${JSON.stringify(spec)}`;
  });
  assert.deepEqual(unknown, [], `${file} imports something this test doesn't know`);
  const f = join(dir, `mod-${n++}.mjs`);
  writeFileSync(f, code);
  return import(pathToFileURL(f).href);
}

type El = { type: unknown; props: Record<string, unknown> };
const nameOf = (e: El) => (typeof e.type === "function" ? (e.type as { name: string }).name : String(e.type));
function all(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((c) => all(c, out));
  else if (node && typeof node === "object" && "type" in node) {
    out.push(node as El);
    all((node as El).props?.children, out);
  }
  return out;
}
const text = (node: unknown): string =>
  Array.isArray(node) ? node.map(text).join("") : typeof node === "string" ? node : node && typeof node === "object" && "props" in node ? text((node as El).props.children) : "";
const find = (tree: unknown, name: string) => all(tree).find((e) => nameOf(e) === name) as El | undefined;
const button = (tree: unknown, label: string) => all(tree).find((e) => nameOf(e) === "Button" && text(e.props.children) === label) as El | undefined;
const settle = () => new Promise((r) => setTimeout(r, 0));

function fresh() {
  world.slots = [];
  world.i = 0;
  world.effects = [];
  world.calls = [];
  world.nav = [];
  world.answer = () => null;
}

/** Draws once, runs the effects that draw started, waits for what they sent, and draws again. */
async function draw(fn: () => unknown): Promise<unknown> {
  world.i = 0;
  world.effects = [];
  fn();
  for (const e of world.effects.splice(0)) e();
  await settle();
  await settle();
  world.i = 0;
  world.effects = [];
  return fn();
}
/** One draw with no effects run: what the very first render after a change shows. */
function once<T>(fn: () => T): T {
  world.i = 0;
  world.effects = [];
  return fn();
}

const held = { leagueId: L, leagueName: "Tuesday", key: KEY, accountId: A, at: "2026-12-25T10:00:00Z" };
const WRONG_KEY = { ok: false, code: "wrong-key", message: "That key doesn't open this league.", field: null, status: 403 };

// ---- the gate component ---------------------------------------------------------------------

test("the gate: loading, Sign in, doesn't run this league, Key stopped with its two buttons, and nothing once ready", async () => {
  const mod = (await load("components/leagues/operator-gate.tsx", { ...KIT, "./operator-tools.tsx": component(["KeyStopped"]), "./parts.tsx": component(["Notice"]) })) as {
    gateScreen: (access: unknown, stopped: boolean, forget: () => Promise<void>) => unknown;
  };
  const forgot: number[] = [];
  const forget = async () => void forgot.push(1);
  fresh();

  const loading = mod.gateScreen({ state: "loading" }, false, forget);
  assert.equal(find(loading, "Notice")?.props.title, "Loading the league");
  assert.equal(button(loading, "Sign in"), undefined);

  const out = mod.gateScreen({ state: "signed-out" }, false, forget);
  assert.match(text(out), /Sign in to run this league/);
  (button(out, "Sign in")?.props.onPress as () => void)();
  assert.deepEqual(world.nav, ["push /account/sign-in"]);
  assert.equal(find(out, "KeyStopped"), undefined, "signed out never shows the key's state");

  world.nav = [];
  const none = mod.gateScreen({ state: "none" }, false, forget);
  assert.match(text(none), /This phone doesn.t run this league/);
  (button(none, "Get my events back")?.props.onPress as () => void)();
  (button(none, "Leagues you run")?.props.onPress as () => void)();
  assert.deepEqual(world.nav, ["push /account/devices", "replace /leagues/run"]);
  assert.equal(mod.gateScreen({ state: "none" }, true, forget) && find(mod.gateScreen({ state: "none" }, true, forget), "KeyStopped"), undefined, "no key held: the stopped card has nothing to forget");

  world.nav = [];
  const stopped = mod.gateScreen({ state: "ready", key: KEY, held }, true, forget);
  const card = find(stopped, "KeyStopped") as El;
  assert.ok(card, "a stopped key shows the Key stopped card");
  assert.match(text(stopped), /Tuesday/);
  (card.props.onRecover as () => void)();
  assert.deepEqual(world.nav, ["push /account/devices"]);
  (card.props.onForget as () => void)();
  await settle();
  assert.deepEqual(forgot, [1], "Forget drops the key here");
  assert.deepEqual(world.nav, ["push /account/devices", "replace /leagues/run"], "and then goes back to the list");

  assert.equal(mod.gateScreen({ state: "ready", key: KEY, held }, false, forget), null, "ready and working: the tools show");
});

// ---- wrong-key on both screens ----------------------------------------------------------------

const PUBLIC_LEAGUE = { id: L, name: "Tuesday", archived: false, createdAt: "x", seasons: [] };
const openSeason = { id: S, leagueId: L, name: "Winter", status: "open", gameType: "8-ball", format: "team-round-robin", startsOn: "2027-01-12", weekday: 2, rounds: 1, gamesPerMatch: 9, pointsWin: 2, pointsTie: 1, pointsLoss: 0, rosterMin: 3, rosterMax: 8, playoffTeams: 0, skipDates: [], rev: 1, divisions: [{ id: D, name: "A" }], teams: [] };

test("the league screen: a step answering wrong-key, or the hall read answering it, shows the Key stopped step", async () => {
  const mod = await load("app/leagues/run/[leagueId]/index.tsx", SCREEN);
  const screen = mod.default as () => unknown;

  fresh();
  world.access = { state: "ready", key: KEY, held };
  world.load = { state: "ready", data: PUBLIC_LEAGUE };
  let tree = await draw(screen);
  const card = find(tree, "LeagueCard") as El;
  assert.ok(card, "the tools show while the key works");
  world.answer = (method) => (method === "PATCH" ? WRONG_KEY : null);
  const out = (await (card.props.send as (s: unknown) => Promise<{ ok: boolean; code?: string }>)({ kind: "rename", name: "Wednesday" })) as { ok: boolean; code?: string };
  assert.equal(out.code, "wrong-key");
  tree = once(screen);
  assert.deepEqual((tree as El).props, { state: "ready", stopped: true }, "the gate takes over with the Key stopped step");

  fresh();
  world.answer = (method, path) => (method === "GET" && path === `/leagues/${L}/hall` ? WRONG_KEY : null);
  tree = await draw(screen);
  assert.deepEqual((tree as El).props, { state: "ready", stopped: true }, "the hall read's wrong-key stops it too");

  fresh();
  world.answer = (method, path) => (method === "GET" && path === `/leagues/${L}/hall` ? { ok: false, code: "unavailable", message: "Down", field: null, status: 503 } : null);
  tree = await draw(screen);
  assert.ok(find(tree, "HallCard"), "an outage on the hall read is not a stopped key");
});

test("the season screen: a step answering wrong-key shows the Key stopped step", async () => {
  const mod = await load("app/leagues/run/[leagueId]/[seasonId].tsx", SCREEN);
  const screen = mod.default as () => unknown;
  fresh();
  world.access = { state: "ready", key: KEY, held };
  world.load = { state: "ready", data: { league: { ...PUBLIC_LEAGUE, seasons: [openSeason] }, season: openSeason, schedule: null, standings: null } };
  const tree = await draw(screen);
  const card = find(tree, "SeasonCard") as El;
  assert.ok(card);
  world.answer = (method) => (method === "POST" ? WRONG_KEY : null);
  await (card.props.send as (s: unknown) => Promise<unknown>)({ kind: "season", seasonId: S, action: "draft" });
  assert.deepEqual((once(screen) as El).props, { state: "ready", stopped: true });
});

test("the season screen: captain codes shown once stay on screen when the reload after Add a team fails, until Done", async () => {
  const mod = await load("app/leagues/run/[leagueId]/[seasonId].tsx", SCREEN);
  const screen = mod.default as () => unknown;
  fresh();
  world.access = { state: "ready", key: KEY, held };
  world.load = { state: "ready", data: { league: { ...PUBLIC_LEAGUE, seasons: [openSeason] }, season: openSeason, schedule: null, standings: null } };
  let tree = await draw(screen);
  const form = find(tree, "TeamForCaptain") as El;
  const reply = { team: { id: "t1", name: "Sharks" }, captainCode: "captain-code-0123456789", joinCode: "join-code-0123456789" };
  (form.props.onMade as (r: unknown) => void)(reply);
  assert.equal((find(once(screen), "TeamForCaptain") as El).props.made, reply, "the form shows the codes the screen holds");
  world.load = { state: "failed", message: "Couldn't reach Runout.", code: "offline" };
  tree = once(screen);
  const codes = find(tree, "CaptainCodesCard") as El;
  assert.ok(codes, "the codes card stays when the season can't be shown");
  assert.equal(codes.props.made, reply);
  assert.ok(find(tree, "Notice"), "beside the failed notice");
  (codes.props.onClose as () => void)();
  assert.equal(find(once(screen), "CaptainCodesCard"), undefined, "Done takes them away");
});

// ---- the access hooks after a switch ----------------------------------------------------------

const HOOKS: Record<string, string> = {
  react: REACT,
  "@/lib/use-session": `export function useSession() { return ${W}.session; }`,
  "./operator-app.ts": `export const operatorKeys = () => ({
  get: async (id) => { ${W}.storeReads.push("get:" + id); return ${W}.held[id] ?? null; },
  list: async () => { ${W}.storeReads.push("list"); return Object.values(${W}.held); },
  remove: async () => {},
});`,
};

test("the access hooks: after a switch or a sign-out, no render gets the previous account's key or list", async () => {
  const mod = (await load("components/leagues/use-operator.ts", HOOKS)) as {
    useOperatorKey: (id: string) => { access: { state: string; key?: string } };
    useRunnable: () => { leagues: unknown[] | null };
  };
  world.held = { [L]: held };

  fresh();
  world.session = { status: "in", email: null, userId: A };
  assert.equal(((await draw(() => mod.useOperatorKey(L))) as { access: { key?: string } }).access.key, KEY, "A runs it");
  world.session = { status: "in", email: null, userId: B };
  const first = once(() => mod.useOperatorKey(L)).access;
  assert.deepEqual(first, { state: "loading" }, "B's first render: not A's key");
  assert.deepEqual(((await draw(() => mod.useOperatorKey(L))) as { access: unknown }).access, { state: "none" });
  world.session = { status: "out" };
  assert.deepEqual(once(() => mod.useOperatorKey(L)).access, { state: "loading" }, "signed out, first render: nothing of B's either");
  assert.deepEqual(((await draw(() => mod.useOperatorKey(L))) as { access: unknown }).access, { state: "signed-out" });
  // Back to A, then out: the first signed-out render never carries A's key.
  world.session = { status: "in", email: null, userId: A };
  await draw(() => mod.useOperatorKey(L));
  world.session = { status: "out" };
  assert.ok(!JSON.stringify(once(() => mod.useOperatorKey(L))).includes(KEY));

  fresh();
  world.session = { status: "in", email: null, userId: A };
  assert.deepEqual(((await draw(() => mod.useRunnable())) as { leagues: unknown[] }).leagues, [held]);
  world.session = { status: "in", email: null, userId: B };
  assert.equal(once(() => mod.useRunnable()).leagues, null, "B's first render: still loading, not A's list");
  assert.deepEqual(((await draw(() => mod.useRunnable())) as { leagues: unknown[] }).leagues, []);
  world.session = { status: "out" };
  assert.deepEqual(once(() => mod.useRunnable()).leagues, [], "signed out: empty at once");
});

// ---- use-session's user id ----------------------------------------------------------------------

test("use-session: a signed-in session carries the Supabase user id, kept current as the person switches", async () => {
  const mod = (await load("lib/use-session.ts", {
    react: REACT,
    "./auth.ts": `const client = { auth: {
  getSession: async () => ({ data: { session: ${W}.authSession } }),
  onAuthStateChange: (f) => { ${W}.authListener = f; return { data: { subscription: { unsubscribe() {} } } }; },
} };
export const authClient = () => client;`,
  })) as { useSession: () => unknown };
  fresh();
  world.authSession = { user: { id: A, email: "a@example.com" } };
  assert.deepEqual(await draw(() => mod.useSession()), { status: "in", email: "a@example.com", userId: A });
  world.authListener?.("SIGNED_IN", { user: { id: B, email: "b@example.com" } });
  assert.deepEqual(once(() => mod.useSession()), { status: "in", email: "b@example.com", userId: B });
  world.authListener?.("SIGNED_IN", { user: { email: "c@example.com" } });
  assert.deepEqual(once(() => mod.useSession()), { status: "in", email: "c@example.com" }, "no id from Auth: none made up");
  world.authListener?.("SIGNED_OUT", null);
  assert.deepEqual(once(() => mod.useSession()), { status: "out" });
});
