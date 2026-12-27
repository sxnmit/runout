// Audit Dec 27 items 2 and 6 on the phone. The Play tab (rankings and practice, in the News
// tab's old place), the Me row to My rankings, and the member pass (app/me/pass.tsx) with its
// button on My memberships' cards. Each real screen file is compiled with small stand-ins for
// React, React Native and the kit, drawn from a given state, and its real buttons pressed (the
// same harness as tests/hall-tools-screens.test.ts).
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after, beforeEach } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import type { LeaderboardReply, LeaderboardRow } from "@runout/api/rankings";
import { BUILT_IN_DRILLS } from "@runout/domain/drills";
import { COUNTER_WORDS, PASS_FRESH_MS, STAFF_STATUS_WORDS, staffLine } from "@runout/domain/member-check";
import { MEMBER_STATUS_WORDS, memberLine } from "../lib/hall-tools/plans.ts";
import { ME_ROUTES, meView, passHref } from "../lib/account.ts";
import { createMemberships, START, type ListState, type MyMembership, type ScreenState } from "../lib/memberships.ts";
import { passScreen, UNREACHABLE_WORDS } from "../lib/member-pass.ts";
import { PLAY_LINKS, PLAY_WORDS, TOP_COUNT, topPath, topView } from "../components/play/model.ts";
import type { Api, ApiCall } from "../lib/api.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const NOW = Date.UTC(2026, 11, 27, 20);
const DAY = 86_400_000;

type El = { type: unknown; props: Record<string, unknown> };
type World = {
  pushed: unknown[];
  gets: { path: string; opts: unknown }[];
  keys: string[];
  call: ApiCall<LeaderboardReply> | null;
  session: { status: string };
  params: Record<string, string>;
  memberships: { state: ScreenState; act: Record<string, (...a: unknown[]) => unknown> };
  calls: string[];
  slots: unknown[];
  slot: number;
};
const world: World = {
  pushed: [],
  gets: [],
  keys: [],
  call: null,
  session: { status: "out" },
  params: {},
  memberships: { state: START, act: {} },
  calls: [],
  slots: [],
  slot: 0,
};
(globalThis as unknown as { __play: World }).__play = world;
const W = "globalThis.__play";
const named = (names: string[]) => names.map((n) => `export function ${n}() { return null; }`).join("\n");
const real = (file: string) => pathToFileURL(join(here, file)).href;

const STUBS: Record<string, string> = {
  react: `const w = () => ${W};
export function use() { return true; }
export function useState(i) { const s = w(); const k = s.slot++; if (!(k in s.slots)) s.slots[k] = typeof i === "function" ? i() : i; return [s.slots[k], (v) => { s.slots[k] = typeof v === "function" ? v(s.slots[k]) : v; }]; }
export function useEffect() {}`,
  "react/jsx-runtime": `export const Fragment = "Fragment"; export function jsx(type, props) { return { type, props }; } export const jsxs = jsx;`,
  "react-native": `export const View = "View"; export const ScrollView = "ScrollView"; export const ActivityIndicator = "ActivityIndicator";`,
  "react-native-safe-area-context": `export function useSafeAreaInsets() { return { top: 0, bottom: 0, left: 0, right: 0 }; }`,
  "expo-router": `export const router = { push: (p) => ${W}.pushed.push(p) };
export function useRouter() { return router; }
export function useLocalSearchParams() { return ${W}.params; }`,
  "expo-router/react-navigation": `export const HeaderShownContext = {};`,
  "lucide-react-native": named(["Dumbbell", "Trophy"]),
  "@/components/screen": named(["Screen"]),
  "@/components/ui/button": named(["Button"]),
  "@/components/ui/card": named(["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent", "CardFooter"]),
  "@/components/ui/text": named(["Text"]),
  "@/components/ui/icon": named(["Icon"]),
  "@/components/finder/badge": named(["Badge"]),
  "@/components/rankings/parts": named(["LeaderRowItem", "StateCard"]),
  "@/components/rankings/use-call": `export function useCall(key, run) { ${W}.keys.push(key); void run(new AbortController().signal); return { call: ${W}.call, retry: () => ${W}.calls.push("retry"), busy: false }; }`,
  "@/lib/api": `export const api = { get: (path, opts) => { ${W}.gets.push({ path, opts }); return Promise.resolve({ ok: false, code: "offline", message: "x", field: null, status: 0 }); } };`,
  "@/lib/use-session": `export function useSession() { return ${W}.session; }`,
  "@/lib/account": `export const ME_ROUTES = ${JSON.stringify(ME_ROUTES)};`,
  "@/lib/use-memberships": `export function useMemberships() { return ${W}.memberships; }`,
  "@/lib/utils": `export const cn = (...c) => c.filter(Boolean).join(" ");`,
};

const dir = mkdtempSync(join(tmpdir(), "play-pass-"));
after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;

/** Compiles a .tsx file to an .mjs whose imports go to stand-ins, the given real files or @runout packages. */
function compile(file: string, reals: Record<string, string> = {}): string {
  const out = ts.transpileModule(readFileSync(join(here, file), "utf8"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const unknown: string[] = [];
  const code = out.replace(/from\s+["']([^"']+)["']/g, (_m, spec: string) => {
    if (reals[spec]) return `from ${JSON.stringify(reals[spec])}`;
    if (spec.startsWith("@runout/")) return `from ${JSON.stringify(import.meta.resolve(spec))}`;
    if (STUBS[spec] === undefined) {
      unknown.push(spec);
      return `from ${JSON.stringify(spec)}`;
    }
    const stub = join(dir, `stub-${n++}.mjs`);
    writeFileSync(stub, STUBS[spec]);
    return `from ${JSON.stringify(pathToFileURL(stub).href)}`;
  });
  assert.deepEqual(unknown, [], `${file} imports something this test doesn't know`);
  const path = join(dir, `mod-${n++}.mjs`);
  writeFileSync(path, code);
  return pathToFileURL(path).href;
}
const REALS = {
  "@/components/play/model": real("components/play/model.ts"),
  "@/lib/back": real("lib/back.ts"),
  "@/lib/member-pass": real("lib/member-pass.ts"),
};
const load = async (file: string) => (await import(compile(file, REALS))) as Record<string, unknown>;

const isEl = (v: unknown): v is El => typeof v === "object" && v !== null && "props" in v && "type" in v;
const drawn = (e: El): unknown => (typeof e.type === "function" ? (e.type as (p: unknown) => unknown)(e.props) : null);
function all(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((x) => all(x, out));
  else if (isEl(node)) {
    out.push(node);
    const inner = drawn(node);
    if (inner) all(inner, out);
    else for (const v of Object.values(node.props)) if (v && typeof v === "object") all(v, out);
  }
  return out;
}
const kind = (e: El) => (typeof e.type === "function" ? e.type.name : String(e.type));
const textOf = (node: unknown): string =>
  typeof node === "string" || typeof node === "number"
    ? String(node)
    : Array.isArray(node)
      ? node.map(textOf).join("")
      : isEl(node)
        ? (() => {
            const inner = drawn(node);
            return inner ? textOf(inner) : textOf(node.props.children);
          })()
        : "";
const buttons = (tree: unknown) => all(tree).filter((e) => kind(e) === "Button");
const labels = (tree: unknown) => buttons(tree).map((b) => textOf(b.props.children));
const buttonNamed = (tree: unknown, label: string) => {
  const b = buttons(tree).filter((x) => textOf(x.props.children) === label);
  assert.equal(b.length, 1, `one ${label} button (saw ${labels(tree).join(", ")})`);
  return b[0];
};
const press = (b: El) => (b.props.onPress as () => void)();
const of = (tree: unknown, k: string) => all(tree).filter((e) => kind(e) === k);
const draw = (s: () => unknown) => {
  world.slot = 0;
  return s();
};

beforeEach(() => {
  world.pushed = [];
  world.gets = [];
  world.keys = [];
  world.calls = [];
  world.slots = [];
  world.slot = 0;
  world.call = null;
  world.session = { status: "out" };
  world.params = {};
});

const leader = (i: number): LeaderboardRow => ({ rank: i, playerId: `p-${i}`, name: `Player ${i}`, rating: 600 - i, games: 30, provisional: i > 3 }) as LeaderboardRow;
const board = (count: number): ApiCall<LeaderboardReply> => ({ ok: true, status: 200, data: { rows: Array.from({ length: count }, (_, i) => leader(i + 1)), venueName: null } as unknown as LeaderboardReply });

// ---- the tab bar ------------------------------------------------------------------------------

test("NAV1: the tab bar has Home, Events, Play and Me; News is gone, and every tab has its screen file", () => {
  const layout = readFileSync(join(here, "app/(tabs)/_layout.tsx"), "utf8");
  const tabs = [...layout.matchAll(/\{ name: "([^"]+)", href: "([^"]+)", label: "([^"]+)"/g)].map((m) => ({ name: m[1], href: m[2], label: m[3] }));
  assert.deepEqual(
    tabs.map((t) => t.label),
    ["Home", "Events", "Play", "Me"],
  );
  for (const t of tabs) {
    assert.ok(existsSync(join(here, "app/(tabs)", `${t.name === "index" ? "index" : t.name}.tsx`)), `${t.name} has a screen`);
    assert.equal(t.href, t.name === "index" ? "/" : `/${t.name}`);
  }
  assert.ok(!existsSync(join(here, "app/(tabs)/news.tsx")), "the placeholder News screen is gone");
  assert.doesNotMatch(layout, /Newspaper|"news"/);
});

test("NAV2: nothing in the app still links to /news", () => {
  const files = (d: string): string[] =>
    readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : /\.(tsx?|json)$/.test(e.name) ? [join(d, e.name)] : []));
  for (const f of [...files(join(here, "app")), ...files(join(here, "components")), ...files(join(here, "lib")), join(here, "app.json")]) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /["'`]\/news\b/, f);
  }
});

// ---- the Play tab -----------------------------------------------------------------------------

test("PLAY1: the tab reads the public leaderboard once, no sign-in, five rows with provisional players", async () => {
  const Play = (await load("app/(tabs)/play.tsx")).default as () => unknown;
  world.call = board(12);
  const tree = draw(Play);
  assert.deepEqual(world.gets, [{ path: topPath(), opts: { auth: "none", signal: (world.gets[0]?.opts as { signal: unknown })?.signal } }]);
  assert.match(topPath(), /^\/rankings\/leaderboard\?/);
  assert.match(topPath(), /includeProvisional=true/);
  assert.match(topPath(), new RegExp(`limit=${TOP_COUNT}$`));
  const rows = of(tree, "LeaderRowItem");
  assert.equal(rows.length, TOP_COUNT);
  assert.deepEqual(
    rows.map((r) => (r.props.row as LeaderboardRow).playerId),
    ["p-1", "p-2", "p-3", "p-4", "p-5"],
  );
  assert.equal(rows.at(-1)?.props.last, true);
  const text = textOf(tree);
  assert.ok(text.includes(PLAY_WORDS.top) && text.includes(PLAY_WORDS.drills) && text.includes(`${BUILT_IN_DRILLS.length} drills built in`), text);
});

test("PLAY2: signed out: See the leaderboard, Sign in and Open drills, each to its screen; no My rankings", async () => {
  const Play = (await load("app/(tabs)/play.tsx")).default as () => unknown;
  world.call = board(2);
  const tree = draw(Play);
  assert.ok(!labels(tree).includes(PLAY_WORDS.mine));
  press(buttonNamed(tree, PLAY_WORDS.board));
  press(buttonNamed(tree, "Sign in"));
  press(buttonNamed(tree, PLAY_WORDS.openDrills));
  assert.deepEqual(world.pushed, ["/rankings?provisional=1", "/account/sign-in", "/drills"]);
  assert.ok(textOf(tree).includes(PLAY_WORDS.signedOut));
});

test("PLAY3: signed in: My rankings opens the player's own page; no Sign in", async () => {
  const Play = (await load("app/(tabs)/play.tsx")).default as () => unknown;
  world.session = { status: "in" };
  world.call = board(2);
  const tree = draw(Play);
  assert.ok(!labels(tree).includes("Sign in"));
  press(buttonNamed(tree, PLAY_WORDS.mine));
  assert.deepEqual(world.pushed, [PLAY_LINKS.mine]);
  assert.equal(PLAY_LINKS.mine, ME_ROUTES.rankings);
  assert.ok(existsSync(join(here, "app/rankings/me.tsx")) && existsSync(join(here, "app/rankings/index.tsx")) && existsSync(join(here, "app/drills/index.tsx")), "every link has its screen");
});

test("PLAY4: loading, empty, refused and offline each show a card; Try again only where it can help", async () => {
  const Play = (await load("app/(tabs)/play.tsx")).default as () => unknown;
  const card = () => of(draw(Play), "StateCard")[0]?.props;
  world.call = null;
  assert.equal(card()?.title, "Loading the leaders");
  world.call = board(0);
  assert.equal(card()?.title, "No ranked players yet");
  assert.equal(card()?.onRetry, undefined);
  world.call = { ok: false, code: "offline", message: "You're offline.", field: null, status: 0 };
  const off = card();
  assert.equal(off?.message, "You're offline.");
  (off?.onRetry as () => void)();
  assert.deepEqual(world.calls, ["retry"]);
  world.call = { ok: false, code: "use-legacy", message: "x", field: null, status: 410 };
  assert.equal(card()?.onRetry, undefined, "rankings off here: no Try again");
  assert.equal(of(draw(Play), "LeaderRowItem").length, 0);
  // Without a board, the tab still offers its ways in.
  assert.ok(labels(draw(Play)).includes(PLAY_WORDS.board) && labels(draw(Play)).includes(PLAY_WORDS.openDrills));
});

test("PLAY5: the top view is the leaderboard's own view cut to five, and the full board opens with the same filter", () => {
  assert.equal(topView(board(9)).kind, "rows");
  assert.equal((topView(board(9)) as { rows: unknown[] }).rows.length, TOP_COUNT);
  assert.equal((topView(board(3)) as { rows: unknown[] }).rows.length, 3);
  assert.equal(PLAY_LINKS.leaderboard, "/rankings?provisional=1", "the board's provisional filter, so ranks match");
});

test("NAV3: Me links to My rankings once signed in with an account; never signed out", () => {
  const ready = meView({ kind: "ready", email: "ann@example.com", account: { displayName: "Ann Lee" } as never });
  assert.ok(ready.links.some((l) => l.label === "My rankings" && l.href === "/rankings/me"));
  const out = meView({ kind: "signed-out" });
  assert.ok(!out.links.some((l) => l.href === "/rankings/me"));
});

// ---- the member pass --------------------------------------------------------------------------

const mem = (over: Partial<MyMembership> = {}): MyMembership => ({
  id: "m-1",
  planId: "p-1",
  venueId: "v-1",
  userId: "u-1",
  status: "active",
  priceCents: 3000,
  startedAt: NOW - 10 * DAY,
  periodEnd: NOW + 20 * DAY,
  cancelAt: null,
  planName: "Monthly",
  venueName: "Shy Lounge",
  ...over,
});
const readyList = (over: Partial<Extract<ListState, { kind: "ready" }>> = {}): ListState => ({ kind: "ready", rows: [mem(), mem({ id: "m-2", venueName: "Corner Pocket", status: "cancelled", periodEnd: NOW - DAY })], stale: null, holder: "Ann Lee", checkedAt: NOW, ...over });
const screenState = (list: ListState, over: Partial<ScreenState> = {}): ScreenState => ({ ...START, list, now: NOW, ...over });

test("PASS1: the pass says the hall, the name, Member, the plan and the staff list's own line", () => {
  const v = passScreen(readyList(), "m-1", NOW + 1000);
  assert.equal(v.kind, "pass");
  if (v.kind !== "pass") return;
  assert.equal(v.pass.venue, "Shy Lounge");
  assert.equal(v.pass.holder, "Ann Lee");
  assert.equal(v.pass.headline, COUNTER_WORDS.member);
  assert.equal(v.pass.line, staffLine("active", NOW + 20 * DAY));
  assert.equal(v.check.fresh, true);
  const ended = passScreen(readyList(), "m-2", NOW);
  assert.equal(ended.kind === "pass" && ended.pass.headline, COUNTER_WORDS.not);
});

test("PASS2: not in the list (someone else's id) shows nothing of any membership", () => {
  assert.deepEqual(passScreen(readyList(), "someone-elses", NOW), { kind: "missing" });
  assert.deepEqual(passScreen({ kind: "signed-out" }, "m-1", NOW), { kind: "signed-out" });
  assert.deepEqual(passScreen({ kind: "loading" }, "m-1", NOW), { kind: "loading" });
  assert.deepEqual(passScreen({ kind: "offline", message: "x" }, "m-1", NOW), { kind: "unreachable", message: UNREACHABLE_WORDS });
  assert.deepEqual(passScreen({ kind: "error", message: "x" }, "m-1", NOW), { kind: "unreachable", message: UNREACHABLE_WORDS });
});

test("PASS3: an old check stops looking current; a list with no check time asks staff to look you up", () => {
  const old = passScreen(readyList(), "m-1", NOW + PASS_FRESH_MS);
  assert.equal(old.kind === "pass" && old.check.fresh, false);
  const stale = passScreen(readyList({ stale: "Couldn't reach Runout" }), "m-1", NOW + 1000);
  assert.equal(stale.kind === "pass" && stale.stale, "Couldn't reach Runout");
  const unknown = passScreen(readyList({ checkedAt: undefined, holder: undefined }), "m-1", NOW);
  assert.ok(unknown.kind === "pass" && !unknown.check.fresh && unknown.pass.holder === "A player");
});

test("PASS4: the pass screen draws the pass; Check again rereads; nothing on it is an id or a code", async () => {
  const Pass = (await load("app/me/pass.tsx")).default as () => unknown;
  world.params = { id: "m-1" };
  const realNow = Date.now;
  Date.now = () => NOW + 2000;
  try {
    world.memberships = { state: screenState(readyList()), act: { load: (...a: unknown[]) => world.calls.push(`load ${JSON.stringify(a)}`) } };
    const tree = draw(Pass);
    const text = textOf(tree);
    for (const bit of ["Shy Lounge", "Ann Lee", "Member", "Monthly", staffLine("active", NOW + 20 * DAY), "Checked with Runout"]) assert.ok(text.includes(bit), `${bit} in ${text}`);
    for (const bit of ["m-1", "u-1", "p-1", "v-1", "Corner Pocket"]) assert.ok(!text.includes(bit), `no ${bit}`);
    press(buttonNamed(tree, "Check again"));
    assert.deepEqual(world.calls, ["load [true]"]);
    const card = of(tree, "Card")[0];
    assert.match(String(card.props.className), /border-status-ok/, "green while it counts and was checked lately");

    // Old check: not green, and Check again is the main button.
    Date.now = () => NOW + PASS_FRESH_MS + 1;
    world.slots = [];
    const later = draw(Pass);
    assert.doesNotMatch(String(of(later, "Card")[0].props.className), /border-status-ok/);
    assert.equal(buttonNamed(later, "Check again").props.variant, "default");
  } finally {
    Date.now = realNow;
  }
});

test("PASS5: someone else's id, signed out or offline: no pass, and the way back", async () => {
  const Pass = (await load("app/me/pass.tsx")).default as () => unknown;
  world.params = { id: "someone-elses" };
  world.memberships = { state: screenState(readyList()), act: { load: (...a: unknown[]) => world.calls.push(`load ${JSON.stringify(a)}`) } };
  let tree = draw(Pass);
  assert.ok(!textOf(tree).includes("Shy Lounge") && !textOf(tree).includes("Ann Lee"));
  press(buttonNamed(tree, "My memberships"));
  assert.deepEqual(world.pushed, [ME_ROUTES.memberships]);

  world.memberships = { state: screenState({ kind: "signed-out" }), act: {} };
  tree = draw(Pass);
  press(buttonNamed(tree, "Sign in"));
  assert.equal(world.pushed.at(-1), ME_ROUTES.signIn);

  world.memberships = { state: screenState({ kind: "offline", message: "x" }), act: { load: (...a: unknown[]) => world.calls.push(`load ${JSON.stringify(a)}`) } };
  tree = draw(Pass);
  assert.ok(textOf(tree).includes(UNREACHABLE_WORDS));
  press(buttonNamed(tree, "Try again"));
  assert.deepEqual(world.calls, ["load []"]);
});

test("PASS6: My memberships' card offers Show member pass only while the membership counts, and it opens that one's pass", async () => {
  const { MembershipCard } = (await load("components/memberships/membership-card.tsx")) as { MembershipCard: (p: unknown) => unknown };
  const { rowView } = await import("../lib/memberships.ts");
  const opened: string[] = [];
  const props = (m: MyMembership) => ({ m, view: rowView(m, NOW), busy: false, onCancel() {}, onResume() {}, onRemove() {}, onPass: (id: string) => opened.push(id) });
  const live = MembershipCard(props(mem()));
  press(buttonNamed(live, "Show member pass"));
  assert.deepEqual(opened, ["m-1"]);
  for (const over of [{ status: "cancelled", periodEnd: NOW - DAY }, { status: "pending", periodEnd: null }, { status: "past_due", periodEnd: NOW - DAY }] as Partial<MyMembership>[]) {
    assert.ok(!labels(MembershipCard(props(mem(over)))).includes("Show member pass"), JSON.stringify(over));
  }
  assert.ok(!labels(MembershipCard({ ...props(mem()), onPass: undefined })).includes("Show member pass"), "no handler, no button");
  assert.equal(passHref("m 1/x"), "/me/pass?id=m%201%2Fx");
  const screen = readFileSync(join(here, "app/me/memberships.tsx"), "utf8");
  assert.match(screen, /onPass=\{\(id\) => router\.push\(passHref\(id\)/);
});

test("PASS7: the list read keeps the holder and the check time; an action keeps them; a sign-out drops them", async () => {
  let now = NOW;
  const replies: ApiCall<unknown>[] = [
    { ok: true, status: 200, data: { memberships: [mem()], holder: "Ann Lee" } },
    { ok: true, status: 200, data: { membership: { ...mem(), status: "cancelling", cancelAt: NOW + 20 * DAY } } },
    // The reread after the cancel gets no answer, so what was kept is what shows.
    { ok: false, code: "offline", message: "You're offline.", field: null, status: 0 },
    { ok: true, status: 200, data: { memberships: [], holder: "Bob Ray" } },
  ];
  const api = { get: async () => replies.shift(), post: async () => replies.shift(), delete: async () => replies.shift() } as unknown as Api;
  let state = START;
  const c = createMemberships({ api, now: () => now, signInOn: true }, (s) => (state = s));
  await c.load();
  assert.equal(state.list.kind === "ready" && state.list.holder, "Ann Lee");
  assert.equal(state.list.kind === "ready" && state.list.checkedAt, NOW);
  now = NOW + 60_000;
  c.ask("cancel", "m-1");
  await c.confirm();
  assert.equal(state.list.kind === "ready" && state.list.holder, "Ann Lee", "the name stays through the action");
  assert.equal(state.list.kind === "ready" && state.list.checkedAt, NOW, "and so does the last good check");
  assert.ok(state.list.kind === "ready" && state.list.stale, "the failed reread is said");
  await c.reset();
  assert.equal(state.list.kind === "ready" && state.list.holder, "Bob Ray", "the next person's own name, never the last one's");
  assert.equal(state.list.kind === "ready" && state.list.rows.length, 0);
});

test("PASS8: the pass line is the phone staff list's own line, word for word", () => {
  assert.deepEqual(MEMBER_STATUS_WORDS, STAFF_STATUS_WORDS);
  for (const status of ["active", "cancelling", "past_due", "pending", "cancelled"] as const) {
    for (const periodEnd of [NOW + 5 * DAY, null]) {
      const r = { membershipId: "m", userId: "u", name: "Ann", planId: "p", planName: "Monthly", status, periodEnd, cancelAt: null };
      assert.equal(memberLine(r), staffLine(status, periodEnd), `${status} ${periodEnd}`);
    }
  }
});
