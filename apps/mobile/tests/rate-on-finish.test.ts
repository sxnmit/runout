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

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(here, p), "utf8");
const CARD = "components/director/finish/rate-card.tsx";

// ---- a small render harness: stand-in React Native, so the card's JSX is plain objects ----

type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
const dataUrl = (src: string) => `data:text/javascript,${encodeURIComponent(src)}`;
const named = (...names: string[]) => names.map((n) => `export const ${n} = (props) => ({ type: "${n}", props });`).join("\n");
const STUBS: Record<string, string> = {
  "react/jsx-runtime": dataUrl("const el = (type, props) => ({ type, props }); export const jsx = el, jsxs = el; export const Fragment = 'fragment';"),
  react: dataUrl("export const useEffect = () => {}, useRef = (v) => ({ current: v }), useState = (v) => [v, () => {}];"),
  "react-native": dataUrl(named("Pressable", "View")),
  "expo-router": dataUrl("export const router = { push: () => {} };"),
  "@/components/ui/button": dataUrl(named("Button")),
  "@/components/ui/card": dataUrl(named("Card", "CardHeader", "CardTitle", "CardContent")),
  "@/components/ui/text": dataUrl(named("Text")),
  "@/lib/api": dataUrl("export const api = null;"),
  "@/lib/director/device": dataUrl("export const copyStore = () => null;"),
  "@/lib/director/rate-calls": dataUrl("export const rateCalls = () => null, rateKv = () => null;"),
  "@/lib/utils": dataUrl("export const cn = (...c) => c.filter(Boolean).join(' ');"),
};

async function loadCard() {
  const out = ts.transpileModule(read(CARD), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const real = (spec: string) => pathToFileURL(join(here, "..", "..", "packages", "api", "src", `${spec.replace("@runout/api/", "")}.ts`)).href;
  const code = out.replace(/from "([^"]+)"/g, (_m, spec: string) => {
    if (STUBS[spec]) return `from "${STUBS[spec]}"`;
    if (spec.startsWith("@runout/api/")) return `from "${real(spec)}"`;
    throw new Error(`no stand-in for ${spec}`);
  });
  return (await import(dataUrl(code))) as typeof import("../components/director/finish/rate-card.tsx");
}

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
