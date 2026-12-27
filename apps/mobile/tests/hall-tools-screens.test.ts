// Hall tools screens (app/venues/manage/**, components/hall-tools/*, the Me tab's row): each real
// screen file is compiled with small stand-ins for React, React Native and the kit, drawn from a
// given state, and its real buttons pressed, so every test pins which step a tap calls with
// which id, that a removal or a cancel only opens its confirm on the first tap, and that someone
// without the role never sees the button at all. The steps themselves are tests/hall-tools.test.ts.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after, beforeEach } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import type { StaffListReply } from "@runout/api/contract";
import type { Plan } from "@runout/domain/membership";
import { NOT_STAFF_WORDS } from "../lib/hall-tools/common.ts";
import { STAFF_START, type StaffState } from "../lib/hall-tools/staff.ts";
import { PLANS_START, type MemberRow, type PlansState } from "../lib/hall-tools/plans.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const NOW = Date.UTC(2026, 11, 26, 12);
const DAY = 86_400_000;
const V = "11111111-1111-4111-8111-111111111111";

type El = { type: unknown; props: Record<string, unknown> };
type World = {
  state: unknown;
  calls: string[];
  pushed: unknown[];
  shared: unknown[];
  slots: unknown[];
  slot: number;
  entry: { show: boolean; invited: boolean };
};
const world: World = { state: null, calls: [], pushed: [], shared: [], slots: [], slot: 0, entry: { show: false, invited: false } };
(globalThis as unknown as { __hall: World }).__hall = world;
const W = "globalThis.__hall";
const named = (names: string[]) => names.map((n) => `export function ${n}() { return null; }`).join("\n");
const real = (file: string) => pathToFileURL(join(here, file)).href;

const STUBS: Record<string, string> = {
  react: `const w = () => ${W};
export function use() { return true; }
export function useState(i) { const s = w(); const k = s.slot++; if (!(k in s.slots)) s.slots[k] = typeof i === "function" ? i() : i; return [s.slots[k], (v) => { s.slots[k] = typeof v === "function" ? v(s.slots[k]) : v; }]; }
export function useEffect() {}
export function useRef(v) { return { current: v }; }
export function useMemo(f) { return f(); }
export function useCallback(f) { return f; }`,
  "react/jsx-runtime": `export const Fragment = "Fragment"; export function jsx(type, props) { return { type, props }; } export const jsxs = jsx;`,
  "react-native": `export const View = "View"; export const ScrollView = "ScrollView"; export const ActivityIndicator = "ActivityIndicator"; export const RefreshControl = "RefreshControl"; export const Pressable = "Pressable"; export const Linking = { openURL: (u) => ${W}.pushed.push("web " + u) };
export const Platform = { OS: "ios", select: (o) => o.native ?? o.default };
export const Share = { share: async (c) => { ${W}.shared.push(c); return { action: "sharedAction" }; } };`,
  "react-native-safe-area-context": `export function useSafeAreaInsets() { return { top: 0, bottom: 0, left: 0, right: 0 }; }`,
  "expo-router": `export const router = { push: (p) => ${W}.pushed.push(p), replace: (p) => ${W}.pushed.push("replace " + p) };
export function useLocalSearchParams() { return { venueId: "${V}", id: "hall-1" }; }
export function useFocusEffect() {}
export function Link(p) { return null; }`,
  "expo-router/react-navigation": `export const HeaderShownContext = {};`,
  "lucide-react-native": named(["ChevronRight", "ExternalLink"]),
  "@/components/ui/button": named(["Button"]),
  "@/components/ui/card": named(["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent", "CardFooter"]),
  "@/components/ui/text": named(["Text"]),
  "@/components/ui/icon": named(["Icon"]),
  "@/components/finder/badge": named(["Badge"]),
  "@/components/account/parts": named(["Field", "CheckRow", "LinkRow"]),
  "@/components/signups/confirm-sheet": named(["ConfirmSheet"]),
  // The hall editor's leagues card draws on its own (test HL1 below draws it with its own state).
  "@/components/hall-tools/hall-leagues": named(["HallLeagues"]),
  "@/components/screen": named(["Screen"]),
  "@/components/signups/link-offer": named(["LinkOffer"]),
  "@/lib/account": `export const ME_ROUTES = { signIn: "/account/sign-in", signUp: "/account/sign-up", account: "/account" };
export function meView() { return { heading: "Me", detail: null, signedIn: true, links: [] }; }`,
  "@/lib/use-account": `export function useAccount() { return { state: { kind: "ready" }, reload: async () => {} }; }`,
  "@/lib/utils": `export const cn = (...c) => c.filter(Boolean).join(" ");`,
  "@/lib/copy-text": `export async function copyText() { return "copied"; }`,
  "@/lib/links": `export const WEB_ORIGIN = "https://runout-dev.vercel.app"; export const webUrl = (p) => "https://runout-dev.vercel.app" + p;`,
  "@/lib/device-store": `export const deviceStore = () => ({});`,
  "@/lib/hall-tools/invite": `export async function waitingInvite() { return null; }`,
  "@/lib/hall-tools/use-hall-entry": `export function useHallEntry() { return ${W}.entry; }`,
  // The Me tab's row to the events asking to play at your hall (PR 407, decision 0050): off here.
  "@/lib/director/event-hall": `export const HALL_REQUESTS_SCREEN = "/venues/requests";`,
  "@/lib/director/use-runs-hall": `export function useRunsAHall() { return false; }`,
  "@/lib/hall-tools/use-hall": `const rec = (name) => (...args) => { ${W}.calls.push(name + (args.length ? " " + JSON.stringify(args) : "")); return Promise.resolve(true); };
const ACT = new Proxy({}, { get: (_t, k) => rec(String(k)) });
export function hallDeps() { return {}; }
export function useHall() { return { state: ${W}.state, act: ACT }; }`,
};

const dir = mkdtempSync(join(tmpdir(), "hall-screens-"));
after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
const compiled = new Map<string, string>();

/** Compiles a .tsx/.ts file to an .mjs whose imports go to stand-ins, compiled siblings or the real files. */
function compile(file: string, reals: Record<string, string>): string {
  const key = `${file}|${JSON.stringify(reals)}`;
  const done = compiled.get(key);
  if (done) return done;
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
  const url = pathToFileURL(path).href;
  compiled.set(key, url);
  return url;
}

const BASE_REALS = (): Record<string, string> => {
  const parts = compile("components/hall-tools/parts.tsx", {});
  const planForm = compile("components/hall-tools/plan-form.tsx", { "@/components/hall-tools/parts": parts });
  return {
    "@/components/hall-tools/parts": parts,
    "@/components/hall-tools/plan-form": planForm,
    "@/lib/back": real("lib/back.ts"),
    "@/lib/hall-tools/common": real("lib/hall-tools/common.ts"),
    "@/lib/hall-tools/staff": real("lib/hall-tools/staff.ts"),
    "@/lib/hall-tools/plans": real("lib/hall-tools/plans.ts"),
    "@/lib/hall-tools/hall-page": real("lib/hall-tools/hall-page.ts"),
  };
};
const screen = async (file: string) => (await import(compile(file, BASE_REALS()))).default as () => unknown;

const isEl = (v: unknown): v is El => typeof v === "object" && v !== null && "props" in v && "type" in v;
/** Function components of the screen's own files draw here; the kit stand-ins draw nothing. */
const drawn = (e: El): unknown => (typeof e.type === "function" ? (e.type as (p: unknown) => unknown)(e.props) : null);
function all(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((x) => all(x, out));
  else if (isEl(node)) {
    out.push(node);
    // A component that draws something is walked through what it draws (which holds its
    // children); a stand-in that draws nothing is walked through its props.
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
const buttonsNamed = (tree: unknown, label: string) => buttons(tree).filter((b) => textOf(b.props.children) === label);
const press = (b: El) => (b.props.onPress as () => void)();
const draw = (s: () => unknown) => {
  world.slot = 0;
  return s();
};
const of = (tree: unknown, k: string, pick: (e: El) => boolean = () => true) => all(tree).filter((e) => kind(e) === k && pick(e));

beforeEach(() => {
  world.calls = [];
  world.pushed = [];
  world.shared = [];
  world.slots = [];
  world.slot = 0;
});

// ---- the staff screen -------------------------------------------------------------------------

const staffList = (role: "owner" | "manager" | "staff"): StaffListReply => ({
  venueId: V,
  role,
  staff: [
    { userId: "u-ann", role, displayName: "Ann Lee", email: "ann@hall.example", joinedAt: "2026-12-01T00:00:00.000Z", you: true },
    { userId: "u-bo", role: "staff", displayName: "Bo Diaz", email: "bo@hall.example", joinedAt: "2026-12-02T00:00:00.000Z", you: false },
  ],
  invites: role === "owner" ? [{ inviteId: "i-1", role: "staff", email: "dee@hall.example", createdAt: "2026-12-20T00:00:00.000Z", expiresAt: "2026-12-27T00:00:00.000Z", expired: false }] : [],
});
const staffState = (role: "owner" | "manager" | "staff", over: Partial<StaffState> = {}): StaffState => ({
  ...STAFF_START,
  load: { kind: "ready", stale: null, data: { name: "Shy Lounge", list: staffList(role) } },
  ...over,
});

test("SC1: an owner's Remove only opens the confirm; the sheet's button is the one that removes", async () => {
  const Staff = await screen("app/venues/manage/[venueId]/index.tsx");
  world.state = staffState("owner");
  let tree = draw(Staff);
  const remove = buttonsNamed(tree, "Remove");
  assert.equal(remove.length, 1, labels(tree).join(", "));
  press(remove[0]);
  assert.deepEqual(world.calls, [`askRemove ${JSON.stringify(["u-bo"])}`], "the first tap only asks");
  const leave = buttonsNamed(tree, "Leave venue")[0];
  assert.equal(leave.props.disabled, true, "the only owner can't leave");
  assert.equal(of(tree, "ConfirmSheet")[0].props.open, false);

  world.calls = [];
  world.state = staffState("owner", { ask: { kind: "remove", userId: "u-bo" } });
  tree = draw(Staff);
  const sheet = of(tree, "ConfirmSheet")[0];
  assert.deepEqual([sheet.props.open, sheet.props.title, sheet.props.confirm], [true, "Remove Bo Diaz?", "Remove"]);
  (sheet.props.onConfirm as () => void)();
  (sheet.props.onClose as () => void)();
  assert.deepEqual(world.calls, ["confirm", "close"]);
});

test("SC2: an owner's role choice, invite form and open invite each call their own step", async () => {
  const Staff = await screen("app/venues/manage/[venueId]/index.tsx");
  world.state = staffState("owner");
  let tree = draw(Staff);
  const bo = of(tree, "Choices", (e) => e.props.label === "Role for Bo Diaz")[0];
  (bo.props.onChange as (r: string) => void)("manager");
  assert.deepEqual(world.calls, [`setRole ${JSON.stringify(["u-bo", "manager"])}`]);
  world.calls = [];

  const make = () => buttonsNamed(draw(Staff), "Make invite link")[0];
  assert.equal(make().props.disabled, true, "no email typed, nothing to send");
  const email = of(draw(Staff), "Field", (e) => e.props.label === "Their email")[0];
  (email.props.onChangeText as (t: string) => void)("eve@hall.example");
  tree = draw(Staff);
  (of(tree, "Choices", (e) => e.props.label === "Role")[0].props.onChange as (r: string) => void)("manager");
  press(make());
  assert.deepEqual(world.calls, [`invite ${JSON.stringify(["eve@hall.example", "manager"])}`]);
  world.calls = [];

  press(buttonsNamed(draw(Staff), "Cancel")[0]);
  assert.deepEqual(world.calls, [`cancelInvite ${JSON.stringify(["i-1"])}`]);
});

test("SC3: the invite link shows once with Share and Done; Share hands only the link to the share sheet", async () => {
  const Staff = await screen("app/venues/manage/[venueId]/index.tsx");
  const link = `https://runout-dev.vercel.app/venue-invite#tok_abcdefghijklmnopqrstuvwxyz012345`;
  world.state = staffState("owner", { shown: { email: "eve@hall.example", link, until: "Jan 2, 2027" } });
  const tree = draw(Staff);
  assert.ok(textOf(tree).includes(link));
  assert.ok(textOf(tree).includes("You won't see it again"));
  press(buttonsNamed(tree, "Share link")[0]);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(world.shared, [{ message: link }]);
  press(buttonsNamed(tree, "Done")[0]);
  assert.deepEqual(world.calls, ["hideLink"]);
});

test("SC4: managers and staff see the list with roles, and none of an owner's buttons", async () => {
  const Staff = await screen("app/venues/manage/[venueId]/index.tsx");
  for (const role of ["manager", "staff"] as const) {
    world.state = staffState(role);
    const tree = draw(Staff);
    const shown = labels(tree);
    for (const owner of ["Remove", "Leave venue", "Make invite link", "Cancel", "Owner", "Manager", "Staff"]) {
      assert.ok(!shown.includes(owner), `${role} sees no ${owner} button (saw ${shown.join(", ")})`);
    }
    assert.equal(of(tree, "Choices").length, 0);
    assert.equal(of(tree, "Field").length, 0);
    const text = textOf(tree);
    assert.ok(text.includes("Ann Lee") && text.includes("Bo Diaz"));
    const rows = of(tree, "OpenRow").map((r) => r.props.title);
    assert.deepEqual(rows, role === "manager" ? ["Memberships", "Rankings desk", "Leaderboard"] : ["Memberships", "Leaderboard"]);
  }
});

test("SC5: not on the staff (or signed out): the screen says so and shows nothing of the venue", async () => {
  const Staff = await screen("app/venues/manage/[venueId]/index.tsx");
  world.state = { ...STAFF_START, load: { kind: "not-allowed", message: NOT_STAFF_WORDS } };
  let tree = draw(Staff);
  assert.ok(textOf(tree).includes(NOT_STAFF_WORDS));
  assert.deepEqual(labels(tree), []);
  world.state = { ...STAFF_START, load: { kind: "signed-out" } };
  tree = draw(Staff);
  press(buttonsNamed(tree, "Sign in")[0]);
  assert.deepEqual(world.pushed, ["/account/sign-in"]);
});

test("SC6: an only owner reads what leaving needs; the venue delete waits for its name and calls deleteVenue once", async () => {
  const { ONLY_OWNER, VENUE_DELETE_WORDS } = await import("@runout/domain/venue-close");
  const Staff = await screen("app/venues/manage/[venueId]/index.tsx");
  world.state = staffState("owner");
  let tree = draw(Staff);
  assert.ok(textOf(tree).includes(ONLY_OWNER), "Ann is Shy Lounge's only owner");
  assert.ok(textOf(tree).includes(VENUE_DELETE_WORDS.body));
  const del = () => buttonsNamed(draw(Staff), VENUE_DELETE_WORDS.button)[0];
  assert.equal(del().props.disabled, true, "no name typed");
  const box = () => of(draw(Staff), "Field", (e) => e.props.label === VENUE_DELETE_WORDS.confirm("Shy Lounge"))[0];
  (box().props.onChangeText as (t: string) => void)("Shy Loung");
  assert.equal(del().props.disabled, true, "not its name");
  (box().props.onChangeText as (t: string) => void)("shy lounge");
  press(del());
  assert.deepEqual(world.calls, [`deleteVenue ${JSON.stringify(["shy lounge"])}`]);
  // The server's refusal shows by the box.
  world.calls = [];
  world.state = staffState("owner", { problem: { message: VENUE_DELETE_WORDS.hasRecords, field: "confirm" } });
  tree = draw(Staff);
  assert.equal(box().props.problem, VENUE_DELETE_WORDS.hasRecords);
  assert.equal(of(tree, "Notice")[0].props.problem, null, "not in the top notice too");
});

test("SC7: with another owner, no only-owner line", async () => {
  const { ONLY_OWNER } = await import("@runout/domain/venue-close");
  const Staff = await screen("app/venues/manage/[venueId]/index.tsx");
  const list = staffList("owner");
  world.state = { ...staffState("owner"), load: { kind: "ready", stale: null, data: { name: "Shy Lounge", list: { ...list, staff: [...list.staff, { ...list.staff[1], userId: "u-cy", role: "owner", displayName: "Cy Park" }] } } } };
  assert.ok(!textOf(draw(Staff)).includes(ONLY_OWNER));
});

// ---- the memberships screen -------------------------------------------------------------------

const plan = (over: Partial<Plan> = {}): Plan => ({ id: "p-1", venueId: V, name: "Monthly", priceCents: 3000, interval: "month", eventDiscountPct: 20, currency: "CAD", active: true, ...over });
const row = (over: Partial<MemberRow> = {}): MemberRow => ({ membershipId: "m-1", userId: "u-zoe", name: "Zoe Ng", planId: "p-1", planName: "Monthly", status: "active", periodEnd: NOW + 20 * DAY, cancelAt: null, ...over });
const plansState = (role: "owner" | "manager" | "staff", over: Partial<PlansState> = {}): PlansState => ({
  ...PLANS_START,
  now: NOW,
  load: {
    kind: "ready",
    stale: null,
    data: { name: "Shy Lounge", role, plans: [plan(), plan({ id: "p-2", name: "Yearly", interval: "year", active: false })], members: [row(), row({ membershipId: "m-2", name: "Al Wu", status: "past_due", periodEnd: NOW - DAY })] },
  },
  ...over,
});

test("SM1: plain staff see plans and members, with no button that changes either", async () => {
  const Members = await screen("app/venues/manage/[venueId]/memberships.tsx");
  world.state = plansState("staff");
  const tree = draw(Members);
  const shown = labels(tree);
  for (const b of ["Edit", "Close to new members", "Reopen", "Add plan", "Cancel at period end", "End now"]) assert.ok(!shown.includes(b), `${b} (saw ${shown.join(", ")})`);
  assert.equal(of(tree, "PlanForm").length, 0);
  const text = textOf(tree);
  assert.ok(text.includes("Monthly") && text.includes("$30 a month") && text.includes("Zoe Ng") && text.includes("Al Wu"), text);
  assert.ok(!/@|555/.test(text), "no member's email or phone");
});

test("SM2: a manager's buttons each call their own step; Cancel only opens the confirm", async () => {
  const Members = await screen("app/venues/manage/[venueId]/memberships.tsx");
  world.state = plansState("manager");
  const tree = draw(Members);
  press(buttonsNamed(tree, "Cancel at period end")[0]);
  press(buttonsNamed(tree, "End now")[0]);
  press(buttonsNamed(tree, "Edit")[0]);
  press(buttonsNamed(tree, "Close to new members")[0]);
  press(buttonsNamed(tree, "Reopen")[0]);
  assert.deepEqual(world.calls, [
    `askCancel ${JSON.stringify(["m-1"])}`,
    `askCancel ${JSON.stringify(["m-2"])}`,
    `edit ${JSON.stringify(["p-1"])}`,
    `closePlan ${JSON.stringify(["p-1"])}`,
    `reopenPlan ${JSON.stringify(["p-2"])}`,
  ]);
  world.calls = [];
  (of(tree, "Choices", (e) => e.props.label === "Show")[0].props.onChange as (f: string) => void)("past_due");
  assert.deepEqual(world.calls, [`setFilter ${JSON.stringify(["past_due"])}`]);
  assert.equal(of(tree, "PlanForm").length, 1, "the add form");
});

test("SM3: the cancel sheet names the member and the date; its button is the one that cancels", async () => {
  const Members = await screen("app/venues/manage/[venueId]/memberships.tsx");
  world.state = plansState("owner", { ask: { kind: "cancel-member", membershipId: "m-1" } });
  const sheet = of(draw(Members), "ConfirmSheet")[0];
  assert.equal(sheet.props.open, true);
  assert.equal(sheet.props.title, "Cancel Zoe Ng's membership?");
  assert.match(String(sheet.props.body), /until Jan 15, 2027/);
  (sheet.props.onConfirm as () => void)();
  assert.deepEqual(world.calls, ["confirm"]);
});

test("SM4: the plan form sends what was typed, in the shared draft's shape", async () => {
  const Members = await screen("app/venues/manage/[venueId]/memberships.tsx");
  world.state = plansState("owner");
  const form = () => of(draw(Members), "Field");
  (form().find((f) => f.props.label === "Plan name")!.props.onChangeText as (t: string) => void)("Weekend");
  (form().find((f) => f.props.label === "Price in dollars")!.props.onChangeText as (t: string) => void)("12.50");
  press(buttonsNamed(draw(Members), "Add plan")[0]);
  assert.deepEqual(world.calls, [`savePlan ${JSON.stringify([{ name: "Weekend", price: "12.50", interval: "month", discount: "0" }, null])}`]);
});

// ---- leagues listed at the hall (the hall editor's card) ---------------------------------------

test("HL1: the hall editor's leagues card: each league opens its page; Remove only asks; the sheet's button removes; hidden for anyone else", async () => {
  const { removeWarning, HALL_LEAGUES_NONE } = await import("@runout/api/hall-leagues");
  const { HALL_LEAGUES_START } = await import("../lib/hall-tools/hall-leagues.ts");
  const mod = (await import(compile("components/hall-tools/hall-leagues.tsx", { ...BASE_REALS(), "@/lib/hall-tools/hall-leagues": real("lib/hall-tools/hall-leagues.ts") }))) as {
    HallLeagues: (p: { hallId: string }) => unknown;
  };
  const Card = () => mod.HallLeagues({ hallId: "hall-1" });
  const leagues = [
    { id: "lg-1", name: "Tuesday 8-ball", archived: false, through: "hall" as const },
    { id: "lg-2", name: "Old league", archived: true, through: "venue" as const },
  ];
  for (const kind of ["loading", "hidden"] as const) {
    world.state = { ...HALL_LEAGUES_START, kind };
    assert.equal(draw(Card), null, kind);
  }
  world.state = { ...HALL_LEAGUES_START, kind: "ready", leagues: [] };
  assert.ok(textOf(draw(Card)).includes(HALL_LEAGUES_NONE));

  world.state = { ...HALL_LEAGUES_START, kind: "ready", leagues };
  let tree = draw(Card);
  const rows = of(tree, "OpenRow");
  assert.deepEqual(rows.map((r) => [r.props.title, r.props.detail]), [["Tuesday 8-ball", "Listed at this hall"], ["Old league", "Archived"]]);
  (rows[0].props.onPress as () => void)();
  assert.deepEqual(world.pushed, ["/leagues/lg-1"]);
  const removes = buttonsNamed(tree, "Remove");
  assert.equal(removes.length, 2);
  press(removes[1]);
  assert.deepEqual(world.calls, [`ask ${JSON.stringify(["lg-2"])}`], "the first tap only asks");
  assert.equal(of(tree, "ConfirmSheet")[0].props.open, false);

  world.calls = [];
  world.state = { ...HALL_LEAGUES_START, kind: "ready", leagues, asking: "lg-2" };
  tree = draw(Card);
  const sheet = of(tree, "ConfirmSheet")[0];
  assert.deepEqual([sheet.props.open, sheet.props.title, sheet.props.body, sheet.props.confirm], [true, "Remove Old league?", removeWarning("Old league"), "Yes, remove it"]);
  (sheet.props.onConfirm as () => void)();
  (sheet.props.onClose as () => void)();
  assert.deepEqual(world.calls, ["confirm", "cancel"]);
});

// ---- the hall page editor ---------------------------------------------------------------------

test("SE1: the editor's Save and Hide call their steps; someone who isn't the owner gets no form", async () => {
  const Edit = await screen("app/venues/manage/hall/[id].tsx");
  const { formOf } = await import("@runout/api/venue-form");
  const venue = {
    id: "hall-1",
    name: "Shy Lounge",
    addressLine: "1 Queen St W",
    city: "Toronto",
    region: "ON",
    postalCode: "M5H 2N2",
    country: "CA",
    latitude: 43.65,
    longitude: -79.38,
    timezone: "America/Toronto",
    hours: [null, null, null, null, null, null, null],
    tables: { "9ft": 4, "8ft": 0, "7ft": 0, bar_box: 0 },
    photos: [],
    phone: "",
    email: "",
    website: "",
    about: "",
    hidden: false,
    venueAccountId: null,
    updatedAt: "2026-12-25T00:00:00.000Z",
  };
  world.state = { load: { kind: "ready", stale: null, data: { venue } }, form: formOf(venue as never), busy: false, said: null, problem: null };
  let tree = draw(Edit);
  press(buttonsNamed(tree, "Save changes")[0]);
  press(buttonsNamed(tree, "Hide from the finder")[0]);
  (of(tree, "Field", (e) => e.props.label === "About")[0].props.onChangeText as (t: string) => void)("Pool every night.");
  assert.deepEqual(world.calls, ["save", `setHidden ${JSON.stringify([true])}`, `change ${JSON.stringify([{ about: "Pool every night." }])}`]);

  world.calls = [];
  world.state = { load: { kind: "not-allowed", message: "Only this hall page's owner or a Runout admin can change it." }, form: null, busy: false, said: null, problem: null };
  tree = draw(Edit);
  assert.deepEqual(labels(tree), []);
  assert.equal(of(tree, "Field").length, 0);
  assert.ok(textOf(tree).includes("Only this hall page's owner"));
});

// ---- the Me tab --------------------------------------------------------------------------------

test("SME: Me shows Your venues only when the hall tools entry says so", async () => {
  const Me = await screen("app/(tabs)/me.tsx");
  world.entry = { show: false, invited: false };
  assert.ok(!textOf(draw(Me)).includes("Your venues"));
  world.entry = { show: true, invited: true };
  const tree = draw(Me);
  assert.ok(textOf(tree).includes("Your venues"));
  assert.ok(textOf(tree).includes("A venue invited you"));
  assert.ok(of(tree, "Link").some((l) => l.props.href === "/venues/manage"));
});

// ---- the shared hook: reads on focus, resets on an account change ------------------------------

type HookWorld = { focus: (() => void) | null; auth: ((event: string, session: { user: { id: string } } | null) => void) | null; unsubscribed: number };
const hookWorld: HookWorld = { focus: null, auth: null, unsubscribed: 0 };
(globalThis as unknown as { __hallHook: HookWorld }).__hallHook = hookWorld;
const HW = "globalThis.__hallHook";
const stubFile = (code: string) => {
  const p = join(dir, `stub-${n++}.mjs`);
  writeFileSync(p, code);
  return pathToFileURL(p).href;
};

test("UH1: the real useHall reads on focus, and resets on a sign-out or a direct switch to someone else, never on a refresh or the same person", async () => {
  const reals = {
    // Effects run at once (the hook's own wiring is what is under test); state is plain.
    react: stubFile(`export function useState(i) { return [typeof i === "function" ? i() : i, () => {}]; }
export function useEffect(f) { f(); }
export function useCallback(f) { return f; }`),
    "expo-router": stubFile(`export function useFocusEffect(f) { ${HW}.focus = f; }`),
    "../api.ts": stubFile(`export const api = {};`),
    "../auth.ts": stubFile(`export function authClient() { return { auth: { onAuthStateChange: (cb) => { ${HW}.auth = cb; return { data: { subscription: { unsubscribe: () => { ${HW}.unsubscribed++; } } } }; } } }; }`),
    "./common.ts": real("lib/hall-tools/common.ts"),
  };
  const { useHall } = (await import(compile("lib/hall-tools/use-hall.ts", reals))) as {
    useHall: (make: (emit: (s: unknown) => void) => { load: () => Promise<void>; reset: () => Promise<void>; state: () => unknown }) => unknown;
  };
  const did: string[] = [];
  useHall(() => ({ load: async () => void did.push("load"), reset: async () => void did.push("reset"), state: () => null }));
  assert.ok(hookWorld.focus && hookWorld.auth, "the hook listens for focus and for sign-in changes");
  hookWorld.focus!();
  assert.deepEqual(did, ["load"], "coming into view reads");
  did.length = 0;
  const as = (id: string) => ({ user: { id } });
  hookWorld.auth!("INITIAL_SESSION", as("user-a"));
  hookWorld.auth!("TOKEN_REFRESHED", as("user-a"));
  hookWorld.auth!("SIGNED_IN", as("user-a"));
  assert.deepEqual(did, [], "the first answer, a refresh and the same person again change nothing");
  hookWorld.auth!("SIGNED_IN", as("user-b"));
  assert.deepEqual(did, ["reset"], "a direct switch to someone else (no SIGNED_OUT first) resets");
  hookWorld.auth!("SIGNED_IN", as("user-b"));
  assert.deepEqual(did, ["reset"], "the new person again: nothing more");
  hookWorld.auth!("SIGNED_OUT", null);
  assert.deepEqual(did, ["reset", "reset"], "a sign-out resets");
});

// ---- the venue invite screen -------------------------------------------------------------------

type InviteWorld = { url: string | null; cleared: number };
const inviteWorld: InviteWorld = { url: null, cleared: 0 };
(globalThis as unknown as { __hallInvite: InviteWorld }).__hallInvite = inviteWorld;
const IW = "globalThis.__hallInvite";

test("VI1: opening the invite screen from a link clears the cached opening link once its token is read, so an old link can't come back", async () => {
  const reals = {
    ...BASE_REALS(),
    "expo-linking": stubFile(`export function useLinkingURL() { return ${IW}.url; } export function clearInitialURL() { ${IW}.cleared++; }`),
    "@/lib/api": stubFile(`export const api = {};`),
    "@/lib/auth": stubFile(`export function authClient() { return null; }`),
    "@/lib/hall-tools/invite": real("lib/hall-tools/invite.ts"),
    "@/lib/use-account": stubFile(`export function useAccount() { return { state: { kind: "signed-out" }, reload: async () => {} }; }`),
  };
  const Invite = (await import(compile("app/venue-invite.tsx", reals))).default as () => unknown;
  const TOKEN = "tok_abcdefghijklmnopqrstuvwxyz012345";
  inviteWorld.cleared = 0;
  inviteWorld.url = null;
  draw(Invite);
  assert.equal(inviteWorld.cleared, 0, "no link, nothing to clear");
  inviteWorld.url = "https://evil.example/venue-invite#" + TOKEN;
  world.slots = [];
  draw(Invite);
  assert.equal(inviteWorld.cleared, 0, "a look-alike site's link isn't an invite");
  inviteWorld.url = "https://runout-dev.vercel.app/venue-invite#" + TOKEN;
  world.slots = [];
  draw(Invite);
  assert.equal(inviteWorld.cleared, 1, "an invite link's token is read, then the cached link is cleared");
});

test("SC6: what an owner typed in the invite boxes goes when the list leaves the screen (another owner signs in), so they start empty", async () => {
  const Staff = await screen("app/venues/manage/[venueId]/index.tsx");
  const box = () => of(draw(Staff), "Field", (e) => e.props.label === "Their email")[0];
  world.state = staffState("owner");
  (box().props.onChangeText as (t: string) => void)("eve@hall.example");
  (of(draw(Staff), "Choices", (e) => e.props.label === "Role")[0].props.onChange as (r: string) => void)("manager");
  assert.equal(box().props.value, "eve@hall.example");
  // The first owner's list stays through a pull reread; only its leaving clears the boxes.
  world.state = { ...STAFF_START, load: { kind: "loading" } };
  draw(Staff);
  world.state = staffState("owner");
  assert.equal(box().props.value, "", "the next owner's email box is empty");
  assert.equal(of(draw(Staff), "Choices", (e) => e.props.label === "Role")[0].props.value, "staff", "and the role is back to staff");
});
