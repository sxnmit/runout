// The phone director's "Rate these matches" (components/director/finish/rate-card.tsx and
// lib/director/rate-calls.ts): the card is drawn with stand-in React Native and its buttons are
// pressed, driving the real shared steps (@runout/api/rate-event); the calls go to the rankings
// desk's own route with the account's sign-in, the director key only in the body. The send runs
// end to end in packages/api/tests/rate-event.test.ts. Builder-written.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { addPlayer, createTournament, reportWinner, start, type Tournament } from "@runout/domain/engine";
import { EVENT_REFUSALS, type GameType } from "@runout/domain/rating";
import { WORDS, createRateMatches, rateCount, rateMarkName, rateView, type RateCalls, type RateKv, type RateState } from "@runout/api/rate-event";
import { createApi } from "../lib/api.ts";
import { rateCalls, rateKv } from "../lib/director/rate-calls.ts";
import { createDirectorStore } from "../lib/director/store.ts";
import { directorKey, memCopyStore, memKeyStore } from "./dms1-fakes.ts";
import { event, started } from "./dms5-fixtures.ts";
import { signInKey } from "../lib/sign-in-key.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(here, p), "utf8");
const CARD = "components/director/finish/rate-card.tsx";

// ---- a small render harness: stand-in React Native, so the card's JSX is plain objects ----

type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
const dataUrl = (src: string) => `data:text/javascript,${encodeURIComponent(src)}`;
const named = (...names: string[]) => names.map((n) => `export const ${n} = (props) => ({ type: "${n}", props });`).join("\n");
// React's hooks, small enough to read: state, refs and memos keep their slot between renders, and
// an effect runs after a render only when its deps changed (the last run's cleanup first), so a
// test can see what restarts the card. setState only stores; the test renders again.
type Slot = { v?: unknown; current?: unknown; deps?: unknown[]; cleanup?: () => void };
function hooks() {
  const slots: (Slot | undefined)[] = [];
  let i = 0;
  let effects: (() => void)[] = [];
  const changed = (a: unknown[] | undefined, b: unknown[] | undefined) => !a || !b || a.length !== b.length || a.some((x, k) => !Object.is(x, b[k]));
  const h = {
    useState(init: unknown) {
      const k = i++;
      const slot = (slots[k] ??= { v: typeof init === "function" ? (init as () => unknown)() : init });
      return [slot.v, (v: unknown) => (slot.v = typeof v === "function" ? (v as (x: unknown) => unknown)(slot.v) : v)];
    },
    useRef(v: unknown) {
      const k = i++;
      return (slots[k] ??= { current: v });
    },
    useMemo(f: () => unknown, deps: unknown[]) {
      const k = i++;
      if (!slots[k] || changed(slots[k]!.deps, deps)) slots[k] = { v: f(), deps };
      return slots[k]!.v;
    },
    useCallback(f: unknown, deps: unknown[]) {
      return h.useMemo(() => f, deps);
    },
    useEffect(f: () => unknown, deps?: unknown[]) {
      const k = i++;
      const was = slots[k];
      if (was && !changed(was.deps, deps)) return;
      effects.push(() => {
        was?.cleanup?.();
        const c = f();
        slots[k] = { deps, cleanup: typeof c === "function" ? (c as () => void) : undefined };
      });
    },
    render<T>(fn: () => T): T {
      i = 0;
      effects = [];
      const out = fn();
      for (const e of effects) e();
      return out;
    },
  };
  return h;
}
type Hooks = ReturnType<typeof hooks>;
const g = globalThis as unknown as { __hooks: Hooks; __session: unknown; __rate: { calls: RateCalls; kv: RateKv }; __nav: unknown[][]; __event: unknown };
const viaHooks = ["useCallback", "useEffect", "useMemo", "useRef", "useState"].map((n) => `export const ${n} = (...a) => globalThis.__hooks.${n}(...a);`).join("\n");
const tick = () => new Promise((r) => setTimeout(r, 5));

const STUBS: Record<string, string> = {
  "react/jsx-runtime": dataUrl("const el = (type, props) => ({ type, props }); export const jsx = el, jsxs = el; export const Fragment = 'fragment';"),
  react: dataUrl(viaHooks),
  "react-native": dataUrl(named("Pressable", "View")),
  "expo-router": dataUrl(
    "const go = (how) => (...a) => globalThis.__nav.push([how, ...a]); export const router = { push: go('push'), replace: go('replace'), back: go('back'), navigate: go('navigate') }; export const useLocalSearchParams = () => ({ id: 'evt' });",
  ),
  "@/components/ui/button": dataUrl(named("Button")),
  "@/components/ui/card": dataUrl(named("Card", "CardHeader", "CardTitle", "CardContent")),
  "@/components/ui/text": dataUrl(named("Text")),
  "@/components/ui/input": dataUrl(named("Input")),
  "@/components/screen": dataUrl(named("Screen")),
  "@/components/director/event-context": dataUrl("export const useOpenDirectorEvent = () => globalThis.__event;"),
  "@/components/director/finish/rate-card": dataUrl("export const RateMatches = (props) => ({ type: 'RateMatches', props });"),
  "@/lib/api": dataUrl("export const api = null;"),
  "@/lib/director/device": dataUrl("export const copyStore = () => null;"),
  "@/lib/director/rate-calls": dataUrl("export const rateCalls = () => globalThis.__rate.calls, rateKv = () => globalThis.__rate.kv;"),
  "@/lib/use-session": dataUrl(`import { signInKey } from "${pathToFileURL(join(here, "lib", "sign-in-key.ts")).href}"; export const useSignInKey = () => signInKey(globalThis.__session);`),
  "@/lib/utils": dataUrl("export const cn = (...c) => c.filter(Boolean).join(' ');"),
};
const REAL: Record<string, string> = {
  "@/components/director/finish/finish-view": pathToFileURL(join(here, "components", "director", "finish", "finish-view.ts")).href,
  "@runout/domain/lifecycle": import.meta.resolve("@runout/domain/lifecycle"),
};

async function loadFile<T>(file: string, own: Record<string, string> = {}): Promise<T> {
  const out = ts.transpileModule(read(file), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const real = (spec: string) => pathToFileURL(join(here, "..", "..", "packages", "api", "src", `${spec.replace("@runout/api/", "")}.ts`)).href;
  const code = out.replace(/from "([^"]+)"/g, (_m, spec: string) => {
    if (own[spec]) return `from "${own[spec]}"`;
    if (STUBS[spec]) return `from "${STUBS[spec]}"`;
    if (REAL[spec]) return `from "${REAL[spec]}"`;
    if (spec.startsWith("@runout/api/")) return `from "${real(spec)}"`;
    throw new Error(`no stand-in for ${spec}`);
  });
  return (await import(dataUrl(code))) as T;
}
const loadCard = () => loadFile<typeof import("../components/director/finish/rate-card.tsx")>(CARD);

const KIT = new Set(["Button", "Card", "CardHeader", "CardTitle", "CardContent", "Text", "Pressable", "View"]);
function draw(node: unknown): El[] {
  if (node === null || node === undefined || typeof node === "boolean" || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(draw);
  const el = node as El;
  if (typeof el.type === "function") {
    const out = (el.type as (p: unknown) => El)(el.props);
    // A kit stand-in answers itself; one of the file's own parts is drawn in place.
    return out && typeof out === "object" && KIT.has(out.type as string) ? [out, ...draw(out.props.children)] : draw(out);
  }
  return [el, ...draw(el.props.children)];
}
const text = (node: unknown): string => {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join("");
  if (node && typeof node === "object") return text((node as El).props.children);
  return "";
};
const buttons = (tree: El[]) => tree.filter((e) => e.type === "Button");
const button = (tree: El[], label: string) => {
  const found = buttons(tree).filter((b) => text(b) === label);
  assert.equal(found.length, 1, `one "${label}" button, saw: ${buttons(tree).map(text).join(" | ")}`);
  return found[0];
};
const press = (b: El) => (b.props.onPress as () => void)();

// ---- events and fakes ----

let n = 9;
const rng = () => ((n = (n * 1664525 + 1013904223) % 4294967296) / 4294967296);
function played(finish = true): Tournament {
  let t = createTournament({ name: "Thursday 9-Ball Lives", entryFee: 20, houseFee: 0 }, rng);
  for (const name of ["Ann", "Bob", "Cal", "Dee"]) t = addPlayer(t, { name, rating: null, paid: true }, rng);
  t = start(t, rng);
  for (let guard = 0; finish && t.status !== "done" && guard < 200; guard++) {
    const open = t.matches.find((m) => m.winner === null);
    if (!open) break;
    t = reportWinner(t, open.id, open.a, rng);
  }
  return t;
}
const SHY = { venueId: "20000000-0000-4000-8000-000000000001", name: "Shy Lounge" };
const OTHER = { venueId: "20000000-0000-4000-8000-000000000002", name: "Other Hall" };

function setup(t: Tournament, opts: { stored?: string; venues?: (typeof SHY)[] } = {}) {
  const sent: { eventId: string; body: { directorKey: string; venueId: string; gameType: GameType } }[] = [];
  let release = () => {};
  const kept = new Map<string, string>(opts.stored ? [[rateMarkName(t.id), opts.stored]] : []);
  const calls: RateCalls = {
    venues: async () => ({ ok: true, data: { venues: opts.venues ?? [SHY] } }),
    send: async (eventId, body) => {
      sent.push({ eventId, body });
      await new Promise<void>((r) => (release = r));
      return { ok: true, data: { recorded: 3, skipped: 0 } };
    },
  };
  const kv: RateKv = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) };
  let state: RateState | null = null;
  const steps = createRateMatches({ calls, kv, eventId: t.id, directorKey: "k".repeat(24), event: () => t }, (s) => (state = s));
  return { steps, sent, release: () => release(), state: () => state ?? steps.state() };
}

test("phone: the button opens a confirm that says ratings will change; two taps on Yes send once; the result shows", async () => {
  const { RateCard } = await loadCard();
  const t = played();
  const s = setup(t);
  await s.steps.start();
  const tree = () => draw(RateCard({ view: rateView(t, s.state()), act: s.steps, gameType: s.state().gameType, venueId: s.state().venueId }));
  const count = rateCount(t);
  assert.ok(count.ok);
  assert.ok(tree().some((e) => text(e) === `${count.count} matches can count toward player ratings. ${WORDS.nothingAuto}`));
  assert.equal(button(tree(), WORDS.button).props.disabled, true, "off until a game is picked");
  const game = tree().find((e) => e.type === "Pressable" && text(e) === "10-ball");
  assert.ok(game);
  (game.props.onPress as () => void)();
  press(button(tree(), WORDS.button));
  assert.equal(s.sent.length, 0, "the first tap sends nothing");
  const dialog = tree().find((e) => e.props.role === "alertdialog");
  assert.ok(dialog);
  assert.match(text(dialog), /^Rate \d+ matches as 10-ball at Shy Lounge\? Ratings will change for everyone who played in them\./);
  const yes = button(tree(), WORDS.yes);
  press(yes);
  press(yes);
  assert.equal(button(tree(), WORDS.sending).props.disabled, true);
  s.release();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(
    s.sent.map((x) => x.body.gameType),
    ["10-ball"],
  );
  assert.ok(tree().some((e) => e.props.role === "status" && text(e) === "Rated: 3 matches sent to the rankings."));
});

test("phone: Not now sends nothing; two halls ask which one", async () => {
  const { RateCard } = await loadCard();
  const t = played();
  const s = setup(t, { venues: [SHY, OTHER] });
  await s.steps.start();
  s.steps.pickGame("9-ball");
  const tree = () => draw(RateCard({ view: rateView(t, s.state()), act: s.steps, gameType: s.state().gameType, venueId: s.state().venueId }));
  assert.ok(tree().some((e) => text(e) === WORDS.pickVenue));
  const hall = tree().find((e) => e.type === "Pressable" && text(e) === "Other Hall");
  assert.ok(hall);
  (hall.props.onPress as () => void)();
  press(button(tree(), WORDS.button));
  press(button(tree(), WORDS.no));
  assert.equal(tree().some((e) => e.props.role === "alertdialog"), false);
  assert.equal(s.sent.length, 0);
});

test("phone: already rated, signed out, and an event that can't count each show their line", async () => {
  const { RateCard } = await loadCard();
  const t = played();
  const rated = setup(t, { stored: JSON.stringify({ at: 1, recorded: 7, skipped: 0, venueId: SHY.venueId, venueName: "Shy Lounge", gameType: "9-ball" }) });
  await rated.steps.start();
  let tree = draw(RateCard({ view: rateView(t, rated.state()), act: rated.steps, gameType: rated.state().gameType, venueId: rated.state().venueId }));
  assert.ok(tree.some((e) => e.props.role === "status" && text(e).startsWith("Already rated: 7 matches as 9-ball at Shy Lounge.")));
  assert.equal(button(tree, WORDS.again).props.disabled, false);

  const out = createRateMatches(
    { calls: { venues: async () => ({ ok: false, code: "not-signed-in", message: "", status: 0 }), send: async () => assert.fail("no send") }, kv: { getItem: () => null, setItem: () => {} }, eventId: t.id, directorKey: "k".repeat(24), event: () => t },
    () => {},
  );
  await out.start();
  tree = draw(RateCard({ view: rateView(t, out.state()), act: out, gameType: null, venueId: null }));
  assert.ok(tree.some((e) => text(e) === WORDS.signedOut));
  assert.ok(buttons(tree).some((b) => text(b) === "Sign in"));
  assert.equal(button(tree, WORDS.button).props.disabled, true);

  const running = played(false);
  tree = draw(RateCard({ view: rateView(running, rated.state()), act: rated.steps, gameType: "9-ball", venueId: SHY.venueId }));
  assert.ok(tree.some((e) => text(e) === EVENT_REFUSALS.notFinished));
  assert.equal(button(tree, WORDS.again).props.disabled, true);
});

test("phone: the calls are the rankings desk's route with the sign-in; the director key goes in the body, never the address", async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    seen.push({ url: String(url), init });
    const data = String(url).endsWith("/venues") ? { venues: [{ ...SHY, role: "staff" }] } : { recorded: 4, skipped: 1 };
    return new Response(JSON.stringify({ data }), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof globalThis.fetch;
  const calls = rateCalls(createApi({ baseUrl: "https://runout-dev.vercel.app", fetch, getToken: async () => "account-token" }));
  const key = "s".repeat(24);
  assert.deepEqual(await calls.venues(), { ok: true, data: { venues: [{ ...SHY, role: "staff" }] }, status: 200 });
  const sent = await calls.send("abc123", { directorKey: key, venueId: SHY.venueId, gameType: "9-ball" });
  assert.deepEqual(sent, { ok: true, data: { recorded: 4, skipped: 1 }, status: 200 });
  assert.deepEqual(
    seen.map((s) => `${s.init.method} ${s.url}`),
    ["GET https://runout-dev.vercel.app/api/v1/venues", "POST https://runout-dev.vercel.app/api/v1/rankings/events/abc123/results"],
  );
  for (const s of seen) {
    assert.equal((s.init.headers as Record<string, string>).authorization, "Bearer account-token");
    assert.equal(s.url.includes(key), false);
  }
  assert.deepEqual(JSON.parse(String(seen[1].init.body)), { directorKey: key, venueId: SHY.venueId, gameType: "9-ball" });

  const signedOut = rateCalls(createApi({ baseUrl: "https://runout-dev.vercel.app", fetch, getToken: async () => null }));
  const r = await signedOut.send("abc123", { directorKey: key, venueId: SHY.venueId, gameType: "9-ball" });
  assert.equal(r.ok ? "" : r.code, "not-signed-in");
  assert.equal(seen.length, 2, "nothing goes out without a sign-in");
});

test("phone: the note of a send is kept in the copy store under the event's name", async () => {
  const kept = new Map<string, string>();
  const kv = rateKv({ getItem: async (k) => kept.get(k) ?? null, setItem: async (k, v) => void kept.set(k, v), removeItem: async (k) => void kept.delete(k) } as Parameters<typeof rateKv>[0]);
  await kv.setItem(rateMarkName("abc123"), "x");
  assert.equal(await kv.getItem(rateMarkName("abc123")), "x");
  assert.deepEqual([...kept.keys()], ["runout-rated-abc123"]);
});

test("phone: signing in from the card restarts it on the new sign-in and shows the rate step, without reopening the screen", async () => {
  const { RateMatches } = await loadCard();
  const t = played();
  let venueReads = 0;
  g.__session = { status: "loading" };
  g.__rate = {
    calls: {
      venues: async () => {
        venueReads++;
        const s = g.__session as { status: string };
        return s.status === "in" ? { ok: true, data: { venues: [SHY] } } : { ok: false, code: "not-signed-in", message: "", status: 0 };
      },
      send: async () => assert.fail("nothing is sent"),
    },
    kv: { getItem: () => null, setItem: () => {} },
  };
  g.__hooks = hooks();
  const tree = () => draw(g.__hooks.render(() => RateMatches({ t, directorKey: "k".repeat(24) })));

  // While the sign-in is still being read, the card waits.
  assert.ok(tree().some((e) => text(e) === WORDS.checking));
  await tick();
  assert.equal(venueReads, 0);

  g.__session = { status: "out" };
  tree();
  await tick();
  let now = tree();
  assert.ok(now.some((e) => text(e) === WORDS.signedOut));
  assert.ok(buttons(now).some((b) => text(b) === "Sign in"));
  assert.equal(venueReads, 1);

  // Sign in on the account screen; this screen stayed mounted under it.
  g.__session = { status: "in", email: "staff@example.com", userId: "user-staff" };
  tree();
  await tick();
  now = tree();
  assert.equal(venueReads, 2, "the halls are read again for the new sign-in");
  assert.equal(now.some((e) => text(e) === WORDS.signedOut), false, "no longer says sign in");
  assert.equal(buttons(now).some((b) => text(b) === "Sign in"), false);
  assert.ok(now.some((e) => e.props.role === "radiogroup" && e.props["aria-label"] === "Game"), "the rate step: pick the game");
  assert.ok(now.some((e) => text(e) === WORDS.pickGame));
  const game = now.find((e) => e.type === "Pressable" && text(e) === "9-ball");
  assert.ok(game);
  (game.props.onPress as () => void)();
  assert.equal(button(tree(), WORDS.button).props.disabled, false);

  // A token refresh (same person, even after changing their sign-in email) changes nothing: no
  // restart, the pick stays. The card goes by the user id, not the email.
  g.__session = { status: "in", email: "new-address@example.com", userId: "user-staff" };
  tree();
  await tick();
  assert.equal(venueReads, 2);
  assert.equal(button(tree(), WORDS.button).props.disabled, false);

  // Someone else signs in on this phone (here even with that same email): the card starts over for them.
  g.__session = { status: "in", email: "new-address@example.com", userId: "user-other" };
  tree();
  await tick();
  assert.equal(venueReads, 3);
  assert.equal(button(tree(), WORDS.button).props.disabled, true, "the new person picks the game again");

  // Signing out: while the restart reads this phone's note, the card says it is checking, not the
  // last person's step; then it goes back to the sign-in line.
  let free = () => {};
  g.__rate.kv = { getItem: () => new Promise<null>((r) => (free = () => r(null))), setItem: () => {} };
  g.__session = { status: "out" };
  tree();
  await tick();
  now = tree();
  assert.ok(now.some((e) => text(e) === WORDS.checking));
  assert.equal(now.some((e) => e.props.role === "radiogroup"), false);
  free();
  await tick();
  assert.ok(tree().some((e) => text(e) === WORDS.signedOut));
  assert.equal(venueReads, 4);
});

test("phone: the sign-in restart key is the user id, never the email", () => {
  const ann = signInKey({ status: "in", email: "ann@example.com", userId: "user-a" });
  assert.equal(ann, "in:user-a");
  assert.equal(signInKey({ status: "in", email: "ann.new@example.com", userId: "user-a" }), ann, "an email change is the same person");
  assert.notEqual(signInKey({ status: "in", email: "ann@example.com", userId: "user-b" }), ann, "another account with that email is not");
  assert.equal(signInKey({ status: "in", email: null, userId: "user-c" }) === signInKey({ status: "in", email: null, userId: "user-d" }), false, "two accounts with no email differ");
  for (const k of [ann, signInKey({ status: "in", email: "x@y.z" })]) assert.equal(k?.includes("@"), false, String(k));
  assert.deepEqual([signInKey({ status: "loading" }), signInKey({ status: "out" }), signInKey({ status: "off" })], [null, "out", "off"]);
});

test("phone: useSession hands on the user id with the email, so the key above has it", async () => {
  type World = { states: unknown[]; effect: (() => unknown) | null; listener: ((event: string, session: unknown) => void) | null };
  const w: World = { states: [], effect: null, listener: null };
  (globalThis as unknown as { __us: World }).__us = w;
  const stubs: Record<string, string> = {
    react: "export const useState = (init) => [init, (x) => globalThis.__us.states.push(x)]; export const useEffect = (fn) => { globalThis.__us.effect = fn; };",
    "./auth.ts": `const client = { auth: {
      getSession: async () => ({ data: { session: { user: { id: "user-a", email: "a@example.com" } } } }),
      onAuthStateChange: (cb) => { globalThis.__us.listener = cb; return { data: { subscription: { unsubscribe() {} } } }; },
    } }; export const authClient = () => client;`,
  };
  const out = ts.transpileModule(readFileSync(join(here, "lib", "use-session.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const code = out.replace(/from "([^"]+)"/g, (_m, spec: string) => {
    if (stubs[spec]) return `from "${dataUrl(stubs[spec])}"`;
    if (spec === "./sign-in-key.ts") return `from "${pathToFileURL(join(here, "lib", "sign-in-key.ts")).href}"`;
    throw new Error(`no stand-in for ${spec}`);
  });
  const { useSession } = (await import(dataUrl(code))) as typeof import("../lib/use-session.ts");
  assert.deepEqual(useSession(), { status: "loading" });
  w.effect?.();
  await tick();
  assert.deepEqual(w.states.at(-1), { status: "in", email: "a@example.com", userId: "user-a" });
  w.listener?.("SIGNED_IN", { user: { id: "user-b", email: "a@example.com" } });
  assert.deepEqual(w.states.at(-1), { status: "in", email: "a@example.com", userId: "user-b" });
  w.listener?.("SIGNED_OUT", null);
  assert.deepEqual(w.states.at(-1), { status: "out" });
});

test("phone: a good Finish stays on the finish screen, which then offers Rate these matches; nothing navigates away", async () => {
  type Screen = typeof import("../app/director/[id]/finish.tsx");
  const { default: FinishScreen } = await loadFile<Screen>("app/director/[id]/finish.tsx");
  const KIT_FINISH = new Set([...KIT, "Input", "Screen", "RateMatches"]);
  const drawAll = (node: unknown): El[] => {
    if (node === null || node === undefined || typeof node !== "object") return [];
    if (Array.isArray(node)) return node.flatMap(drawAll);
    const el = node as El;
    if (typeof el.type === "function") {
      const out = (el.type as (p: unknown) => El)(el.props);
      return out && typeof out === "object" && KIT_FINISH.has(out.type as string) ? [out, ...drawAll(out.props.children)] : drawAll(out);
    }
    return [el, ...drawAll(el.props.children)];
  };
  let t = started(event(4));
  const applied: unknown[] = [];
  g.__nav = [];
  const ev = {
    saved: { t, key: "k".repeat(24), undo: [], rev: 1, unsent: false },
    apply: async (step: unknown) => {
      applied.push(step);
      t = { ...t, status: "done" } as Tournament;
      ev.saved = { ...ev.saved, t };
      return { ok: true };
    },
  };
  g.__event = ev;
  g.__hooks = hooks();
  const tree = () => drawAll(g.__hooks.render(() => FinishScreen()));
  // Pick a different player in each place the screen asks for.
  const taken = new Set<string>();
  for (const group of tree().filter((e) => e.props.role === "radiogroup")) {
    const choice = drawAll(group.props.children).find((e) => e.type === "Pressable" && !taken.has(text(e)));
    assert.ok(choice);
    taken.add(text(choice));
    (choice.props.onPress as () => void)();
  }
  press(button(tree(), "Finish it"));
  await tick();
  assert.equal(applied.length, 1, "the finish went through the open event's apply");
  assert.deepEqual(g.__nav, [], "a good finish goes nowhere");
  const done = tree();
  const rate = done.find((e) => e.type === "RateMatches");
  assert.ok(rate, "the finished screen offers Rate these matches");
  assert.equal((rate.props as { directorKey: string }).directorKey, "k".repeat(24));
  assert.ok(buttons(done).some((b) => text(b) === "Back to Payouts"));
});

test("phone: removing the event from this phone also forgets its Already rated note", async () => {
  const copies = memCopyStore();
  const store = createDirectorStore({ copies, keys: memKeyStore() });
  const t = played();
  const other = played();
  await store.save({ t, key: directorKey(), undo: [], rev: 1, unsent: false });
  const mark = JSON.stringify({ at: 1, recorded: 3, skipped: 0, venueId: SHY.venueId, venueName: "Shy Lounge", gameType: "9-ball" });
  await rateKv(copies).setItem(rateMarkName(t.id), mark);
  await rateKv(copies).setItem(rateMarkName(other.id), mark);
  await store.remove(t.id);
  assert.equal(copies.map.has(rateMarkName(t.id)), false);
  assert.equal(copies.map.get(rateMarkName(other.id)), mark, "another event's note stays");
});

test("phone: Finish stays on the screen to offer rating, the finished screen and the Payouts tab offer it, and nothing rates by itself", () => {
  const finish = read("app/director/[id]/finish.tsx");
  assert.match(finish, /t\.status === "done" && event\.saved \? <RateMatches t=\{t\} directorKey=\{event\.saved\.key\} \/> : null/);
  assert.match(read("app/director/[id]/payouts.tsx"), /t\.status === "done" && !t\.cancelled \?[\s\S]*Rate these matches[\s\S]*\/finish`\)/);
  const card = read(CARD);
  assert.match(card, /rateCalls\(api\)/);
  assert.match(card, /if \(t\.status !== "done"\) return null;/);
  assert.equal((card.match(/\.confirm\(\)/g) ?? []).length, 1, "confirm is pressed from one button only");
  assert.equal(/made\.(ask|confirm)\(/.test(card), false, "the card never sends on its own");
});
