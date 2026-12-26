// Journeys R5 and R6 on the screen: the desk's appeal card (pick a correction, write a note,
// confirm, then send), the desk screen's states, the player's appeals card, and the profile
// reading the player's appeals only on their own page.
//
// Each .tsx is compiled with TypeScript and run with a tiny useState (state kept between
// renders) and elements as plain { type, props } objects. Kit parts are stand-ins; the rules
// (appeals.ts, model.ts, calls.ts, lib/api.ts) are the real files, with a fake fetch behind
// the real api wrapper, so what a press sends is checked as the server would get it.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import type { AppealReply, MyAppealReply, PlayerMatchReply, RatedMatchReply } from "@runout/api/rankings";
import { createApi } from "../lib/api.ts";
import { DESK_WORDS, MY_APPEALS_WORDS, NOTE_PROBLEM } from "../components/rankings/appeals.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const ANN = "6f1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e51";
const BOB = "6f1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e52";
const HALL = "7a1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e51";
const AP = "8a1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e51";
const PLAYED = Date.parse("2026-12-12T23:00:00Z");

const match = (over: Partial<RatedMatchReply> = {}): RatedMatchReply => ({
  id: "9a1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e51",
  playedAt: PLAYED,
  venueId: HALL,
  gameType: "9-ball",
  a: { id: ANN, name: "Ann Lee" },
  b: { id: BOB, name: "Bob Ray" },
  winner: ANN,
  voided: false,
  corrected: false,
  ...over,
});
const appeal = (over: Partial<AppealReply> = {}): AppealReply => ({
  id: AP,
  matchId: match().id,
  status: "open",
  reason: "I won the last rack",
  openedAt: PLAYED + 3_600_000,
  player: { id: BOB, name: "Bob Ray" },
  match: match(),
  ...over,
});

/** The player's own view (GET /rankings/me/appeals): the winner is a side, a hidden side has no id. */
const mine = (over: Partial<PlayerMatchReply> = {}): PlayerMatchReply => {
  const { winner, ...rest } = match();
  return { ...rest, winnerSide: winner === ANN ? "a" : "b", ...over };
};
const myAppeal = (over: Partial<MyAppealReply> = {}): MyAppealReply => ({ ...appeal(), match: mine(), ...over });

// ---- the harness ----------------------------------------------------------------------------

type El = { type: unknown; props: Record<string, unknown> };
type Sent = { method: string; url: string; body: unknown };
type World = {
  hooks: { slots: unknown[]; i: number } | null;
  sent: Sent[];
  reply: (s: Sent) => Response;
  api: unknown;
  calls: Record<string, unknown>;
  runs: { key: string; run: (signal: AbortSignal) => Promise<unknown> }[];
  params: Record<string, string>;
  pushed: unknown[];
  /** Who is signed in, as lib/use-session's useSignInKey says it (null while it is being read). */
  who: string | null;
};
const world: World = { hooks: null, sent: [], reply: () => new Response("{}"), api: null, calls: {}, runs: [], params: {}, pushed: [], who: "in:u-me" };
(globalThis as unknown as { __rkAppeals: World }).__rkAppeals = world;
const W = "globalThis.__rkAppeals";

world.api = createApi({
  baseUrl: "https://runout-dev.vercel.app",
  getToken: async () => "tok",
  fetch: (async (url: string, init: RequestInit) => {
    const s = { method: String(init.method), url: String(url), body: init.body ? JSON.parse(String(init.body)) : undefined };
    world.sent.push(s);
    return world.reply(s);
  }) as unknown as typeof fetch,
});

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Named stand-ins: each is a plain function component that is never run (elements stay shallow). */
const parts = (names: string[]) => names.map((n) => `export function ${n}() { return null; }`).join("\n");
const real = (file: string) => pathToFileURL(join(here, file)).href;

const STUBS: Record<string, string> = {
  react: `export function useState(init) {
  const s = ${W}.hooks; const k = s.i++;
  if (!(k in s.slots)) s.slots[k] = typeof init === "function" ? init() : init;
  return [s.slots[k], (v) => { s.slots[k] = typeof v === "function" ? v(s.slots[k]) : v; }];
}
export function useEffect() {}`,
  "react/jsx-runtime": `export const Fragment = "Fragment";
export function jsx(type, props) { return { type, props }; }
export const jsxs = jsx;`,
  "react-native": `export const View = "View";`,
  "expo-router": `export const router = { push: (p) => { ${W}.pushed.push(p); }, setParams: (p) => { ${W}.pushed.push({ params: p }); }, replace: () => {} };
export function useLocalSearchParams() { return ${W}.params; }`,
  "@/components/finder/badge": parts(["Badge"]),
  "@/components/ui/button": parts(["Button"]),
  "@/components/ui/card": parts(["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent", "CardFooter"]),
  "@/components/ui/input": parts(["Input"]),
  "@/components/ui/text": parts(["Text"]),
  "@/components/screen": parts(["Screen"]),
  "@/lib/utils": `export const cn = (...xs) => xs.filter(Boolean).join(" ");`,
  "@/lib/api": `export const api = ${W}.api;`,
  "./parts": parts(["Chip", "StateCard"]),
  "@/components/rankings/parts": parts(["BackButton", "Chip", "StateCard", "FargoNote", "FormRow", "MatchRow", "PrivacyCard", "ProvisionalTag", "RatingChart", "StatTile"]),
  "@/components/rankings/use-call": `export function useCall(key, run) { ${W}.runs.push({ key, run }); return ${W}.calls[key] ?? { call: null, retry: () => {}, busy: true }; }`,
  "@/components/rankings/appeal-parts": parts(["DeskAppealCard", "MyAppealsCard"]),
  "@/lib/use-session": `export function useSignInKey() { return ${W}.who; }`,
};
const REALS: Record<string, string> = {
  "./appeals": real("components/rankings/appeals.ts"),
  "./calls": real("components/rankings/calls.ts"),
  "./model": real("components/rankings/model.ts"),
  "@/components/rankings/appeals": real("components/rankings/appeals.ts"),
  "@/components/rankings/calls": real("components/rankings/calls.ts"),
  "@/components/rankings/model": real("components/rankings/model.ts"),
  "@/lib/sign-in-key": real("lib/sign-in-key.ts"),
};
/** A read's key for the signed-in test account (lib/sign-in-key.ts accountKey). */
const K = (key: string, who: string = "in:u-me") => `${who}|${key}`;

const dir = mkdtempSync(join(tmpdir(), "rk-appeals-"));
after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;

async function load<T>(file: string, exports: string[] = []): Promise<T> {
  const out = ts.transpileModule(readFileSync(join(here, file), "utf8"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const unknown: string[] = [];
  const code = out.replace(/from\s+["']([^"']+)["']/g, (_m, spec: string) => {
    if (REALS[spec]) return `from ${JSON.stringify(REALS[spec])}`;
    if (STUBS[spec] !== undefined) {
      const stub = join(dir, `stub-${n++}.mjs`);
      writeFileSync(stub, STUBS[spec]);
      return `from ${JSON.stringify(pathToFileURL(stub).href)}`;
    }
    unknown.push(spec);
    return `from ${JSON.stringify(spec)}`;
  });
  assert.deepEqual(unknown, [], `${file} imports something this test doesn't stand in for`);
  const compiled = join(dir, `mod-${n++}.mjs`);
  writeFileSync(compiled, exports.length ? `${code}\nexport { ${exports.join(", ")} };\n` : code);
  return (await import(pathToFileURL(compiled).href)) as T;
}

const isEl = (v: unknown): v is El => typeof v === "object" && v !== null && "props" in v && "type" in v;
const kind = (e: El) => (typeof e.type === "function" ? e.type.name : String(e.type));
function all(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((x) => all(x, out));
  else if (isEl(node)) {
    out.push(node);
    for (const v of Object.values(node.props)) all(v, out);
  }
  return out;
}
function words(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(words).join("");
  if (isEl(node)) return Object.entries(node.props).map(([k, v]) => (k === "label" || k === "title" || k === "message" || k === "children" ? words(v) : "")).join(" ");
  return "";
}
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};

type Part = (props: Record<string, unknown>) => unknown;
function mount(part: Part, props: Record<string, unknown>) {
  const hooks = { slots: [] as unknown[], i: 0 };
  const render = () => {
    world.hooks = hooks;
    hooks.i = 0;
    return part(props);
  };
  const els = () => all(render());
  const button = (label: string) => {
    const b = els().find((e) => kind(e) === "Button" && words(e.props.children).trim() === label);
    assert.ok(b, `no button "${label}" (have: ${els().filter((e) => kind(e) === "Button").map((e) => words(e.props.children).trim()).join(" | ")})`);
    return b!;
  };
  const press = async (label: string) => {
    const b = button(label);
    assert.notEqual(b.props.disabled, true, `"${label}" is disabled`);
    (b.props.onPress as () => unknown)();
    await settle();
  };
  const chip = (label: string) => (els().find((e) => kind(e) === "Chip" && e.props.label === label)!.props.onPress as () => void)();
  const type = (text: string) => (els().find((e) => kind(e) === "Input")!.props.onChangeText as (t: string) => void)(text);
  const text = () => words(render());
  const has = (label: string) => els().some((e) => kind(e) === "Button" && words(e.props.children).trim() === label);
  return { render, els, button, press, chip, type, text, has };
}

const parts_ = await load<{ DeskAppealCard: Part; MyAppealsCard: Part }>("components/rankings/appeal-parts.tsx");

function deskCard(a: AppealReply = appeal()) {
  const decided: string[] = [];
  let stale = 0;
  const m = mount(parts_.DeskAppealCard, { a, onDecided: (w: string) => decided.push(w), onStale: () => stale++ });
  return { ...m, decided, stale: () => stale };
}

// ---- R5: the desk card ----------------------------------------------------------------------

test("R5: the card shows who appealed, the match, the recorded winner and the player's reason", () => {
  world.sent = [];
  const c = deskCard();
  const t = c.text();
  for (const w of ["Bob Ray appealed", "Ann Lee vs Bob Ray", "recorded winner Ann Lee", "I won the last rack", "Bob Ray won", "It shouldn't count"]) assert.ok(t.includes(w), w);
  assert.ok(!t.includes("Ann Lee won"), "the recorded winner is never offered as the correction");
});

test("R5: Uphold without a correction, or with a short note, shows the problem and sends nothing", async () => {
  world.sent = [];
  const c = deskCard();
  c.type("Checked the sheet");
  await c.press("Uphold");
  assert.ok(c.text().includes(DESK_WORDS.pickFix));
  c.chip("Bob Ray won");
  c.type("no");
  await c.press("Uphold");
  assert.ok(c.text().includes(NOTE_PROBLEM));
  await c.press("Reject");
  assert.ok(c.text().includes(NOTE_PROBLEM));
  assert.equal(world.sent.length, 0);
  assert.equal(c.has("Yes, uphold it"), false);
});

test("R5: Uphold opens a confirm step that says what changes; Back returns without sending; confirming sends the new winner", async () => {
  world.sent = [];
  world.reply = () => json(200, { data: { appeal: appeal({ status: "upheld" }) } });
  const c = deskCard();
  c.chip("Bob Ray won");
  c.type("Checked the sheet");
  await c.press("Uphold");
  assert.equal(world.sent.length, 0, "the first press only asks");
  assert.ok(c.text().includes("Uphold and make Bob Ray the winner?"));
  assert.ok(c.text().includes("Checked the sheet"));
  assert.equal(c.has("Uphold"), false, "no second Uphold while confirming");
  await c.press("Back");
  assert.equal(world.sent.length, 0);
  assert.ok(c.has("Uphold"));
  await c.press("Uphold");
  await c.press("Yes, uphold it");
  assert.deepEqual(world.sent, [
    { method: "POST", url: `https://runout-dev.vercel.app/api/v1/rankings/appeals/${AP}/decision`, body: { decision: "upheld", winner: BOB, note: "Checked the sheet" } },
  ]);
  assert.deepEqual(c.decided, ["Upheld Bob Ray's appeal. They can see your note."]);
});

test("R5: while a decision is saving, its confirm and Back can't be pressed again, so a double tap sends once", async () => {
  world.sent = [];
  let answer: (r: Response) => void = () => {};
  world.reply = (() => new Promise<Response>((r) => (answer = r))) as unknown as World["reply"];
  const c = deskCard();
  c.chip("Bob Ray won");
  c.type("Checked the sheet");
  await c.press("Uphold");
  await c.press("Yes, uphold it");
  assert.equal(world.sent.length, 1);
  assert.equal(c.button("Saving").props.disabled, true, "the confirm is off while saving");
  assert.equal(c.button("Back").props.disabled, true, "Back is off while saving");
  answer(json(200, { data: { appeal: appeal({ status: "upheld" }) } }));
  await settle();
  assert.equal(world.sent.length, 1);
  assert.deepEqual(c.decided, ["Upheld Bob Ray's appeal. They can see your note."]);
});

test("R5: upholding as It shouldn't count confirms taking the match out, and sends no winner", async () => {
  world.sent = [];
  world.reply = () => json(200, { data: { appeal: appeal({ status: "upheld" }) } });
  const c = deskCard();
  c.chip("It shouldn't count");
  c.type("Wrong players entered");
  await c.press("Uphold");
  assert.ok(c.text().includes("Uphold and take this match out of the ratings?"));
  await c.press("Yes, uphold it");
  assert.deepEqual(world.sent[0].body, { decision: "upheld", note: "Wrong players entered" });
});

test("R5: Reject needs no correction, confirms that the result stays, then sends the note", async () => {
  world.sent = [];
  world.reply = () => json(200, { data: { appeal: appeal({ status: "rejected" }) } });
  const c = deskCard();
  c.type("Sheet says Ann won");
  await c.press("Reject");
  assert.equal(world.sent.length, 0);
  assert.ok(c.text().includes("Reject this appeal?"));
  assert.ok(c.text().includes("The result stays as recorded."));
  await c.press("Yes, reject it");
  assert.deepEqual(world.sent[0].body, { decision: "rejected", note: "Sheet says Ann won" });
  assert.deepEqual(c.decided, ["Rejected Bob Ray's appeal. They can see your note."]);
});

test("R5: a refusal (decided elsewhere) shows the server's words, returns to editing and rereads the list", async () => {
  world.sent = [];
  world.reply = () => json(422, { error: { code: "refused", message: "That appeal has already been decided." } });
  const c = deskCard();
  c.type("Sheet says Ann won");
  await c.press("Reject");
  await c.press("Yes, reject it");
  assert.ok(c.text().includes("That appeal has already been decided."));
  assert.ok(c.has("Reject"), "back to editing");
  assert.equal(c.stale(), 1);
  assert.deepEqual(c.decided, []);
});

test("R5: offline, the note stays, the error says so and the list isn't reread; trying again works", async () => {
  world.sent = [];
  world.reply = () => {
    throw new TypeError("Network request failed");
  };
  const c = deskCard();
  c.type("Sheet says Ann won");
  await c.press("Reject");
  await c.press("Yes, reject it");
  assert.ok(c.text().includes("Couldn't reach Runout"));
  assert.equal(c.stale(), 0);
  world.reply = () => json(200, { data: { appeal: appeal({ status: "rejected" }) } });
  await c.press("Reject");
  await c.press("Yes, reject it");
  assert.deepEqual(world.sent[1].body, { decision: "rejected", note: "Sheet says Ann won" });
  assert.equal(c.decided.length, 1);
});

test("R5: a match already out of the ratings can't be upheld from here, only rejected", async () => {
  world.sent = [];
  const c = deskCard(appeal({ match: match({ voided: true }) }));
  assert.ok(c.text().includes(DESK_WORDS.voided));
  assert.equal(c.button("Uphold").props.disabled, true);
  assert.equal(
    c.els().filter((e) => kind(e) === "Chip").length,
    0,
  );
});

// ---- R5: the desk screen --------------------------------------------------------------------

const desk = await load<{ default: Part; HallAppeals: Part }>("app/rankings/desk.tsx", ["HallAppeals"]);
const callOf = (call: unknown) => ({ call, retry: () => {}, busy: false });

test("R5: the desk screen: signed out offers Sign in; staff only says it's for owners and managers; offline can retry", () => {
  world.calls = { [K("venues")]: callOf({ ok: false, code: "not-signed-in", message: "x", field: null, status: 0 }) };
  let s = mount(desk.default, {});
  assert.ok(s.text().includes(DESK_WORDS.signedOut));
  s.press("Sign in");
  assert.deepEqual(world.pushed.pop(), "/account");

  world.calls = { [K("venues")]: callOf({ ok: true, status: 200, data: { venues: [{ venueId: HALL, name: "Corner", role: "staff" }] } }) };
  s = mount(desk.default, {});
  assert.ok(s.text().includes(DESK_WORDS.notDirector));

  world.calls = { [K("venues")]: callOf({ ok: false, code: "offline", message: "Couldn't reach Runout.", field: null, status: 0 }) };
  s = mount(desk.default, {});
  const card = s.els().find((e) => kind(e) === "StateCard" && e.props.message === "Couldn't reach Runout.");
  assert.ok(card && typeof card.props.onRetry === "function");

  world.calls = { [K("venues")]: callOf(null) };
  s = mount(desk.default, {});
  assert.ok(s.els().some((e) => kind(e) === "StateCard" && e.props.title === "Finding your halls"));
});

test("R5: a manager sees the hall's open appeals as cards; a decision shows its words and rereads the list", () => {
  let reread = 0;
  world.runs = [];
  world.calls = { [K(HALL)]: { call: { ok: true, status: 200, data: { appeals: [appeal()] } }, retry: () => reread++, busy: false } };
  const s = mount(desk.HallAppeals, { venues: [{ venueId: HALL, name: "Ace Billiards" }], wanted: null });
  assert.ok(s.text().includes("Open appeals at Ace Billiards"));
  const cards = s.els().filter((e) => kind(e) === "DeskAppealCard");
  assert.equal(cards.length, 1);
  (cards[0].props.onDecided as (w: string) => void)("Upheld Bob Ray's appeal. They can see your note.");
  assert.equal(reread, 1);
  assert.ok(s.text().includes("Upheld Bob Ray's appeal."));
  (cards[0].props.onStale as () => void)();
  assert.equal(reread, 2);
  // The read is the hall's appeals list.
  const run = world.runs.find((r) => r.key === K(HALL))!;
  world.sent = [];
  world.reply = () => json(200, { data: { appeals: [] } });
  return run.run(new AbortController().signal).then(() => assert.equal(world.sent[0].url, `https://runout-dev.vercel.app/api/v1/rankings/appeals?venueId=${HALL}`));
});

test("R5: with two halls the director picks one; no appeals says so; 403 has no retry", () => {
  const two = [
    { venueId: HALL, name: "Ace Billiards" },
    { venueId: "7a1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e52", name: "Shy Lounge" },
  ];
  world.calls = { [K(two[1].venueId)]: callOf({ ok: true, status: 200, data: { appeals: [] } }) };
  let s = mount(desk.HallAppeals, { venues: two, wanted: two[1].venueId });
  assert.ok(s.text().includes("Open appeals at Shy Lounge"));
  assert.ok(s.text().includes(DESK_WORDS.noAppeals));
  (s.els().find((e) => kind(e) === "Chip" && e.props.label === "Ace Billiards")!.props.onPress as () => void)();
  assert.deepEqual(world.pushed.pop(), { params: { venueId: HALL } });

  world.calls = { [K(HALL)]: callOf({ ok: false, code: "forbidden", message: "x", field: null, status: 403 }) };
  s = mount(desk.HallAppeals, { venues: [two[0]], wanted: null });
  const card = s.els().find((e) => kind(e) === "StateCard" && e.props.message === DESK_WORDS.forbidden);
  assert.ok(card);
  assert.equal(card!.props.onRetry, undefined);
});

// ---- R6: the player's appeals card and the profile ------------------------------------------

test("R6: the player's card shows each appeal's status, what happened and the hall's note; open has no note", () => {
  const list = [
    myAppeal({ id: "a1", status: "open", note: undefined }),
    myAppeal({ id: "a2", status: "upheld", note: "Ann agreed at the desk", decidedAt: PLAYED + 86_400_000, match: mine({ winnerSide: "b", corrected: true }) }),
    myAppeal({ id: "a3", status: "rejected", note: "The sheet says Ann won", decidedAt: PLAYED + 86_400_000 }),
  ];
  const c = mount(parts_.MyAppealsCard, { view: { kind: "list", appeals: list }, onRetry: () => {}, busy: false });
  const t = c.text();
  assert.ok(t.includes(MY_APPEALS_WORDS.title));
  assert.ok(t.includes(MY_APPEALS_WORDS.open));
  assert.ok(t.includes("Upheld. The hall changed the result: Bob Ray won."));
  assert.ok(t.includes("Ann agreed at the desk"));
  assert.ok(t.includes(MY_APPEALS_WORDS.rejected));
  assert.ok(t.includes("The sheet says Ann won"));
  const badges = c.els().filter((e) => kind(e) === "AppealBadge").map((e) => (e.props.a as AppealReply).status);
  assert.deepEqual(badges, ["open", "upheld", "rejected"]);
  const notes = c.els().filter((e) => kind(e) === "Text" && words(e.props.children) === "Hall's reason");
  assert.equal(notes.length, 2, "a note box only on the two decided appeals");
});

test("R6: no card for an older server or no appeals; a failed read offers Try again", () => {
  for (const view of [{ kind: "off" }, { kind: "empty" }]) assert.equal(parts_.MyAppealsCard({ view, onRetry: () => {}, busy: false }), null);
  let tried = 0;
  const out = parts_.MyAppealsCard({ view: { kind: "error", message: "Couldn't reach Runout." }, onRetry: () => tried++, busy: false }) as El;
  assert.equal(kind(out), "StateCard");
  (out.props.onRetry as () => void)();
  assert.equal(tried, 1);
});

const player = await load<{ default: Part }>("app/rankings/players/[id].tsx");
const PROFILE = (mine: boolean) => ({
  player: { id: BOB, name: "Bob Ray" },
  public: true,
  mine,
  rating: 512,
  provisional: false,
  games: 30,
  stats: { played: 30, won: 15, lost: 15, winRate: 0.5, bestRating: 530, streak: null, recent: [], byGameType: {} },
  history: [{ matchId: match().id, at: PLAYED, opponent: { id: ANN, name: "Ann Lee" }, won: false, before: 520, after: 512, corrected: false, gameType: "9-ball", appealUntil: PLAYED + 14 * 86_400_000 }],
});

test("R6: on their own page the player's appeals are read and shown, and the appealed match shows its status", async () => {
  world.params = { id: BOB };
  world.runs = [];
  let reread = 0;
  world.calls = {
    [K(BOB)]: callOf({ ok: true, status: 200, data: PROFILE(true) }),
    [K(`appeals|${BOB}`)]: { call: { ok: true, status: 200, data: { appeals: [myAppeal({ status: "rejected", note: "Sheet says Ann" })] } }, retry: () => reread++, busy: false },
  };
  const s = mount(player.default, {});
  const card = s.els().find((e) => kind(e) === "MyAppealsCard");
  assert.ok(card, "the appeals card is on the player's own page");
  assert.equal((card!.props.view as { kind: string }).kind, "list");
  const row = s.els().find((e) => kind(e) === "MatchRow")!;
  assert.equal((row.props.appeal as AppealReply).status, "rejected");
  (row.props.onAppealed as () => void)();
  assert.equal(reread, 1, "a new appeal rereads the list");
  // The read is the player's own list, signed in.
  world.sent = [];
  world.reply = () => json(200, { data: { appeals: [] } });
  await world.runs.find((r) => r.key === K(`appeals|${BOB}`))!.run(new AbortController().signal);
  assert.equal(world.sent[0].url, "https://runout-dev.vercel.app/api/v1/rankings/me/appeals");
});

test("R6: on someone else's page nothing about appeals is read or shown", async () => {
  world.params = { id: BOB };
  world.runs = [];
  world.calls = { [K(BOB)]: callOf({ ok: true, status: 200, data: PROFILE(false) }) };
  const s = mount(player.default, {});
  assert.equal(s.els().filter((e) => kind(e) === "MyAppealsCard").length, 0);
  const run = world.runs.find((r) => r.key !== K(BOB))!;
  assert.equal(run.key, "not-mine");
  world.sent = [];
  await run.run(new AbortController().signal);
  assert.equal(world.sent.length, 0, "no call for someone else's page");
});

// ---- R7: a shared phone ---------------------------------------------------------------------

const keysRead = () => world.runs.map((r) => r.key);

test("R7: on a shared phone the profile and appeals reads are the signed-in account's: the next account never sees the last one's page", async () => {
  world.params = { id: BOB };
  world.runs = [];
  world.who = "in:u-bob";
  // Bob, signed in, has his own (hidden) page open, with his appeals.
  world.calls = {
    [K(BOB, "in:u-bob")]: callOf({ ok: true, status: 200, data: { ...PROFILE(true), public: false } }),
    [K(`appeals|${BOB}`, "in:u-bob")]: callOf({ ok: true, status: 200, data: { appeals: [myAppeal({ status: "open" })] } }),
  };
  const s = mount(player.default, {});
  assert.equal(s.els().filter((e) => kind(e) === "MyAppealsCard").length, 1);
  assert.deepEqual(keysRead(), [K(BOB, "in:u-bob"), K(`appeals|${BOB}`, "in:u-bob")]);
  // Cy signs in on the same phone with Bob's page still in the stack: the reads ask again, for Cy.
  world.who = "in:u-cy";
  world.runs = [];
  const text = s.text();
  assert.deepEqual(keysRead(), [K(BOB, "in:u-cy"), "not-mine"], "a new read for the new account, and no appeals read until the page says it's theirs");
  assert.equal(s.els().filter((e) => kind(e) === "MyAppealsCard").length, 0, "Bob's appeals never show to Cy");
  assert.ok(text.includes("Loading this player"), "Bob's own view of his page is gone until Cy's read answers");
  // While the sign-in is still being read nothing is sent, so no answer can be filed under the wrong person.
  world.who = null;
  world.runs = [];
  world.sent = [];
  s.render();
  assert.deepEqual(keysRead(), [K(BOB, "reading"), "not-mine"]);
  void world.runs[0].run(new AbortController().signal);
  await settle();
  assert.equal(world.sent.length, 0);
  world.who = "in:u-me";
});

const myRankings = await load<{ default: Part }>("app/rankings/me.tsx");

test("R7: My rankings finds the signed-in account's own player, keyed by the account, and sends nothing while the sign-in is read", async () => {
  world.runs = [];
  world.who = "in:u-bob";
  world.calls = {};
  mount(myRankings.default, {}).render();
  assert.deepEqual(keysRead(), [K("me", "in:u-bob")]);
  world.who = "in:u-cy";
  world.runs = [];
  mount(myRankings.default, {}).render();
  assert.deepEqual(keysRead(), [K("me", "in:u-cy")], "Bob's player page is never opened for Cy");
  world.who = null;
  world.runs = [];
  world.sent = [];
  mount(myRankings.default, {}).render();
  void world.runs[0].run(new AbortController().signal);
  await settle();
  assert.equal(world.sent.length, 0);
  world.who = "in:u-me";
});

test("R7: the appeals desk's halls and each hall's appeals are keyed by the account", () => {
  world.runs = [];
  world.who = "in:u-bob";
  world.calls = { [K("venues", "in:u-bob")]: callOf({ ok: true, status: 200, data: { venues: [{ venueId: HALL, name: "Corner", role: "owner" }] } }) };
  const d = mount(desk.default, {});
  d.render();
  assert.deepEqual(keysRead(), [K("venues", "in:u-bob")]);
  world.runs = [];
  mount(desk.HallAppeals, { venues: [{ venueId: HALL, name: "Corner" }], wanted: null }).render();
  assert.deepEqual(keysRead(), [K(HALL, "in:u-bob")]);
  world.who = "in:u-cy";
  world.runs = [];
  mount(desk.HallAppeals, { venues: [{ venueId: HALL, name: "Corner" }], wanted: null }).render();
  assert.deepEqual(keysRead(), [K(HALL, "in:u-cy")], "Bob's hall appeals are never filed under Cy");
  world.who = "in:u-me";
});
