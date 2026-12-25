// The web director's "Rate these matches" card (components/rate-matches.tsx): the card is drawn
// with stand-in React and its buttons are pressed, driving the real shared steps
// (@runout/api/rate-event) with a fake send. The send itself is the rankings desk's
// sendResultsOnServer; packages/api/tests/rate-event.test.ts runs it end to end. Builder-written.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { addPlayer, createTournament, reportWinner, start, type Tournament } from "@runout/domain/engine";
import { EVENT_REFUSALS, type GameType } from "@runout/domain/rating";
import { WORDS, createRateMatches, rateCount, rateMarkName, rateView, type RateCalls, type RateKv, type RateState } from "@runout/api/rate-event";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const CARD = join(here, "components", "rate-matches.tsx");
const read = (p: string) => readFileSync(join(here, p), "utf8");

// ---- a small render harness: the card's JSX becomes plain objects we can search and press ----

type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
const dataUrl = (src: string) => `data:text/javascript,${encodeURIComponent(src)}`;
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
type WebFakes = { account: unknown; venues: (token: string) => Promise<unknown>; send?: (token: string) => Promise<unknown> };
const g = globalThis as unknown as { __hooks: Hooks; __web: WebFakes };
const viaHooks = ["useEffect", "useMemo", "useRef", "useState"].map((n) => `export const ${n} = (...a) => globalThis.__hooks.${n}(...a);`).join("\n");
const tick = () => new Promise((r) => setTimeout(r, 5));

const STUBS: Record<string, string> = {
  "react/jsx-runtime": dataUrl("const el = (type, props) => ({ type, props }); export const jsx = el, jsxs = el; export const Fragment = 'fragment';"),
  react: dataUrl(viaHooks),
  "next/link": dataUrl("export default function Link(props) { return { type: 'a', props }; }"),
  "@/lib/use-account": dataUrl("export const useAccount = () => ({ state: globalThis.__web.account });"),
  "@runout/api/venue-staff-client": dataUrl("export const venueStaffClient = (token) => ({ myVenues: () => globalThis.__web.venues(token) });"),
  "@runout/api/rankings-client": dataUrl(
    "export const sendResultsOnServer = async (eventId, body, { token }) => { if (!globalThis.__web.send) throw new Error('nothing is sent'); return globalThis.__web.send(token); };",
  ),
};

async function loadCard() {
  const out = ts.transpileModule(readFileSync(CARD, "utf8"), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const real = (spec: string) => pathToFileURL(join(here, "..", "..", "packages", "api", "src", `${spec.replace("@runout/api/", "")}.ts`)).href;
  const code = out.replace(/from "([^"]+)"/g, (_m, spec: string) => {
    if (STUBS[spec]) return `from "${STUBS[spec]}"`;
    if (spec.startsWith("@runout/api/")) return `from "${real(spec)}"`;
    throw new Error(`no stand-in for ${spec}`);
  });
  return (await import(dataUrl(code))) as typeof import("../components/rate-matches.tsx");
}

function draw(node: unknown): El[] {
  if (node === null || node === undefined || typeof node === "boolean" || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(draw);
  const el = node as El;
  if (typeof el.type === "function") return draw((el.type as (p: unknown) => unknown)(el.props));
  return [el, ...draw(el.props.children)];
}
const text = (node: unknown): string => {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join("");
  if (node && typeof node === "object") return text((node as El).props.children);
  return "";
};
const buttons = (tree: El[]) => tree.filter((e) => e.type === "button");
const button = (tree: El[], label: string) => {
  const found = buttons(tree).filter((b) => text(b) === label);
  assert.equal(found.length, 1, `one "${label}" button, saw: ${buttons(tree).map(text).join(" | ")}`);
  return found[0];
};
const press = (b: El) => (b.props.onClick as () => void)();
const all = (tree: El[]) => tree.map((e) => (typeof e.props.children === "string" ? e.props.children : "")).join("\n");

// ---- events and fakes ----

let n = 5;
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

function setup(t: Tournament, stored?: string) {
  const sent: { eventId: string; body: { directorKey: string; venueId: string; gameType: GameType } }[] = [];
  let release = () => {};
  const kept = new Map<string, string>(stored ? [[rateMarkName(t.id), stored]] : []);
  const calls: RateCalls = {
    venues: async () => ({ ok: true, data: { venues: [SHY] } }),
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

test("web: the button opens a confirm that says ratings will change; two taps on Yes send once, then the result shows", async () => {
  const { RateMatchesCard } = await loadCard();
  const t = played();
  const s = setup(t);
  await s.steps.start();
  s.steps.pickGame("9-ball");
  const tree = () => draw(RateMatchesCard({ view: rateView(t, s.state()), act: s.steps, gameType: s.state().gameType, venueId: s.state().venueId, signIn: false }));
  const count = rateCount(t);
  assert.ok(count.ok);
  assert.match(all(tree()), new RegExp(`${count.count} matches can count toward player ratings`));

  press(button(tree(), WORDS.button));
  assert.equal(s.sent.length, 0, "the first tap sends nothing");
  const dialog = tree().find((e) => e.props.role === "alertdialog");
  assert.ok(dialog, "a confirm opens");
  assert.match(text(dialog), /Ratings will change for everyone who played in them\./);

  const yes = button(tree(), WORDS.yes);
  press(yes);
  press(yes);
  assert.equal(button(tree(), WORDS.sending).props.disabled, true, "the button shows it is sending and can't be pressed");
  s.release();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0].body.gameType, "9-ball");
  assert.equal(s.sent[0].body.venueId, SHY.venueId);
  assert.ok(tree().some((e) => e.props.role === "status" && text(e) === "Rated: 3 matches sent to the rankings."));
  assert.equal(text(button(tree(), WORDS.again)), WORDS.again);
});

test("web: Not now closes the confirm without sending", async () => {
  const { RateMatchesCard } = await loadCard();
  const t = played();
  const s = setup(t);
  await s.steps.start();
  s.steps.pickGame("8-ball");
  const tree = () => draw(RateMatchesCard({ view: rateView(t, s.state()), act: s.steps, gameType: s.state().gameType, venueId: s.state().venueId, signIn: false }));
  press(button(tree(), WORDS.button));
  press(button(tree(), WORDS.no));
  assert.equal(tree().some((e) => e.props.role === "alertdialog"), false);
  assert.equal(s.sent.length, 0);
});

test("web: already rated shows the earlier send and offers Rate them again", async () => {
  const { RateMatchesCard } = await loadCard();
  const t = played();
  const s = setup(t, JSON.stringify({ at: 1, recorded: 7, skipped: 0, venueId: SHY.venueId, venueName: "Shy Lounge", gameType: "9-ball" }));
  await s.steps.start();
  const tree = draw(RateMatchesCard({ view: rateView(t, s.state()), act: s.steps, gameType: s.state().gameType, venueId: s.state().venueId, signIn: false }));
  assert.ok(tree.some((e) => e.props.role === "status" && text(e).startsWith("Already rated: 7 matches as 9-ball at Shy Lounge.")));
  assert.equal(button(tree, WORDS.again).props.disabled, false);
});

test("web: no game type picked or an event that can't count says why, with the button off", async () => {
  const { RateMatchesCard } = await loadCard();
  const t = played();
  const s = setup(t);
  await s.steps.start();
  let tree = draw(RateMatchesCard({ view: rateView(t, s.state()), act: s.steps, gameType: null, venueId: SHY.venueId, signIn: false }));
  assert.ok(tree.some((e) => text(e) === WORDS.pickGame));
  assert.equal(button(tree, WORDS.button).props.disabled, true);

  const running = played(false);
  tree = draw(RateMatchesCard({ view: rateView(running, s.state()), act: s.steps, gameType: "9-ball", venueId: SHY.venueId, signIn: false }));
  assert.ok(tree.some((e) => text(e) === EVENT_REFUSALS.notFinished));
  assert.equal(button(tree, WORDS.button).props.disabled, true);
});

test("web: the card restarts when who is signed in changes, and shows the rate step after signing in", async () => {
  const { RateMatches } = await loadCard();
  const t = played();
  const reads: string[] = [];
  g.__web = {
    account: { kind: "loading" },
    venues: async (token) => {
      reads.push(token);
      return { ok: true, data: { venues: [SHY] } };
    },
  };
  g.__hooks = hooks();
  const tree = () => draw(g.__hooks.render(() => RateMatches({ t, directorKey: "k".repeat(24) })));
  const sawText = (tr: El[], line: string) => tr.some((e) => text(e) === line);

  assert.ok(sawText(tree(), WORDS.checking));
  await tick();
  assert.deepEqual(reads, [], "nothing is read while the account loads");

  g.__web.account = { kind: "signed-out" };
  tree();
  await tick();
  let now = tree();
  assert.ok(sawText(now, WORDS.signedOut));
  assert.ok(now.some((e) => e.type === "a" && text(e) === "Sign in"));

  const ANN = { userId: "user-ann" };
  g.__web.account = { kind: "ready", token: "token-ann", account: ANN, userId: "user-ann" };
  tree();
  await tick();
  now = tree();
  assert.deepEqual(reads, ["token-ann"], "the halls are read with the new sign-in");
  assert.equal(sawText(now, WORDS.signedOut), false);
  assert.equal(now.some((e) => e.type === "a" && text(e) === "Sign in"), false);
  assert.ok(sawText(now, WORDS.pickGame), "the rate step: pick the game");

  const game = () => {
    const found = tree().filter((e) => e.type === "select" && text(e).includes("9-ball"));
    assert.equal(found.length, 1);
    return found[0];
  };
  (game().props.onChange as (e: unknown) => void)({ target: { value: "9-ball" } });
  assert.equal(game().props.value, "9-ball");

  // The same sign-in read again keeps the card as it is.
  g.__web.account = { kind: "ready", token: "token-ann", account: ANN, userId: "user-ann" };
  tree();
  await tick();
  assert.deepEqual(reads, ["token-ann"]);

  // A refreshed token for the same person (supabase-js sends SIGNED_IN on every return to the tab,
  // and useAccount reads again): no restart, the pick stays, and a send uses the new token.
  g.__web.account = { kind: "ready", token: "token-ann-2", account: ANN, userId: "user-ann" };
  tree();
  await tick();
  assert.deepEqual(reads, ["token-ann"], "no restart on a refreshed token");
  assert.equal(game().props.value, "9-ball", "the pick stays");
  const sentWith: string[] = [];
  g.__web.send = async (token) => {
    sentWith.push(token);
    return { ok: true, data: { recorded: 3, skipped: 0 } };
  };
  press(button(tree(), WORDS.button));
  press(button(tree(), WORDS.yes));
  await tick();
  assert.deepEqual(sentWith, ["token-ann-2"], "the send goes with the newest token");
  // A token refresh while the result line shows keeps it.
  g.__web.account = { kind: "ready", token: "token-ann-3", account: ANN, userId: "user-ann" };
  tree();
  await tick();
  assert.ok(tree().some((e) => e.props.role === "status" && text(e) === "Rated: 3 matches sent to the rankings."));

  // Someone else signs in: the card starts over with their sign-in.
  g.__web.account = { kind: "ready", token: "token-bo", account: { userId: "user-bo" }, userId: "user-bo" };
  tree();
  await tick();
  assert.deepEqual(reads, ["token-ann", "token-bo"]);
  assert.equal(game().props.value, "", "the new person picks the game again");
  g.__web.send = undefined;
});

test("web: taking the event off this device also forgets its Already rated note", async () => {
  const items = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    value: { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) },
    configurable: true,
  });
  const { removeLocal } = await import("../lib/store.ts");
  items.set(rateMarkName("evt1"), "{}");
  items.set(rateMarkName("evt2"), "{}");
  removeLocal("evt1");
  assert.equal(items.has(rateMarkName("evt1")), false);
  assert.equal(items.get(rateMarkName("evt2")), "{}", "another event's note stays");
});

test("web: the card sends through the rankings desk's own sendResultsOnServer and shows only once the event is finished", () => {
  const card = read("components/rate-matches.tsx");
  assert.match(card, /import \{ sendResultsOnServer \} from "@runout\/api\/rankings-client"/);
  assert.match(card, /sendResultsOnServer\(eventId, body, \{ token: tokenNow\.current \}\)/);
  assert.match(read("components/rankings/manage.tsx"), /sendResultsOnServer\(/, "the desk uses the same call");
  assert.match(card, /if \(t\.status !== "done"\) return null;/);
  for (const banned of ["fetch(", "made.confirm("]) assert.equal(card.includes(banned), false, banned);
  assert.equal((card.match(/\.confirm\(\)/g) ?? []).length, 1, "confirm is pressed from one button only");
  const director = read("components/director.tsx");
  assert.match(director, /t\.status === "done" && <RateMatches t=\{t\} directorKey=\{saved\.key\} \/>/);
});
