// A director's event at a hall on the phone (docs/decisions/0050-event-at-a-hall.md):
// lib/director/event-hall.ts's calls, and the real Sign-ups hall card and Hall requests screen
// drawn with stand-ins for React, React Native, expo-router and the kit, then pressed. Every call
// is recorded, to show what each tap sends, with which sign-in, and that the director key never
// goes in an address.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import type { Api } from "../lib/api.ts";
import {
  HALL_REQUESTS_SCREEN,
  answerHall,
  eventVenuePath,
  findHalls,
  hallAnswerPath,
  hallAskPath,
  hallRequestsPath,
  hallStatePath,
  myHallRequests,
  myHallsRun,
  phoneHallCalls,
} from "../lib/director/event-hall.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(here, "..", "..");
const read = (p: string) => readFileSync(join(here, p), "utf8");

const EVENT = "evtfri01";
const KEY = "director-key-friday-0123456789abcdef";
const SHY = "20000000-0000-4000-8000-000000000001";
const CORNER = "20000000-0000-4000-8000-000000000002";

type Sent = { method: string; path: string; body: unknown; opts: unknown };
type Reply = { ok: true; data: unknown; status: number } | { ok: false; code: string; message: string; field: null; status: number };

function fakeApi(answer: (method: string, path: string, body: unknown) => Reply) {
  const sent: Sent[] = [];
  const call = (method: string) => async (path: string, a?: unknown, b?: unknown) => {
    const [body, opts] = method === "GET" ? [undefined, a] : [a, b];
    sent.push({ method, path, body, opts });
    return answer(method, path, body);
  };
  const api = { get: call("GET"), post: call("POST"), put: call("PUT"), patch: call("PATCH"), delete: call("DELETE") } as unknown as Api;
  return { api, sent };
}

const FOUND = [
  { id: "page-none", name: "No Account Billiards", city: "Toronto", addressLine: "9 King St", venueAccountId: null },
  { id: "page-shy", name: "Shy Lounge", city: "Toronto", addressLine: "1 Queen St W", venueAccountId: SHY },
];

test("the director's calls: the key in the body only, reads with no sign-in, changes with one", async () => {
  const { api, sent } = fakeApi(() => ({ ok: true, data: { status: "waiting", venueName: "Shy Lounge" }, status: 200 }));
  const c = phoneHallCalls(api, EVENT, KEY);
  await c.state();
  await c.ask(SHY);
  await c.withdraw();
  await c.unlink();
  assert.deepEqual(sent, [
    { method: "POST", path: `/memberships/events/${EVENT}/hall`, body: { directorKey: KEY }, opts: { auth: "none" } },
    { method: "POST", path: `/memberships/events/${EVENT}/hall-request`, body: { venueId: SHY, directorKey: KEY }, opts: { auth: "required" } },
    { method: "DELETE", path: `/memberships/events/${EVENT}/hall-request`, body: { directorKey: KEY }, opts: { auth: "required" } },
    { method: "PUT", path: `/memberships/events/${EVENT}/venue`, body: { venueId: null, directorKey: KEY }, opts: { auth: "required" } },
  ]);
  for (const s of sent) assert.ok(!s.path.includes(KEY));
  assert.equal(hallStatePath("a/b"), "/memberships/events/a%2Fb/hall");
  assert.equal(hallAskPath(EVENT), `/memberships/events/${EVENT}/hall-request`);
  assert.equal(eventVenuePath(EVENT), `/memberships/events/${EVENT}/venue`);
  assert.equal(hallRequestsPath(SHY), `/memberships/venues/${SHY}/hall-requests`);
  assert.equal(hallAnswerPath(SHY, EVENT, true), `/memberships/venues/${SHY}/hall-requests/${EVENT}/accept`);
  assert.equal(hallAnswerPath(SHY, EVENT, false), `/memberships/venues/${SHY}/hall-requests/${EVENT}/refuse`);
});

test("the finder is read by city with no sign-in; halls that can take an event come first", async () => {
  const { api, sent } = fakeApi(() => ({ ok: true, data: { mode: "city", city: "Toronto", results: FOUND }, status: 200 }));
  const r = await findHalls(api, "  Toronto ");
  assert.deepEqual(sent, [{ method: "GET", path: "/finder?city=Toronto", body: undefined, opts: { auth: "none" } }]);
  assert.ok(r.ok);
  assert.deepEqual(r.data.map((h) => h.id), ["page-shy", "page-none"]);
  const off = fakeApi(() => ({ ok: false, code: "use-legacy", message: "x", field: null, status: 503 }));
  const o = await findHalls(off.api, "Toronto");
  assert.ok(!o.ok && o.message === "The hall finder isn't switched on here yet.");
});

test("the hall side asks only the halls this account owns or manages", async () => {
  const { api, sent } = fakeApi((method, path) => {
    if (path === "/venues")
      return {
        ok: true,
        status: 200,
        data: { venues: [{ venueId: SHY, name: "Shy Lounge", role: "manager" }, { venueId: CORNER, name: "Corner Pocket", role: "staff" }] },
      };
    return { ok: true, status: 200, data: { requests: [{ eventId: EVENT, name: "Friday 9-ball", date: "2027-02-06", askedAt: 1 }] } };
  });
  const r = await myHallRequests(api);
  assert.ok(r.ok);
  assert.deepEqual(r.data, [{ venueId: SHY, name: "Shy Lounge", requests: [{ eventId: EVENT, name: "Friday 9-ball", date: "2027-02-06", askedAt: 1 }], problem: null }]);
  assert.deepEqual(sent.map((s) => [s.method, s.path, s.opts]), [
    ["GET", "/venues", { auth: "required" }],
    ["GET", `/memberships/venues/${SHY}/hall-requests`, { auth: "required" }],
  ]);
  await answerHall(api, SHY, EVENT, true);
  assert.deepEqual(sent.at(-1), { method: "POST", path: `/memberships/venues/${SHY}/hall-requests/${EVENT}/accept`, body: undefined, opts: { auth: "required" } });
});

test("the Sign-ups tab shows the card with the event's key, and the Me tab opens Hall requests when signed in", () => {
  const tab = read("app/director/[id]/signups.tsx");
  assert.match(tab, /<EventHallCard id=\{t\.id\} directorKey=\{saved\.key\} \/>/);
  const me = read("app/(tabs)/me.tsx");
  // Only an account that owns or manages a hall sees the row (useRunsAHall, tested below).
  assert.match(me, /const runsAHall = useRunsAHall\(\);/);
  assert.match(me, /view\.signedIn && runsAHall \? \(\s*<Link href=\{HALL_REQUESTS_SCREEN\}/);
  assert.equal(HALL_REQUESTS_SCREEN, "/venues/requests");
});

// ---------------------------------------------------------------------------
// The real card and screen
// ---------------------------------------------------------------------------

type Node = { type: unknown; props: Record<string, unknown> & { children?: unknown }; key?: unknown };
const moduleUrl = (code: string) => `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
const file = (p: string) => pathToFileURL(join(repo, p)).href;
type Hooks = { slots: Map<string, unknown>; effects: (() => unknown)[]; path: string; i: number; dirty: boolean };
const G = "globalThis.__hallHooks";
const HOOKS = moduleUrl(`
  const slot = (init) => { const g = ${G}; const k = g.path + "#" + g.i++; if (!g.slots.has(k)) g.slots.set(k, init()); return g.slots.get(k); };
  export const useState = (init) => { const box = slot(() => ({ v: typeof init === "function" ? init() : init })); return [box.v, (v) => { const next = typeof v === "function" ? v(box.v) : v; if (Object.is(next, box.v)) return; box.v = next; ${G}.dirty = true; }]; };
  export const useRef = (init) => slot(() => ({ current: init }));
  export const useEffect = (fn, deps) => { const box = slot(() => ({ deps: undefined, ran: false })); if (!box.ran || !deps || deps.some((d, i) => !Object.is(d, box.deps[i]))) { box.ran = true; box.deps = deps; ${G}.effects.push(fn); } };
`);
const el = (names: string[]) => names.map((n) => `export const ${n} = "${n}";`).join("\n");
const G2 = "globalThis.__hallWorld";
const STUBS: Record<string, string> = {
  react: HOOKS,
  "react/jsx-runtime": moduleUrl(`const el = (type, props, key) => ({ type, props: props ?? {}, key }); export const jsx = el, jsxs = el, Fragment = "Fragment";`),
  "react-native": moduleUrl(el(["View", "Pressable"])),
  "expo-router": moduleUrl(`export const router = { push: (p) => ${G2}.nav.push("push " + p) };`),
  "@/components/screen": moduleUrl(el(["Screen"])),
  "@/components/ui/button": moduleUrl(el(["Button"])),
  "@/components/ui/card": moduleUrl(el(["Card", "CardContent", "CardDescription", "CardHeader", "CardTitle"])),
  "@/components/ui/input": moduleUrl(el(["Input"])),
  "@/components/ui/text": moduleUrl(el(["Text"])),
  "@/lib/api": moduleUrl(`export const api = new Proxy({}, { get: (_, m) => (...a) => ${G2}.api[m](...a) });`),
  "@/lib/use-session": moduleUrl(`export const useSession = () => ${G2}.session;`),
  "@/lib/sign-in-key": file("apps/mobile/lib/sign-in-key.ts"),
  "@/lib/director/event-hall": file("apps/mobile/lib/director/event-hall.ts"),
  "@runout/domain/director/event-hall": file("packages/domain/src/director/event-hall.ts"),
};

async function load(rel: string, name: string) {
  const out = ts.transpileModule(read(rel), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const code = out.replace(/from "([^"]+)"/g, (whole, spec: string) => {
    const to = STUBS[spec];
    assert.ok(to, `a stand-in for ${spec}`);
    return `from "${to}"`;
  });
  return (await import(moduleUrl(code)))[name] as (p: Record<string, unknown>) => unknown;
}

function expand(node: unknown, path: string): unknown {
  if (Array.isArray(node)) return node.map((c, i) => expand(c, `${path}/${(c as Node)?.key ?? i}`));
  if (!node || typeof node !== "object" || !("type" in node)) return node;
  const n = node as Node;
  if (typeof n.type === "function") {
    const g = (globalThis as unknown as { __hallHooks: Hooks }).__hallHooks;
    const at = `${path}>${(n.type as { name: string }).name}`;
    const saved: [string, number] = [g.path, g.i];
    [g.path, g.i] = [at, 0];
    const drawn = (n.type as (p: unknown) => unknown)(n.props);
    [g.path, g.i] = saved;
    return expand(drawn, at);
  }
  return { ...n, props: { ...n.props, children: expand(n.props.children, `${path}.${String(n.type)}`) } };
}

function all(node: unknown, keep: (n: Node) => boolean, found: Node[] = []): Node[] {
  if (Array.isArray(node)) node.forEach((c) => all(c, keep, found));
  else if (node && typeof node === "object" && "type" in node) {
    const n = node as Node;
    if (keep(n)) found.push(n);
    all(n.props.children, keep, found);
  }
  return found;
}
const text = (node: unknown): string =>
  Array.isArray(node) ? node.map(text).join("") : node && typeof node === "object" && "props" in node ? text((node as Node).props.children) : node == null || node === false || node === true ? "" : String(node);

/** Draws `Comp` with `props` until it settles; `world` holds the fake api, the session and the log. */
async function mount(Comp: (p: Record<string, unknown>) => unknown, props: Record<string, unknown>, world: { api: Api; session: unknown; nav: string[] }) {
  const g = globalThis as Record<string, unknown>;
  g.__hallHooks = { slots: new Map(), effects: [], path: "", i: 0, dirty: false };
  g.__hallWorld = world;
  let tree: unknown = null;
  const draw = async () => {
    const h = g.__hallHooks as Hooks;
    for (let round = 0; round < 30; round++) {
      h.dirty = false;
      tree = expand({ type: Comp, props }, "");
      const effects = h.effects.splice(0);
      for (const fx of effects) fx();
      await new Promise((r) => setTimeout(r, 2));
      if (!h.dirty && effects.length === 0) return;
    }
    throw new Error("never settled");
  };
  await draw();
  const buttons = (label: string) => all(tree, (n) => n.type === "Button" && text(n) === label);
  return {
    shown: () => text(tree),
    /** Draws again, as after Supabase reports a new session. */
    redraw: draw,
    buttons,
    has: (label: string) => buttons(label).length > 0,
    async press(label: string, times = 1) {
      const found = buttons(label);
      assert.equal(found.length, 1, `one ${label} button in: ${text(tree)}`);
      for (let i = 0; i < times; i++) (found[0].props.onPress as () => void)();
      await draw();
    },
    async type(label: string, value: string) {
      const f = all(tree, (n) => n.type === "Input" && n.props["aria-label"] === label);
      assert.equal(f.length, 1);
      (f[0].props.onChangeText as (v: string) => void)(value);
      await draw();
    },
  };
}

function world(signedIn: boolean, view: { current: unknown }, over: (m: string, p: string, b: unknown) => Reply | null = () => null) {
  const f = fakeApi((m, p, b) => {
    const o = over(m, p, b);
    if (o) return o;
    if (p.endsWith("/hall")) return { ok: true, status: 200, data: view.current };
    if (p.startsWith("/finder")) return { ok: true, status: 200, data: { mode: "city", city: "Toronto", results: FOUND } };
    if (p.endsWith("/hall-request") && m === "POST") return { ok: true, status: 200, data: { status: "waiting", eventId: EVENT, venueId: SHY, venueName: "Shy Lounge" } };
    if (p.endsWith("/hall-request") && m === "DELETE") return { ok: true, status: 200, data: { status: "withdrawn" } };
    if (p.endsWith("/venue")) return { ok: true, status: 200, data: { eventId: EVENT, venueId: null, venueName: null } };
    if (p === "/venues") return { ok: true, status: 200, data: { venues: [{ venueId: SHY, name: "Shy Lounge", role: "owner" }] } };
    if (p.endsWith("/hall-requests")) return { ok: true, status: 200, data: { requests: [{ eventId: EVENT, name: "Friday 9-ball", date: "2027-02-06", askedAt: Date.UTC(2027, 1, 1) }] } };
    return { ok: true, status: 200, data: { status: "accepted" } };
  });
  return { ...f, w: { api: f.api, session: signedIn ? { status: "in", email: null, userId: "u-bob" } : { status: "out" }, nav: [] as string[] } };
}

test("the card: read with the key and no sign-in; signed out, Pick a hall sends them to sign in and nothing else", async () => {
  const Card = await load("components/director/signups/hall-card.tsx", "EventHallCard");
  const view = { current: { venue: null, request: null } };
  const { sent, w } = world(false, view);
  const c = await mount(Card, { id: EVENT, directorKey: KEY }, w);
  assert.deepEqual(sent.map((s) => [s.method, s.path, s.opts]), [["POST", `/memberships/events/${EVENT}/hall`, { auth: "none" }]]);
  assert.match(c.shown(), /Not at a hall/);
  await c.press("Pick a hall");
  assert.match(c.shown(), /Sign in to ask a hall/);
  await c.press("Sign in");
  assert.deepEqual(w.nav, ["push /account/sign-in"]);
  assert.equal(sent.length, 1);
});

test("the card: search, a hall with no account can't be asked, one tap asks once with the sign-in and the card says waiting", async () => {
  const Card = await load("components/director/signups/hall-card.tsx", "EventHallCard");
  const view = { current: { venue: null, request: null } as unknown };
  // Bob runs no hall.
  const { sent, w } = world(true, view, (_m, p) => (p === "/venues" ? { ok: true, status: 200, data: { venues: [] } } : null));
  const c = await mount(Card, { id: EVENT, directorKey: KEY }, w);
  await c.press("Pick a hall");
  await c.type("Hall's city", "Toronto");
  await c.press("Find halls");
  assert.match(c.shown(), /Can't take Runout events yet/);
  assert.ok(!c.has("Put it here"));
  assert.ok(!c.has("Ask No Account Billiards"));
  view.current = { venue: null, request: { venueId: SHY, venueName: "Shy Lounge", status: "waiting", askedAt: Date.UTC(2027, 1, 1), answeredAt: null } };
  await c.press("Ask Shy Lounge", 2);
  const asks = sent.filter((s) => s.path.endsWith("/hall-request"));
  assert.deepEqual(asks, [{ method: "POST", path: `/memberships/events/${EVENT}/hall-request`, body: { venueId: SHY, directorKey: KEY }, opts: { auth: "required" } }]);
  assert.match(c.shown(), /Waiting for Shy Lounge/);
  assert.match(c.shown(), /Nobody is emailed or texted/);
  view.current = { venue: null, request: null };
  await c.press("Take the request back");
  assert.deepEqual(sent.at(-2), { method: "DELETE", path: `/memberships/events/${EVENT}/hall-request`, body: { directorKey: KEY }, opts: { auth: "required" } });
  assert.match(c.shown(), /Took the request to Shy Lounge back/);
});

test("the card: taking it off asks first and sends nothing until Take it off", async () => {
  const Card = await load("components/director/signups/hall-card.tsx", "EventHallCard");
  const view = { current: { venue: { venueId: SHY, venueName: "Shy Lounge" }, request: null } as unknown };
  const { sent, w } = world(true, view);
  const c = await mount(Card, { id: EVENT, directorKey: KEY }, w);
  assert.match(c.shown(), /At Shy Lounge/);
  await c.press("Take it off Shy Lounge");
  assert.equal(sent.length, 1, "the question sends nothing");
  await c.press("Keep it there");
  await c.press("Take it off Shy Lounge");
  view.current = { venue: null, request: null };
  await c.press("Take it off");
  assert.deepEqual(sent.filter((s) => s.method === "PUT"), [{ method: "PUT", path: `/memberships/events/${EVENT}/venue`, body: { venueId: null, directorKey: KEY }, opts: { auth: "required" } }]);
  assert.match(c.shown(), /no longer at Shy Lounge/);
});

test("Hall requests: the owner sees each event and answers it; nothing about who asked is shown", async () => {
  const Screen = await load("app/venues/requests.tsx", "default");
  const { sent, w } = world(true, { current: null });
  const c = await mount(Screen, {}, w);
  assert.match(c.shown(), /Shy Lounge/);
  assert.match(c.shown(), /Friday 9-ball/);
  assert.match(c.shown(), /2027-02-06\. Asked/);
  await c.press("Accept", 2);
  assert.deepEqual(sent.filter((s) => s.path.endsWith("/accept")), [{ method: "POST", path: `/memberships/venues/${SHY}/hall-requests/${EVENT}/accept`, body: undefined, opts: { auth: "required" } }]);
  assert.match(c.shown(), /Friday 9-ball is at Shy Lounge now/);
  await c.press("Turn down");
  assert.ok(sent.some((s) => s.path === `/memberships/venues/${SHY}/hall-requests/${EVENT}/refuse`));
  const out = world(false, { current: null });
  const o = await mount(Screen, {}, out.w);
  assert.equal(out.sent.length, 0, "signed out: nothing is read");
  assert.match(o.shown(), /Sign in as a hall's owner or a manager/);
});

test("the card: a hall the director owns or manages says Put it here, and it goes straight there", async () => {
  const Card = await load("components/director/signups/hall-card.tsx", "EventHallCard");
  const view = { current: { venue: null, request: null } as unknown };
  const { sent, w } = world(true, view, (m, p) =>
    p.endsWith("/hall-request") && m === "POST" ? { ok: true, status: 200, data: { status: "linked", eventId: EVENT, venueId: SHY, venueName: "Shy Lounge" } } : null,
  );
  const c = await mount(Card, { id: EVENT, directorKey: KEY }, w);
  await c.press("Pick a hall");
  await c.type("Hall's city", "Toronto");
  await c.press("Find halls");
  // world's /venues: Bob owns Shy Lounge. Plain staff or another role would still say Ask.
  assert.ok(!c.has("Ask Shy Lounge"));
  const put = c.buttons("Put it here");
  assert.equal(put.length, 1);
  assert.equal(put[0].props["aria-label"], "Put it at Shy Lounge");
  view.current = { venue: { venueId: SHY, venueName: "Shy Lounge" }, request: null };
  await c.press("Put it here");
  assert.deepEqual(sent.filter((s) => s.path.endsWith("/hall-request")).map((s) => s.body), [{ venueId: SHY, directorKey: KEY }]);
  assert.match(c.shown(), /It's at Shy Lounge now\. You run that hall, so it went straight there\./);
  // Only an owner or manager counts; plain staff and a failed read count as none.
  const staff = fakeApi(() => ({ ok: true, status: 200, data: { venues: [{ venueId: SHY, name: "Shy Lounge", role: "staff" }, { venueId: CORNER, name: "Corner Pocket", role: "manager" }] } }));
  assert.deepEqual([...(await myHallsRun(staff.api))], [CORNER]);
  const down = fakeApi(() => ({ ok: false, code: "unavailable", message: "x", field: null, status: 503 }));
  assert.equal((await myHallsRun(down.api)).size, 0);
});

test("the card and Hall requests write dates on Toronto's clock, whatever the phone's zone", async () => {
  // 03:30 UTC on Feb 2 is still Feb 1 in Toronto.
  const late = Date.UTC(2027, 1, 2, 3, 30);
  const Card = await load("components/director/signups/hall-card.tsx", "EventHallCard");
  const view = { current: { venue: null, request: { venueId: SHY, venueName: "Shy Lounge", status: "waiting", askedAt: late, answeredAt: null } } };
  const card = await mount(Card, { id: EVENT, directorKey: KEY }, world(true, view).w);
  assert.match(card.shown(), /Asked Feb\.? 1\./);
  const Screen = await load("app/venues/requests.tsx", "default");
  const list = world(true, { current: null }, (_m, p) =>
    p.endsWith("/hall-requests") ? { ok: true, status: 200, data: { requests: [{ eventId: EVENT, name: "Friday 9-ball", date: "2027-02-06", askedAt: late }] } } : null,
  );
  const screen = await mount(Screen, {}, list.w);
  assert.match(screen.shown(), /Asked Feb\.? 1\./);
  for (const f of ["components/director/signups/hall-card.tsx", "app/venues/requests.tsx"]) assert.doesNotMatch(read(f), /toLocaleDateString/, f);
});

test("the card: a request nobody answered in 14 days says so, and the hall can be picked again", async () => {
  const Card = await load("components/director/signups/hall-card.tsx", "EventHallCard");
  const view = { current: { venue: null, request: { venueId: SHY, venueName: "Shy Lounge", status: "expired", askedAt: Date.UTC(2027, 1, 1, 17), answeredAt: null } } };
  const c = await mount(Card, { id: EVENT, directorKey: KEY }, world(true, view).w);
  assert.match(c.shown(), /Shy Lounge didn't answer/);
  assert.match(c.shown(), /Requests wait 14 days\. Ask them again, or ask another hall\./);
  assert.ok(c.has("Pick a hall"));
  assert.ok(!c.has("Take the request back"));
});

test("Hall requests: a switch straight from one account to another reads again and never shows the first account's halls", async () => {
  const Screen = await load("app/venues/requests.tsx", "default");
  // Ann's /venues reply is held until the test lets it go.
  let letAnnIn: () => void = () => {};
  const annHeld = new Promise<void>((r) => (letAnnIn = r));
  const f = fakeApi((m, p) => {
    if (p === "/venues" && (globalThis as unknown as { __hallWorld: { session: { userId?: string } } }).__hallWorld.session.userId === "u-ann") {
      return annHeld.then(() => ({ ok: true, status: 200, data: { venues: [{ venueId: CORNER, name: "Corner Pocket", role: "manager" }] } })) as unknown as Reply;
    }
    if (p === "/venues") return { ok: true, status: 200, data: { venues: [{ venueId: SHY, name: "Shy Lounge", role: "owner" }] } };
    if (p === `/memberships/venues/${SHY}/hall-requests`) return { ok: true, status: 200, data: { requests: [{ eventId: EVENT, name: "Friday 9-ball", date: "2027-02-06", askedAt: 1 }] } };
    if (p === `/memberships/venues/${CORNER}/hall-requests`) return { ok: true, status: 200, data: { requests: [] } };
    return { ok: true, status: 200, data: { status: m === "POST" ? "accepted" : "x" } };
  });
  const w = { api: f.api, session: { status: "in", email: null, userId: "u-bob" } as unknown, nav: [] as string[] };
  const c = await mount(Screen, {}, w);
  assert.match(c.shown(), /Shy Lounge/);
  assert.match(c.shown(), /Friday 9-ball/);
  await c.press("Accept");
  assert.match(c.shown(), /Friday 9-ball is at Shy Lounge now/);
  // Supabase sends SIGNED_IN for Ann with no SIGNED_OUT between.
  w.session = { status: "in", email: null, userId: "u-ann" };
  await c.redraw();
  assert.doesNotMatch(c.shown(), /Shy Lounge|Friday 9-ball/, "nothing of Bob's while Ann's halls load");
  assert.match(c.shown(), /Loading/);
  letAnnIn();
  await annHeld;
  await new Promise((r) => setTimeout(r, 5));
  await c.redraw();
  assert.match(c.shown(), /Corner Pocket/);
  assert.match(c.shown(), /No events are asking right now/);
  assert.doesNotMatch(c.shown(), /Shy Lounge|Friday 9-ball/);
  assert.equal(f.sent.filter((s) => s.path === "/venues").length, 3, "on open, after Accept, and again for Ann");
});

test("Hall requests: a reply that arrives after the account switched is dropped", async () => {
  const Screen = await load("app/venues/requests.tsx", "default");
  let letBobIn: () => void = () => {};
  const bobHeld = new Promise<void>((r) => (letBobIn = r));
  const f = fakeApi((_m, p) => {
    const who = (globalThis as unknown as { __hallWorld: { session: { userId?: string } } }).__hallWorld.session.userId;
    if (p === "/venues" && who === "u-bob") return bobHeld.then(() => ({ ok: true, status: 200, data: { venues: [{ venueId: SHY, name: "Shy Lounge", role: "owner" }] } })) as unknown as Reply;
    if (p === "/venues") return { ok: true, status: 200, data: { venues: [] } };
    return { ok: true, status: 200, data: { requests: [{ eventId: EVENT, name: "Friday 9-ball", date: "2027-02-06", askedAt: 1 }] } };
  });
  const w = { api: f.api, session: { status: "in", email: null, userId: "u-bob" } as unknown, nav: [] as string[] };
  const c = await mount(Screen, {}, w);
  w.session = { status: "in", email: null, userId: "u-ann" };
  await c.redraw();
  assert.match(c.shown(), /You don't own or manage a hall/);
  letBobIn();
  await bobHeld;
  await new Promise((r) => setTimeout(r, 5));
  await c.redraw();
  assert.doesNotMatch(c.shown(), /Shy Lounge|Friday 9-ball/);
  assert.match(c.shown(), /You don't own or manage a hall/);
});

test("the Me row shows only for an account that owns or manages a hall, read again for each account", async () => {
  const hook = await load("lib/director/use-runs-hall.ts", "useRunsAHall");
  const Probe = () => (hook({}) ? "row" : "none");
  const roles: Record<string, string> = { "u-own": "owner", "u-man": "manager", "u-staff": "staff" };
  const f = fakeApi((_m, p) => {
    const who = (globalThis as unknown as { __hallWorld: { session: { userId?: string } } }).__hallWorld.session.userId ?? "";
    assert.equal(p, "/venues");
    return { ok: true, status: 200, data: { venues: roles[who] ? [{ venueId: SHY, name: "Shy Lounge", role: roles[who] }] : [] } };
  });
  const w = { api: f.api, session: { status: "out" } as unknown, nav: [] as string[] };
  const c = await mount(Probe, {}, w);
  assert.equal(c.shown(), "none");
  assert.equal(f.sent.length, 0, "signed out: nothing is read");
  for (const [who, shows] of [["u-own", "row"], ["u-staff", "none"], ["u-man", "row"], ["u-player", "none"]] as const) {
    w.session = { status: "in", email: null, userId: who };
    await c.redraw();
    await new Promise((r) => setTimeout(r, 5));
    await c.redraw();
    assert.equal(c.shown(), shows, who);
  }
  assert.equal(f.sent.length, 4);
  w.session = { status: "out" };
  await c.redraw();
  assert.equal(c.shown(), "none");
});
