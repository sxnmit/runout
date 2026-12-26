// "Run this again" on the phone (docs/decisions/0045-run-this-again.md): lib/director/run-again.ts's
// calls, and the real screen (app/director/again/[id].tsx) drawn with stand-ins for React, React
// Native, expo-router and the kit, then used like a director would: review, a refused date, make
// it, share the new link. Every call is recorded, to show the old event's key and its people never
// leave the phone and nothing is kept or sent before the tap. The link builders, the paths and
// lib/director/run-again.ts are the real ones.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { addPlayer, createTournament, reportWinner, start, type Tournament } from "@runout/domain/engine";
import { createTeamEvent } from "@runout/domain/teams";
import { secureRandomFrom } from "@runout/domain/random";
import { runAgain, type AgainEvent } from "@runout/domain/director/run-again";
import type { Saved, SaveState } from "@runout/domain/director/save-state";
import { againPath, hallAskPath, phoneReads, phoneRunAgain, pricePath, SIGN_IN_FOR_HALL, type PhoneDeps } from "../lib/director/run-again.ts";
import { HALL_CARD_HINT } from "@runout/domain/director/run-again";
import { todayDate } from "../components/director/create/create-event.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(here, "..", "..");
const OLD_KEY = "oldphonekey0123456789abcdefghijklmn";
const TODAY = todayDate();
const rng = secureRandomFrom((n) => {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = Math.floor(Math.random() * 256);
  return b;
});

const dayAfter = (iso: string, days: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

function finished(): Tournament {
  let t = createTournament({ name: "Friday 9-Ball", date: dayAfter(TODAY, -7), entryFee: 25, houseFee: 4, firstPct: 60, tables: 3 }, rng);
  t = addPlayer(t, { name: "Ann Lee", lives: 1, paid: true, registrationId: "reg-ann-4165550101" }, rng);
  t = addPlayer(t, { name: "Bob Ray", lives: 1, paid: true, registrationId: "reg-bob-4165550102" }, rng);
  t = start(t, rng);
  return reportWinner(t, t.matches[0].id, t.matches[0].a, rng);
}

type Call = { name: string; args: unknown[] };

function phone(opts: { send?: SaveState; signedIn?: boolean; hall?: "linked" | "waiting" } = {}) {
  const calls: Call[] = [];
  const held = new Map<string, Saved<AgainEvent>>();
  let n = 0;
  const rec =
    <A extends unknown[], R>(name: string, f: (...a: A) => R) =>
    (...args: A): R => {
      calls.push({ name, args });
      return f(...args);
    };
  const d: PhoneDeps = {
    get: rec("get", async (path: string) => {
      if (path.includes("/price")) return { ok: true as const, status: 200, data: { venueId: "venue-1", venueName: "Shy Lounge" } };
      return { ok: true as const, status: 200, data: { open: false, cap: 24, name: "x", date: "", entryFee: 0, started: true, confirmed: [], waitlisted: 0 } };
    }) as PhoneDeps["get"],
    post: rec("post", async () =>
      opts.signedIn === false
        ? { ok: false as const, code: "not-signed-in" as const, message: "Sign in", field: null, status: 0 }
        : { ok: true as const, status: 200, data: { status: opts.hall ?? "linked" } },
    ) as PhoneDeps["post"],
    store: {
      load: rec("load", async (id: string) => structuredClone(held.get(id) ?? null)) as PhoneDeps["store"]["load"],
      save: rec("save", async (copy: Saved) => (held.set(copy.t.id, structuredClone(copy) as Saved<AgainEvent>), true)) as PhoneDeps["store"]["save"],
    },
    send: rec("send", async (): Promise<SaveState> => opts.send ?? { status: "saved", message: null }),
    settings: rec("settings", async () => ({ status: "changed" as const, value: {} as never })),
    teamInfo: rec("teamInfo", async () => ({ ok: true as const, value: { open: true, name: "x", date: "", spotsLeft: 3, requested: [] } })),
    teamOpen: rec("teamOpen", async () => ({ ok: true as const, value: null })),
    madeHere: rec("madeHere", async () => undefined),
    linkSoon: rec("linkSoon", () => undefined),
    rng,
    newKey: () => `newphonekey${++n}abcdefghijklmnopqrstuvw`,
    newSaveId: () => `00000000-0000-4000-8000-00000000000${n}`,
  };
  return { d, calls, held };
}

const WRITES = new Set(["save", "send", "settings", "teamOpen", "post", "madeHere", "linkSoon"]);

// ---------------------------------------------------------------------------
// lib/director/run-again.ts
// ---------------------------------------------------------------------------

test("reads: the old event's public summary and hall with no sign-in, by id alone", async () => {
  const p = phone();
  const reads = phoneReads(p.d);
  assert.deepEqual(await reads.signups("abc123"), { open: false, cap: 24 });
  assert.deepEqual(await reads.hall("abc123", 2500), { venueId: "venue-1", venueName: "Shy Lounge" });
  assert.deepEqual(await reads.teamSignups("abc123"), { open: true });
  assert.deepEqual(p.calls.map((c) => [c.name, ...c.args]), [
    ["get", "/events/abc123/signup", { auth: "none" }],
    ["get", "/memberships/events/abc123/price?entry=2500", { auth: "none" }],
    ["teamInfo", "abc123"],
  ]);
  assert.equal(pricePath("a b", 12.4), "/memberships/events/a%20b/price?entry=12");
  assert.equal(hallAskPath("abc123"), "/memberships/events/abc123/hall-request");
  assert.equal(againPath("abc123"), "/director/again/abc123");
});

test("making it: kept through the store unsent, sent by sync, linked, set up with the NEW key; hall needs a sign-in", async () => {
  const p = phone();
  const old = finished();
  p.held.set(old.id, { t: old, key: OLD_KEY, undo: [], rev: 3, unsent: false });
  const r = await runAgain(phoneRunAgain(p.d), old, { name: "Friday 9-Ball", date: TODAY, openSignups: true }, { signups: { cap: 24 }, hall: { venueId: "venue-1", venueName: "Shy Lounge" } }, TODAY);
  assert.ok(r.ok && r.published);
  const kept = p.calls.find((c) => c.name === "save")!.args[0] as Saved;
  assert.deepEqual([kept.key, kept.rev, kept.unsent, kept.undo], [r.key, 0, true, []]);
  assert.ok(kept.saveId);
  assert.deepEqual(p.calls.filter((c) => ["madeHere", "send", "linkSoon"].includes(c.name)).map((c) => [c.name, ...c.args]), [
    ["madeHere", r.id],
    ["send", r.id],
    ["linkSoon", r.id],
  ]);
  assert.deepEqual(p.calls.find((c) => c.name === "settings")!.args, [{ id: r.id, key: r.key, open: true, cap: 24 }]);
  // The hall is asked (decision 0050), never handed a director link: the key goes only in the body to Runout.
  assert.deepEqual(p.calls.find((c) => c.name === "post")!.args, [`/memberships/events/${r.id}/hall-request`, { venueId: "venue-1", directorKey: r.key }, { auth: "required" }]);
  assert.deepEqual(r.lines.at(-1), { ok: true, text: "It's at Shy Lounge, like last time." });
  assert.deepEqual(p.held.get(old.id), { t: old, key: OLD_KEY, undo: [], rev: 3, unsent: false }, "the old event is untouched");

  const out = phone({ signedIn: false });
  const r2 = await runAgain(phoneRunAgain(out.d), old, { name: "F", date: TODAY, openSignups: false }, { signups: null, hall: { venueId: "venue-1", venueName: "Shy Lounge" } }, TODAY);
  assert.ok(r2.ok);
  assert.deepEqual(r2.lines, [{ ok: false, text: `It isn't at Shy Lounge yet. ${SIGN_IN_FOR_HALL} ${HALL_CARD_HINT}` }]);
  assert.doesNotMatch(JSON.stringify(r2.lines), /director link/);

  // A director who doesn't run the hall leaves a request, and is told so.
  const asker = phone({ hall: "waiting" });
  const r3 = await runAgain(phoneRunAgain(asker.d), old, { name: "F", date: TODAY, openSignups: false }, { signups: null, hall: { venueId: "venue-1", venueName: "Shy Lounge" } }, TODAY);
  assert.ok(r3.ok);
  assert.equal(asker.calls.filter((c) => c.name === "post").length, 1);
  assert.deepEqual(r3.lines, [{ ok: true, text: "Asked Shy Lounge to take it, like last time. Its owner or a manager says yes or no in the app; the Hall card on the Sign-ups tab shows the answer." }]);
});

test("making it offline: kept unsent for sync to send later; no sign-up, hall or link call", async () => {
  const p = phone({ send: { status: "offline", message: null } });
  const r = await runAgain(phoneRunAgain(p.d), finished(), { name: "F", date: TODAY, openSignups: true }, { signups: { cap: 8 }, hall: { venueId: "v", venueName: "H" } }, TODAY);
  assert.ok(r.ok && !r.published);
  assert.deepEqual(p.calls.filter((c) => ["settings", "post", "linkSoon"].includes(c.name)), []);
  const refused = phone({ send: { status: "refused", message: "Too many events today." } });
  const r2 = await runAgain(phoneRunAgain(refused.d), finished(), { name: "F", date: TODAY, openSignups: true }, { signups: null, hall: null }, TODAY);
  assert.ok(r2.ok && !r2.published);
  assert.deepEqual(r2.lines, [{ ok: false, text: "The server didn't take it yet: Too many events today. It's kept on this device." }]);
});

test("a team event opens team sign-ups through DMS8's server", async () => {
  const p = phone();
  const old = createTeamEvent({ name: "Scotch Doubles", date: dayAfter(TODAY, -2) }, rng);
  const r = await runAgain(phoneRunAgain(p.d), old, { name: "Scotch Doubles", date: TODAY, openSignups: true }, { signups: { cap: null }, hall: null }, TODAY);
  assert.ok(r.ok && r.kind === "team");
  assert.deepEqual(p.calls.find((c) => c.name === "teamOpen")!.args, [r.id, r.key, true]);
});

// ---------------------------------------------------------------------------
// The real screen
// ---------------------------------------------------------------------------

type Node = { type: unknown; props: Record<string, unknown> & { children?: unknown }; key?: unknown };
const moduleUrl = (code: string) => `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
const file = (p: string) => pathToFileURL(join(repo, p)).href;
type Hooks = { slots: Map<string, unknown>; effects: (() => unknown)[]; path: string; i: number; dirty: boolean };
const G = "globalThis.__againHooks";
const HOOKS = moduleUrl(`
  const slot = (init) => { const g = ${G}; const k = g.path + "#" + g.i++; if (!g.slots.has(k)) g.slots.set(k, init()); return g.slots.get(k); };
  export const useState = (init) => { const box = slot(() => ({ v: typeof init === "function" ? init() : init })); return [box.v, (v) => { box.v = typeof v === "function" ? v(box.v) : v; ${G}.dirty = true; }]; };
  export const useMemo = (fn, deps) => { const box = slot(() => ({ deps: null })); if (!box.deps || box.deps.some((d, i) => !Object.is(d, deps[i]))) { box.v = fn(); box.deps = deps; } return box.v; };
  export const useEffect = (fn) => { const box = slot(() => ({ ran: false })); if (!box.ran) { box.ran = true; ${G}.effects.push(fn); } };
`);
const el = (names: string[]) => names.map((n) => `export const ${n} = "${n}";`).join("\n");
const STUBS: Record<string, string> = {
  react: HOOKS,
  "react/jsx-runtime": moduleUrl(`const el = (type, props, key) => ({ type, props: props ?? {}, key }); export const jsx = el, jsxs = el, Fragment = "Fragment";`),
  "react-native": moduleUrl(el(["View", "Pressable"])),
  "expo-router": moduleUrl(`export const router = { push: (p) => globalThis.__againNav.push("push " + p), replace: (p) => globalThis.__againNav.push("replace " + p), back: () => globalThis.__againNav.push("back") }; export const useLocalSearchParams = () => ({ id: globalThis.__againId });`),
  "@/components/screen": moduleUrl(el(["Screen"])),
  "@/components/ui/button": moduleUrl(el(["Button"])),
  "@/components/ui/card": moduleUrl(el(["Card", "CardContent"])),
  "@/components/ui/input": moduleUrl(el(["Input"])),
  "@/components/ui/text": moduleUrl(el(["Text"])),
  "@/components/director/create/create-event": moduleUrl(`export const todayDate = () => "${TODAY}";`),
  "@/components/director/export/share-sheet": moduleUrl(`export const shareSheet = { shareText: async (t) => { globalThis.__againShared.push(t); return "copied"; } };`),
  "@/lib/director/run-again-app": moduleUrl(`export const appRunAgainDeps = () => globalThis.__againDeps;`),
  "@/components/director/share/links": file("apps/mobile/components/director/share/links.ts"),
  "@/components/director/team/team-view": file("apps/mobile/components/director/team/team-view.ts"),
  "@/lib/director/events-here": file("apps/mobile/lib/director/events-here.ts"),
  "@/lib/director/run-again": file("apps/mobile/lib/director/run-again.ts"),
  "@/lib/utils": file("apps/mobile/lib/utils.ts"),
  "@runout/domain/director/run-again": file("packages/domain/src/director/run-again.ts"),
  "@runout/domain/engine": file("packages/domain/src/engine.ts"),
};

async function screen() {
  const out = ts.transpileModule(readFileSync(join(here, "app/director/again/[id].tsx"), "utf8"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const code = out.replace(/from "([^"]+)"/g, (whole, spec: string) => {
    const to = STUBS[spec];
    assert.ok(to, `a stand-in for ${spec}`);
    return `from "${to}"`;
  });
  return (await import(moduleUrl(code))).default as () => unknown;
}

function expand(node: unknown, path: string): unknown {
  if (Array.isArray(node)) return node.map((c, i) => expand(c, `${path}/${(c as Node)?.key ?? i}`));
  if (!node || typeof node !== "object" || !("type" in node)) return node;
  const n = node as Node;
  if (typeof n.type === "function") {
    const g = (globalThis as unknown as { __againHooks: Hooks }).__againHooks;
    const at = `${path}>${(n.type as { name: string }).name}`;
    const saved: [string, number] = [g.path, g.i];
    [g.path, g.i] = [at, 0];
    const drawn = (n.type as (p: unknown) => unknown)(n.props);
    [g.path, g.i] = saved;
    return expand(drawn, at);
  }
  return { ...n, props: { ...n.props, children: expand(n.props.children, `${path}.${String(n.type)}`) } };
}

async function draw(Screen: () => unknown): Promise<unknown> {
  const g = (globalThis as unknown as { __againHooks: Hooks }).__againHooks;
  for (let round = 0; round < 20; round++) {
    g.dirty = false;
    const tree = expand({ type: Screen, props: {} }, "");
    const effects = g.effects.splice(0);
    for (const fx of effects) fx();
    await new Promise((r) => setTimeout(r, 5));
    if (!g.dirty && effects.length === 0) return tree;
  }
  throw new Error("the screen never settled");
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
const button = (tree: unknown, label: string) => {
  const found = all(tree, (n) => n.type === "Button" && text(n).includes(label));
  assert.equal(found.length, 1, `one ${label} button`);
  return found[0];
};
const field = (tree: unknown, label: string) => {
  const found = all(tree, (n) => n.type === "Input" && n.props["aria-label"] === label);
  assert.equal(found.length, 1, `one ${label} field`);
  return found[0];
};

function setUp(p: ReturnType<typeof phone>, id: string) {
  const g = globalThis as Record<string, unknown>;
  g.__againHooks = { slots: new Map(), effects: [], path: "", i: 0, dirty: false };
  g.__againDeps = p.d;
  g.__againId = id;
  g.__againNav = [];
  g.__againShared = [];
  return g as { __againNav: string[]; __againShared: string[] };
}

test("the screen: review, a refused date, make it, share the new link; the old key and people never leave", async () => {
  const Screen = await screen();
  const old = finished();
  const p = phone();
  p.held.set(old.id, { t: old, key: OLD_KEY, undo: [], rev: 3, unsent: false });
  const g = setUp(p, old.id);

  let tree = await draw(Screen);
  const page = text(tree);
  for (const s of ["Next Friday 9-Ball", "Lives tournament", "$25", "$4 a player", "60% of the prize pool", "24 spots, like last time", "At Shy Lounge", "None of them are copied"]) {
    assert.ok(page.includes(s), `shows ${s}`);
  }
  for (const s of ["Ann Lee", "Bob Ray", "4165550101"]) assert.ok(!page.includes(s), `never shows ${s}`);
  assert.equal(field(tree, "Name").props.value, "Friday 9-Ball");
  assert.equal(field(tree, "Date").props.value, TODAY);
  const sw = all(tree, (n) => n.type === "Pressable" && n.props.role === "switch")[0];
  assert.equal(sw.props["aria-checked"], true);
  assert.deepEqual(p.calls.filter((c) => WRITES.has(c.name)), [], "nothing kept or sent before the tap");

  // Turn sign-ups off and back on, then a past date: refused on the field, nothing made.
  (sw.props.onPress as () => void)();
  tree = await draw(Screen);
  assert.equal(all(tree, (n) => n.type === "Pressable" && n.props.role === "switch")[0].props["aria-checked"], false);
  (all(tree, (n) => n.type === "Pressable" && n.props.role === "switch")[0].props.onPress as () => void)();
  (field(tree, "Date").props.onChangeText as (v: string) => void)(dayAfter(TODAY, -1));
  tree = await draw(Screen);
  await (button(tree, "Make the new event").props.onPress as () => Promise<void>)();
  tree = await draw(Screen);
  assert.match(text(tree), /That date has passed/);
  assert.deepEqual(p.calls.filter((c) => WRITES.has(c.name)), []);

  // Next week: made.
  (field(tree, "Date").props.onChangeText as (v: string) => void)(dayAfter(TODAY, 7));
  tree = await draw(Screen);
  await (button(tree, "Make the new event").props.onPress as () => Promise<void>)();
  tree = await draw(Screen);
  const done = text(tree);
  assert.ok(done.includes("Friday 9-Ball is ready"), done);
  assert.ok(done.includes("Sign-ups are open, with 24 spots."));
  assert.ok(done.includes("It's at Shy Lounge, like last time."));
  const made = [...p.held.values()].find((c) => c.t.id !== old.id)!;
  assert.equal(made.t.date, dayAfter(TODAY, 7));
  (button(tree, "Open it and add players").props.onPress as () => void)();
  assert.deepEqual(g.__againNav, [`replace /director/${made.t.id}/players`]);

  // The co-directors' link is the new event's, with its new key.
  await (button(tree, "Share the new director link").props.onPress as () => Promise<void>)();
  assert.equal(g.__againShared.length, 1);
  assert.ok(g.__againShared[0].includes(`/t/${made.t.id}#k=${made.key}`), g.__againShared[0]);
  assert.ok(!g.__againShared[0].includes(OLD_KEY));

  const sent = JSON.stringify(p.calls.filter((c) => c.name !== "load").map((c) => [c.name, c.args]), (k, v) => (k === "seed" ? undefined : v));
  assert.ok(!sent.includes(OLD_KEY), "the old key is never sent or kept again");
  for (const s of ["Ann Lee", "Bob Ray", "4165550101", "reg-ann", old.seed]) assert.ok(!sent.includes(s), `${s} never leaves`);
  const aboutOld = p.calls.filter((c) => c.name !== "load" && JSON.stringify(c.args).includes(old.id)).map((c) => c.name);
  assert.deepEqual(aboutOld, ["get", "get"], "the old event is only read, publicly");
  assert.equal(p.calls.filter((c) => c.name === "send").length, 1);
});

test("the screen: not on this phone, or not finished or past, makes nothing", async () => {
  const Screen = await screen();
  const p = phone();
  setUp(p, "nosuch1");
  let tree = await draw(Screen);
  assert.ok(text(tree).includes("isn't on this phone"));
  const soon = createTournament({ name: "Next week", date: dayAfter(TODAY, 3) }, rng);
  p.held.set(soon.id, { t: soon, key: OLD_KEY, undo: [], rev: 1, unsent: false });
  setUp(p, soon.id);
  tree = await draw(Screen);
  assert.ok(text(tree).includes("Only a finished or past event can be run again."));
  assert.equal(all(tree, (n) => n.type === "Button").length, 0);
  assert.deepEqual(p.calls.filter((c) => c.name !== "load"), [], "not even a read");
});

test("the card is on the lives This event screen and the team Settings tab", () => {
  const card = readFileSync(join(here, "components/director/run-again/run-again-card.tsx"), "utf8");
  assert.match(card, /canRunAgain\(event, todayDate\(\)\)/);
  assert.match(card, /router\.push\(againPath\(event\.id\)\)/);
  assert.match(readFileSync(join(here, "app/director/[id]/manage.tsx"), "utf8"), /<RunAgainCard event=\{t\} \/>/);
  assert.match(readFileSync(join(here, "app/director/team/[id]/settings.tsx"), "utf8"), /<RunAgainCard event=\{e\} \/>/);
});
