// "Run this again" on the web (docs/decisions/0045-run-this-again.md): lib/run-again.ts's calls,
// and the real review screen (components/run-again.tsx) drawn by a small hook harness and used
// like a director would: read it, try a past date, make it, copy the new link. Every call the
// screen makes is recorded, to show the old event's key and its people never leave this browser
// and nothing is sent before the director taps "Make the new event".

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { addPlayer, createTournament, reportWinner, start, type Tournament } from "@runout/domain/engine";
import { createTeamEvent } from "@runout/domain/teams";
import { secureRandom } from "@runout/domain/random";
import { HALL_CARD_HINT, runAgain, type AgainEvent } from "@runout/domain/director/run-again";
import { directorLink, eventPath, SIGN_IN_FOR_HALL, todayHere, webReads, webRunAgain, type PushAnswer, type WebCopy, type WebDeps } from "../lib/run-again.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(here, "..", "..");
const OLD_KEY = "old-director-key-0123456789abcdef";
const TOKEN = "signed-in-token-abc";
const TODAY = todayHere();

const dayAfter = (iso: string, days: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** A finished lives event dated last week, with two players and their sign-up ids. */
function finished(): Tournament {
  let t = createTournament({ name: "Friday 9-Ball", date: dayAfter(TODAY, -7), entryFee: 25, houseFee: 4, firstPct: 60, tables: 3 }, secureRandom);
  t = addPlayer(t, { name: "Ann Lee", lives: 1, paid: true, registrationId: "reg-ann-4165550101" }, secureRandom);
  t = addPlayer(t, { name: "Bob Ray", lives: 1, paid: true, registrationId: "reg-bob-4165550102" }, secureRandom);
  t = start(t, secureRandom);
  return reportWinner(t, t.matches[0].id, t.matches[0].a, secureRandom);
}

type Call = { name: string; args: unknown[] };

/** The browser's calls, recorded. `local` is this browser's storage. */
function browser(over: Partial<WebDeps> = {}, opts: { token?: string | null; push?: PushAnswer } = {}) {
  const calls: Call[] = [];
  const local = new Map<string, WebCopy>();
  let keys = 0;
  const rec =
    <A extends unknown[], R>(name: string, f: (...a: A) => R) =>
    (...args: A): R => {
      calls.push({ name, args });
      return f(...args);
    };
  const d: WebDeps = {
    fetchSignupInfo: rec("fetchSignupInfo", async () => ({ ok: true as const, value: { open: false, cap: 24 } })),
    fetchTeamSignupInfo: rec("fetchTeamSignupInfo", async () => ({ ok: true as const, value: { open: true } })),
    saveSignup: rec("saveSignup", async () => ({ ok: true as const, value: null })),
    saveTeamSignup: rec("saveTeamSignup", async () => ({ ok: true as const, value: null })),
    eventPrice: rec("eventPrice", async () => ({ ok: true as const, data: { venueId: "venue-1", venueName: "Shy Lounge" } })),
    askHall: rec("askHall", async () => ({ ok: true as const, data: { status: "linked" as const } })),
    token: rec("token", async () => (opts.token === undefined ? TOKEN : opts.token)),
    loadLocal: (id) => structuredClone(local.get(id) ?? null),
    saveLocal: rec("saveLocal", (copy: WebCopy) => (local.set(copy.t.id, structuredClone(copy)), true)),
    madeHere: rec("madeHere", () => undefined),
    linkSoon: rec("linkSoon", () => undefined),
    pushCloud: rec("pushCloud", async () => opts.push ?? { status: "saved" as const, rev: 1 }),
    publish: (e) => ({ public: true, id: e.id, name: e.name }),
    rng: secureRandom,
    newKey: () => `new-key-${++keys}-0123456789abcdef`,
    newSaveId: () => `save-${keys}-0123456789`,
    ...over,
  };
  return { d, calls, local };
}

const WRITES = new Set(["saveSignup", "saveTeamSignup", "askHall", "saveLocal", "pushCloud", "madeHere", "linkSoon"]);

// ---------------------------------------------------------------------------
// lib/run-again.ts
// ---------------------------------------------------------------------------

test("reads: the old event's public sign-up summary and hall, by id alone", async () => {
  const b = browser();
  const old = finished();
  const reads = webReads(b.d);
  assert.deepEqual(await reads.signups(old.id), { open: false, cap: 24 });
  assert.deepEqual(await reads.hall(old.id, 2500), { venueId: "venue-1", venueName: "Shy Lounge" });
  assert.deepEqual(b.calls.map((c) => [c.name, ...c.args]), [["fetchSignupInfo", old.id], ["eventPrice", old.id, 2500]]);
  const none = browser({ eventPrice: async () => ({ ok: true, data: { venueId: null, venueName: null } }), fetchSignupInfo: async () => ({ ok: true, value: null }) });
  assert.equal(await webReads(none.d).hall("x", 0), null);
  assert.equal(await webReads(none.d).signups("x"), null);
  const down = browser({ eventPrice: async () => ({ ok: false, message: "offline" }), fetchSignupInfo: async () => ({ ok: false, error: "offline" }) });
  assert.equal(await webReads(down.d).hall("x", 0), "error");
  assert.equal(await webReads(down.d).signups("x"), "error");
});

test("making it: kept unsent with a save id, sent once at revision 0 with that id, then saved, linked and set up with the NEW key", async () => {
  const b = browser();
  const old = finished();
  b.local.set(old.id, { t: old, key: OLD_KEY, undo: [], rev: 4, unsent: false });
  const r = await runAgain(webRunAgain(b.d), old, { name: "Friday 9-Ball", date: TODAY, openSignups: true }, { signups: { cap: 24 }, hall: { venueId: "venue-1", venueName: "Shy Lounge" } }, TODAY);
  assert.ok(r.ok && r.published);
  const first = b.calls.find((c) => c.name === "saveLocal")!.args[0] as WebCopy;
  assert.deepEqual([first.rev, first.unsent, first.key, first.undo], [0, true, r.key, []]);
  assert.ok(first.saveId);
  const push = b.calls.filter((c) => c.name === "pushCloud");
  assert.equal(push.length, 1);
  assert.deepEqual([push[0].args[1], push[0].args[3], push[0].args[4]], [r.key, 0, first.saveId]);
  assert.deepEqual(b.local.get(r.id), { t: first.t, key: r.key, undo: [], rev: 1, unsent: false }, "saved: the director screen has nothing to send twice");
  assert.deepEqual(b.calls.find((c) => c.name === "madeHere")!.args, [r.id]);
  assert.deepEqual(b.calls.find((c) => c.name === "linkSoon")!.args, [r.id, r.key], "linked to the signed-in account like a new event (decision 0041)");
  assert.deepEqual(b.calls.find((c) => c.name === "saveSignup")!.args, [r.id, r.key, true, 24]);
  // The hall is asked (decision 0050), never handed a director link.
  assert.deepEqual(b.calls.find((c) => c.name === "askHall")!.args, [TOKEN, r.id, "venue-1", r.key]);
  assert.deepEqual(r.lines.at(-1), { ok: true, text: "It's at Shy Lounge, like last time." });
  assert.deepEqual(b.local.get(old.id), { t: old, key: OLD_KEY, undo: [], rev: 4, unsent: false }, "the old event is untouched");
});

test("making it while signed out: the hall step asks for a sign-in and sends nothing", async () => {
  const b = browser({}, { token: null });
  const old = finished();
  const r = await runAgain(webRunAgain(b.d), old, { name: "F", date: TODAY, openSignups: false }, { signups: null, hall: { venueId: "venue-1", venueName: "Shy Lounge" } }, TODAY);
  assert.ok(r.ok);
  assert.equal(b.calls.filter((c) => c.name === "askHall").length, 0);
  assert.deepEqual(r.lines, [{ ok: false, text: `It isn't at Shy Lounge yet. ${SIGN_IN_FOR_HALL} ${HALL_CARD_HINT}` }]);
  assert.doesNotMatch(JSON.stringify(r.lines), /director link/);
});

test("a director who doesn't run the hall leaves a request for it, and is told the hall answers in the app", async () => {
  const b = browser({ askHall: async () => ({ ok: true as const, data: { status: "waiting" as const } }) });
  const r = await runAgain(webRunAgain(b.d), finished(), { name: "F", date: TODAY, openSignups: false }, { signups: null, hall: { venueId: "venue-1", venueName: "Shy Lounge" } }, TODAY);
  assert.ok(r.ok);
  assert.deepEqual(r.lines, [{ ok: true, text: "Asked Shy Lounge to take it, like last time. Its owner or a manager says yes or no in the app; the Hall card on the Sign-ups tab shows the answer." }]);
  const refused = browser({ askHall: async () => ({ ok: false as const, message: "That hall has too many requests waiting." }) });
  const r2 = await runAgain(webRunAgain(refused.d), finished(), { name: "F", date: TODAY, openSignups: false }, { signups: null, hall: { venueId: "venue-1", venueName: "Shy Lounge" } }, TODAY);
  assert.deepEqual(r2.ok && r2.lines, [{ ok: false, text: `It isn't at Shy Lounge yet. That hall has too many requests waiting. ${HALL_CARD_HINT}` }]);
});

test("making it offline: kept unsent for the director screen to send, with the same save id; nothing else sent", async () => {
  const b = browser({}, { push: { status: "error" } });
  const old = finished();
  const r = await runAgain(webRunAgain(b.d), old, { name: "F", date: TODAY, openSignups: true }, { signups: { cap: 8 }, hall: null }, TODAY);
  assert.ok(r.ok && !r.published);
  const kept = b.local.get(r.id)!;
  assert.deepEqual([kept.rev, kept.unsent], [0, true]);
  assert.equal(kept.saveId, (b.calls.find((c) => c.name === "saveLocal")!.args[0] as WebCopy).saveId, "a lost reply is answered again, never saved twice");
  assert.deepEqual(b.calls.filter((c) => ["saveSignup", "askHall", "linkSoon"].includes(c.name)), []);
  const refused = browser({}, { push: { status: "stale" } });
  const r2 = await runAgain(webRunAgain(refused.d), old, { name: "F", date: TODAY, openSignups: true }, { signups: null, hall: null }, TODAY);
  assert.ok(r2.ok && !r2.published);
});

test("a team event opens team sign-ups and keeps its kind", async () => {
  const b = browser();
  const old = createTeamEvent({ name: "Scotch Doubles", date: dayAfter(TODAY, -3), venue: "Shy Lounge", teamFee: 60 }, secureRandom);
  const r = await runAgain(webRunAgain(b.d), old, { name: "Scotch Doubles", date: TODAY, openSignups: true }, { signups: { cap: null }, hall: null }, TODAY);
  assert.ok(r.ok);
  assert.equal(r.kind, "team");
  assert.deepEqual(b.calls.find((c) => c.name === "saveTeamSignup")!.args, [r.id, r.key, true]);
  assert.equal(eventPath("team", r.id), `/team/${r.id}`);
  assert.equal(directorLink("https://x.test", "team", r.id, r.key), `https://x.test/team/${r.id}#k=${r.key}`);
  assert.equal(directorLink("https://x.test", "lives", "abc123", "k"), "https://x.test/t/abc123#k=k");
});

// ---------------------------------------------------------------------------
// The real screen, drawn and pressed
// ---------------------------------------------------------------------------

type Node = { type: unknown; props: Record<string, unknown> & { children?: unknown }; key?: unknown };
const moduleUrl = (code: string) => `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
const file = (p: string) => pathToFileURL(join(repo, p)).href;

// Hooks keyed by the component's place in the tree, so a screen that swaps the review for the
// done card starts the card fresh, as React would. Effects run once, after the draw.
const HOOKS = moduleUrl(`
  const slot = (init) => { const g = globalThis.__hooks; const k = g.path + "#" + g.i++; if (!g.slots.has(k)) g.slots.set(k, init()); return g.slots.get(k); };
  export const useState = (init) => {
    const box = slot(() => ({ v: typeof init === "function" ? init() : init }));
    return [box.v, (v) => { box.v = typeof v === "function" ? v(box.v) : v; globalThis.__hooks.dirty = true; }];
  };
  export const useMemo = (fn, deps) => {
    const box = slot(() => ({ deps: null, v: undefined }));
    if (!box.deps || box.deps.length !== deps.length || box.deps.some((d, i) => !Object.is(d, deps[i]))) { box.v = fn(); box.deps = deps; }
    return box.v;
  };
  export const useRef = (init) => slot(() => ({ current: init ?? null }));
  export const useEffect = (fn) => { const box = slot(() => ({ ran: false })); if (!box.ran) { box.ran = true; globalThis.__hooks.effects.push(fn); } };
`);
const JSX = moduleUrl(`const el = (type, props, key) => ({ type, props: props ?? {}, key }); export const jsx = el, jsxs = el, Fragment = "Fragment";`);
const LINK = moduleUrl(`export default function Link(props) { return { type: "a", props, key: undefined }; }`);
const NAV = moduleUrl(`export const useParams = () => ({ id: globalThis.__screenId });`);
const HYDRATED = moduleUrl(`export const useHydrated = () => true;`);
const SITE = moduleUrl(`export const SiteHeader = () => null;`);
const UI = moduleUrl(`export const formatDate = (iso) => "day " + iso;`);
const DEPS = moduleUrl(`export const browserRunAgainDeps = () => globalThis.__deps;`);

async function screen() {
  const out = ts.transpileModule(readFileSync(join(here, "components/run-again.tsx"), "utf8"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const code = out
    .replace(/^import "@\/app\/run-again.css";$/m, "")
    .replace(/from "react\/jsx-runtime"/g, `from "${JSX}"`)
    .replace(/from "react"/g, `from "${HOOKS}"`)
    .replace(/from "next\/link"/g, `from "${LINK}"`)
    .replace(/from "next\/navigation"/g, `from "${NAV}"`)
    .replace(/from "@runout\/domain\/director\/run-again"/g, `from "${file("packages/domain/src/director/run-again.ts")}"`)
    .replace(/from "@runout\/domain\/engine"/g, `from "${file("packages/domain/src/engine.ts")}"`)
    .replace(/from "@\/components\/site-nav"/g, `from "${SITE}"`)
    .replace(/from "@\/components\/ui"/g, `from "${UI}"`)
    .replace(/from "@\/lib\/hydrated"/g, `from "${HYDRATED}"`)
    .replace(/from "@\/lib\/run-again-browser"/g, `from "${DEPS}"`)
    .replace(/from "@\/lib\/run-again"/g, `from "${file("apps/events/lib/run-again.ts")}"`);
  assert.ok(!/from "@\//.test(code), "every app import has a stand-in");
  return (await import(moduleUrl(code))).default as () => unknown;
}

type Hooks = { slots: Map<string, unknown>; effects: (() => unknown)[]; path: string; i: number; dirty: boolean };
const hooks = (): Hooks => ((globalThis as { __hooks?: Hooks }).__hooks = { slots: new Map(), effects: [], path: "", i: 0, dirty: false });

function expand(node: unknown, path: string): unknown {
  if (Array.isArray(node)) return node.map((c, i) => expand(c, `${path}/${(c as Node)?.key ?? i}`));
  if (!node || typeof node !== "object" || !("type" in node)) return node;
  const n = node as Node;
  if (typeof n.type === "function") {
    const g = (globalThis as unknown as { __hooks: Hooks }).__hooks;
    const at = `${path}>${(n.type as { name: string }).name}`;
    const saved = [g.path, g.i];
    [g.path, g.i] = [at, 0];
    const drawn = (n.type as (p: unknown) => unknown)(n.props);
    [g.path, g.i] = saved as [string, number];
    return expand(drawn, at);
  }
  return { ...n, props: { ...n.props, children: expand(n.props.children, `${path}.${String(n.type)}`) } };
}

/** Draws, runs effects, and draws again until nothing changes. */
async function draw(Screen: () => unknown): Promise<unknown> {
  const g = (globalThis as unknown as { __hooks: Hooks }).__hooks;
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
const byId = (tree: unknown, id: string) => {
  const found = all(tree, (n) => n.props.id === id);
  assert.equal(found.length, 1, `one #${id}`);
  return found[0];
};
const one = (tree: unknown, type: string, label: string) => {
  const found = all(tree, (n) => n.type === type && text(n).includes(label));
  assert.equal(found.length, 1, `one ${type} with "${label}"`);
  return found[0];
};
const submit = async (tree: unknown) => {
  const [form] = all(tree, (n) => n.type === "form");
  let prevented = false;
  await (form.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault: () => void (prevented = true) });
  assert.ok(prevented);
};

test("the screen: review, a refused date, make it, copy the new link; the old key and people never leave", async () => {
  const Screen = await screen();
  const old = finished();
  const b = browser();
  b.local.set(old.id, { t: old, key: OLD_KEY, undo: [], rev: 4, unsent: false });
  Object.assign(globalThis, { __deps: b.d, __screenId: old.id });
  hooks();
  const focused: string[] = [];
  (globalThis as { document?: unknown }).document = { getElementById: (id: string) => ({ focus: () => focused.push(id) }) };

  let tree = await draw(Screen);
  // The review: what's copied, the starting name and date, sign-ups and hall like last time.
  const page = text(tree);
  for (const s of ["Next Friday 9-Ball", "Lives tournament", "$25", "$4 a player", "60% of the prize pool", "Open sign-ups as soon as it's made", "24 spots, like last time", "Shy Lounge", "None of them are copied"]) {
    assert.ok(page.includes(s), `shows ${s}`);
  }
  for (const s of ["Ann Lee", "Bob Ray", "4165550101"]) assert.ok(!page.includes(s), `never shows ${s}`);
  assert.equal(byId(tree, "again-name").props.value, "Friday 9-Ball");
  assert.equal(byId(tree, "again-date").props.value, TODAY, "a week after last week: today");
  assert.equal(all(tree, (n) => n.type === "input" && n.props.type === "checkbox")[0].props.checked, true);
  assert.deepEqual(b.calls.filter((c) => WRITES.has(c.name)), [], "nothing is made or sent before the tap");

  // A past date is refused on the field, and nothing is made.
  (byId(tree, "again-date").props.onChange as (e: unknown) => void)({ target: { value: dayAfter(TODAY, -1) } });
  tree = await draw(Screen);
  await submit(tree);
  tree = await draw(Screen);
  assert.match(text(byId(tree, "again-date-error")), /passed/);
  assert.deepEqual(focused, ["again-date"]);
  assert.deepEqual(b.calls.filter((c) => WRITES.has(c.name)), []);

  // Next Friday, sign-ups left open: made.
  (byId(tree, "again-date").props.onChange as (e: unknown) => void)({ target: { value: dayAfter(TODAY, 7) } });
  tree = await draw(Screen);
  await submit(tree);
  tree = await draw(Screen);
  const done = text(tree);
  assert.ok(done.includes("Friday 9-Ball is ready"), done);
  assert.ok(done.includes("Sign-ups are open, with 24 spots."));
  assert.ok(done.includes("It's at Shy Lounge, like last time."));
  const made = [...b.local.values()].find((c) => c.t.id !== old.id)!;
  assert.equal(made.t.date, dayAfter(TODAY, 7));
  assert.equal(one(tree, "a", "Open it and add players").props.href, `/t/${made.t.id}`);

  // The co-directors' link is the new one.
  let copied = "";
  Object.defineProperty(globalThis, "navigator", { value: { clipboard: { writeText: async (s: string) => void (copied = s) } }, configurable: true });
  (globalThis as { window?: unknown }).window = { location: { origin: "https://runout.test" } };
  await (one(tree, "button", "Copy the new director link").props.onClick as () => Promise<void>)();
  assert.equal(copied, `https://runout.test/t/${made.t.id}#k=${made.key}`);
  tree = await draw(Screen);
  assert.ok(text(tree).includes("Copied. Send it to your co-directors."));

  // Privacy: every call, read or write, named the old event by id at most, never with its key,
  // and nothing anyone typed on the old event left in any call.
  const sent = JSON.stringify(b.calls.map((c) => [c.name, c.args]), (k, v) => (k === "seed" ? undefined : v));
  assert.ok(!sent.includes(OLD_KEY), "the old key is never sent");
  for (const s of ["Ann Lee", "Bob Ray", "4165550101", "reg-ann", old.seed]) assert.ok(!sent.includes(s), `${s} never leaves`);
  const aboutOld = b.calls.filter((c) => JSON.stringify(c.args).includes(old.id)).map((c) => c.name);
  assert.deepEqual(aboutOld, ["fetchSignupInfo", "eventPrice"], "the old event is only read, publicly");
  assert.equal(b.calls.filter((c) => c.name === "pushCloud").length, 1);
});

test("the screen: an event not on this device, or not finished or past, makes nothing", async () => {
  const Screen = await screen();
  const b = browser();
  Object.assign(globalThis, { __deps: b.d, __screenId: "nosuch1" });
  hooks();
  let tree = await draw(Screen);
  assert.ok(text(tree).includes("isn't on this device"));
  const soon = createTournament({ name: "Next week", date: dayAfter(TODAY, 3) }, secureRandom);
  b.local.set(soon.id, { t: soon as AgainEvent, key: OLD_KEY, undo: [], rev: 1, unsent: false });
  Object.assign(globalThis, { __screenId: soon.id });
  hooks();
  tree = await draw(Screen);
  assert.ok(text(tree).includes("Only a finished or past event can be run again."));
  assert.equal(all(tree, (n) => n.type === "form").length, 0);
  assert.deepEqual(b.calls, [], "not even a read");
});

test("the card shows on a finished or past event's screen and opens the review", () => {
  const card = readFileSync(join(here, "components/run-again-card.tsx"), "utf8");
  assert.match(card, /canRunAgain\(event, todayHere\(\)\)/);
  assert.match(card, /href=\{againPath\(event\.id\)\}/);
  assert.match(readFileSync(join(here, "components/director.tsx"), "utf8"), /<RunAgainCard event=\{t\} \/>/);
  assert.match(readFileSync(join(here, "components/team-director.tsx"), "utf8"), /tab === "settings" && <RunAgainCard event=\{e\} \/>/);
  assert.match(readFileSync(join(here, "app/again/[id]/page.tsx"), "utf8"), /<RunAgain \/>/);
});
