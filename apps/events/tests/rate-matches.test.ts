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
const STUBS: Record<string, string> = {
  "react/jsx-runtime": dataUrl("const el = (type, props) => ({ type, props }); export const jsx = el, jsxs = el; export const Fragment = 'fragment';"),
  react: dataUrl("export const useEffect = () => {}, useMemo = (f) => f(), useRef = (v) => ({ current: v }), useState = (v) => [v, () => {}];"),
  "next/link": dataUrl("export default function Link(props) { return { type: 'a', props }; }"),
  "@/lib/use-account": dataUrl("export const useAccount = () => ({ state: { kind: 'loading' } });"),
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

test("web: the card sends through the rankings desk's own sendResultsOnServer and shows only once the event is finished", () => {
  const card = read("components/rate-matches.tsx");
  assert.match(card, /import \{ sendResultsOnServer \} from "@runout\/api\/rankings-client"/);
  assert.match(card, /send: \(eventId, body\) => sendResultsOnServer\(eventId, body, \{ token \}\)/);
  assert.match(read("components/rankings/manage.tsx"), /sendResultsOnServer\(/, "the desk uses the same call");
  assert.match(card, /if \(t\.status !== "done"\) return null;/);
  for (const banned of ["fetch(", "made.confirm("]) assert.equal(card.includes(banned), false, banned);
  assert.equal((card.match(/\.confirm\(\)/g) ?? []).length, 1, "confirm is pressed from one button only");
  const director = read("components/director.tsx");
  assert.match(director, /t\.status === "done" && <RateMatches t=\{t\} directorKey=\{saved\.key\} \/>/);
});
