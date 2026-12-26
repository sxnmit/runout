// PR 368 review: the captain's tools (components/leagues/captain-tools.tsx) run for real. Each
// step that can't be undone (Withdraw, Remove, New link) sends nothing on the first press and
// only asks; Remove shows only where rosterButtons allows it; and every result shows inside the
// card that was pressed, under its buttons, never in one line above the roster.
//
// The component is compiled with TypeScript and loaded with the real captain.ts and invite.ts.
// React, react-native, expo-router, the kit and calls.ts are stand-ins: a tiny useState that
// keeps each part's state between renders, elements as plain { type, props } objects, and calls
// the test answers. Only what each part returns is read; kit pieces aren't drawn further.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { CARRY_WORDS } from "@runout/domain/league-carry";
import type { RosterEntry, SeasonStatus, TeamView } from "../components/leagues/types.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const L = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const T = "33333333-3333-4333-8333-333333333333";
const R1 = "88888888-8888-4888-8888-888888888888";
const R2 = "99999999-9999-4999-8999-999999999999";
const R3 = "77777777-7777-4777-8777-777777777777";
const ref = { leagueId: L, seasonId: S, teamId: T };
const OFFLINE = "Couldn't reach Runout. Check your connection and try again.";

// ---- the harness ----------------------------------------------------------------------------

type El = { type: unknown; props: Record<string, unknown> };
type Call = { name: string; args: unknown[] };
type Answer = (args: unknown[]) => unknown;
type Hooks = { slots: unknown[]; i: number };
type World = {
  hooks: Hooks | null;
  calls: Call[];
  answers: Record<string, Answer>;
  replaced: unknown[];
  shared: unknown[];
  /** Platform.OS for the next render ("ios" unless a test sets "web"). */
  os: string;
  /** When true, Share.share throws, as a browser with no share sheet does. */
  noShareSheet: boolean;
  /** When true, Share.share rejects with AbortError, as a browser does when the sheet is closed. */
  shareClosed: boolean;
  /** What each copyText call got, and what it answers. */
  copied: string[];
  copyAnswer: "copied" | "failed";
};

const world: World = { hooks: null, calls: [], answers: {}, replaced: [], shared: [], os: "ios", noShareSheet: false, shareClosed: false, copied: [], copyAnswer: "copied" };
(globalThis as unknown as { __captainToolsTest: World }).__captainToolsTest = world;

const W = "globalThis.__captainToolsTest";
const STUBS: Record<string, string> = {
  react: `export function useState(init) {
  const s = ${W}.hooks; const k = s.i++;
  if (!(k in s.slots)) s.slots[k] = typeof init === "function" ? init() : init;
  return [s.slots[k], (v) => { s.slots[k] = typeof v === "function" ? v(s.slots[k]) : v; }];
}`,
  "react/jsx-runtime": `export const Fragment = "Fragment";
export function jsx(type, props) { return { type, props }; }
export const jsxs = jsx;`,
  "react-native": `export const View = "View";
export const Platform = { get OS() { return ${W}.os; } };
export const Share = { share: async (m) => {
  if (${W}.shareClosed) throw Object.assign(new Error("Share canceled"), { name: "AbortError" });
  if (${W}.noShareSheet) throw new Error("no share sheet");
  ${W}.shared.push(m);
} };`,
  "@/components/finder/badge": `export function Badge() { return null; }`,
  "@/lib/copy-text": `export async function copyText(t) { ${W}.copied.push(t); return ${W}.copyAnswer; }`,
  "expo-router": `export const router = { replace: (p) => { ${W}.replaced.push(p); } };`,
  "@/components/ui/button": `export function Button() { return null; }`,
  "@/components/ui/card": ["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent", "CardFooter"].map((n) => `export function ${n}() { return null; }`).join("\n"),
  "@/components/ui/text": `export function Text() { return null; }`,
  "./parts.tsx": `export function Field() { return null; }\nexport function Said() { return null; }`,
  "./app-deps.ts": `export const appLeagueDeps = () => "app-deps";`,
  "./reveal-view.tsx": `export function Reveal() { return null; }`,
  "./calls.ts": ["newJoinLink", "removePlayer", "renameTeam", "setPlayerRole", "withdrawTeam"]
    .map((n) => `export async function ${n}(...args) { ${W}.calls.push({ name: "${n}", args }); const a = ${W}.answers["${n}"]; if (!a) throw new Error("no answer set for ${n}"); return a(args); }`)
    .join("\n"),
};
const REAL: Record<string, string> = {
  "./captain.ts": pathToFileURL(join(here, "components/leagues/captain.ts")).href,
  "./invite.ts": pathToFileURL(join(here, "components/leagues/invite.ts")).href,
  "./join-link-share.ts": pathToFileURL(join(here, "components/leagues/join-link-share.ts")).href,
  "@runout/domain/league": import.meta.resolve("@runout/domain/league"),
  "@runout/domain/league-carry": import.meta.resolve("@runout/domain/league-carry"),
};

type Part = (props: Record<string, unknown>) => unknown;
type Parts = { CaptainTools: Part; Roster: Part; JoinLink: Part; Rename: Part; Withdraw: Part; NewCodeCard: Part };

const dir = mkdtempSync(join(tmpdir(), "captain-tools-"));
after(() => rmSync(dir, { recursive: true, force: true }));

async function loadParts(): Promise<Parts> {
  const src = readFileSync(join(here, "components/leagues/captain-tools.tsx"), "utf8");
  const out = ts.transpileModule(src, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: false },
  }).outputText;
  const unknown: string[] = [];
  let n = 0;
  const code = out.replace(/from\s+["']([^"']+)["']/g, (_m, spec: string) => {
    if (REAL[spec]) return `from ${JSON.stringify(REAL[spec])}`;
    if (STUBS[spec] !== undefined) {
      const file = join(dir, `stub-${n++}.mjs`);
      writeFileSync(file, STUBS[spec]);
      return `from ${JSON.stringify(pathToFileURL(file).href)}`;
    }
    unknown.push(spec);
    return `from ${JSON.stringify(spec)}`;
  });
  assert.deepEqual(unknown, [], "captain-tools.tsx imports something this test doesn't know: add it to STUBS or REAL");
  const file = join(dir, "captain-tools.mjs");
  writeFileSync(file, `${code}\nexport { Roster, JoinLink, Rename, Withdraw };\n`);
  return (await import(pathToFileURL(file).href)) as Parts;
}
const parts = loadParts();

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
  if (isEl(node)) return words(node.props.children);
  return "";
}
const settle = () => new Promise((r) => setTimeout(r, 0));

/** Draws the new captain code card in place (its one hook comes after the part's own, which are all unconditional). */
function drawCards(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(drawCards);
  if (!isEl(node)) return node;
  if (typeof node.type === "function" && node.type.name === "NewCodeCard") return drawCards((node.type as Part)(node.props));
  return { ...node, props: Object.fromEntries(Object.entries(node.props).map(([k, v]) => [k, drawCards(v)])) };
}

/** One part, kept mounted: render() draws it with its state so far. */
function mount(part: Part, props: Record<string, unknown>) {
  const hooks: Hooks = { slots: [], i: 0 };
  const render = () => {
    world.hooks = hooks;
    hooks.i = 0;
    return drawCards(part(props));
  };
  const buttons = () => all(render()).filter((e) => kind(e) === "Button");
  const labels = () => buttons().map((b) => words(b.props.children));
  return {
    render,
    labels,
    /** Presses the button with this label (it must be there and not disabled), and waits for its calls. */
    async press(label: string) {
      const b = buttons().find((x) => words(x.props.children) === label);
      assert.ok(b, `no "${label}" button; there are: ${labels().join(", ")}`);
      assert.notEqual(b.props.disabled, true, `"${label}" is disabled`);
      (b.props.onPress as () => unknown)();
      await settle();
      await settle();
    },
    /** The Said lines this part shows, with where they sit. */
    said: () => all(render()).filter((e) => kind(e) === "Said" && e.props.text),
  };
}

function fresh(answers: Record<string, Answer> = {}) {
  world.calls = [];
  world.answers = answers;
  world.replaced = [];
  world.shared = [];
  world.os = "ios";
  world.noShareSheet = false;
  world.shareClosed = false;
  world.copied = [];
  world.copyAnswer = "copied";
}
const failed = (message: string, code = "offline") => () => ({ ok: false, message, field: null, code });

const cap = (id: string, name: string): RosterEntry => ({ id, name, role: "captain" });
const pl = (id: string, name: string): RosterEntry => ({ id, name, role: "player" });
const team = (roster: RosterEntry[]): TeamView => ({ id: T, seasonId: S, divisionId: "d", name: "Break Point", withdrawn: false, roster });
const noop = () => {};

/** The Card's direct children, in order, so a note can be checked to sit under the footer. */
function cardOrder(tree: unknown): string[] {
  assert.ok(isEl(tree) && kind(tree) === "Card", "the part draws one Card");
  const kids = ([] as unknown[]).concat(tree.props.children).filter(isEl);
  return kids.map((k) => (all(k).some((e) => kind(e) === "Said") ? `${kind(k)}+note` : kind(k)));
}

// ---- withdraw -------------------------------------------------------------------------------

test("withdraw: the first press only asks (with what happens now); Stay in sends nothing; the second press withdraws once", async () => {
  const { Withdraw } = await parts;
  fresh({ withdrawTeam: () => ({ ok: true, data: { removed: false } }) });
  let changed = 0;
  const w = mount(Withdraw, { teamRef: ref, teamName: "Break Point", seasonStatus: "running" satisfies SeasonStatus, onChanged: () => changed++ });
  assert.deepEqual(w.labels(), ["Withdraw the team"]);
  await w.press("Withdraw the team");
  assert.equal(world.calls.length, 0, "the first press must not withdraw");
  assert.deepEqual(w.labels(), ["Withdraw Break Point", "Stay in"]);
  assert.match(words(w.render()), /forfeits/);
  await w.press("Stay in");
  assert.equal(world.calls.length, 0);
  assert.deepEqual(w.labels(), ["Withdraw the team"]);

  await w.press("Withdraw the team");
  await w.press("Withdraw Break Point");
  assert.deepEqual(world.calls, [{ name: "withdrawTeam", args: ["app-deps", ref] }]);
  assert.equal(changed, 1);
  assert.deepEqual(w.said().map((s) => s.props.text), ["Break Point has withdrawn."]);
});

test("withdraw: before the start, a withdrawn team goes back to My leagues", async () => {
  const { Withdraw } = await parts;
  fresh({ withdrawTeam: () => ({ ok: true, data: { removed: true } }) });
  const w = mount(Withdraw, { teamRef: ref, teamName: "Break Point", seasonStatus: "open", onChanged: noop });
  await w.press("Withdraw the team");
  assert.match(words(w.render()), /team and its roster are removed/);
  await w.press("Withdraw Break Point");
  assert.deepEqual(world.replaced, ["/leagues?said=withdrawn"], "My leagues says the team was withdrawn");
});

test("withdraw: an offline failure shows in the Withdraw card, under its button", async () => {
  const { Withdraw } = await parts;
  fresh({ withdrawTeam: failed(OFFLINE) });
  let changed = 0;
  const w = mount(Withdraw, { teamRef: ref, teamName: "Break Point", seasonStatus: "running", onChanged: () => changed++ });
  await w.press("Withdraw the team");
  await w.press("Withdraw Break Point");
  assert.equal(changed, 0);
  assert.deepEqual(
    w.said().map((s) => [s.props.text, s.props.tone]),
    [[OFFLINE, "error"]],
  );
  assert.deepEqual(cardOrder(w.render()), ["CardHeader", "CardFooter", "CardContent+note"]);
  // Asking again clears the old error.
  await w.press("Withdraw the team");
  assert.deepEqual(w.said(), []);
});

// ---- rename ---------------------------------------------------------------------------------

test("rename: an offline failure shows in the Rename card under its button; a taken name shows on the field only", async () => {
  const { Rename } = await parts;
  fresh({ renameTeam: failed(OFFLINE) });
  const r = mount(Rename, { teamRef: ref, name: "Break Point", onChanged: noop });
  const field = () => all(r.render()).find((e) => kind(e) === "Field");
  (field()?.props.onChangeText as (v: string) => void)("Cue Crew");
  await r.press("Rename the team");
  assert.deepEqual(world.calls, [{ name: "renameTeam", args: ["app-deps", ref, "Cue Crew"] }]);
  assert.deepEqual(
    r.said().map((s) => [s.props.text, s.props.tone]),
    [[OFFLINE, "error"]],
  );
  assert.deepEqual(cardOrder(r.render()), ["CardHeader", "CardContent", "CardFooter", "CardContent+note"]);
  assert.equal(field()?.props.error, null);

  world.answers.renameTeam = () => ({ ok: false, message: "This season already has a team with that name.", field: "name", code: "refused" });
  await r.press("Rename the team");
  assert.equal(field()?.props.error, "This season already has a team with that name.");
  assert.deepEqual(r.said(), []);
});

test("rename: a saved name says so in the card", async () => {
  const { Rename } = await parts;
  fresh({ renameTeam: () => ({ ok: true, data: { ...team([]), name: "Cue Crew" } }) });
  let changed = 0;
  const r = mount(Rename, { teamRef: ref, name: "Break Point", onChanged: () => changed++ });
  (all(r.render()).find((e) => kind(e) === "Field")?.props.onChangeText as (v: string) => void)("Cue Crew");
  await r.press("Rename the team");
  assert.equal(changed, 1);
  assert.deepEqual(r.said().map((s) => s.props.text), ["The team is now Cue Crew."]);
});

// ---- join link ------------------------------------------------------------------------------

test("join link: New link only asks first; Keep the old one sends nothing; Make a new link makes one once", async () => {
  const { JoinLink } = await parts;
  fresh({ newJoinLink: () => ({ ok: true, data: { joinCode: "Zyx_wvu-9876", link: "x", kept: true } }) });
  const j = mount(JoinLink, { teamRef: ref, teamName: "Break Point", joinCode: "Abc_def-1234", onChanged: noop });
  assert.deepEqual(j.labels(), ["Share link", "New link"]);
  await j.press("New link");
  assert.equal(world.calls.length, 0, "the first press must not replace the link");
  assert.deepEqual(j.labels(), ["Make a new link", "Keep the old one"]);
  assert.match(words(j.render()), /old link stops working/);
  await j.press("Keep the old one");
  assert.equal(world.calls.length, 0);
  await j.press("New link");
  await j.press("Make a new link");
  assert.deepEqual(world.calls, [{ name: "newJoinLink", args: ["app-deps", ref] }]);
  assert.deepEqual(j.said().map((s) => s.props.text), ["New join link made. The old one no longer works."]);
});

test("join link: a failure shows in the Join link card, under its buttons", async () => {
  const { JoinLink } = await parts;
  fresh({ newJoinLink: failed(OFFLINE) });
  const j = mount(JoinLink, { teamRef: ref, teamName: "Break Point", joinCode: null, onChanged: noop });
  assert.deepEqual(j.labels(), ["New link"]);
  await j.press("New link");
  await j.press("Make a new link");
  assert.deepEqual(
    j.said().map((s) => [s.props.text, s.props.tone]),
    [[OFFLINE, "error"]],
  );
  assert.deepEqual(cardOrder(j.render()), ["CardHeader", "CardFooter", "CardContent+note"]);
});

// ---- roster ---------------------------------------------------------------------------------

test("roster: Remove shows only where the rules allow it (never the only captain, never a finished season)", async () => {
  const { Roster } = await parts;
  fresh();
  const one = [cap(R1, "Ana"), pl(R2, "Bo"), pl(R3, "Cy")];
  const r = mount(Roster, { teamRef: ref, team: team(one), seasonStatus: "running", myRosterId: R1, onChanged: noop });
  assert.deepEqual(r.labels(), ["Make captain", "Remove", "Make captain", "Remove"], "the only captain gets no Make player and no Remove");
  assert.match(words(r.render()), /The team's only captain/);
  const done = mount(Roster, { teamRef: ref, team: team(one), seasonStatus: "done", myRosterId: R1, onChanged: noop });
  assert.deepEqual(done.labels(), ["Make captain", "Make captain"]);
  const two = [cap(R1, "Ana"), cap(R2, "Bo")];
  const both = mount(Roster, { teamRef: ref, team: team(two), seasonStatus: "open", myRosterId: R1, onChanged: noop });
  assert.deepEqual(both.labels(), ["Make player", "Remove", "Make player", "Remove"]);
  assert.match(words(both.render()), /needs the captain code from you/);
});

test("roster: Remove only asks first; Keep sends nothing; the second press removes that player once", async () => {
  const { Roster } = await parts;
  fresh({ removePlayer: () => ({ ok: true, data: undefined }) });
  let changed = 0;
  const r = mount(Roster, { teamRef: ref, team: team([cap(R1, "Ana"), pl(R2, "Bo")]), seasonStatus: "running", myRosterId: R1, onChanged: () => changed++ });
  await r.press("Remove");
  assert.equal(world.calls.length, 0, "the first press must not remove anyone");
  assert.deepEqual(r.labels(), ["Remove Bo", "Keep"]);
  assert.match(words(r.render()), /Take Bo off Break Point\?/);
  await r.press("Keep");
  assert.equal(world.calls.length, 0);
  await r.press("Remove");
  await r.press("Remove Bo");
  assert.deepEqual(world.calls, [{ name: "removePlayer", args: ["app-deps", ref, R2] }]);
  assert.equal(changed, 1);
  assert.deepEqual(r.said().map((s) => s.props.text), ["Bo is off the roster."]);
});

test("roster: a refused role change or removal shows on that player's row", async () => {
  const { Roster } = await parts;
  const refused = "Hand the captain role to a teammate before you leave.";
  fresh({ setPlayerRole: failed(refused, "refused"), removePlayer: failed(OFFLINE) });
  let changed = 0;
  const r = mount(Roster, { teamRef: ref, team: team([cap(R1, "Ana"), pl(R2, "Bo"), pl(R3, "Cy")]), seasonStatus: "running", myRosterId: R1, onChanged: () => changed++ });
  const rowOf = (said: El) => {
    const rows = all(r.render()).filter((e) => kind(e) === "View" && typeof e.props.className === "string" && e.props.className.includes("border-b"));
    return rows.findIndex((row) => all(row).some((e) => kind(e) === "Said" && e.props.text === said.props.text));
  };
  const firstRole = all(r.render()).filter((e) => kind(e) === "Button")[2]; // Cy's Make captain
  assert.equal(words(firstRole.props.children), "Make captain");
  (firstRole.props.onPress as () => unknown)();
  await settle();
  await settle();
  assert.deepEqual(world.calls, [{ name: "setPlayerRole", args: ["app-deps", ref, R3, "captain"] }]);
  const [roleNote] = r.said();
  assert.deepEqual([roleNote.props.text, roleNote.props.tone], [refused, "error"]);
  assert.equal(rowOf(roleNote), 2, "on Cy's row");

  await r.press("Remove");
  await r.press("Remove Bo");
  const [removeNote] = r.said();
  assert.deepEqual([removeNote.props.text, removeNote.props.tone], [OFFLINE, "error"]);
  assert.equal(rowOf(removeNote), 1, "on Bo's row");
  assert.equal(changed, 0);
});

test("the tools section has no shared result line above the roster any more", async () => {
  const { CaptainTools } = await parts;
  const tree = CaptainTools({ teamRef: ref, team: team([cap(R1, "Ana")]), seasonStatus: "running", joinCode: null, myRosterId: R1, onChanged: noop });
  assert.deepEqual(
    all(tree).filter((e) => kind(e) === "Said"),
    [],
  );
});

// ---- league QA minors m5, m6, m8 (qa-next-b) ------------------------------------------------

test("m8: each player's role is a badge (captain filled, player outlined), not bare text", async () => {
  const { Roster } = await parts;
  fresh();
  const r = mount(Roster, { teamRef: ref, team: team([cap(R1, "Ana"), pl(R2, "Bo")]), seasonStatus: "running", myRosterId: null, onChanged: noop });
  const badges = all(r.render()).filter((e) => kind(e) === "Badge");
  assert.deepEqual(
    badges.map((b) => [words(b.props.children), b.props.variant]),
    [
      ["Captain", "default"],
      ["Player", "outline"],
    ],
  );
});

test("m8: Remove on each row is an outlined danger button (red edge and words); only its confirm is solid red", async () => {
  const { Roster } = await parts;
  fresh();
  const r = mount(Roster, { teamRef: ref, team: team([cap(R1, "Ana"), pl(R2, "Bo")]), seasonStatus: "running", myRosterId: null, onChanged: noop });
  const button = (label: string) => all(r.render()).find((e) => kind(e) === "Button" && words(e.props.children) === label);
  const row = button("Remove");
  assert.ok(row, "Remove is still a button on the row");
  assert.equal(row.props.variant, "outline", "no solid red block on every row");
  assert.match(String(row.props.className), /\bborder-destructive\b/, "a red edge, so it reads as a danger button");
  const label = all(row.props.children).find((e) => kind(e) === "Text");
  assert.match(String(label?.props.className), /\btext-destructive\b/, "red words");
  assert.equal(row.props.size, "sm");
  assert.equal(button("Make captain")?.props.variant, "outline", "the role change stays a plain outline button");
  assert.doesNotMatch(String(button("Make captain")?.props.className ?? ""), /destructive/);
  await r.press("Remove");
  assert.equal(button("Remove Bo")?.props.variant, "destructive", "the confirm step keeps the solid red");
});

test("m5: the row this phone joined as says so by name; its confirm never says 'yourself' beside a name", async () => {
  const { Roster } = await parts;
  fresh({ removePlayer: () => ({ ok: true, data: undefined }) });
  // A shared phone: the captain (Ana) also joined Bo here, so this phone's roster place is Bo's.
  const r = mount(Roster, { teamRef: ref, team: team([cap(R1, "Ana"), pl(R2, "Bo")]), seasonStatus: "running", myRosterId: R2, onChanged: noop });
  const text = () => words(r.render());
  assert.match(text(), /Bo \(on this phone\)/);
  assert.doesNotMatch(text(), /\(you\)/);
  await r.press("Remove");
  assert.deepEqual(r.labels(), ["Remove Bo", "Keep"]);
  assert.match(text(), /Take Bo off Break Point\? Bo joined on this phone\./);
  assert.match(text(), /The captain code stays on this phone\./);
  assert.doesNotMatch(text(), /yourself/);
  await r.press("Remove Bo");
  assert.deepEqual(world.calls, [{ name: "removePlayer", args: ["app-deps", ref, R2] }]);
});

test("m6: the web build has a Copy link button that copies the join link and says so", async () => {
  const { JoinLink } = await parts;
  fresh();
  world.os = "web";
  const j = mount(JoinLink, { teamRef: ref, teamName: "Break Point", joinCode: "Abc_def-1234", onChanged: noop });
  assert.deepEqual(j.labels(), ["Share link", "Copy link", "New link"]);
  await j.press("Copy link");
  assert.equal(world.copied.length, 1);
  assert.match(world.copied[0], /^https:\/\/[^/]+\/leagues\/team\/join#Abc_def-1234$/);
  assert.deepEqual(world.shared, [], "Copy never opens the share sheet");
  assert.deepEqual(j.said().map((s) => s.props.text), ["Link copied. Paste it to your team."]);

  world.copyAnswer = "failed";
  await j.press("Copy link");
  assert.deepEqual(j.said().map((s) => s.props.text), ["Couldn't copy it here. Select the link above and copy it."]);
});

test("m6: on the web, Share with no share sheet copies the link instead of only saying to", async () => {
  const { JoinLink } = await parts;
  fresh();
  world.os = "web";
  world.noShareSheet = true;
  const j = mount(JoinLink, { teamRef: ref, teamName: "Break Point", joinCode: "Abc_def-1234", onChanged: noop });
  await j.press("Share link");
  assert.equal(world.copied.length, 1);
  assert.match(world.copied[0], /#Abc_def-1234$/);
  assert.deepEqual(j.said().map((s) => s.props.text), ["Link copied. Paste it to your team."]);
});

test("m6: on the web, closing the share sheet copies nothing and says nothing", async () => {
  const { JoinLink } = await parts;
  fresh();
  world.os = "web";
  world.shareClosed = true;
  const j = mount(JoinLink, { teamRef: ref, teamName: "Break Point", joinCode: "Abc_def-1234", onChanged: noop });
  await j.press("Share link");
  assert.deepEqual(world.copied, [], "a closed share sheet is not a reason to copy");
  assert.deepEqual(j.said(), [], "and no 'Link copied'");
  // An earlier result goes too: the person just pressed Share, so an old "Link copied" would mislead.
  await j.press("Copy link");
  assert.equal(world.copied.length, 1);
  await j.press("Share link");
  assert.equal(world.copied.length, 1);
  assert.deepEqual(j.said(), []);
});

test("m6: a phone shows no Copy link (no clipboard without expo-clipboard); a fresh link is never copyable before it exists", async () => {
  const { JoinLink } = await parts;
  fresh();
  const j = mount(JoinLink, { teamRef: ref, teamName: "Break Point", joinCode: "Abc_def-1234", onChanged: noop });
  assert.deepEqual(j.labels(), ["Share link", "New link"]);
  world.os = "web";
  const none = mount(JoinLink, { teamRef: ref, teamName: "Break Point", joinCode: null, onChanged: noop });
  assert.deepEqual(none.labels(), ["New link"]);
});

// Decision 0048 D-N03 (Reviewer, PR 402): taking off or stepping down any captain gives the team a
// new captain code. The roster shows it this once with Copy and Done; the page reads again with it.
const NEW_CODE = "1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e";
const codeText = (tree: unknown) => all(tree).filter((e) => e.props["aria-label"] === "The team's new captain code").map((e) => words(e.props.children));

test("roster: removing a captain shows the new code once, with Copy and Done; the page reads again with it", async () => {
  const { Roster } = await parts;
  fresh({ removePlayer: () => ({ ok: true, data: { captainCode: NEW_CODE, kept: true } }) });
  const changes: unknown[] = [];
  const r = mount(Roster, { teamRef: ref, team: team([cap(R1, "Ana"), cap(R2, "Bo")]), seasonStatus: "running", myRosterId: R2, onChanged: (c: unknown) => changes.push(c) });
  assert.deepEqual(codeText(r.render()), [], "no code before anything happens");
  await r.press("Remove");
  await r.press("Remove Ana");
  assert.deepEqual(changes, [{ kind: "removed", rosterId: R1 }], "kept on this phone: the page reads again with the new code at once");
  assert.deepEqual(codeText(r.render()), [NEW_CODE]);
  const said = words(r.render());
  assert.match(said, /Ana was a captain, so the team has a new captain code\. The old code, and any phone or account that used it, no longer runs the team\./);
  assert.match(said, /This device uses the new code now\. Pass it to your other captains: it's shown here this once\./);
  await r.press("Copy code");
  assert.deepEqual(world.copied, [NEW_CODE]);
  assert.ok(r.said().some((x) => x.props.text === "New captain code copied."));
  await r.press("Done");
  assert.deepEqual(codeText(r.render()), [], "gone on Done");
  assert.equal(changes.length, 1, "Done reads nothing more");
});

test("roster: a new code this phone couldn't keep stays on screen until Done, and only then does the page read again", async () => {
  const { Roster } = await parts;
  fresh({ removePlayer: () => ({ ok: true, data: { captainCode: NEW_CODE, kept: false } }) });
  const changes: unknown[] = [];
  const r = mount(Roster, { teamRef: ref, team: team([cap(R1, "Ana"), cap(R2, "Bo")]), seasonStatus: "running", myRosterId: null, onChanged: (c: unknown) => changes.push(c) });
  await r.press("Remove");
  await r.press("Remove Ana");
  assert.deepEqual(changes, [], "reading again with the old code would take the code off the screen");
  assert.deepEqual(codeText(r.render()), [NEW_CODE]);
  assert.match(words(r.render()), /This device couldn't keep the new code\. Copy it now: it's shown here this once\./);
  await r.press("Done");
  assert.deepEqual(changes, [{ kind: "removed", rosterId: R1 }]);
  assert.deepEqual(codeText(r.render()), []);
  // An ordinary player's removal shows no code.
  fresh({ removePlayer: () => ({ ok: true, data: undefined }) });
  const plain = mount(Roster, { teamRef: ref, team: team([cap(R1, "Ana"), pl(R2, "Bo")]), seasonStatus: "running", myRosterId: null, onChanged: noop });
  await plain.press("Remove");
  await plain.press("Remove Bo");
  assert.deepEqual(codeText(plain.render()), []);
});

test("roster: stepping a captain down shows the new code once; the page gets the server's team, at once when kept, else on Done", async () => {
  const { Roster } = await parts;
  const after = team([pl(R1, "Ana"), cap(R2, "Bo")]);
  for (const kept of [true, false]) {
    fresh({ setPlayerRole: () => ({ ok: true, data: { team: after, newCode: { captainCode: NEW_CODE, kept } } }) });
    const changes: unknown[] = [];
    const r = mount(Roster, { teamRef: ref, team: team([cap(R1, "Ana"), cap(R2, "Bo")]), seasonStatus: "running", myRosterId: R2, onChanged: (c: unknown) => changes.push(c) });
    await r.press("Make player");
    assert.deepEqual(world.calls.at(-1), { name: "setPlayerRole", args: ["app-deps", ref, R1, "player"] });
    assert.deepEqual(codeText(r.render()), [NEW_CODE]);
    assert.match(words(r.render()), /Ana is no longer a captain, so the team has a new captain code\./);
    assert.deepEqual(changes, kept ? [{ kind: "team", team: after }] : [], `kept ${kept}`);
    await r.press("Done");
    assert.deepEqual(changes, [{ kind: "team", team: after }]);
    assert.deepEqual(codeText(r.render()), []);
  }
  // Making a captain shows no code.
  fresh({ setPlayerRole: () => ({ ok: true, data: { team: team([cap(R1, "Ana"), cap(R2, "Bo")]) } }) });
  const up = mount(Roster, { teamRef: ref, team: team([cap(R1, "Ana"), pl(R2, "Bo")]), seasonStatus: "running", myRosterId: null, onChanged: noop });
  await up.press("Make captain");
  assert.deepEqual(codeText(up.render()), []);
});

test("leave card: a captain who left sees the new code only to pass on (no 'this device uses it'), with Copy and Done", async () => {
  const { NewCodeCard } = await parts;
  fresh();
  let done = 0;
  const c = mount(NewCodeCard, { code: NEW_CODE, said: CARRY_WORDS.captainLeft, kept: null, onDone: () => void done++ });
  assert.deepEqual(codeText(c.render()), [NEW_CODE]);
  const said = words(c.render());
  assert.ok(said.includes(CARRY_WORDS.captainLeft));
  assert.doesNotMatch(said, /This device/);
  await c.press("Copy code");
  assert.deepEqual(world.copied, [NEW_CODE]);
  await c.press("Done");
  assert.equal(done, 1);
  // The team screen's Leave: a code in the answer is shown on this card before going back to the list.
  const screen = readFileSync(join(here, "app/leagues/team/[leagueId]/[seasonId]/[teamId].tsx"), "utf8");
  assert.match(screen, /if \(out\.data\) return setPassOn\(out\.data\.passOn\);\s*router\.replace\("\/leagues" as Href\);/);
  assert.match(screen, /<NewCodeCard code=\{passOn\} said=\{CARRY_WORDS\.captainLeft\} kept=\{null\} onDone=\{\(\) => router\.replace\("\/leagues" as Href\)\} \/>/);
});
