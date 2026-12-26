// The league operator's cards (components/leagues/operator-tools.tsx) pressed for real
// (docs/decisions/0043). Each step that can't be undone sends nothing on its first press and
// only asks; Not now / Keep send nothing; the second press sends that one step once; a form
// checks its input before anything is sent; every result shows inside the card pressed; and a
// team made for a captain shows its codes once and keeps them nowhere.
//
// The file is compiled with TypeScript and loaded with the real operator.ts, view.ts, invite.ts
// and join-link-share.ts. React, react-native and the kit are stand-ins: a tiny useState that
// keeps each part's state between renders, and elements as plain { type, props } objects.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { CARRY_WORDS } from "@runout/domain/league-carry";
import type { Step, StepOutcome } from "../components/leagues/operator.ts";
import type { Fixture, LeagueSeason, NewTeamReply, PublicLeague, Season } from "../components/leagues/types.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const L = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const D1 = "33333333-3333-4333-8333-333333333333";
const D2 = "34343434-3434-4343-8343-343434343434";
const T = "44444444-4444-4444-8444-444444444444";
const FX = "55555555-5555-4555-8555-555555555555";

type El = { type: unknown; props: Record<string, unknown> };
type Hooks = { slots: unknown[]; i: number };
const world: { hooks: Hooks | null; shared: unknown[]; os: string } = { hooks: null, shared: [], os: "ios" };
(globalThis as unknown as { __operatorToolsTest: typeof world }).__operatorToolsTest = world;
const W = "globalThis.__operatorToolsTest";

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
export const Pressable = "Pressable";
export const Platform = { get OS() { return ${W}.os; } };
export const Share = { share: async (m) => { ${W}.shared.push(m); } };`,
  "@/components/finder/badge": `export function Badge() { return null; }`,
  "@/lib/copy-text": `export async function copyText() { return "copied"; }`,
  "@/components/ui/button": `export function Button() { return null; }`,
  "@/components/ui/card": ["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent", "CardFooter"].map((n) => `export function ${n}() { return null; }`).join("\n"),
  "@/components/ui/text": `export function Text() { return null; }`,
  "./parts.tsx": `export function Field() { return null; }\nexport function Said() { return null; }\nexport function Choice() { return null; }`,
  "./reveal-view.tsx": `export function Reveal() { return null; }`,
};
const REAL: Record<string, string> = {
  "./operator.ts": pathToFileURL(join(here, "components/leagues/operator.ts")).href,
  "./view.ts": pathToFileURL(join(here, "components/leagues/view.ts")).href,
  "./invite.ts": pathToFileURL(join(here, "components/leagues/invite.ts")).href,
  "./join-link-share.ts": pathToFileURL(join(here, "components/leagues/join-link-share.ts")).href,
  "@runout/domain/league-carry": import.meta.resolve("@runout/domain/league-carry"),
};

type Part = (props: Record<string, unknown>) => unknown;
type Parts = Record<"SeasonCard" | "SeasonEditor" | "DivisionsCard" | "TeamsCard" | "TeamForCaptain" | "NightTools" | "FixtureTools" | "HallCard" | "LeagueCard" | "KeyStopped" | "MatchRow", Part>;

const dir = mkdtempSync(join(tmpdir(), "operator-tools-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const source = readFileSync(join(here, "components/leagues/operator-tools.tsx"), "utf8");

async function loadParts(): Promise<Parts> {
  const out = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: false } }).outputText;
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
  assert.deepEqual(unknown, [], "operator-tools.tsx imports something this test doesn't know: add it to STUBS or REAL");
  const file = join(dir, "operator-tools.mjs");
  writeFileSync(file, code);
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

/** A part kept mounted, with what it sent. */
function mount(part: Part, props: Record<string, unknown>) {
  const hooks: Hooks = { slots: [], i: 0 };
  const render = () => {
    world.hooks = hooks;
    hooks.i = 0;
    return part(props);
  };
  const buttons = () => all(render()).filter((e) => kind(e) === "Button");
  const labels = () => buttons().map((b) => words(b.props.children));
  return {
    render,
    labels,
    async press(label: string) {
      const b = buttons().find((x) => words(x.props.children) === label);
      assert.ok(b, `no "${label}" button; there are: ${labels().join(", ")}`);
      assert.notEqual(b.props.disabled, true, `"${label}" is disabled`);
      (b.props.onPress as () => unknown)();
      await settle();
      await settle();
    },
    type(label: string, text: string) {
      const f = all(render()).find((e) => kind(e) === "Field" && e.props.label === label);
      assert.ok(f, `no "${label}" field`);
      (f.props.onChangeText as (t: string) => void)(text);
    },
    choose(label: string, key: string) {
      const c = all(render()).find((e) => kind(e) === "Choice" && e.props.label === label);
      assert.ok(c, `no "${label}" choice`);
      (c.props.onChange as (k: string) => void)(key);
    },
    /** What the card says: its CardNote, or a Said line drawn directly. */
    notes: () => {
      const tree = all(render());
      return [...tree.filter((e) => kind(e) === "CardNote").map((e) => (e.props.note as { text: string } | null)?.text), ...tree.filter((e) => kind(e) === "Said").map((e) => e.props.text)].filter(Boolean) as string[];
    },
    text: () => all(render()).map((e) => (kind(e) === "Text" ? words(e.props.children) : "")).filter(Boolean),
  };
}

function sender(answer: (step: Step) => StepOutcome = (s) => ({ ok: true, data: null, said: `did ${s.kind}` })) {
  const sent: Step[] = [];
  const send = async (step: Step) => (sent.push(step), answer(step));
  return { send, sent };
}

const season = (status: Season["status"], over: Partial<LeagueSeason> = {}): LeagueSeason => ({
  id: S,
  leagueId: L,
  status,
  rev: 1,
  name: "Winter 2027",
  gameType: "8-ball",
  format: "team-round-robin",
  startsOn: "2027-01-12",
  weekday: 2,
  rounds: 1,
  gamesPerMatch: 9,
  pointsWin: 2,
  pointsTie: 1,
  pointsLoss: 0,
  rosterMin: 3,
  rosterMax: 8,
  playoffTeams: 4,
  skipDates: [],
  divisions: [
    { id: D1, seasonId: S, name: "North", sort: 0, teams: 1 },
    { id: D2, seasonId: S, name: "South", sort: 1, teams: 0 },
  ],
  teams: [{ id: T, seasonId: S, divisionId: D1, name: "Break Point", withdrawn: false, players: 5 }],
  ...over,
});

const fixture = (over: Partial<Fixture> = {}): Fixture => ({
  id: FX,
  divisionId: D1,
  stage: "regular",
  week: 1,
  playDate: "2027-01-12",
  home: { id: "h", name: "Break Point" },
  away: { id: "a", name: "Cue Ball Club" },
  status: "scheduled",
  playoffSlot: null,
  result: null,
  ...over,
});

// ---- a season -------------------------------------------------------------------------------

test("season card: Finish only asks first (with what happens); Not now sends nothing; the second press sends it once and shows the result in the card", async () => {
  const { SeasonCard } = await parts;
  const s = sender();
  const card = mount(SeasonCard, { season: season("running"), send: s.send, onEdit: () => assert.fail("not edit") });
  assert.deepEqual(card.labels(), ["Seed the playoffs", "Finish the season", "Cancel the season"]);
  await card.press("Finish the season");
  assert.equal(s.sent.length, 0, "the first press only asks");
  assert.ok(card.text().includes("Finishing freezes results. Only you can correct one after this."));
  await card.press("Not now");
  assert.equal(s.sent.length, 0);
  await card.press("Finish the season");
  await card.press("Finish the season");
  assert.deepEqual(s.sent, [{ kind: "season", seasonId: S, action: "finish" }]);
  assert.deepEqual(card.notes(), ["did season"]);
  assert.deepEqual(card.labels(), ["Seed the playoffs", "Finish the season", "Cancel the season"], "back to the buttons after it went");
});

test("season card: Open goes at once; Edit settings opens the form and sends nothing; Delete asks first; a refusal shows in the card", async () => {
  const { SeasonCard } = await parts;
  const s = sender((st) => (st.kind === "season" && st.action === "delete" ? { ok: false, message: "Only a season in setup can be deleted.", field: null, code: "refused" } : { ok: true, data: null, said: "open" }));
  let edits = 0;
  const card = mount(SeasonCard, { season: season("draft"), send: s.send, onEdit: () => edits++ });
  assert.deepEqual(card.labels(), ["Edit settings", "Open for teams", "Cancel the season", "Delete the season"]);
  await card.press("Edit settings");
  assert.equal(edits, 1);
  assert.equal(s.sent.length, 0);
  await card.press("Open for teams");
  assert.deepEqual(s.sent, [{ kind: "season", seasonId: S, action: "open" }], "no confirm for open");
  await card.press("Delete the season");
  assert.equal(s.sent.length, 1);
  await card.press("Delete the season");
  assert.deepEqual(s.sent.at(-1), { kind: "season", seasonId: S, action: "delete" });
  assert.deepEqual(card.notes(), ["Only a season in setup can be deleted."]);
});

test("season form: a typo is named on its field and nothing is sent; a good form sends the settings; the server's refusal shows under the form", async () => {
  const { SeasonEditor } = await parts;
  const saved: unknown[] = [];
  let answer: StepOutcome = { ok: false, message: "Rounds must be 1 to 4.", field: "season", code: "invalid" };
  const start = { name: "", gameType: "8-ball", startsOn: "2027-01-12", weekday: "2", rounds: "1", gamesPerMatch: "9", pointsWin: "2", pointsTie: "1", pointsLoss: "0", rosterMin: "3", rosterMax: "8", playoffTeams: "4", skipDates: "" };
  const form = mount(SeasonEditor, { title: "New season", start, onSave: async (b: unknown) => (saved.push(b), answer), onCancel: () => {} });
  form.type("Games per match", "nine");
  await form.press("Save season");
  assert.equal(saved.length, 0);
  const fieldError = (label: string) => (all(form.render()).find((e) => kind(e) === "Field" && e.props.label === label) as El).props.error;
  assert.equal(fieldError("Games per match"), "A whole number.");
  assert.equal(fieldError("Season name"), "Give the season a name.");
  form.type("Games per match", "9");
  form.type("Season name", "Winter 2027");
  form.choose("League night", "4");
  form.choose("Game", "9-ball");
  form.choose("Playoff teams per division", "0");
  await form.press("Save season");
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0], { name: "Winter 2027", gameType: "9-ball", format: "team-round-robin", startsOn: "2027-01-12", weekday: 4, rounds: 1, gamesPerMatch: 9, pointsWin: 2, pointsTie: 1, pointsLoss: 0, rosterMin: 3, rosterMax: 8, playoffTeams: 0, skipDates: [] });
  assert.deepEqual(form.notes(), ["Rounds must be 1 to 4."]);
  answer = { ok: true, data: null, said: "Season made." };
  await form.press("Save season");
  assert.deepEqual(form.notes(), []);
});

// ---- divisions and teams --------------------------------------------------------------------

test("divisions: add sends the name and the next sort; an empty name sends nothing; only an empty division can be deleted; none of it after the start", async () => {
  const { DivisionsCard } = await parts;
  const s = sender();
  const card = mount(DivisionsCard, { season: season("open"), send: s.send });
  assert.deepEqual(card.labels(), ["Rename", "Rename", "Delete", "Add division"], "North has a team: no Delete");
  card.type("New division", "East");
  await card.press("Add division");
  assert.deepEqual(s.sent, [{ kind: "add-division", seasonId: S, name: "East", sort: 2 }]);
  await card.press("Delete");
  assert.deepEqual(s.sent.at(-1), { kind: "delete-division", seasonId: S, divisionId: D2 });
  const running = mount(DivisionsCard, { season: season("running"), send: s.send });
  assert.deepEqual(running.labels(), []);
});

test("teams: Remove before the start and Withdraw after both ask first; Keep sends nothing; move goes to the picked division", async () => {
  const { TeamsCard } = await parts;
  const s = sender();
  const open = mount(TeamsCard, { season: season("open"), send: s.send });
  assert.deepEqual(open.labels(), ["Move division", "New captain code", "Remove"]);
  await open.press("Remove");
  assert.equal(s.sent.length, 0);
  assert.ok(open.text().includes("Break Point and its roster are removed."));
  await open.press("Keep");
  assert.equal(s.sent.length, 0);
  await open.press("Move division");
  open.choose("Move Break Point to a division", D1);
  assert.equal(s.sent.length, 0, "the same division sends nothing");
  open.choose("Move Break Point to a division", D2);
  await settle();
  assert.deepEqual(s.sent, [{ kind: "move-team", seasonId: S, teamId: T, teamName: "Break Point", divisionId: D2 }]);
  const running = mount(TeamsCard, { season: season("running"), send: s.send });
  assert.deepEqual(running.labels(), ["New captain code", "Withdraw"], "no moving after the start");
  await running.press("Withdraw");
  assert.ok(running.text().includes("Break Point's matches left to play become forfeits."));
  await running.press("Withdraw Break Point");
  assert.deepEqual(s.sent.at(-1), { kind: "withdraw-team", seasonId: S, teamId: T, teamName: "Break Point", locked: true });
  const done = mount(TeamsCard, { season: season("done"), send: s.send });
  assert.deepEqual(done.labels(), []);
});

// Decision 0048 D-N03 (Reviewer, PR 402 r4): when a team's captains are locked out (a captain left
// with their own leave code), the operator gives the team a new captain code to hand on.
test("teams: New captain code asks first, Keep sends nothing; the step's code is shown on that row once, with Copy and Done, and kept nowhere", async () => {
  const { TeamsCard } = await parts;
  const CODE = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
  const s = sender((step) => ({ ok: true, data: step.kind === "new-captain-code" ? { captainCode: CODE } : null, said: `did ${step.kind}` }));
  const card = mount(TeamsCard, { season: season("running"), send: s.send });
  await card.press("New captain code");
  assert.equal(s.sent.length, 0, "the first press sends nothing");
  assert.ok(card.text().includes(CARRY_WORDS.operatorAsk("Break Point")));
  await card.press("Keep the code");
  assert.equal(s.sent.length, 0);
  assert.deepEqual(card.labels(), ["New captain code", "Withdraw"]);
  await card.press("New captain code");
  await card.press("Make a new code");
  assert.deepEqual(s.sent, [{ kind: "new-captain-code", seasonId: S, teamId: T, teamName: "Break Point" }]);
  const shown = all(card.render()).find((e) => kind(e) === "NewCaptainCodeShown") as El;
  assert.ok(shown, "the code is drawn on the team's row");
  assert.deepEqual([shown.props.name, shown.props.code], ["Break Point", CODE]);
  assert.deepEqual(card.labels(), ["New captain code", "Withdraw"], "the row's buttons are back");
  // The shown code itself: the words, the code, Copy and Done.
  const inner = mount(shown.type as Part, shown.props);
  assert.deepEqual(inner.text().slice(0, 2), [CARRY_WORDS.operatorShown("Break Point"), CODE]);
  await inner.press("Copy the code");
  assert.deepEqual(inner.notes(), ["Break Point's captain code copied."]);
  await inner.press("Done");
  assert.equal(all(card.render()).find((e) => kind(e) === "NewCaptainCodeShown"), undefined, "Done takes it off the screen");
  // A refusal shows in the card and no code is drawn; a reply without a code says so.
  const refused = sender(() => ({ ok: false, message: "This league is archived.", field: null, code: "refused" }));
  const r = mount(TeamsCard, { season: season("running"), send: refused.send });
  await r.press("New captain code");
  await r.press("Make a new code");
  assert.deepEqual(r.notes(), ["This league is archived."]);
  assert.equal(all(r.render()).find((e) => kind(e) === "NewCaptainCodeShown"), undefined);
  const empty = mount(TeamsCard, { season: season("running"), send: sender().send });
  await empty.press("New captain code");
  await empty.press("Make a new code");
  assert.deepEqual(empty.notes(), ["The server didn't send a new code. Try again."]);
  // Not for a withdrawn team or a season that's over; and the tools keep no code anywhere.
  assert.deepEqual(mount(TeamsCard, { season: season("done"), send: s.send }).labels(), []);
  assert.deepEqual(mount(TeamsCard, { season: season("running", { teams: [{ id: T, seasonId: S, divisionId: D1, name: "Break Point", withdrawn: true, players: 5 }] }), send: s.send }).labels(), []);
  assert.doesNotMatch(source, /codes\.put|appLeagueDeps|deviceStore|operatorKeys|console\./);
});

test("teams never show a roster or a phone: names, counts and Withdrawn only", () => {
  // f.phone and f.email are the captain's details the operator types into the new team form.
  const reads = source.replace(/\bf\.(phone|email)\b/g, "");
  assert.doesNotMatch(reads, /\.roster\b|\.phone\b|\.email\b/, "operator-tools.tsx reads no roster, phone or email from the server");
});

test("a team for a captain: shows its codes once to pass on, keeps nothing, and the form checks before sending", async () => {
  const { TeamForCaptain } = await parts;
  const reply: NewTeamReply = { team: { id: T, seasonId: S, divisionId: D2, name: "Sharks", withdrawn: false, roster: [] }, captainCode: "captain-code-0123456789", joinCode: "join-code-0123456789", leaveCode: "leave-code-0123456789" };
  const made: unknown[] = [];
  // The screen holds the shown-once codes (so a failed reload can't lose them); the props stand in for it.
  const props: Record<string, unknown> = { season: season("open"), made: null, onMade: (r: unknown) => void (props.made = r), make: async (b: unknown) => (made.push(b), { ok: true, data: reply, said: "Sharks is in. Pass the codes on to its captain." }) };
  const part = mount(TeamForCaptain, props);
  await part.press("Add a team");
  part.type("Team name", "Sharks");
  await part.press("Make the team");
  assert.equal(made.length, 0);
  assert.deepEqual(part.notes(), ["Enter the captain's name."]);
  part.type("Captain's name", "Bo");
  part.type("Captain's phone", "416 555 0101");
  part.choose("Division", D2);
  await part.press("Make the team");
  assert.deepEqual(made, [{ name: "Sharks", divisionId: D2, captain: { name: "Bo", phone: "416 555 0101" } }]);
  const codes = all(part.render()).find((e) => kind(e) === "MadeCodes") as El;
  assert.equal((codes.props.made as NewTeamReply).captainCode, reply.captainCode);
  (codes.props.onClose as () => void)();
  assert.equal(props.made, null, "Done hands them back to the screen to drop");
  assert.doesNotMatch(source, /codes\.put|appLeagueDeps|deviceStore|operatorKeys/, "the tools keep no code or key anywhere");
  assert.equal(mount(TeamForCaptain, { season: season("running"), made: null, onMade: () => {}, make: async () => assert.fail() }).render(), null, "only while the season takes teams");
});

// ---- nights and matches ---------------------------------------------------------------------

test("a night: a bad or same date sends nothing; Move and Postpone send the night's step", async () => {
  const { NightTools } = await parts;
  const s = sender();
  const night = mount(NightTools, { seasonId: S, date: "2027-01-12", send: s.send });
  await night.press("Move this night");
  await night.press("Move");
  assert.equal(s.sent.length, 0);
  assert.deepEqual(night.notes(), ["Pick a different date."]);
  night.type("New date", "Jan 19");
  await night.press("Move");
  assert.deepEqual(night.notes(), ["A date like 2027-01-12."]);
  night.type("New date", "2027-01-19");
  await night.press("Move");
  assert.deepEqual(s.sent, [{ kind: "move-night", seasonId: S, date: "2027-01-12", to: "2027-01-19" }]);
  await night.press("Move this night");
  await night.press("Postpone, date to come");
  assert.deepEqual(s.sent.at(-1), { kind: "move-night", seasonId: S, date: "2027-01-12", to: null });
});

test("a match: a result that breaks the season's rule sends nothing; a good one goes once; a forfeit asks which team first", async () => {
  const { FixtureTools } = await parts;
  const s = sender();
  const tools = mount(FixtureTools, { season: season("running"), f: fixture(), send: s.send });
  assert.deepEqual(tools.labels(), ["Enter result", "New date", "Postpone", "Record a forfeit"]);
  await tools.press("Enter result");
  tools.type("Break Point", "5");
  tools.type("Cue Ball Club", "5");
  await tools.press("Save result");
  assert.equal(s.sent.length, 0);
  assert.equal(tools.notes().length, 1);
  tools.type("Cue Ball Club", "4");
  await tools.press("Save result");
  assert.deepEqual(s.sent, [{ kind: "result", seasonId: S, fixtureId: FX, homeGames: 5, awayGames: 4, correcting: false }]);
  await tools.press("Record a forfeit");
  assert.equal(s.sent.length, 1, "only asks which team");
  await tools.press("Cancel");
  await tools.press("Record a forfeit");
  await tools.press("Cue Ball Club forfeits");
  assert.deepEqual(s.sent.at(-1), { kind: "forfeit", seasonId: S, fixtureId: FX, winner: "home", loser: "Cue Ball Club" });
  await tools.press("Postpone");
  assert.deepEqual(s.sent.at(-1), { kind: "postpone", seasonId: S, fixtureId: FX, label: "Break Point v Cue Ball Club" });
  const entered = { homeGames: 5, awayGames: 4, state: "entered" as const, enteredAt: "x", enteredBy: "home" as const };
  const waiting = mount(FixtureTools, { season: season("running"), f: fixture({ status: "played", result: entered }), send: s.send });
  assert.deepEqual(waiting.labels(), ["Confirm result", "Correct result"]);
  await waiting.press("Confirm result");
  assert.deepEqual(s.sent.at(-1), { kind: "confirm", seasonId: S, fixtureId: FX });
  assert.equal(mount(FixtureTools, { season: season("running"), f: fixture({ away: null }), send: s.send }).render(), null, "a bye has no tools");
});

// ---- the league -----------------------------------------------------------------------------

const league = (archived = false): PublicLeague => ({ id: L, name: "Tuesday Night", archived, createdAt: "2026-12-01T00:00:00Z", seasons: [] });

test("the league: Delete asks first and Keep it sends nothing; onDeleted only after the server said yes; Rename waits for a new name", async () => {
  const { LeagueCard } = await parts;
  let deleted = 0;
  let answer: StepOutcome = { ok: false, message: "A league with a season that started can't be deleted. Archive it instead.", field: null, code: "refused" };
  const s = sender(() => answer);
  const card = mount(LeagueCard, { league: league(), send: s.send, onDeleted: () => deleted++ });
  const rename = all(card.render()).find((e) => kind(e) === "Button" && words(e.props.children) === "Rename") as El;
  assert.equal(rename.props.disabled, true, "same name: Rename can't be pressed");
  await card.press("Delete league");
  assert.equal(s.sent.length, 0);
  await card.press("Keep it");
  assert.equal(s.sent.length, 0);
  await card.press("Delete league");
  await card.press("Delete league");
  assert.deepEqual(s.sent, [{ kind: "delete-league" }]);
  assert.equal(deleted, 0, "refused: still here");
  assert.deepEqual(card.notes(), [answer.ok ? "" : answer.message]);
  answer = { ok: true, data: null, said: "League deleted." };
  await card.press("Delete league");
  await card.press("Delete league");
  assert.equal(deleted, 1);
  card.type("Name", "Tuesday 8-Ball");
  await card.press("Rename");
  assert.deepEqual(s.sent.at(-1), { kind: "rename", name: "Tuesday 8-Ball" });
  await card.press("Archive");
  assert.deepEqual(s.sent.at(-1), { kind: "archive", archived: true });
  const back = mount(LeagueCard, { league: league(true), send: s.send, onDeleted: () => {} });
  await back.press("Bring it back");
  assert.deepEqual(s.sent.at(-1), { kind: "archive", archived: false });
});

test("the hall: a picked place goes to onPick once; Use this hall waits for a new pick; nothing to pick says how to get one", async () => {
  const { HallCard } = await parts;
  const picks: string[] = [];
  const hall = { id: "v1", kind: "hall", name: "Shy Lounge", city: "Toronto", listed: true, missing: false };
  const state = { current: hall, choices: [hall, { id: "v2", kind: "venue", name: "Corner Pocket", city: null, listed: false }], problem: null };
  const card = mount(HallCard, { state, archived: false, onPick: async (v: string) => (picks.push(v), { ok: true, data: null, said: "Hall saved." }), onClear: async () => ({ ok: true, data: null, said: "Hall cleared." }) });
  const use = () => all(card.render()).find((e) => kind(e) === "Button" && words(e.props.children) === "Use this hall") as El;
  assert.equal(use().props.disabled, true, "the hall now is picked: nothing to save");
  const radio = all(card.render()).find((e) => kind(e) === "Pressable" && e.props["aria-checked"] === false) as El;
  (radio.props.onPress as () => void)();
  await card.press("Use this hall");
  assert.deepEqual(picks, ["v2"]);
  assert.deepEqual(card.notes(), ["Hall saved."]);
  const none = mount(HallCard, { state: { current: null, choices: [], problem: null }, archived: false, onPick: async () => assert.fail(), onClear: async () => assert.fail() });
  assert.ok(none.text().some((t) => t.includes("Add one in the venue finder first")));
  assert.deepEqual(none.labels(), ["Use this hall"]);
  const archived = mount(HallCard, { state, archived: true, onPick: async () => assert.fail(), onClear: async () => assert.fail() });
  assert.deepEqual(archived.labels(), [], "an archived league changes nothing");
});

test("a key that stopped working: two ways on, and nothing sent by the card itself", async () => {
  const { KeyStopped } = await parts;
  const done: string[] = [];
  const card = mount(KeyStopped, { onRecover: () => done.push("recover"), onForget: () => done.push("forget") });
  assert.deepEqual(card.labels(), ["Get my events back", "Forget it on this phone"]);
  await card.press("Forget it on this phone");
  assert.deepEqual(done, ["forget"]);
});
