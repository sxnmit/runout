// Me > My memberships (lib/memberships.ts, components/memberships/membership-card.tsx,
// app/me/memberships.tsx). Each journey is driven through the real controller over the real
// lib/api.ts with a recording fetch, so every test pins the exact call a tap sends:
//   J1 see my memberships (signed in, signed out, off, loading, error, offline, stale reread)
//   J2 cancel (confirm first, says when it ends; a failed renewal ends now)
//   J3 resume a cancelled one before it ends
//   J4 remove an ended or unpaid one from the list
//   J5 the screen and the card: which button calls which step, with which id
// Nothing here may join a plan or open a checkout (J6).
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { meView } from "../lib/account.ts";
import { createApi } from "../lib/api.ts";
import { createMemberships, MEMBERSHIP_PATHS, ordered, rowView, sheetWords, soonText, split, type ListState, type MyMembership, type ScreenState } from "../lib/memberships.ts";

const BASE = "https://runout-dev.example";
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 24, 12);
const END = Date.UTC(2027, 0, 24, 12); // "Jan 24, 2027"
const PAST = Date.UTC(2026, 11, 1, 12); // "Dec 1, 2026"
const here = join(dirname(fileURLToPath(import.meta.url)), "..");

const mem = (over: Partial<MyMembership> = {}): MyMembership => ({
  id: "m-1",
  planId: "p-1",
  venueId: "v-1",
  userId: "u-1",
  status: "active",
  priceCents: 3000,
  startedAt: NOW - 20 * DAY,
  periodEnd: END,
  cancelAt: null,
  planName: "Monthly",
  venueName: "Shy Lounge",
  ...over,
});

type Seen = { url: string; method: string; auth: string | undefined; body: unknown };
type Answer = Response | "offline" | ((s: Seen) => Response | "offline" | Promise<Response | "offline">);

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ok = (data: unknown) => json(200, { data });
const fail = (status: number, code: string, message: string) => json(status, { error: { code, message, requestId: "r", fields: [] } });

/** A server stand-in: answers in order, records every request. */
function server(answers: Answer[], token: string | null = "tok", box = { token }) {
  const seen: Seen[] = [];
  const queue = [...answers];
  const fetch = (async (url: string, init: RequestInit) => {
    const s: Seen = { url: String(url), method: String(init.method), auth: (init.headers as Record<string, string>).authorization, body: init.body };
    seen.push(s);
    const next = queue.shift();
    if (next === undefined) throw new Error(`no answer set for ${s.method} ${s.url}`);
    const a = typeof next === "function" ? await next(s) : next;
    if (a === "offline") throw new TypeError("Network request failed");
    return a;
  }) as unknown as typeof globalThis.fetch;
  const api = createApi({ baseUrl: BASE, fetch, getToken: async () => box.token });
  return { api, seen, box };
}

function screen(answers: Answer[], opts: { token?: string | null; signInOn?: boolean; baseUrl?: string | null } = {}) {
  const s = server(answers, opts.token === undefined ? "tok" : opts.token);
  const api = opts.baseUrl === null ? createApi({ baseUrl: null }) : s.api;
  const states: ScreenState[] = [];
  const c = createMemberships({ api, now: () => NOW, signInOn: opts.signInOn ?? true }, (st) => states.push(st));
  return { c, seen: s.seen, states, last: () => c.state(), box: s.box };
}

const sent = (seen: Seen[]) => seen.map((s) => `${s.method} ${s.url.slice(BASE.length)}`);
const rowsOf = (st: ScreenState) => (st.list.kind === "ready" ? st.list.rows : null);

// ---- J1 see my memberships ----------------------------------------------------------------

test("J1: opening the screen sends one GET /api/v1/memberships/me with the sign-in token and no body", async () => {
  const { c, seen, states } = screen([ok({ memberships: [mem()] })]);
  await c.load();
  assert.deepEqual(sent(seen), ["GET /api/v1/memberships/me"]);
  assert.equal(seen[0].auth, "Bearer tok");
  assert.equal(seen[0].body, undefined);
  assert.equal(states[0].list.kind, "loading", "loading shows while the read runs");
  assert.deepEqual(rowsOf(c.state())?.map((m) => m.id), ["m-1"]);
});

test("J1: signed out sends nothing and asks to sign in; the server's not-signed-in does the same", async () => {
  const out = screen([], { token: null });
  await out.c.load();
  assert.equal(out.seen.length, 0);
  assert.equal(out.last().list.kind, "signed-out");

  const lapsed = screen([fail(401, "not-signed-in", "Sign in again to do this.")]);
  await lapsed.c.load();
  assert.equal(lapsed.last().list.kind, "signed-out");
});

test("J1: a build without sign-in or without a server address says so and sends nothing", async () => {
  const off = screen([], { signInOn: false });
  await off.c.load();
  assert.equal(off.seen.length, 0);
  assert.equal(off.last().list.kind, "off");
  assert.equal(off.states.length, 1, "the off state reaches the screen");

  const noServer = screen([], { baseUrl: null });
  await noServer.c.load();
  assert.equal(noServer.last().list.kind, "off");
});

test("J1: offline shows You're offline; Try again reads again and shows the list", async () => {
  const { c, seen, last } = screen(["offline", ok({ memberships: [mem()] })]);
  await c.load();
  const st = last().list;
  assert.equal(st.kind, "offline");
  assert.match(st.kind === "offline" ? st.message : "", /connection/);
  await c.load();
  assert.deepEqual(sent(seen), ["GET /api/v1/memberships/me", "GET /api/v1/memberships/me"]);
  assert.equal(last().list.kind, "ready");
});

test("J1: a server error shows its words; a failed pull-to-refresh keeps the list and says it's stale", async () => {
  const err = screen([fail(500, "internal", "Runout had a problem. Try again.")]);
  await err.c.load();
  assert.deepEqual(err.last().list, { kind: "error", message: "Runout had a problem. Try again." });

  const pull = screen([ok({ memberships: [mem()] }), "offline"]);
  await pull.c.load();
  await pull.c.load(true);
  const l = pull.last().list;
  assert.equal(l.kind, "ready");
  assert.deepEqual(rowsOf(pull.last())?.map((m) => m.id), ["m-1"]);
  assert.match(l.kind === "ready" ? (l.stale ?? "") : "", /loaded before/);
  assert.equal(pull.last().refreshing, false);
});

test("J1: rows show status and renewal or end date; running ones come first", () => {
  assert.deepEqual(rowView(mem(), NOW), {
    label: "Active",
    tone: "good",
    detail: "Monthly · Renews Jan 24, 2027",
    plan: "Monthly",
    date: { label: "Renews", text: "Jan 24, 2027", at: END, soon: "in 31 days" },
    note: null,
    live: true,
    cancel: "atPeriodEnd",
    resume: false,
    remove: false,
  });
  const ending = rowView(mem({ status: "cancelling", cancelAt: END }), NOW);
  assert.equal(ending.detail, "Monthly · Ends Jan 24, 2027, won't renew");
  assert.deepEqual([ending.label, ending.cancel, ending.resume, ending.remove], ["Ends soon", null, true, false]);
  const retry = rowView(mem({ status: "past_due" }), NOW);
  assert.deepEqual([retry.label, retry.cancel, retry.remove], ["Payment failed", "atPeriodEnd", false]);
  const overdue = rowView(mem({ status: "past_due", periodEnd: PAST }), NOW);
  assert.deepEqual([overdue.cancel, overdue.remove, overdue.resume], ["now", false, false], "a lapsed renewal is cancelled, not removed");
  assert.match(overdue.detail, /renewal payment failed/);
  const ended = rowView(mem({ status: "cancelled", periodEnd: PAST, cancelAt: PAST }), NOW);
  assert.deepEqual([ended.label, ended.detail, ended.cancel, ended.remove], ["Ended", "Monthly · Ended Dec 1, 2026", null, true]);
  // An active row whose period ran out (Stripe's end event not in yet) is not called active.
  assert.deepEqual([rowView(mem({ periodEnd: PAST }), NOW).label, rowView(mem({ periodEnd: PAST }), NOW).remove], ["Ended", true]);
  const pending = rowView(mem({ status: "pending", periodEnd: null, startedAt: null }), NOW);
  assert.deepEqual([pending.label, pending.remove, pending.cancel], ["Waiting for payment", true, null]);
  assert.match(pending.detail, /nothing charged/);

  const list = [mem({ id: "old", status: "cancelled", periodEnd: PAST }), mem({ id: "wait", status: "pending", periodEnd: null }), mem({ id: "run" })];
  assert.deepEqual(ordered(list, NOW).map((m) => m.id), ["run", "wait", "old"]);
});

// ---- J2 cancel ----------------------------------------------------------------------------

test("J2: Cancel opens the sheet and sends nothing; it says when the membership ends", async () => {
  const { c, seen } = screen([ok({ memberships: [mem()] })]);
  await c.load();
  c.ask("cancel", "m-1");
  assert.deepEqual(sent(seen), ["GET /api/v1/memberships/me"], "opening the sheet sends no call");
  assert.deepEqual(c.state().ask, { kind: "cancel", id: "m-1" });
  const w = sheetWords({ kind: "cancel", id: "m-1" }, mem(), NOW);
  assert.equal(w.title, "Cancel your membership?");
  assert.match(w.body, /You stay a member at Shy Lounge until Jan 24, 2027/);
  assert.match(w.body, /won't renew and nothing more is charged/);
  assert.equal(w.confirm, "Cancel membership");
  c.close();
  assert.equal(c.state().ask, null);
  assert.equal(seen.length, 1, "Keep my membership sends nothing");
});

test("J2: Yes sends POST /memberships/me/:id/cancel once (token, no body), shows the end date, then rereads", async () => {
  const cancelling = { ...mem({ status: "cancelling", cancelAt: END }) };
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const { c, seen, states } = screen([
    ok({ memberships: [mem()] }),
    async () => {
      await gate;
      return ok({ membership: cancelling });
    },
    ok({ memberships: [cancelling] }),
  ]);
  await c.load();
  c.ask("cancel", "m-1");
  const first = c.confirm();
  const second = c.confirm(); // a double tap while the call runs
  assert.equal(c.state().busy, "cancel");
  release();
  await Promise.all([first, second]);
  assert.deepEqual(sent(seen), ["GET /api/v1/memberships/me", "POST /api/v1/memberships/me/m-1/cancel", "GET /api/v1/memberships/me"]);
  assert.equal(seen[1].auth, "Bearer tok");
  assert.equal(seen[1].body, undefined);
  const shown = states.find((s) => s.said !== null && s.busy === null)!;
  assert.equal(rowsOf(shown)?.[0].status, "cancelling", "the server's answer shows before the reread");
  assert.equal(c.state().said, "Cancelled. You stay a member until Jan 24, 2027.");
  assert.equal(c.state().ask, null);
});

test("J2: a refused or offline cancel keeps the sheet open with the reason and changes nothing", async () => {
  const { c, seen } = screen([ok({ memberships: [mem()] }), fail(409, "conflict", "This membership is already set to end."), "offline"]);
  await c.load();
  c.ask("cancel", "m-1");
  await c.confirm();
  assert.deepEqual(c.state().ask, { kind: "cancel", id: "m-1" });
  assert.equal(c.state().error, "This membership is already set to end.");
  assert.equal(rowsOf(c.state())?.[0].status, "active");
  await c.confirm();
  assert.match(c.state().error ?? "", /connection/);
  assert.equal(c.state().busy, null);
  assert.deepEqual(sent(seen).slice(1), ["POST /api/v1/memberships/me/m-1/cancel", "POST /api/v1/memberships/me/m-1/cancel"], "no reread after a failure");
});

test("J2: a failed renewal past its period ends now, and the sheet says so", async () => {
  const overdue = mem({ status: "past_due", periodEnd: PAST });
  const w = sheetWords({ kind: "cancel", id: "m-1" }, overdue, NOW);
  assert.equal(w.title, "End this membership now?");
  assert.match(w.body, /Stripe stops retrying/);
  const { c, seen } = screen([ok({ memberships: [overdue] }), ok({ membership: { ...overdue, status: "cancelled", cancelAt: NOW } }), ok({ memberships: [] })]);
  await c.load();
  c.ask("cancel", "m-1");
  await c.confirm();
  assert.equal(sent(seen)[1], "POST /api/v1/memberships/me/m-1/cancel");
  assert.equal(c.state().said, "Ended. Stripe stops retrying the payment.");
});

test("J2: a sign-in that ran out mid-cancel goes to Sign in", async () => {
  const { c } = screen([ok({ memberships: [mem()] }), fail(401, "not-signed-in", "Sign in again to do this.")]);
  await c.load();
  c.ask("cancel", "m-1");
  await c.confirm();
  assert.equal(c.state().list.kind, "signed-out");
  assert.equal(c.state().ask, null);
});

test("J2-J4: signed out since the list loaded, a confirmed step sends nothing and goes to Sign in", async () => {
  for (const [kind, row] of [
    ["cancel", mem()],
    ["remove", mem({ status: "cancelled", periodEnd: PAST })],
    ["resume", mem({ status: "cancelling", cancelAt: END })],
  ] as const) {
    const { c, seen, box } = screen([ok({ memberships: [row] })]);
    await c.load();
    box.token = null;
    if (kind === "resume") await c.resume("m-1");
    else {
      c.ask(kind, "m-1");
      await c.confirm();
    }
    assert.equal(seen.length, 1, `${kind} sent nothing without a sign-in`);
    assert.equal(c.state().list.kind, "signed-out", kind);
  }
});

// ---- J3 resume ----------------------------------------------------------------------------

test("J3: Keep my membership sends POST /memberships/me/:id/resume (no sheet) and says when it renews", async () => {
  const cancelling = mem({ status: "cancelling", cancelAt: END });
  const { c, seen } = screen([ok({ memberships: [cancelling] }), ok({ membership: mem() }), ok({ memberships: [mem()] })]);
  await c.load();
  await c.resume("m-1");
  assert.deepEqual(sent(seen), ["GET /api/v1/memberships/me", "POST /api/v1/memberships/me/m-1/resume", "GET /api/v1/memberships/me"]);
  assert.equal(seen[1].auth, "Bearer tok");
  assert.equal(seen[1].body, undefined);
  assert.equal(c.state().said, "Resumed. It renews on Jan 24, 2027.");
  assert.equal(rowsOf(c.state())?.[0].status, "active");
});

test("J3: a refused resume shows the reason above the list; the row stays", async () => {
  const cancelling = mem({ status: "cancelling", cancelAt: END });
  const { c } = screen([ok({ memberships: [cancelling] }), fail(409, "conflict", "The paid period is over, so it can't be resumed.")]);
  await c.load();
  await c.resume("m-1");
  assert.equal(c.state().ask, null);
  assert.equal(c.state().error, "The paid period is over, so it can't be resumed.");
  assert.equal(rowsOf(c.state())?.[0].status, "cancelling");
});

// ---- J4 remove ----------------------------------------------------------------------------

test("J4: Remove asks first, then sends DELETE /memberships/me/:id and takes the row off", async () => {
  const ended = mem({ id: "m-2", status: "cancelled", periodEnd: PAST });
  const { c, seen } = screen([ok({ memberships: [mem(), ended] }), ok({ removed: "m-2" }), ok({ memberships: [mem()] })]);
  await c.load();
  c.ask("remove", "m-2");
  assert.equal(seen.length, 1, "opening the sheet sends nothing");
  const w = sheetWords({ kind: "remove", id: "m-2" }, ended, NOW);
  assert.deepEqual([w.title, w.confirm, w.busy], ["Remove from your list?", "Remove", "Removing"]);
  assert.match(w.body, /can't be undone/);
  await c.confirm();
  assert.deepEqual(sent(seen).slice(1), ["DELETE /api/v1/memberships/me/m-2", "GET /api/v1/memberships/me"]);
  assert.equal(seen[1].auth, "Bearer tok");
  assert.equal(seen[1].body, undefined);
  assert.equal(c.state().said, "Removed from your list.");
  assert.deepEqual(rowsOf(c.state())?.map((m) => m.id), ["m-1"]);
  assert.match(sheetWords({ kind: "remove", id: "x" }, mem({ status: "pending", periodEnd: null }), NOW).body, /Nothing was charged/);
});

test("J4: ids are sent encoded; an id not on the list sends nothing", async () => {
  assert.equal(MEMBERSHIP_PATHS.remove("a/b?c"), "/memberships/me/a%2Fb%3Fc");
  assert.equal(MEMBERSHIP_PATHS.cancel("a/b"), "/memberships/me/a%2Fb/cancel");
  assert.equal(MEMBERSHIP_PATHS.resume("a/b"), "/memberships/me/a%2Fb/resume");
  const { c, seen } = screen([ok({ memberships: [mem()] })]);
  await c.load();
  c.ask("cancel", "nope");
  await c.resume("nope");
  assert.equal(c.state().ask, null);
  assert.equal(seen.length, 1);
});

// ---- J5 the screen and the card: which tap calls which step ----------------------------------

type El = { type: unknown; props: Record<string, unknown> };
type World = { calls: { name: string; args: unknown[] }[]; pushed: unknown[]; state: ScreenState | null };
const world: World = { calls: [], pushed: [], state: null };
(globalThis as unknown as { __mymem: World }).__mymem = world;
const W = "globalThis.__mymem";
const named = (names: string[]) => names.map((n) => `export function ${n}() { return null; }`).join("\n");
const real = (file: string) => pathToFileURL(join(here, file)).href;
const STUBS: Record<string, string> = {
  react: `export function use() { return true; }`,
  "react/jsx-runtime": `export const Fragment = "Fragment"; export function jsx(type, props) { return { type, props }; } export const jsxs = jsx;`,
  "react-native": `export const View = "View"; export const ScrollView = "ScrollView"; export const ActivityIndicator = "ActivityIndicator"; export const RefreshControl = "RefreshControl"; export const Modal = "Modal"; export const Pressable = "Pressable";`,
  "react-native-safe-area-context": `export function useSafeAreaInsets() { return { top: 0, bottom: 0, left: 0, right: 0 }; }`,
  "expo-router": `export function useRouter() { return { push: (p) => ${W}.pushed.push(p) }; }`,
  "expo-router/react-navigation": `export const HeaderShownContext = {};`,
  "@/components/ui/button": named(["Button"]),
  "@/components/ui/card": named(["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent", "CardFooter"]),
  "@/components/ui/text": named(["Text"]),
  "@/components/signups/confirm-sheet": named(["ConfirmSheet"]),
  "@/components/memberships/membership-card": named(["MembershipCard"]),
  "@/components/finder/badge": named(["Badge"]),
  "@/components/ui/icon": named(["Icon"]),
  "lucide-react-native": named(["ExternalLink"]),
  "@/lib/account": `export const ME_ROUTES = { signIn: "/account/sign-in", signUp: "/account/sign-up" }; export const passHref = (id) => "/me/pass?id=" + encodeURIComponent(id);`,
  "@/lib/utils": `export const cn = (...c) => c.filter(Boolean).join(" ");`,
  "@/lib/use-memberships": `const rec = (name) => (...args) => { ${W}.calls.push({ name, args }); };
export function useMemberships() { return { state: ${W}.state, act: { load: rec("load"), ask: rec("ask"), close: rec("close"), confirm: rec("confirm"), resume: rec("resume") } }; }`,
};
const REALS: Record<string, string> = { "@/lib/memberships": real("lib/memberships.ts"), "@/lib/back": real("lib/back.ts") };

const dir = mkdtempSync(join(tmpdir(), "my-memberships-"));
after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
async function load<T>(file: string, extra: { stubs?: Record<string, string>; reals?: Record<string, string> } = {}): Promise<T> {
  const stubs = { ...STUBS, ...extra.stubs };
  const reals = { ...REALS, ...extra.reals };
  const out = ts.transpileModule(readFileSync(join(here, file), "utf8"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const unknown: string[] = [];
  const code = out.replace(/from\s+["']([^"']+)["']/g, (_m, spec: string) => {
    if (reals[spec]) return `from ${JSON.stringify(reals[spec])}`;
    if (stubs[spec] === undefined) {
      unknown.push(spec);
      return `from ${JSON.stringify(spec)}`;
    }
    const stub = join(dir, `stub-${n++}.mjs`);
    writeFileSync(stub, stubs[spec]);
    return `from ${JSON.stringify(pathToFileURL(stub).href)}`;
  });
  assert.deepEqual(unknown, [], `${file} imports something this test doesn't know`);
  const compiled = join(dir, `mod-${n++}.mjs`);
  writeFileSync(compiled, code);
  return (await import(pathToFileURL(compiled).href)) as T;
}
const isEl = (v: unknown): v is El => typeof v === "object" && v !== null && "props" in v && "type" in v;
/** A file's own small components (StatusPill, Notice) draw here; the stubs draw nothing, so they stay as they are. */
const drawn = (e: El): unknown => (typeof e.type === "function" ? (e.type as (p: unknown) => unknown)(e.props) : null);
function all(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((x) => all(x, out));
  else if (isEl(node)) {
    out.push(node);
    for (const v of Object.values(node.props)) if (v && typeof v === "object") all(v, out);
    const inner = drawn(node);
    if (inner) all(inner, out);
  }
  return out;
}
const kind = (e: El) => (typeof e.type === "function" ? e.type.name : String(e.type));
const textOf = (node: unknown): string =>
  typeof node === "string"
    ? node
    : Array.isArray(node)
      ? node.map(textOf).join("")
      : isEl(node)
        ? textOf(node.props.children) + textOf(drawn(node))
        : "";
const buttons = (tree: unknown) => all(tree).filter((e) => kind(e) === "Button");
const button = (tree: unknown, label: string) => {
  const found = buttons(tree).filter((b) => textOf(b.props.children) === label);
  assert.equal(found.length, 1, `one "${label}" button (saw ${buttons(tree).map((b) => textOf(b.props.children)).join(", ")})`);
  return found[0];
};
const press = (b: El) => (b.props.onPress as () => void)();

type CardMod = { MembershipCard: (p: Record<string, unknown>) => unknown };
type ScreenMod = { default: () => unknown };

test("J5: each card button hands its own id to the right step, and waits while a call runs", async () => {
  const { MembershipCard } = await load<CardMod>("components/memberships/membership-card.tsx");
  const got: string[] = [];
  const props = (m: MyMembership, busy = false) => ({
    m,
    view: rowView(m, NOW),
    busy,
    onCancel: (id: string) => got.push(`cancel ${id}`),
    onResume: (id: string) => got.push(`resume ${id}`),
    onRemove: (id: string) => got.push(`remove ${id}`),
  });
  const active = MembershipCard(props(mem({ id: "a" })));
  assert.deepEqual(buttons(active).map((b) => textOf(b.props.children)), ["Cancel membership"]);
  press(button(active, "Cancel membership"));
  const ending = MembershipCard(props(mem({ id: "b", status: "cancelling", cancelAt: END })));
  assert.deepEqual(buttons(ending).map((b) => textOf(b.props.children)), ["Keep my membership"]);
  press(button(ending, "Keep my membership"));
  const ended = MembershipCard(props(mem({ id: "c", status: "cancelled", periodEnd: PAST })));
  assert.deepEqual(buttons(ended).map((b) => textOf(b.props.children)), ["Remove from my list"]);
  press(button(ended, "Remove from my list"));
  const overdue = MembershipCard(props(mem({ id: "d", status: "past_due", periodEnd: PAST })));
  press(button(overdue, "End membership"));
  assert.deepEqual(got, ["cancel a", "resume b", "remove c", "cancel d"]);
  for (const m of [mem(), mem({ status: "cancelling", cancelAt: END }), mem({ status: "cancelled", periodEnd: PAST })]) {
    const bs = buttons(MembershipCard(props(m, true)));
    assert.equal(bs.length, 1);
    for (const b of bs) assert.equal(b.props.disabled, true, textOf(b.props.children));
    for (const b of buttons(MembershipCard(props(m, false)))) assert.equal(b.props.disabled, false, textOf(b.props.children));
  }
  const pill = (tree: unknown) => all(tree).find((e) => kind(e) === "StatusPill")?.props;
  assert.deepEqual(pill(active), { tone: "good", label: "Active" });
  assert.deepEqual(pill(ending), { tone: "wait", label: "Ends soon" });
  assert.deepEqual(pill(ended), { tone: "muted", label: "Ended" });
  assert.deepEqual(pill(overdue), { tone: "bad", label: "Payment failed" });
  const shown = textOf(active);
  assert.ok(shown.includes("Shy Lounge") && shown.includes("Active") && shown.includes("Renews") && shown.includes("Jan 24, 2027"), shown);
});

test("J5: the screen wires the card, the sheet, Sign in and Try again to the right steps", async () => {
  const { default: Screen } = await load<ScreenMod>("app/me/memberships.tsx");
  const ready = (over: Partial<ScreenState> = {}): ScreenState => ({
    list: { kind: "ready", rows: [mem({ id: "a" }), mem({ id: "b", status: "cancelled", periodEnd: PAST })], stale: null },
    ask: null,
    busy: null,
    error: null,
    said: null,
    refreshing: false,
    now: NOW,
    ...over,
  });
  const reset = (s: ScreenState) => {
    world.state = s;
    world.calls = [];
    world.pushed = [];
  };

  reset(ready());
  let tree = Screen();
  const cards = all(tree).filter((e) => kind(e) === "MembershipCard");
  assert.deepEqual(cards.map((c) => (c.props.m as MyMembership).id), ["a", "b"]);
  (cards[0].props.onCancel as (id: string) => void)("a");
  (cards[0].props.onResume as (id: string) => void)("a");
  (cards[1].props.onRemove as (id: string) => void)("b");
  assert.deepEqual(world.calls, [
    { name: "ask", args: ["cancel", "a"] },
    { name: "resume", args: ["a"] },
    { name: "ask", args: ["remove", "b"] },
  ]);
  let sheet = all(tree).find((e) => kind(e) === "ConfirmSheet")!;
  assert.equal(sheet.props.open, false);

  reset(ready({ ask: { kind: "cancel", id: "a" } }));
  tree = Screen();
  sheet = all(tree).find((e) => kind(e) === "ConfirmSheet")!;
  assert.equal(sheet.props.open, true);
  assert.equal(sheet.props.title, "Cancel your membership?");
  assert.match(String(sheet.props.body), /until Jan 24, 2027/);
  (sheet.props.onConfirm as () => void)();
  (sheet.props.onClose as () => void)();
  assert.deepEqual(world.calls.map((c) => c.name), ["confirm", "close"]);

  reset(ready({ busy: "cancel", ask: { kind: "cancel", id: "a" }, error: "Nope." }));
  tree = Screen();
  sheet = all(tree).find((e) => kind(e) === "ConfirmSheet")!;
  assert.deepEqual([sheet.props.busy, sheet.props.error], [true, "Nope."]);
  assert.ok(all(tree).filter((e) => kind(e) === "MembershipCard").every((c) => c.props.busy === true));

  reset(ready({ error: "The paid period is over.", said: null }));
  assert.ok(textOf(Screen()).includes("The paid period is over."), "a resume's error shows above the list");

  reset({ ...ready(), list: { kind: "signed-out" } });
  tree = Screen();
  press(button(tree, "Sign in"));
  press(button(tree, "Create account"));
  assert.deepEqual(world.pushed, ["/account/sign-in", "/account/sign-up"]);

  reset({ ...ready(), list: { kind: "offline", message: "Couldn't reach Runout." } });
  tree = Screen();
  assert.ok(textOf(tree).includes("You're offline"));
  press(button(tree, "Try again"));
  assert.deepEqual(world.calls, [{ name: "load", args: [] }]);

  reset({ ...ready(), list: { kind: "ready", rows: [], stale: null } });
  tree = Screen();
  press(button(tree, "Find a hall"));
  assert.deepEqual(world.pushed, ["/venues"]);

  reset({ ...ready(), list: { kind: "loading" } });
  assert.ok(all(Screen()).some((e) => kind(e) === "ActivityIndicator"));
  reset({ ...ready(), list: { kind: "off", message: "No sign-in here." } });
  assert.ok(textOf(Screen()).includes("No sign-in here."));

  // The sheet's own words: what the confirm button says while it runs, and the way back.
  const sheetOf = (s: ScreenState) => {
    reset(s);
    return all(Screen()).find((e) => kind(e) === "ConfirmSheet")!.props;
  };
  const cancelSheet = sheetOf(ready({ ask: { kind: "cancel", id: "a" } }));
  assert.deepEqual([cancelSheet.confirm, cancelSheet.busyLabel, cancelSheet.keep], ["Cancel membership", "Cancelling", "Keep my membership"]);
  const removeSheet = sheetOf(ready({ ask: { kind: "remove", id: "b" } }));
  assert.deepEqual([removeSheet.title, removeSheet.confirm, removeSheet.busyLabel, removeSheet.keep], ["Remove from your list?", "Remove", "Removing", "Keep it"]);
  const overdueRows = { kind: "ready" as const, rows: [mem({ id: "d", status: "past_due", periodEnd: PAST })], stale: null };
  const endSheet = sheetOf(ready({ list: overdueRows, ask: { kind: "cancel", id: "d" } }));
  assert.deepEqual([endSheet.title, endSheet.confirm, endSheet.busyLabel], ["End this membership now?", "End membership", "Ending"]);
  assert.match(String(endSheet.body), /ended Dec 1, 2026/);

  // What happened and a stale list both show above the list.
  reset(ready({ said: "Cancelled. You stay a member until Jan 24, 2027." }));
  assert.ok(textOf(Screen()).includes("Cancelled. You stay a member until Jan 24, 2027."));
  reset(ready({ list: { kind: "ready", rows: [mem({ id: "a" })], stale: "Couldn't reach Runout, so this is what was loaded before." } }));
  assert.ok(textOf(Screen()).includes("Couldn't reach Runout, so this is what was loaded before."), "the stale notice shows");
  reset(ready());
  assert.ok(!textOf(Screen()).includes("loaded before"), "no stale notice on a fresh list");

  // Current first, then Past, each with its own heading.
  reset(ready());
  const shownText = textOf(Screen());
  assert.ok(shownText.indexOf("Current") >= 0 && shownText.indexOf("Current") < shownText.indexOf("Past"), shownText);
  reset(ready({ list: { kind: "ready", rows: [mem({ id: "a" })], stale: null } }));
  assert.ok(!textOf(Screen()).includes("Past"), "no Past heading without ended rows");

  // The empty list points to the hall finder.
  reset({ ...ready(), list: { kind: "ready", rows: [], stale: null } });
  assert.match(textOf(Screen()), /Find a hall near you/);

  reset(ready());
  const scroll = all(Screen()).find((e) => kind(e) === "ScrollView")!;
  ((scroll.props.refreshControl as El).props.onRefresh as () => void)();
  assert.deepEqual(world.calls, [{ name: "load", args: [true] }], "pull to refresh rereads");
});

// ---- J7 more of the rules the first round left unpinned -------------------------------------

test("J1: the date block: a cancel's own end date, how far off it is, and the notes", () => {
  const ending = rowView(mem({ status: "cancelling", cancelAt: Date.UTC(2027, 0, 10, 12) }), NOW);
  assert.deepEqual(ending.date, { label: "Ends", text: "Jan 10, 2027", at: Date.UTC(2027, 0, 10, 12), soon: "in 17 days" }, "Ends uses cancelAt, not the period end");
  assert.match(ending.note ?? "", /won't renew and nothing more is charged/);
  assert.equal(rowView(mem({ status: "cancelling", cancelAt: null }), NOW).date?.text, "Jan 24, 2027", "no cancelAt: the period end");
  const retry = rowView(mem({ status: "past_due" }), NOW);
  assert.deepEqual([retry.date?.label, retry.date?.text], ["Paid through", "Jan 24, 2027"]);
  assert.match(retry.note ?? "", /Stripe is trying it again/);
  const overdue = rowView(mem({ status: "past_due", periodEnd: PAST }), NOW);
  assert.deepEqual([overdue.date?.label, overdue.date?.soon], ["Paid through", null]);
  assert.match(overdue.note ?? "", /keeps retrying until you end it/);
  const ended = rowView(mem({ status: "cancelled", periodEnd: END, cancelAt: PAST }), NOW);
  assert.deepEqual([ended.date?.label, ended.date?.text, ended.date?.soon, ended.note], ["Ended", "Dec 1, 2026", null, null], "an early end shows its own date");
  const pending = rowView(mem({ status: "pending", periodEnd: null }), NOW);
  assert.equal(pending.date, null);
  assert.match(pending.note ?? "", /nothing was charged/);
  assert.equal(rowView(mem({ planName: "" }), NOW).plan, "Membership");

  assert.equal(soonText(NOW + 60_000, NOW), "today");
  assert.equal(soonText(NOW + DAY, NOW), "tomorrow");
  assert.equal(soonText(NOW + 5 * DAY, NOW), "in 5 days");
  assert.equal(soonText(NOW - DAY, NOW), null);

  const rows = [mem({ id: "run" }), mem({ id: "wait", status: "pending", periodEnd: null }), mem({ id: "late", status: "past_due", periodEnd: PAST }), mem({ id: "old", status: "cancelled", periodEnd: PAST })];
  const parts = split(rows, NOW);
  assert.deepEqual([parts.current.map((m) => m.id), parts.past.map((m) => m.id)], [["run", "wait", "late"], ["old"]]);
});

test("J2: the cancel sheet says the day it stops and how far off that is", () => {
  const w = sheetWords({ kind: "cancel", id: "m-1" }, mem(), NOW);
  assert.equal(
    w.body,
    "You stay a member at Shy Lounge until Jan 24, 2027 (in 31 days), so member prices still apply until then. On that day it stops: it won't renew and nothing more is charged. You can keep it any time before then.",
  );
  assert.deepEqual([w.busy, w.keep], ["Cancelling", "Keep my membership"]);
  const end = sheetWords({ kind: "cancel", id: "m-1" }, mem({ status: "past_due", periodEnd: PAST }), NOW);
  assert.deepEqual([end.busy, end.keep], ["Ending", "Keep it"]);
  assert.match(end.body, /paid time ended Dec 1, 2026\. It ends now: Stripe stops retrying the payment and nothing more is charged/);
});

test("J1: a server error on pull to refresh keeps the list and shows the error as stale", async () => {
  const { c, seen } = screen([ok({ memberships: [mem()] }), fail(500, "internal", "Runout had a problem. Try again.")]);
  await c.load();
  await c.load(true);
  assert.equal(seen.length, 2);
  const l = c.state().list;
  // The name and the last good check stay from the first read (the member pass judges how current it is).
  assert.deepEqual(l, { kind: "ready", rows: [mem()], stale: "Runout had a problem. Try again.", holder: null, checkedAt: NOW });
  assert.equal(c.state().refreshing, false);
});

test("J2-J3: Keep my membership while a sheet is open sends nothing; Keep it while a call runs keeps the sheet", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const rows = [mem({ id: "a" }), mem({ id: "b", status: "cancelling", cancelAt: END })];
  const { c, seen } = screen([
    ok({ memberships: rows }),
    async () => {
      await gate;
      return ok({ membership: { ...rows[0], status: "cancelling", cancelAt: END } });
    },
    ok({ memberships: rows }),
  ]);
  await c.load();
  c.ask("cancel", "a");
  const stray = c.resume("b");
  await new Promise((r) => setImmediate(r));
  assert.equal(seen.length, 1, "a resume behind an open sheet sends nothing");
  await stray;
  assert.deepEqual(c.state().ask, { kind: "cancel", id: "a" });
  const running = c.confirm();
  c.close();
  assert.deepEqual(c.state().ask, { kind: "cancel", id: "a" }, "the sheet stays while its call runs");
  c.ask("remove", "b");
  assert.deepEqual(c.state().ask, { kind: "cancel", id: "a" }, "no other sheet opens while a call runs");
  release();
  await running;
  assert.equal(c.state().ask, null);
  assert.deepEqual(sent(seen).slice(1), ["POST /api/v1/memberships/me/a/cancel", "GET /api/v1/memberships/me"]);
});

test("J1: a new sign-in drops the last person's rows before rereading, and a read sent for them never lands", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const { c, states } = screen([
    ok({ memberships: [mem({ id: "theirs" })] }),
    async () => {
      await gate;
      return ok({ memberships: [mem({ id: "theirs-late" })] });
    },
    "offline",
  ]);
  await c.load();
  const before = c.load(true);
  const mark = states.length;
  await c.reset();
  assert.deepEqual(states[mark].list, { kind: "loading" }, "the rows go before the reread");
  assert.equal(c.state().list.kind, "offline", "offline after a sign-in shows no one's rows");
  release();
  await before;
  assert.equal(c.state().list.kind, "offline", "the read sent before the sign-in is dropped");
  assert.ok(!JSON.stringify(c.state()).includes("theirs"));

  const off = screen([], { signInOn: false });
  await off.c.reset();
  assert.equal(off.seen.length, 0);
});

test("J1-J4: a cancel, resume or remove still running at a sign-out and new sign-in never lands on the next account", async () => {
  for (const step of ["cancel", "resume", "remove"] as const) {
    for (const late of ["worked", "refused", "signed-out"] as const) {
      let release: () => void = () => {};
      const gate = new Promise<void>((r) => (release = r));
      const theirs = mem({ id: "theirs", status: step === "resume" ? "cancelling" : step === "remove" ? "cancelled" : "active", cancelAt: step === "resume" ? END : null, periodEnd: step === "remove" ? PAST : END });
      const next = mem({ id: "next-1", userId: "u-2", venueName: "Other Hall" });
      const answer =
        late === "worked"
          ? ok({ membership: { ...theirs, status: step === "resume" ? "active" : "cancelling" } })
          : late === "refused"
            ? fail(409, "conflict", "This membership is already set to end.")
            : fail(401, "not-signed-in", "Sign in first.");
      const { c, seen } = screen([
        ok({ memberships: [theirs] }),
        async () => {
          await gate;
          return answer;
        },
        ok({ memberships: [next] }),
        ok({ memberships: [next] }),
      ]);
      await c.load();
      let running: Promise<void>;
      if (step === "resume") running = c.resume("theirs");
      else {
        c.ask(step, "theirs");
        running = c.confirm();
      }
      assert.equal(c.state().busy, step);
      await c.reset(); // signed out, and the next person signed in
      const why = `${step}, ${late}`;
      assert.equal(c.state().busy, null, `${why}: the next account's buttons don't wait on the last one's call`);
      assert.deepEqual(rowsOf(c.state())?.map((m) => m.id), ["next-1"], why);
      release();
      await running;
      const st = c.state();
      assert.equal(st.said, null, `${why}: no notice from the last account`);
      assert.equal(st.error, null, `${why}: no error from the last account`);
      assert.equal(st.busy, null, why);
      assert.equal(st.ask, null, why);
      const l = st.list as Extract<ListState, { kind: "ready" }>;
      assert.deepEqual({ kind: l.kind, rows: l.rows, stale: l.stale }, { kind: "ready", rows: [next], stale: null }, `${why}: the next account's list stays as read`);
      assert.equal(seen.length, 3, `${why}: the late answer sends no reread`);
      // The next person can use their own list straight away.
      c.ask("cancel", "next-1");
      assert.deepEqual(c.state().ask, { kind: "cancel", id: "next-1" }, why);
    }
  }
});

test("J1-J4: the last account's late answer never frees the next account's own running call", async () => {
  for (const late of ["worked", "refused"] as const) {
    let releaseOld: () => void = () => {};
    let releaseNew: () => void = () => {};
    const oldGate = new Promise<void>((r) => (releaseOld = r));
    const newGate = new Promise<void>((r) => (releaseNew = r));
    const theirs = mem({ id: "theirs" });
    const next = mem({ id: "next-1", userId: "u-2", venueName: "Other Hall" });
    const { c, seen } = screen([
      ok({ memberships: [theirs] }),
      async () => {
        await oldGate;
        return late === "worked" ? ok({ membership: { ...theirs, status: "cancelling" } }) : fail(409, "conflict", "This membership is already set to end.");
      },
      ok({ memberships: [next] }),
      async () => {
        await newGate;
        return ok({ membership: { ...next, status: "cancelling", cancelAt: END } });
      },
      ok({ memberships: [{ ...next, status: "cancelling", cancelAt: END }] }),
    ]);
    await c.load();
    c.ask("cancel", "theirs");
    const oldRun = c.confirm();
    await c.reset(); // the next person signs in
    c.ask("cancel", "next-1");
    const newRun = c.confirm();
    assert.equal(c.state().busy, "cancel", late);
    releaseOld();
    await oldRun;
    assert.equal(c.state().busy, "cancel", `${late}: the next account's cancel still runs, so its buttons still wait`);
    assert.deepEqual(c.state().ask, { kind: "cancel", id: "next-1" }, late);
    await c.confirm(); // a double tap while it runs sends nothing
    assert.equal(seen.length, 4, `${late}: one cancel each`);
    releaseNew();
    await newRun;
    assert.equal(c.state().busy, null, late);
    assert.match(c.state().said ?? "", /Cancelled/, late);
  }
});

type HookWorld = {
  api: unknown;
  client: unknown;
  focus: (() => void)[];
  effects: (() => (() => void) | void)[];
  listeners: ((event: string, session?: { user: { id: string } } | null) => void)[];
  unsubscribed: number;
  states: ScreenState[];
};
const H: HookWorld = { api: null, client: null, focus: [], effects: [], listeners: [], unsubscribed: 0, states: [] };
(globalThis as unknown as { __mymemhook: HookWorld }).__mymemhook = H;
const HW = "globalThis.__mymemhook";
const HOOK_STUBS: Record<string, string> = {
  react: `export function useState(init) { const v = typeof init === "function" ? init() : init; return [v, (x) => ${HW}.states.push(x)]; }
export function useCallback(fn) { return fn; }
export function useEffect(fn) { ${HW}.effects.push(fn); }`,
  "expo-router": `export function useFocusEffect(cb) { ${HW}.focus.push(cb); }`,
  "./api.ts": `export const api = ${HW}.api;`,
  "./auth.ts": `export function authClient() { return ${HW}.client; }`,
};
const fakeClient = () => ({
  auth: {
    onAuthStateChange(cb: (event: string, session?: { user: { id: string } } | null) => void) {
      H.listeners.push(cb);
      return { data: { subscription: { unsubscribe: () => (H.unsubscribed += 1) } } };
    },
  },
});
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};
type HookMod = { useMemberships: () => { state: ScreenState; act: Record<string, unknown> } };
const loadHook = () => load<HookMod>("lib/use-memberships.ts", { stubs: HOOK_STUBS, reals: { "./memberships.ts": real("lib/memberships.ts") } });
const freshHook = (api: unknown, client: unknown) => Object.assign(H, { api, client, focus: [], effects: [], listeners: [], unsubscribed: 0, states: [] });

test("J7: the screen's hook reads when the screen comes into view and again on sign-in or sign-out, not on a token refresh", async () => {
  const s = server([ok({ memberships: [mem({ id: "first" })] }), "offline"]);
  freshHook(s.api, fakeClient());
  const { useMemberships } = await loadHook();
  useMemberships();
  assert.equal(s.seen.length, 0, "nothing is read before the screen is in view");
  assert.equal(H.focus.length, 1);
  H.focus[0]();
  await settle();
  assert.deepEqual(sent(s.seen), ["GET /api/v1/memberships/me"], "coming into view reads the list");
  assert.deepEqual(rowsOf(H.states.at(-1)!)?.map((m) => m.id), ["first"]);

  assert.equal(H.effects.length, 1);
  const cleanup = H.effects[0]();
  assert.equal(H.listeners.length, 1, "it listens for sign-in changes");
  H.listeners[0]("TOKEN_REFRESHED");
  H.listeners[0]("USER_UPDATED");
  await settle();
  assert.equal(s.seen.length, 1, "a token refresh rereads nothing");

  const mark = H.states.length;
  H.listeners[0]("SIGNED_IN", { user: { id: "u-1" } });
  await settle();
  assert.equal(s.seen.length, 2, "a sign-in rereads");
  assert.deepEqual(H.states[mark].list, { kind: "loading" }, "and drops the last person's rows first");
  assert.equal(H.states.at(-1)!.list.kind, "offline");

  s.box.token = null;
  H.listeners[0]("SIGNED_OUT", null);
  await settle();
  assert.equal(H.states.at(-1)!.list.kind, "signed-out", "a sign-out rereads and asks to sign in");
  assert.equal(s.seen.length, 2, "signed out, the reread sends nothing");

  (cleanup as () => void)();
  assert.equal(H.unsubscribed, 1, "leaving the screen stops listening");
});

test("J7: a build with no sign-in never reads and never listens", async () => {
  const s = server([ok({ memberships: [mem()] })]);
  freshHook(s.api, null);
  const { useMemberships } = await loadHook();
  useMemberships();
  H.focus[0]();
  await settle();
  assert.equal(s.seen.length, 0);
  assert.equal(H.states.at(-1)?.list.kind, "off");
  assert.equal(H.effects[0](), undefined);
  assert.equal(H.listeners.length, 0);
});

test("J7: coming back to the tab (SIGNED_IN for the same person) keeps a running cancel and its notice; someone else resets", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const theirs = mem({ id: "mine" });
  const s = server([
    ok({ memberships: [theirs] }),
    async () => {
      await gate;
      return ok({ membership: { ...theirs, status: "cancelling", cancelAt: END } });
    },
    ok({ memberships: [{ ...theirs, status: "cancelling", cancelAt: END }] }),
    ok({ memberships: [mem({ id: "other", userId: "u-2" })] }),
  ]);
  freshHook(s.api, fakeClient());
  const { useMemberships } = await loadHook();
  const { act } = useMemberships() as unknown as { act: { ask: (k: string, id: string) => void; confirm: () => Promise<void> } };
  H.effects[0]();
  H.listeners[0]("INITIAL_SESSION", { user: { id: "u-1" } });
  H.focus[0]();
  await settle();
  assert.equal(s.seen.length, 1);
  act.ask("cancel", "mine");
  const running = act.confirm();
  assert.equal(H.states.at(-1)!.busy, "cancel");

  // The web build's supabase-js sends SIGNED_IN for the same user on every return to the tab.
  H.listeners[0]("SIGNED_IN", { user: { id: "u-1" } });
  H.listeners[0]("TOKEN_REFRESHED", { user: { id: "u-1" } });
  await settle();
  assert.equal(s.seen.length, 2, "no reread: only the cancel was sent");
  assert.equal(H.states.at(-1)!.busy, "cancel", "the running cancel keeps its sheet");
  release();
  await running;
  await settle();
  assert.match(H.states.at(-1)!.said ?? "", /Cancelled/, "and its notice lands");

  // A different person signing in on this device does reset.
  const mark = H.states.length;
  H.listeners[0]("SIGNED_IN", { user: { id: "u-2" } });
  await settle();
  assert.deepEqual(H.states[mark].list, { kind: "loading" }, "the last person's rows go first");
  assert.deepEqual(rowsOf(H.states.at(-1)!)?.map((m) => m.id), ["other"]);
  assert.equal(H.states.at(-1)!.said, null);
});

test("J7: with no first answer about who is signed in, a sign-in still resets", async () => {
  const s = server([ok({ memberships: [mem({ id: "first" })] }), ok({ memberships: [mem({ id: "second" })] })]);
  freshHook(s.api, fakeClient());
  const { useMemberships } = await loadHook();
  useMemberships();
  H.effects[0]();
  H.focus[0]();
  await settle();
  H.listeners[0]("SIGNED_IN", { user: { id: "u-1" } });
  await settle();
  assert.equal(s.seen.length, 2, "unknown before, so it rereads");
  H.listeners[0]("SIGNED_IN", { user: { id: "u-1" } });
  await settle();
  assert.equal(s.seen.length, 2, "the same person again rereads nothing");
});

test("J7: Me links to My memberships when signed in, finished or not", () => {
  const link = { label: "My memberships", href: "/me/memberships" };
  const ready = meView({ kind: "ready", email: "a@b.c", account: { displayName: "Sam" } as never });
  assert.ok(ready.links.some((l) => l.label === link.label && l.href === link.href), JSON.stringify(ready.links));
  assert.ok(meView({ kind: "new", email: "a@b.c", versions: { terms: "v", privacy: "v" } }).links.some((l) => l.href === link.href));
  assert.ok(!meView({ kind: "signed-out" }).links.some((l) => l.href === link.href));
});

type HallMod = { HallMemberships: (p: { venueAccountId: string | null; openWeb: (path: string) => void }) => unknown };

test("J7: a hall's Memberships card opens My memberships, and the hall's plans on the web only when it has them", async () => {
  const { HallMemberships } = await load<HallMod>("components/memberships/hall-memberships.tsx", { reals: { "@/lib/account": real("lib/account.ts") } });
  world.pushed = [];
  const opened: string[] = [];
  const tree = HallMemberships({ venueAccountId: "acct/1", openWeb: (p) => opened.push(p) });
  press(button(tree, "My memberships"));
  press(button(tree, "Plans on the web"));
  assert.deepEqual(world.pushed, ["/me/memberships"]);
  assert.deepEqual(opened, ["/memberships/venue/acct%2F1"]);
  const none = HallMemberships({ venueAccountId: null, openWeb: (p) => opened.push(p) });
  assert.deepEqual(buttons(none).map((b) => textOf(b.props.children)), ["My memberships"]);
  assert.match(textOf(none), /no membership plans on Runout yet/);
  const hall = readFileSync(join(here, "app/venues/[id].tsx"), "utf8");
  assert.ok(hall.includes("<HallMemberships venueAccountId={v.venueAccountId} openWeb={openWeb} />"), "the hall page draws the card with its own venue account");
});

type SheetMod = { ConfirmSheet: (p: Record<string, unknown>) => unknown };

test("J7: the confirm sheet shows the busy words and the way back it's given, and can't close while its call runs", async () => {
  const { ConfirmSheet } = await load<SheetMod>("components/signups/confirm-sheet.tsx");
  let closed = 0;
  let confirmed = 0;
  const base = { open: true, title: "Remove from your list?", body: "It comes off your list.", confirm: "Remove", error: null, onConfirm: () => (confirmed += 1), onClose: () => (closed += 1) };
  const labels = (t: unknown) => buttons(t).map((b) => textOf(b.props.children));
  let tree = ConfirmSheet({ ...base, busy: false, busyLabel: "Removing", keep: "Keep my membership" });
  assert.deepEqual(labels(tree), ["Remove", "Keep my membership"]);
  press(button(tree, "Remove"));
  press(button(tree, "Keep my membership"));
  assert.deepEqual([confirmed, closed], [1, 1]);
  tree = ConfirmSheet({ ...base, busy: true, busyLabel: "Removing", keep: "Keep my membership" });
  assert.deepEqual(labels(tree), ["Removing", "Keep my membership"]);
  assert.ok(buttons(tree).every((b) => b.props.disabled === true));
  press(button(tree, "Keep my membership"));
  assert.equal(closed, 1, "Keep can't close the sheet while the call runs");
  assert.deepEqual(labels(ConfirmSheet({ ...base, busy: true })), ["Cancelling", "Keep it"], "the sign-ups screen keeps its words");
});

// ---- J6 nothing charges --------------------------------------------------------------------

test("J6: the memberships files never join a plan, open a checkout or name a card", () => {
  for (const f of ["lib/memberships.ts", "lib/use-memberships.ts", "app/me/memberships.tsx", "components/memberships/membership-card.tsx", "components/memberships/hall-memberships.tsx"]) {
    const src = readFileSync(join(here, f), "utf8").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(src, /\/join\b|checkout|paymentIntent|card ?number|applePay|googlePay|\/plans/i, f);
    assert.doesNotMatch(src, /\bfetch\(/, `${f} calls the server only through lib/api.ts`);
  }
});
