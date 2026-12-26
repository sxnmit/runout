// PR 368 UI QA (qa-next-b): what the captain's tools and the register and join forms do on the
// screen right after a step.
//   M2: a rename, role change, removal or new join link shows the server's answer at once, so
//       the old name, role, removed row or dead link is never on screen (and never shared).
//   M3: the New link confirm wraps at the card's width.
//   m1: the web build takes a league link from the site it runs on.
//   m2: a field's error goes while it is being fixed; each error shows once.
//   m3: a season that has started offers the season, not Try again.
//   m4: My leagues says the team was withdrawn.
//   m7: confirm steps bring themselves into view.
//
// The screens are compiled with TypeScript and run with a tiny useState (each part's state kept
// between renders) and elements as plain { type, props } objects; the kit, calls and stores
// are stand-ins, and the rules files (captain.ts, invite.ts, view.ts, domain) are the real ones.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { CARRY_WORDS } from "@runout/domain/league-carry";
import { addEdit, applyChange, leftWords, shownTeam, WITHDRAWN_HREF, type Edits } from "../components/leagues/captain.ts";
import { leagueLinkFrom } from "../components/leagues/invite.ts";
import { reveal } from "../components/leagues/reveal.ts";
import type { RosterEntry, TeamView } from "../components/leagues/types.ts";
import { withoutError } from "../components/leagues/view.ts";
import { linkHosts } from "../lib/links.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const L = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const T = "33333333-3333-4333-8333-333333333333";
const R1 = "88888888-8888-4888-8888-888888888888";
const R2 = "99999999-9999-4999-8999-999999999999";
const ref = { leagueId: L, seasonId: S, teamId: T };
const OLD = "Old_join-1234";
const NEW = "New_join-5678";

const cap = (id: string, name: string): RosterEntry => ({ id, name, role: "captain" });
const pl = (id: string, name: string): RosterEntry => ({ id, name, role: "player" });
const team = (over: Partial<TeamView> = {}): TeamView => ({ id: T, seasonId: S, divisionId: "d", name: "Break Point", withdrawn: false, roster: [cap(R1, "Ana"), pl(R2, "Bo")], ...over });

// ---- the harness ----------------------------------------------------------------------------

type El = { type: unknown; props: Record<string, unknown> };
type Call = { name: string; args: unknown[] };
type Hooks = { slots: unknown[]; i: number };
type World = {
  hooks: Hooks | null;
  calls: Call[];
  answers: Record<string, (args: unknown[]) => unknown>;
  pushed: unknown[];
  replaced: unknown[];
  shared: unknown[];
  load: unknown;
  /** Platform.OS for the next render. */
  os: string;
  /** How Share.share answers: opens the sheet, rejects as a closed sheet (AbortError), or as a browser with none. */
  shareSheet: "opens" | "closed" | "none";
  /** What each copyText call got, and what it answers. */
  copied: string[];
  copyAnswer: "copied" | "failed";
};
const world: World = { hooks: null, calls: [], answers: {}, pushed: [], replaced: [], shared: [], load: null, os: "ios", shareSheet: "opens", copied: [], copyAnswer: "copied" };
(globalThis as unknown as { __fix368b: World }).__fix368b = world;
const W = "globalThis.__fix368b";

const nothing = (names: string[]) => names.map((n) => `export function ${n}() { return null; }`).join("\n");
const recorded = (names: string[]) =>
  names
    .map((n) => `export async function ${n}(...args) { ${W}.calls.push({ name: "${n}", args }); const a = ${W}.answers["${n}"]; if (!a) throw new Error("no answer set for ${n}"); return a(args); }`)
    .join("\n");
const real = (file: string) => pathToFileURL(join(here, file)).href;

const COMMON: Record<string, string> = {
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
  if (${W}.shareSheet === "closed") throw Object.assign(new Error("Share canceled"), { name: "AbortError" });
  if (${W}.shareSheet === "none") throw new Error("Share is not supported in this browser");
  ${W}.shared.push(m);
} };`,
  "@/lib/copy-text": `export async function copyText(t) { ${W}.copied.push(t); return ${W}.copyAnswer; }`,
  "expo-router": `export const router = { push: (p) => { ${W}.pushed.push(p); }, replace: (p) => { ${W}.replaced.push(p); } };
export function useLocalSearchParams() { return {}; }`,
  "@/components/ui/button": nothing(["Button"]),
  "@/components/ui/card": nothing(["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent", "CardFooter"]),
  "@/components/ui/text": nothing(["Text"]),
  "@/components/screen": nothing(["Screen"]),
};

const dir = mkdtempSync(join(tmpdir(), "fix-368b-"));
after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;

/** Compiles one screen file with these stand-ins and real files, and adds `exports` to its exports. */
async function loadFile<T>(file: string, stubs: Record<string, string>, reals: Record<string, string>, exports: string[]): Promise<T> {
  const src = readFileSync(join(here, file), "utf8");
  const out = ts.transpileModule(src, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: false },
  }).outputText;
  const all = { ...COMMON, ...stubs };
  const unknown: string[] = [];
  const code = out.replace(/from\s+["']([^"']+)["']/g, (_m, spec: string) => {
    if (reals[spec]) return `from ${JSON.stringify(reals[spec])}`;
    if (all[spec] !== undefined) {
      const stub = join(dir, `stub-${n++}.mjs`);
      writeFileSync(stub, all[spec]);
      return `from ${JSON.stringify(pathToFileURL(stub).href)}`;
    }
    unknown.push(spec);
    return `from ${JSON.stringify(spec)}`;
  });
  assert.deepEqual(unknown, [], `${file} imports something this test doesn't know`);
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
  if (isEl(node)) return Object.values(node.props).map(words).join(" ");
  return "";
}
/** A button's label: the text of its children only (a Text's className is not part of it). */
function label(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(label).join("");
  if (isEl(node)) return label(node.props.children);
  return "";
}
const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
};

type Part = (props: Record<string, unknown>) => unknown;

function mount(part: Part, props: Record<string, unknown>) {
  const hooks: Hooks = { slots: [], i: 0 };
  const render = () => {
    world.hooks = hooks;
    hooks.i = 0;
    return part(props);
  };
  const buttons = () => all(render()).filter((e) => kind(e) === "Button");
  const labels = () => buttons().map((b) => label(b.props.children).trim());
  const field = (label: string) => all(render()).find((e) => kind(e) === "Field" && e.props.label === label);
  return {
    render,
    labels,
    field,
    type(label: string, v: string) {
      const f = field(label);
      assert.ok(f, `no "${label}" field`);
      (f.props.onChangeText as (v: string) => void)(v);
    },
    async press(name: string) {
      const b = buttons().find((x) => label(x.props.children).trim() === name);
      assert.ok(b, `no "${name}" button; there are: ${labels().join(", ")}`);
      assert.notEqual(b.props.disabled, true, `"${name}" is disabled`);
      (b.props.onPress as () => unknown)();
      await settle();
    },
    /** Every error text on screen: field errors and Said lines. */
    errors(): string[] {
      const els = all(render());
      return [
        ...els.filter((e) => kind(e) === "Field" && e.props.error).map((e) => String(e.props.error)),
        ...els.filter((e) => kind(e) === "Said" && e.props.text && e.props.tone === "error").map((e) => String(e.props.text)),
      ];
    },
  };
}

function fresh(answers: World["answers"] = {}) {
  world.calls = [];
  world.answers = answers;
  world.pushed = [];
  world.replaced = [];
  world.shared = [];
  world.os = "ios";
  world.shareSheet = "opens";
  world.copied = [];
  world.copyAnswer = "copied";
}

// ---- the captain's tools --------------------------------------------------------------------

type Tools = { Roster: Part; JoinLink: Part; Rename: Part; Withdraw: Part };
const tools = loadFile<Tools>(
  "components/leagues/captain-tools.tsx",
  {
    "./parts.tsx": nothing(["Field", "Said"]),
    "./app-deps.ts": `export const appLeagueDeps = () => "app-deps";`,
    "./calls.ts": recorded(["newJoinLink", "removePlayer", "renameTeam", "setPlayerRole", "withdrawTeam"]),
    "./reveal-view.tsx": `export function Reveal() { return null; }`,
    "@/components/finder/badge": nothing(["Badge"]),
  },
  {
    "./captain.ts": real("components/leagues/captain.ts"),
    "./invite.ts": real("components/leagues/invite.ts"),
    "./join-link-share.ts": real("components/leagues/join-link-share.ts"),
    "@runout/domain/league": import.meta.resolve("@runout/domain/league"),
    "@runout/domain/league-carry": import.meta.resolve("@runout/domain/league-carry") },
  ["Roster", "JoinLink", "Rename", "Withdraw"],
);

// M2 ------------------------------------------------------------------------------------------

test("M2: each change shows the server's answer on the screen at once, before any read again", () => {
  const was = team();
  const renamed = team({ name: "Cue Crew" });
  assert.equal(applyChange(was, { kind: "team", team: renamed }).name, "Cue Crew");
  const promoted = team({ roster: [cap(R1, "Ana"), cap(R2, "Bo")] });
  assert.equal(applyChange(was, { kind: "team", team: promoted }).roster[1].role, "captain");
  assert.deepEqual(
    applyChange(was, { kind: "removed", rosterId: R2 }).roster.map((r) => r.id),
    [R1],
  );
  assert.equal(applyChange(was, { kind: "withdrawn" }).withdrawn, true);
  assert.equal(applyChange(was, { kind: "join-code", joinCode: NEW }), was);

  // Two changes before the read lands both show; the fresh read (a new object) replaces them.
  let edits: Edits = null;
  edits = addEdit(edits, was, { kind: "team", team: renamed });
  edits = addEdit(edits, was, { kind: "removed", rosterId: R2 });
  const now = shownTeam(was, edits);
  assert.deepEqual([now.name, now.roster.length], ["Cue Crew", 1]);
  const read = team({ name: "Read Name" });
  assert.equal(shownTeam(read, edits), read, "a fresh read wins over older edits");
});

test("M2: the team page hook applies a change at once and drops it once the page reads again", async () => {
  const { useCaptainEdits } = await loadFile<{ useCaptainEdits: (t: TeamView | null) => { team: TeamView | null; apply(c: unknown): void } }>(
    "components/leagues/use-captain-edits.ts",
    {},
    { "./captain.ts": real("components/leagues/captain.ts") },
    [],
  );
  const hooks: Hooks = { slots: [], i: 0 };
  const use = (t: TeamView | null) => {
    world.hooks = hooks;
    hooks.i = 0;
    return useCaptainEdits(t);
  };
  const was = team();
  use(was).apply({ kind: "team", team: team({ name: "Cue Crew" }) });
  assert.equal(use(was).team?.name, "Cue Crew", "the heading shows the new name before the read");
  use(was).apply({ kind: "removed", rosterId: R2 });
  assert.deepEqual(
    use(was).team?.roster.map((r) => r.name),
    ["Ana"],
  );
  const read = team({ name: "Cue Crew", roster: [cap(R1, "Ana")] });
  assert.equal(use(read).team, read);
  assert.equal(use(null).team, null);
});

test("M2: the team page shows the edited team in the heading and the tools, and applies each change", () => {
  const src = readFileSync(join(here, "app/leagues/team/[leagueId]/[seasonId]/[teamId].tsx"), "utf8");
  assert.match(src, /useCaptainEdits\(load\.state === "ready" && load\.data\.captain\.kind === "tools" \? load\.data\.captain\.team : null\)/);
  assert.match(src, /const roster = tools\.kind === "tools" \? \(edits\.team \?\? tools\.team\) : null;/, "the heading's name comes from the edited team");
  assert.match(src, /team=\{edits\.team \?\? tools\.team\}/);
  assert.match(src, /onChanged=\{\(change\) => \{\s*edits\.apply\(change\);\s*again\(\);/);
});

test("M2: rename, role change and removal hand the page the server's answer", async () => {
  const { Rename, Roster } = await tools;
  const renamed = team({ name: "Cue Crew" });
  const promoted = team({ roster: [cap(R1, "Ana"), cap(R2, "Bo")] });
  fresh({ renameTeam: () => ({ ok: true, data: renamed }), setPlayerRole: () => ({ ok: true, data: { team: promoted } }), removePlayer: () => ({ ok: true, data: undefined }) });
  const changes: unknown[] = [];
  const onChanged = (c: unknown) => changes.push(c);
  const r = mount(Rename, { teamRef: ref, name: "Break Point", onChanged });
  r.type("Team name", "Cue Crew");
  await r.press("Rename the team");
  const ro = mount(Roster, { teamRef: ref, team: team(), seasonStatus: "running", myRosterId: R1, onChanged });
  await ro.press("Make captain");
  await ro.press("Remove");
  await ro.press("Remove Bo");
  assert.deepEqual(changes, [
    { kind: "team", team: renamed },
    { kind: "team", team: promoted },
    { kind: "removed", rosterId: R2 },
  ]);
});

test("M2: after New link the card shows only the new link, and Share sends the new one", async () => {
  const { JoinLink } = await tools;
  let finish: (v: unknown) => void = () => {};
  fresh({ newJoinLink: () => new Promise((r) => (finish = r)) });
  const changes: unknown[] = [];
  const j = mount(JoinLink, { teamRef: ref, teamName: "Break Point", joinCode: OLD, onChanged: (c: unknown) => changes.push(c) });
  assert.match(words(j.render()), new RegExp(OLD));
  await j.press("New link");
  await j.press("Make a new link");
  assert.ok(!j.labels().includes("Share link"), "no Share while the new link is being made");
  finish({ ok: true, data: { joinCode: NEW, link: `https://x/#${NEW}`, kept: true } });
  await settle();
  // The page hasn't read again yet (joinCode prop is still the old one).
  const shown = words(j.render());
  assert.match(shown, new RegExp(NEW));
  assert.doesNotMatch(shown, new RegExp(OLD), "the dead link is gone at once");
  await j.press("Share link");
  assert.equal(world.shared.length, 1);
  assert.match(JSON.stringify(world.shared[0]), new RegExp(NEW));
  assert.doesNotMatch(JSON.stringify(world.shared[0]), new RegExp(OLD));
  assert.deepEqual(changes, [{ kind: "join-code", joinCode: NEW }]);
});

test("M2: a failed New link keeps the old (still working) link", async () => {
  const { JoinLink } = await tools;
  fresh({ newJoinLink: () => ({ ok: false, message: "offline", field: null, code: "offline" }) });
  const j = mount(JoinLink, { teamRef: ref, teamName: "Break Point", joinCode: OLD, onChanged: () => assert.fail("nothing changed") });
  await j.press("New link");
  await j.press("Make a new link");
  assert.match(words(j.render()), new RegExp(OLD));
});

// M3 and m7 -----------------------------------------------------------------------------------

const revealOf = (tree: unknown, name: string) =>
  all(tree).find((e) => kind(e) === "Reveal" && all(e.props.children).some((b) => kind(b) === "Button" && label(b.props.children).trim() === name));

test("M3: the New link question wraps at the card's width (its block fills the footer row)", async () => {
  const { JoinLink } = await tools;
  fresh();
  const j = mount(JoinLink, { teamRef: ref, teamName: "Break Point", joinCode: OLD, onChanged: () => {} });
  await j.press("New link");
  const block = revealOf(j.render(), "Make a new link");
  assert.ok(block, "the confirm is one block");
  assert.match(String(block.props.className), /\bw-full\b/);
  assert.match(words(block), /old link stops working at once/, "the question sits inside that block");
});

test("m7: Remove, Withdraw and New link confirms bring themselves into view", async () => {
  const { Roster, Withdraw, JoinLink } = await tools;
  fresh();
  const ro = mount(Roster, { teamRef: ref, team: team(), seasonStatus: "running", myRosterId: R1, onChanged: () => {} });
  await ro.press("Remove");
  assert.ok(revealOf(ro.render(), "Remove Bo"), "remove confirm");
  assert.ok(revealOf(ro.render(), "Keep"));
  const w = mount(Withdraw, { teamRef: ref, teamName: "Break Point", seasonStatus: "running", onChanged: () => {} });
  await w.press("Withdraw the team");
  assert.ok(revealOf(w.render(), "Withdraw Break Point"), "withdraw confirm");
  const j = mount(JoinLink, { teamRef: ref, teamName: "Break Point", joinCode: OLD, onChanged: () => {} });
  await j.press("New link");
  assert.ok(revealOf(j.render(), "Keep the old one"), "new link confirm");

  const page = readFileSync(join(here, "app/leagues/team/[leagueId]/[seasonId]/[teamId].tsx"), "utf8");
  assert.match(page, /<Reveal className="max-w-full flex-row flex-wrap gap-2">\s*<Button variant="destructive" className=\{WRAP\} onPress=\{leave\}/, "leave confirm too");
});

test("m7: reveal scrolls the least it can, and does nothing where a node can't scroll", () => {
  const asked: unknown[] = [];
  reveal({ scrollIntoView: (o: unknown) => asked.push(o) });
  assert.deepEqual(asked, [{ block: "nearest", behavior: "smooth" }]);
  reveal(null);
  reveal({});
  const view = readFileSync(join(here, "components/leagues/reveal-view.tsx"), "utf8");
  assert.match(view, /useEffect\(\(\) => \{\s*reveal\(ref\.current\);\s*\}, \[\]\);/, "on first show");
  assert.match(view, /<View ref=\{ref\} className=\{className\}>/);
});

// m4 ------------------------------------------------------------------------------------------

test("m4: a team withdrawn before the start lands on My leagues, which says so in fixed words", async () => {
  const { Withdraw } = await tools;
  fresh({ withdrawTeam: () => ({ ok: true, data: { removed: true } }) });
  const w = mount(Withdraw, { teamRef: ref, teamName: "Break Point", seasonStatus: "open", onChanged: () => {} });
  await w.press("Withdraw the team");
  await w.press("Withdraw Break Point");
  assert.deepEqual(world.replaced, [WITHDRAWN_HREF]);
  assert.equal(WITHDRAWN_HREF, "/leagues?said=withdrawn");
  assert.match(leftWords("withdrawn") ?? "", /withdrawn/);
  for (const other of [undefined, "", "Hacked text", ["withdrawn"]]) assert.equal(leftWords(other), null, String(other));
  const mine = readFileSync(join(here, "app/leagues/index.tsx"), "utf8");
  assert.match(mine, /const left = leftWords\(useLocalSearchParams<\{ said\?: string \}>\(\)\.said\);/);
  assert.match(mine, /\{left \? \(\s*<Card role="status">/);
});

// m1 ------------------------------------------------------------------------------------------

test("m1: a league link from the app's own web site works, a look-alike doesn't", () => {
  const preview = linkHosts("https://runout-dev-git-preview-qa-next-sanmits-projects.vercel.app");
  assert.deepEqual(leagueLinkFrom(`https://runout-dev-git-preview-qa-next-sanmits-projects.vercel.app/leagues/${L}`, preview), { leagueId: L, seasonId: null });
  assert.deepEqual(leagueLinkFrom(`https://runout-dev.vercel.app/leagues/${L}/${S}`, preview), { leagueId: L, seasonId: S }, "the claimed host still works");
  assert.equal(leagueLinkFrom(`https://runout-dev.vercel.app.evil.example/leagues/${L}`, preview), null);
  assert.equal(leagueLinkFrom(`https://evil.example/leagues/${L}`, preview), null);
  // A local http dev server is not a link host.
  assert.equal(leagueLinkFrom(`http://192.168.1.4:8081/leagues/${L}`, linkHosts("http://192.168.1.4:8081")), null);
});

// m2 ------------------------------------------------------------------------------------------

test("m2: withoutError drops only that field's error", () => {
  const e = { name: "a", phone: "b" };
  assert.deepEqual(withoutError(e, "name"), { phone: "b" });
  assert.equal(withoutError(e, "email" as "name"), e);
  assert.deepEqual(e, { name: "a", phone: "b" }, "the old object is untouched");
});

type JoinMod = { JoinForm: Part };
const joinForm = loadFile<JoinMod>(
  "components/leagues/join-form.tsx",
  {
    "./parts.tsx": nothing(["Field", "Said"]),
    "./app-deps.ts": `export const appLeagueDeps = () => "app-deps";`,
    "./calls.ts": recorded(["joinTeam"]),
  },
  { "./view.ts": real("components/leagues/view.ts") },
  [],
);

test("m2: join form: an empty send marks every field once; typing clears that field's error; a refused code shows on the field only", async () => {
  const { JoinForm } = await joinForm;
  const dead = "That join link doesn't work. Ask your captain for a new one.";
  fresh({ joinTeam: () => ({ ok: false, message: dead, field: "code", code: "refused" }) });
  const join = (form: unknown) => {
    world.calls.push({ name: "join", args: [form] });
    return world.answers.joinTeam([form]);
  };
  const f = mount(JoinForm, { code: null, onJoined: () => {}, join });
  await f.press("Join the team");
  const empty = f.errors();
  assert.equal(new Set(empty).size, empty.length, `no error shows twice: ${empty.join(" | ")}`);
  assert.ok(f.field("Join code")?.props.error && f.field("Your name")?.props.error && f.field("Phone")?.props.error);
  f.type("Your name", "Riley");
  assert.equal(f.field("Your name")?.props.error, undefined, "the name's error goes while typing");
  assert.ok(f.field("Phone")?.props.error, "the others stay");

  f.type("Join code", "Abc_def-1234");
  f.type("Phone", "416-555-0142");
  await f.press("Join the team");
  assert.equal(f.field("Join code")?.props.error, dead);
  assert.deepEqual(
    f.errors().filter((x) => x === dead),
    [dead],
    "the refusal shows once, on the code field",
  );
  f.type("Join code", "Abc_def-12345");
  assert.equal(f.field("Join code")?.props.error, undefined, "and goes while the new code is typed");
  assert.deepEqual(f.errors(), []);
});

type NewMod = { FindLeague: Part; LeagueForm: Part; TeamForm: Part; Made: Part };
const newTeam = loadFile<NewMod>(
  "app/leagues/team/new.tsx",
  {
    "@/components/leagues/parts": nothing(["Choice", "Field", "Notice", "Said"]),
    "@/components/leagues/app-deps": `export const appLeagueDeps = () => "app-deps";`,
    "@/components/leagues/calls": `${recorded(["registerTeam"])}
export const leagueCalls = () => ({});
export { newTeamProblems } from ${JSON.stringify(real("components/leagues/calls.ts"))};`,
    "@/components/leagues/use-load": `export function useLoad() { return { load: ${W}.load, again: () => {} }; }`,
  },
  {
    "@runout/domain/league": import.meta.resolve("@runout/domain/league"),
    "@/components/leagues/captain": real("components/leagues/captain.ts"),
    "@/components/leagues/invite": real("components/leagues/invite.ts"),
    "@/components/leagues/join-link-share": real("components/leagues/join-link-share.ts"),
    "@/components/leagues/view": real("components/leagues/view.ts"),
  },
  ["FindLeague", "LeagueForm", "TeamForm", "Made"],
);

const season = (status: string) => ({ id: S, name: "Winter 2027", status, divisions: [{ id: "d1", name: "North" }] });
const league = (status: string) => ({ id: L, name: "Thursday 9-Ball", archived: false, seasons: [season(status)] });

test("m2: register form: an empty send marks each field once; typing clears that field; a taken name shows on the field only", async () => {
  const { TeamForm } = await newTeam;
  const taken = "This season already has a team with that name.";
  fresh({ registerTeam: () => ({ ok: false, message: taken, field: "name", code: "refused" }) });
  const lg = league("open");
  const f = mount(TeamForm, { league: lg, seasons: lg.seasons, first: S, onMade: () => {} });
  await f.press("Make the team");
  assert.equal(world.calls.length, 0, "nothing is sent with empty fields");
  const empty = f.errors();
  assert.equal(new Set(empty).size, empty.length, `no error shows twice: ${empty.join(" | ")}`);
  assert.equal(f.field("Team name")?.props.error, "Give the team a name.");
  assert.ok(f.field("Your name (captain)")?.props.error && f.field("Your phone")?.props.error, "every problem at once, not one at a time");
  f.type("Team name", "Corner Pocket Crew");
  assert.equal(f.field("Team name")?.props.error, undefined, "the name's error goes while typing");
  assert.ok(f.field("Your phone")?.props.error);

  f.type("Your name (captain)", "Quinn Tester");
  f.type("Your phone", "416-555-0142");
  await f.press("Make the team");
  assert.equal(world.calls.length, 1);
  assert.deepEqual(
    f.errors().filter((x) => x === taken),
    [taken],
    "a taken name shows once, on the name field",
  );
  f.type("Team name", "Side Pocket Sharks");
  assert.deepEqual(f.errors(), []);
});

test("m2: league link: the error goes while a new link is typed", async () => {
  const { FindLeague } = await newTeam;
  fresh();
  const f = mount(FindLeague, { onFound: () => assert.fail("not a league link") });
  f.type("League link", "https://evil.example/leagues/x");
  await f.press("Find the league");
  assert.ok(f.field("League link")?.props.error);
  f.type("League link", `https://runout-dev.vercel.app/leagues/${L}`);
  assert.equal(f.field("League link")?.props.error, null);
});

// m3 ------------------------------------------------------------------------------------------

test("m3: a season that has started offers the season page, not Try again", async () => {
  const { LeagueForm } = await newTeam;
  fresh();
  world.load = { state: "ready", data: league("running") };
  const f = mount(LeagueForm, { leagueId: L, seasonId: S, onMade: () => {}, onOther: () => {} });
  const notice = all(f.render()).find((e) => kind(e) === "Notice");
  assert.ok(notice);
  assert.match(String(notice.props.text), /isn't taking new teams/);
  assert.equal(notice.props.onRetry, undefined, "no Try again: retrying can't help");
  await f.press("Go to Winter 2027");
  assert.deepEqual(world.pushed, [`/leagues/${L}/${S}`]);

  // No season named and none open: sign-ups may still open, so Try again stays.
  world.load = { state: "ready", data: league("running") };
  const g = mount(LeagueForm, { leagueId: L, seasonId: null, onMade: () => {}, onOther: () => {} });
  assert.equal(typeof all(g.render()).find((e) => kind(e) === "Notice")?.props.onRetry, "function");
});

// PR 382 follow-up: the "team is in" screen copies its join link like the captain's Join link card.

const MADE = { teamName: "Corner Pocket Crew", link: "https://runout-dev.vercel.app/leagues/team/join#Abc_def-1234", captainCode: "Cap_code-5678", kept: true, path: `/leagues/team/${L}/${S}/${T}` };
const saidOf = (tree: unknown) =>
  all(tree)
    .filter((e) => kind(e) === "Said" && e.props.text)
    .map((e) => String(e.props.text));

test("team is in: the web build has Copy link, which copies the join link and says so (or says to copy it by hand)", async () => {
  const { Made } = await newTeam;
  fresh();
  world.os = "web";
  const m = mount(Made, { made: MADE });
  assert.deepEqual(m.labels(), ["Share the join link", "Copy link", "Go to the team page"]);
  await m.press("Copy link");
  assert.deepEqual(world.copied, [MADE.link], "the join link, once");
  assert.deepEqual(world.shared, [], "Copy never opens the share sheet");
  assert.deepEqual(saidOf(m.render()), ["Link copied. Paste it to your team."]);
  world.copyAnswer = "failed";
  await m.press("Copy link");
  assert.deepEqual(saidOf(m.render()), ["Couldn't copy it here. Select the link above and copy it."]);
});

test("team is in: a phone has no Copy link (the link stays selectable); Share opens the sheet with the link", async () => {
  const { Made } = await newTeam;
  fresh();
  const m = mount(Made, { made: MADE });
  assert.deepEqual(m.labels(), ["Share the join link", "Go to the team page"]);
  await m.press("Share the join link");
  assert.equal(world.shared.length, 1);
  assert.match(JSON.stringify(world.shared[0]), /#Abc_def-1234/);
  assert.deepEqual([world.copied, saidOf(m.render())], [[], []]);
});

test("team is in: on the web, Share with no share sheet copies the link; closing the sheet copies nothing", async () => {
  const { Made } = await newTeam;
  fresh();
  world.os = "web";
  world.shareSheet = "none";
  const m = mount(Made, { made: MADE });
  await m.press("Share the join link");
  assert.deepEqual(world.copied, [MADE.link]);
  assert.deepEqual(saidOf(m.render()), ["Link copied. Paste it to your team."]);

  fresh();
  world.os = "web";
  world.shareSheet = "closed";
  const c = mount(Made, { made: MADE });
  await c.press("Share the join link");
  assert.deepEqual(world.copied, [], "a closed share sheet is not a reason to copy");
  assert.deepEqual(saidOf(c.render()), []);
});

// PR 383 review minors (comment 8055232113): the team page's Leave card, drawn and pressed.

type TeamMod = { default: Part; Leave: Part };
const teamPage = loadFile<TeamMod>(
  "app/leagues/team/[leagueId]/[seasonId]/[teamId].tsx",
  {
    "@/components/leagues/parts": nothing(["Field", "Notice", "Said"]),
    "@/components/leagues/app-deps": `export const appLeagueDeps = () => "app-deps";`,
    "@/components/leagues/calls": `${recorded(["leaveTeam", "saveCaptainCode", "sendResult"])}
export const leagueCalls = () => ({});`,
    "@/components/leagues/captain-tools": nothing(["CaptainTools", "NewCodeCard"]),
    "@/components/leagues/reveal-view": `export function Reveal(p) { return { type: "Reveal", props: p }; }`,
    "@/components/leagues/result-form": nothing(["ResultForm"]),
    "@/components/leagues/schedule-list": nothing(["ScheduleList"]),
    "@/components/leagues/use-captain-edits": `export function useCaptainEdits() { return { team: null, apply() {} }; }`,
    "@/components/leagues/use-load": `export function useLoad() { return { load: ${W}.load, again: () => {} }; }`,
    "@/components/finder/badge": nothing(["Badge"]),
    "@/components/leagues/next-season-card": nothing(["NextSeasonTeamCard"]),
    "expo-router": `${COMMON["expo-router"]}
export function Link() { return null; }`,
  },
  {
    "@runout/domain/league": import.meta.resolve("@runout/domain/league"),
    "@/components/leagues/captain": real("components/leagues/captain.ts"),
    "@/components/leagues/view": real("components/leagues/view.ts"),
    "@/components/leagues/next-season": real("components/leagues/next-season.ts"),
    "@runout/domain/league-carry": import.meta.resolve("@runout/domain/league-carry"),
  },
  ["Leave"],
);

const SCHEDULE = { season: { id: S, name: "Winter 2027", status: "running", divisions: [] }, fixtures: [] };
const leaveCard = (tree: unknown) => all(tree).find((e) => kind(e) === "Leave");
const describedAs = (tree: unknown) =>
  all(tree)
    .filter((e) => kind(e) === "CardDescription")
    .map((e) => words(e.props.children));

/** The team page as a phone that holds `held` sees it; with a captain code the roster is `roster`. */
function teamPageWith(held: Record<string, unknown>, roster: TeamView | null) {
  const captain = roster ? { kind: "tools", team: roster, captainCode: "Cap_code-5678" } : { kind: "none" };
  world.load = { state: "ready", data: { schedule: SCHEDULE, held: { ...ref, teamName: "Break Point", role: "player", at: "2027-01-10T20:00:00.000Z", ...held }, captain } };
}

test("leave card: on a player's own phone (no captain code) it names the player saved with the leave code", async () => {
  const { default: TeamScreen } = await teamPage;
  fresh();
  teamPageWith({ rosterId: R2, leaveCode: "Leave_code-1234", playerName: "Bo" }, null);
  assert.equal(leaveCard(mount(TeamScreen, {}).render())?.props.player, "Bo");

  // A shared phone with the captain code: the roster's name now (a captain may have fixed it) wins.
  teamPageWith({ rosterId: R2, leaveCode: "Leave_code-1234", playerName: "Bo", captainCode: "Cap_code-5678", role: "captain" }, team({ roster: [cap(R1, "Ana"), pl(R2, "Bo Chen")] }));
  assert.equal(leaveCard(mount(TeamScreen, {}).render())?.props.player, "Bo Chen");

  // A row the roster no longer has falls back to the saved name; a code saved before names were kept names no one.
  teamPageWith({ rosterId: R2, leaveCode: "Leave_code-1234", playerName: "Bo", captainCode: "Cap_code-5678", role: "captain" }, team({ roster: [cap(R1, "Ana")] }));
  assert.equal(leaveCard(mount(TeamScreen, {}).render())?.props.player, "Bo");
  teamPageWith({ rosterId: R2, leaveCode: "Leave_code-1234" }, null);
  assert.equal(leaveCard(mount(TeamScreen, {}).render())?.props.player, null);

  // No leave code: no card.
  teamPageWith({ playerName: "Bo" }, null);
  assert.equal(leaveCard(mount(TeamScreen, {}).render()), undefined);
});

test("leave card: its words and buttons name the player; the first tap sends nothing, the confirm leaves once", async () => {
  const { Leave } = await teamPage;
  let finish: (v: unknown) => void = () => {};
  fresh({ leaveTeam: () => new Promise((r) => (finish = r)) });
  const m = mount(Leave, { teamRef: ref, name: "Break Point", player: "Bo" });
  assert.deepEqual(describedAs(m.render()), ["Take Bo off this team's roster. Bo joined on this phone."]);
  assert.deepEqual(m.labels(), ["Take Bo off the team"]);
  await m.press("Take Bo off the team");
  assert.deepEqual(world.calls, [], "the first tap only asks");
  assert.deepEqual(describedAs(m.render()), ["Take Bo off Break Point? Bo joined on this phone. To come back they need a new invite from the captain."]);
  assert.deepEqual(m.labels(), ["Take Bo off", "Stay"]);
  await m.press("Take Bo off");
  assert.deepEqual(m.labels(), ["Taking Bo off", "Stay"]);
  assert.ok(all(m.render()).filter((e) => kind(e) === "Button").every((b) => b.props.disabled === true), "both buttons wait while it runs");
  finish({ ok: true, data: undefined });
  await settle();
  assert.deepEqual(world.calls, [{ name: "leaveTeam", args: ["app-deps", ref] }]);
  assert.deepEqual(world.replaced, ["/leagues"]);
});

test("leave card: a long name is cut in its buttons, which may wrap on the web; the sentence keeps the whole name", async () => {
  const { Leave } = await teamPage;
  fresh({ leaveTeam: async () => ({ ok: true, data: undefined }) });
  const player = "Bartholomew Alexander Fitzgerald-Montgomery";
  const m = mount(Leave, { teamRef: ref, name: "The Thursday Night Breakers of Hamilton", player });
  const leaveButtons = () => all(m.render()).filter((e) => kind(e) === "Button" && e.props.variant !== "ghost");
  assert.deepEqual(m.labels(), ["Take Bartholomew Alexander F\u2026 off the team"]);
  await m.press("Take Bartholomew Alexander F\u2026 off the team");
  assert.ok(describedAs(m.render())[0].includes(player), "the ask names the whole player");
  assert.ok(describedAs(m.render())[0].includes("The Thursday Night Breakers of Hamilton"), "and the whole team");
  assert.deepEqual(m.labels(), ["Take Bartholomew Alexander F\u2026 off", "Stay"]);
  for (const b of leaveButtons()) {
    const cls = String(b.props.className ?? "").split(/\s+/);
    for (const c of ["max-w-full", "shrink", "whitespace-normal"]) assert.ok(cls.includes(c), `${c} on the ${b.props.variant} button`);
  }
});

test("leave card: with no name it says the player who joined on this phone; Stay closes it; a refusal shows its words", async () => {
  const { Leave } = await teamPage;
  fresh({ leaveTeam: async () => ({ ok: false, message: "Ask your captain to take you off.", field: null, code: "no-code" }) });
  const m = mount(Leave, { teamRef: ref, name: "Break Point", player: null });
  assert.deepEqual(describedAs(m.render()), ["Take the player who joined on this phone off this team's roster."]);
  assert.deepEqual(m.labels(), ["Leave the team"]);
  await m.press("Leave the team");
  assert.deepEqual(m.labels(), ["Leave Break Point", "Stay"]);
  await m.press("Stay");
  assert.deepEqual(m.labels(), ["Leave the team"]);
  assert.deepEqual(world.calls, []);
  await m.press("Leave the team");
  await m.press("Leave Break Point");
  assert.deepEqual(m.errors(), ["Ask your captain to take you off."]);
  assert.deepEqual(world.replaced, []);
});

// Decision 0048 D-N03 (Reviewer, PR 402 r4): a captain leaving changes the team's captain code but
// is shown none; the card says so and that the captains who stay ask the league operator.
test("leave card: a captain who leaves is told the code changed and shown no code; only Done goes back to the list", async () => {
  const { Leave } = await teamPage;
  fresh({ leaveTeam: async () => ({ ok: true, data: { codeChanged: true } }) });
  const m = mount(Leave, { teamRef: ref, name: "Break Point", player: "Ana" });
  await m.press("Take Ana off the team");
  await m.press("Take Ana off");
  assert.deepEqual(world.calls, [{ name: "leaveTeam", args: ["app-deps", ref] }]);
  assert.deepEqual(world.replaced, [], "still here: the words are on screen");
  assert.equal(all(m.render()).find((e) => kind(e) === "NewCodeCard"), undefined, "no code card");
  const said = words(m.render());
  assert.ok(said.includes(CARRY_WORDS.captainLeft), said);
  assert.match(said, /ask the league operator for the new one/);
  assert.doesNotMatch(said, /[0-9a-f]{8}-[0-9a-f]{4}-/, "no code on screen");
  await m.press("Done");
  assert.deepEqual(world.replaced, ["/leagues"]);
});
