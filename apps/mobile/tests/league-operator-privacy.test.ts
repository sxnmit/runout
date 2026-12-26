// Privacy for running a league on the phone (docs/decisions/0043 D-P01, D-P02, D-P07): someone
// who isn't the league's operator here gets nothing. Signed out, the access hook never even
// reads the key store; signed in as another account, or with no key, it gives no key; the
// operator routes then show their gate and send nothing with a key (the league itself isn't
// read either). With the right account, the reads are the public league read (no key, no
// token) and the hall (the key, and the token only to the account read). No operator file
// reads a roster, a phone or an email, logs, or reaches the secure store but through
// operator-keys.ts.
//
// The route files and use-operator.ts are compiled with TypeScript and loaded with stand-ins
// for React, React Native, expo-router, the kit and the stores; operator.ts, calls.ts and
// operator-keys.ts are the real ones.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const L = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const KEY = `rk1_${"K".repeat(43)}`;

type Call = { method: string; path: string; opts: Record<string, unknown> | undefined };
type World = {
  slots: unknown[];
  i: number;
  effects: (() => void)[];
  calls: Call[];
  reads: Promise<unknown>[];
  access: unknown;
  session: unknown;
  storeReads: string[];
  held: Record<string, unknown>;
};
const world: World = { slots: [], i: 0, effects: [], calls: [], reads: [], access: null, session: null, storeReads: [], held: {} };
(globalThis as unknown as { __opPrivacy: World }).__opPrivacy = world;
const W = "globalThis.__opPrivacy";

const component = (names: string[]) => names.map((n) => `export function ${n}() { return null; }`).join("\n");
const COMMON: Record<string, string> = {
  react: `export function useState(init) { const k = ${W}.i++; if (!(k in ${W}.slots)) ${W}.slots[k] = typeof init === "function" ? init() : init; return [${W}.slots[k], (v) => { ${W}.slots[k] = typeof v === "function" ? v(${W}.slots[k]) : v; }]; }
export function useCallback(f) { return f; }
export function useMemo(f) { return f(); }
export function useRef(v) { return { current: v }; }
export function useEffect(f) { ${W}.effects.push(f); }`,
  "react/jsx-runtime": `export const Fragment = "Fragment"; export function jsx(type, props) { return { type, props }; } export const jsxs = jsx;`,
  "react-native": `export const View = "View"; export const Pressable = "Pressable";`,
  "expo-router": `export const router = { push() {}, replace() {} }; export function useLocalSearchParams() { return { leagueId: "${L}", seasonId: "${S}" }; } export function Link() { return null; }`,
  "@/components/finder/badge": component(["Badge"]),
  "@/components/screen": component(["Screen"]),
  "@/components/ui/button": component(["Button"]),
  "@/components/ui/card": component(["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent", "CardFooter"]),
  "@/components/ui/text": component(["Text"]),
  "@/components/leagues/app-deps": `const rec = (method) => async (path, a, b) => { const opts = method === "GET" ? a : b; ${W}.calls.push({ method, path, opts }); return { ok: false, code: "offline", message: "offline", field: null, status: 0 }; };
export const appLeagueDeps = () => ({ api: { get: rec("GET"), post: rec("POST"), patch: rec("PATCH"), delete: rec("DELETE") }, codes: { list: async () => [], get: async () => null } });`,
  "@/components/leagues/operator-app": `export const operatorKeys = () => ({ rename: async () => null, get: async () => null, list: async () => [], remove: async () => {} });`,
  "@/components/leagues/operator-gate": `export function gateScreen(access, stopped) { return access.state === "ready" && !stopped ? null : { type: "Gate", props: { state: access.state } }; }`,
  "@/components/leagues/operator-tools": component(["HallCard", "LeagueCard", "SeasonEditor", "SeasonCard", "DivisionsCard", "TeamsCard", "TeamForCaptain", "CaptainCodesCard", "NightTools", "MatchRow"]),
  "@/components/leagues/parts": component(["Notice", "Said", "Choice"]),
  "@/components/leagues/playoffs-tab": component(["PlayoffsTab"]),
  "@/components/leagues/standings-table": component(["StandingsTable"]),
  "@/components/leagues/use-load": `export function useLoad(read) { ${W}.reads.push(Promise.resolve().then(read)); return { load: { state: "loading" }, again() {} }; }`,
  "@/components/leagues/use-operator": `export function useOperatorKey() { return { access: ${W}.access, forget: async () => {} }; }`,
  "@/components/leagues/next-season-operator": component(["StartNextCard", "NextSeasonPicker", "NewCaptainCodesCard"]),
};
const real = (p: string) => pathToFileURL(join(here, p)).href;
const REAL: Record<string, string> = {
  "@/components/leagues/calls": real("components/leagues/calls.ts"),
  "@/components/leagues/operator": real("components/leagues/operator.ts"),
  "@/components/leagues/view": real("components/leagues/view.ts"),
  "./operator-keys.ts": real("components/leagues/operator-keys.ts"),
  "@runout/domain/league-carry": import.meta.resolve("@runout/domain/league-carry"),
};

const dir = mkdtempSync(join(tmpdir(), "operator-privacy-"));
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

function fresh(access: unknown) {
  world.slots = [];
  world.i = 0;
  world.effects = [];
  world.calls = [];
  world.reads = [];
  world.access = access;
}

/** Draws the screen once, runs its effects, and waits for every read it started. */
async function draw(screen: () => unknown) {
  world.i = 0;
  const tree = screen();
  for (const e of world.effects.splice(0)) e();
  await Promise.all(world.reads);
  await new Promise((r) => setTimeout(r, 0));
  return tree as { type: unknown; props: Record<string, unknown> };
}

const ROUTES = ["app/leagues/run/[leagueId]/index.tsx", "app/leagues/run/[leagueId]/[seasonId].tsx", "app/leagues/run/[leagueId]/next.tsx"];
const held = { leagueId: L, leagueName: "Tuesday", key: KEY, accountId: A, at: "2026-12-25T10:00:00Z" };

test("signed out, another account, no key: each operator route shows its gate and sends nothing at all", async () => {
  for (const file of ROUTES) {
    const mod = await load(file, COMMON);
    for (const access of [{ state: "loading" }, { state: "signed-out" }, { state: "none" }]) {
      fresh(access);
      const tree = await draw(mod.default as () => unknown);
      assert.equal(tree.type, "Gate", `${file} ${access.state}: the gate shows`);
      assert.deepEqual(world.calls, [], `${file} ${access.state}: nothing is sent, not even the public league read`);
    }
  }
});

test("the right account: the league is the public read (no key, no token); the hall read sends the key, and the token only to the account read", async () => {
  const mod = await load(ROUTES[0], COMMON);
  fresh({ state: "ready", key: KEY, held });
  await draw(mod.default as () => unknown);
  const byPath = (p: string) => world.calls.find((c) => c.path === p) as Call;
  assert.deepEqual(byPath(`/leagues/${L}`).opts, { auth: "none" });
  assert.deepEqual(byPath(`/leagues/${L}/hall`).opts, { auth: "none", headers: { authorization: `Bearer ${KEY}` } });
  assert.deepEqual(byPath("/leagues/me/halls").opts, { auth: "required" });
  assert.equal(world.calls.length, 3);
  const season = await load(ROUTES[1], COMMON);
  fresh({ state: "ready", key: KEY, held });
  await draw(season.default as () => unknown);
  assert.deepEqual(
    world.calls.map((c) => [c.path, c.opts]),
    [[`/leagues/${L}`, { auth: "none" }]],
    "the season page reads only public data until a step is pressed",
  );
});

// ---- the access hook ------------------------------------------------------------------------

const HOOK_STUBS: Record<string, string> = {
  react: COMMON.react,
  "@/lib/use-session": `export function useSession() { return ${W}.session; }`,
  "./operator-app.ts": `export const operatorKeys = () => ({
  get: async (id) => { ${W}.storeReads.push("get:" + id); return ${W}.held[id] ?? null; },
  list: async () => { ${W}.storeReads.push("list"); return Object.values(${W}.held); },
  remove: async () => {},
});`,
};

async function hook<T>(fn: () => T): Promise<T> {
  world.slots = [];
  world.effects = [];
  world.storeReads = [];
  world.i = 0;
  fn();
  for (const e of world.effects.splice(0)) e();
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  world.i = 0;
  world.effects = [];
  return fn();
}

test("the access hook: signed out never reads the key store; another account and a missing key get no key; only the account that got it does", async () => {
  const mod = (await load("components/leagues/use-operator.ts", HOOK_STUBS)) as {
    useOperatorKey: (id: string) => { access: { state: string; key?: string } };
    useRunnable: () => { account: string | null | undefined; leagues: unknown[] | null };
  };
  world.held = { [L]: held };

  world.session = { status: "out" };
  assert.deepEqual((await hook(() => mod.useOperatorKey(L))).access, { state: "signed-out" });
  assert.deepEqual(world.storeReads, [], "signed out: the store isn't even read");
  assert.deepEqual((await hook(() => mod.useRunnable())).leagues, []);
  assert.deepEqual(world.storeReads, []);

  world.session = { status: "off" };
  assert.deepEqual((await hook(() => mod.useOperatorKey(L))).access, { state: "signed-out" });

  world.session = { status: "loading" };
  assert.deepEqual((await hook(() => mod.useOperatorKey(L))).access, { state: "loading" });
  assert.deepEqual(world.storeReads, []);

  world.session = { status: "in", email: "b@example.com", userId: B };
  assert.deepEqual((await hook(() => mod.useOperatorKey(L))).access, { state: "none" }, "another account on the same phone");
  assert.deepEqual((await hook(() => mod.useRunnable())).leagues, []);

  world.session = { status: "in", email: "a@example.com" };
  assert.deepEqual((await hook(() => mod.useOperatorKey(L))).access, { state: "signed-out" }, "a session with no account id counts as nobody");

  world.session = { status: "in", email: "a@example.com", userId: A };
  const mine = (await hook(() => mod.useOperatorKey(L))).access;
  assert.equal(mine.state, "ready");
  assert.equal(mine.key, KEY);
  assert.equal((await hook(() => mod.useOperatorKey("99999999-9999-4999-8999-999999999999"))).access.state, "none", "a league with no key here");
  assert.deepEqual((await hook(() => mod.useRunnable())).leagues, [held]);
});

// ---- what the operator files may touch ------------------------------------------------------

const OPERATOR_FILES = [
  "components/leagues/operator.ts",
  "components/leagues/operator-keys.ts",
  "components/leagues/operator-app.ts",
  "components/leagues/operator-gate.tsx",
  "components/leagues/operator-tools.tsx",
  "components/leagues/next-season-operator.tsx",
  "components/leagues/use-operator.ts",
  ...readdirSync(join(here, "app/leagues/run"), { recursive: true })
    .map((p) => join("app/leagues/run", String(p)))
    .filter((p) => /\.tsx?$/.test(p) && statSync(join(here, p)).isFile()),
];

test("no operator file reads a roster, a phone or an email from the server, logs, or reaches the secure store but through operator-keys.ts", () => {
  assert.ok(OPERATOR_FILES.length >= 10, `the operator files are all here: ${OPERATOR_FILES.join(", ")}`);
  for (const file of OPERATOR_FILES) {
    const src = readFileSync(join(here, file), "utf8");
    const name = relative(here, join(here, file));
    // f.phone / f.email are the captain's details typed into the new team form; captain.phone is its body.
    const reads = src.replace(/\bf\.(phone|email)\b/g, "");
    assert.doesNotMatch(reads, /\.roster\b|\.phone\b|\.email\b/, `${name} reads no roster, phone or email`);
    assert.doesNotMatch(src, /\.team\(/, `${name} never reads a team with the operator key (that read has players' phones)`);
    assert.doesNotMatch(src, /console\./, `${name} logs nothing`);
    assert.doesNotMatch(src, /expo-secure-store|localStorage|AsyncStorage/, `${name} keeps nothing in plain storage or the store directly`);
  }
});

test("a raw operator key never lands on this phone: only operator-keys.ts writes keys, and only device keys", () => {
  const keysSrc = readFileSync(join(here, "components/leagues/operator-keys.ts"), "utf8");
  assert.match(keysSrc, /if \(!isDeviceKey\(entry\.key\)\) throw/);
  for (const file of OPERATOR_FILES.filter((f) => !f.endsWith("operator-keys.ts"))) {
    const src = readFileSync(join(here, file), "utf8");
    assert.doesNotMatch(src, /setItemAsync|deviceStore\(\)\.set/, `${file} writes nothing to the store`);
  }
  // Making a league keeps only the device key the link step answered (operator.ts finishLeague
  // passes claim.key to keep; league-operator.test.ts checks what lands in the store), never the raw one.
  const makeSrc = readFileSync(join(here, "app/leagues/run/new.tsx"), "utf8");
  assert.equal(makeSrc.match(/\.put\(/g)?.length, 1, "one put, in keep");
  assert.match(makeSrc, /keep: \(e\) => operatorKeys\(\)\.put\(\{ \.\.\.e, at: /);
  assert.doesNotMatch(makeSrc, /\boperatorKey\b[^\n]*\.put\(|\.put\([^\n]*\boperatorKey\b/, "the raw key is never kept");
});
