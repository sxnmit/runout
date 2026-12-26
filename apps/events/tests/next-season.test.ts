// Start next season on the web (docs/decisions/0048-next-season.md). The operator's picker
// (app/leagues/(operator)/next-season.tsx NextSeasonForm) drawn by a small harness and pressed
// like an operator would, on the real rules from @runout/domain/league-carry; what a captain's
// device keeps for the new team (lib/leagues/next-season.ts); and the wiring in the manage and
// team pages, read from their source.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { CARRY_WORDS, emptyPick, type CarryPick } from "@runout/domain/league-carry";
import { carriedTeam, latestOf, newCaptainCodes, newCodeAfterRemove, teamPagePath, type CarryView } from "../lib/leagues/next-season.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(here, path), "utf8");
const repo = join(here, "..", "..");

type Node = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
const moduleUrl = (code: string) => `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
const JSX = moduleUrl(`
  const el = (type, props, key) => ({ type, props: props ?? {}, key });
  export const jsx = el, jsxs = el, Fragment = "Fragment";
`);
// The form's one hook is useId; the stateful wrapper (NextSeason) isn't drawn here.
const REACT = moduleUrl(`export const useId = () => "f"; export const useState = () => { throw new Error("no state here"); }; export const useEffect = useState;`);
const SHARED = moduleUrl(
  `export const Problem = ({ text }) => ({ type: "p", props: { role: "alert", className: "field-error", children: text ?? "" } }); export const CopyButton = ({ text, label }) => ({ type: "button", props: { "data-copy": text, children: label } });`,
);
const API = moduleUrl(`export const errorsOf = () => ({}); export const leagueCall = () => { throw new Error("no calls here"); }; export const seasonPath = (l, s) => "/" + l + "/seasons/" + s;`);

async function picker() {
  const out = ts.transpileModule(read("app/leagues/(operator)/next-season.tsx"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const code = out
    .replace(/^import "\.\/next-season\.css";$/m, "")
    .replace(/from "react\/jsx-runtime"/g, `from "${JSX}"`)
    .replace(/from "react"/g, `from "${REACT}"`)
    .replace(/from "\.\.\/shared"/g, `from "${SHARED}"`)
    .replace(/from "@\/lib\/leagues\/api"/g, `from "${API}"`)
    .replace(/from "@\/lib\/leagues\/view"/g, `from "${pathToFileURL(join(here, "lib/leagues/view.ts")).href}"`)
    .replace(/from "@\/lib\/leagues\/next-season"/g, `from "${pathToFileURL(join(here, "lib/leagues/next-season.ts")).href}"`)
    .replace(/from "@runout\/domain\/league-carry"/g, `from "${pathToFileURL(join(repo, "packages/domain/src/league-carry.ts")).href}"`);
  assert.doesNotMatch(code, /from "@\//, "every app import has a stand-in");
  return (await import(moduleUrl(code))) as typeof import("../app/leagues/(operator)/next-season.tsx");
}

function expand(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(expand);
  if (!node || typeof node !== "object" || !("type" in node)) return node;
  const n = node as Node;
  if (typeof n.type === "function") return expand((n.type as (p: unknown) => unknown)(n.props));
  return { ...n, props: { ...n.props, children: expand(n.props.children) } };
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
  Array.isArray(node) ? node.map(text).join("") : node && typeof node === "object" && "props" in node ? text((node as Node).props.children) : node == null || node === false ? "" : String(node);

const VIEW: CarryView = {
  from: { id: "s1", name: "Winter 2027", status: "done" },
  settings: { name: "Winter 2027", gameType: "8-ball", format: "team-round-robin", startsOn: "2027-01-12", weekday: 2, rounds: 1, gamesPerMatch: 9, pointsWin: 2, pointsTie: 1, pointsLoss: 0, rosterMin: 3, rosterMax: 8, playoffTeams: 4, skipDates: [] },
  divisions: [{ id: "d1", name: "North", sort: 0 }],
  teams: [
    { id: "t1", name: "Sharks", divisionId: "d1", withdrawn: false, makerLeft: false, players: [{ id: "r1", name: "Ann", role: "captain", onRecord: true, madeTeam: true }, { id: "r2", name: "Bo", role: "player", onRecord: true, madeTeam: false }, { id: "r3", name: "Former player", role: "player", onRecord: false, madeTeam: false }] },
    { id: "t2", name: "Cues", divisionId: "d1", withdrawn: true, makerLeft: false, players: [{ id: "r4", name: "Cy", role: "captain", onRecord: true, madeTeam: true }] },
  ],
};

/** A checkbox by the name next to it. */
const box = (tree: unknown, name: string) => {
  const labels = all(tree, (n) => n.type === "label" && all(n, (c) => c.type === "span" && text(c) === name).length > 0);
  assert.equal(labels.length, 1, `one ${name} row`);
  return all(labels[0], (n) => n.type === "input")[0];
};

test("the picker starts with everyone who can come ticked; withdrawn teams and people off record can't be ticked", async () => {
  const { NextSeasonForm } = await picker();
  const tree = expand(NextSeasonForm({ view: VIEW, pick: emptyPick(), form: { name: "Spring 2027", startsOn: "2027-04-06", weekday: "2" }, errors: {}, busy: false, onPick: () => {}, onForm: () => {}, onSend: () => {}, onCancel: () => {} }));
  assert.deepEqual(["Sharks", "Ann", "Bo"].map((n) => [box(tree, n).props.checked, box(tree, n).props.disabled]), [[true, false], [true, false], [true, false]]);
  assert.deepEqual([box(tree, "Former player").props.checked, box(tree, "Former player").props.disabled], [false, true]);
  assert.deepEqual([box(tree, "Cues").props.checked, box(tree, "Cues").props.disabled], [false, true]);
  const words = text(tree);
  assert.match(words, /1 team and 2 players come back\./);
  assert.match(words, /No longer on record, so can't come back/);
  assert.match(words, /Withdrew last season/);
  assert.match(words, /Results and standings stay with last season\. Nobody gets a message\./);
  assert.match(words, /From Winter 2027\. Same settings as last season/);
  assert.doesNotMatch(words, /Cy/, "a withdrawn team's players aren't listed");
});

test("unticking a player or a team changes the pick; a team with no captain says so and Start is off", async () => {
  const { NextSeasonForm } = await picker();
  let pick: CarryPick = emptyPick();
  let sent = 0;
  const draw = () => expand(NextSeasonForm({ view: VIEW, pick, form: { name: "Spring 2027", startsOn: "2027-04-06", weekday: "2" }, errors: {}, busy: false, onPick: (p) => void (pick = p), onForm: () => {}, onSend: () => void sent++, onCancel: () => {} }));
  let tree = draw();
  (box(tree, "Bo").props.onChange as () => void)();
  assert.deepEqual(pick, { teams: [], players: ["r2"] });
  tree = draw();
  assert.match(text(tree), /1 team and 1 player come back\./);
  (box(tree, "Ann").props.onChange as () => void)();
  tree = draw();
  assert.match(text(all(tree, (n) => n.props.role === "alert" && /captains/.test(text(n)))), /Sharks needs one of its captains to come back/);
  const [start] = all(tree, (n) => n.type === "button" && text(n) === "Start next season");
  assert.equal(start.props.disabled, true);
  const submit = () => (all(tree, (n) => n.type === "form")[0].props.onSubmit as (e: unknown) => void)({ preventDefault() {} });
  submit();
  assert.equal(sent, 0, "nothing is sent while a team has no captain");
  (box(tree, "Sharks").props.onChange as () => void)();
  tree = draw();
  assert.equal(box(tree, "Bo").props.disabled, true, "a team left out has its players off too");
  assert.match(text(tree), /No teams come back\. The new season starts empty\./);
  submit();
  assert.equal(sent, 1);
});

test("typing the name and picking the night change the form; busy turns every box and button off", async () => {
  const { NextSeasonForm } = await picker();
  let form = { name: "Spring 2027", startsOn: "2027-04-06", weekday: "2" };
  const tree = expand(NextSeasonForm({ view: VIEW, pick: emptyPick(), form, errors: { name: "name" }, busy: false, onPick: () => {}, onForm: (f) => void (form = f), onSend: () => {}, onCancel: () => {} }));
  const field = (label: string) => all(all(tree, (n) => n.type === "label" && text(n).startsWith(label))[0], (n) => n.type === "input" || n.type === "select")[0];
  (field("New season name").props.onChange as (e: unknown) => void)({ target: { value: "Spring" } });
  assert.equal(form.name, "Spring");
  (field("League night").props.onChange as (e: unknown) => void)({ target: { value: "4" } });
  assert.equal(form.weekday, "4");
  assert.equal(field("New season name").props["aria-invalid"], true);
  const busy = expand(NextSeasonForm({ view: VIEW, pick: emptyPick(), form, errors: {}, busy: true, onPick: () => {}, onForm: () => {}, onSend: () => {}, onCancel: () => {} }));
  assert.ok(all(busy, (n) => n.type === "input" && n.props.type === "checkbox").every((n) => n.props.disabled === true));
  assert.ok(all(busy, (n) => n.type === "button").every((n) => n.props.disabled === true));
  assert.match(text(busy), /Starting…/);
});

test("a captain's device keeps the same captain code for the new team, and never a join link, roster row or leave code", () => {
  const later = { seasonId: "s2", seasonName: "Spring", seasonStatus: "draft" as const, teamId: "t9", teamName: "Sharks" };
  const saved = { leagueId: "l1", seasonId: "s1", teamId: "t1", name: "Sharks", captainCode: "c".repeat(36), joinCode: "j".repeat(12), rosterId: "r1", leaveCode: "x".repeat(36) };
  assert.deepEqual(carriedTeam(saved, later), { leagueId: "l1", seasonId: "s2", teamId: "t9", name: "Sharks", captainCode: "c".repeat(36) });
  assert.equal(carriedTeam({ ...saved, captainCode: undefined }, later), null, "a player's device keeps nothing for the new team");
  assert.equal(latestOf([later, { ...later, seasonId: "s3" }])?.seasonId, "s3");
  assert.equal(latestOf(undefined), null);
  assert.equal(latestOf([]), null);
  assert.equal(teamPagePath("l 1", "s2", "t9"), "/leagues/team/l%201/s2/t9");
});

test("wiring: the operator gets Start next season only on a started season of a live league; the captain's card saves before it goes", () => {
  const manage = read("app/leagues/(operator)/manage.tsx");
  assert.match(manage, /!league\.archived && carryFromRefusal\(season\.status\) === null/);
  assert.match(manage, /<NextSeason leagueId=\{leagueId\} seasonId=\{season\.id\} operatorKey=\{next\.operatorKey\}/);
  const picked = read("app/leagues/(operator)/next-season.tsx");
  assert.match(picked, /leagueCall<CarryView>\("GET", `\$\{seasonPath\(leagueId, seasonId\)\}\/next`, \{ key: operatorKey \}\)/);
  assert.match(picked, /skipTeams: skipBody\(pick, view\.data\.teams\)\.teams, skipPlayers: skipBody\(pick, view\.data\.teams\)\.players/);
  assert.doesNotMatch(picked, /saveTeam|captainCode|joinCode|leaveCode/, "the operator's device keeps no team code");
  const team = read("app/leagues/team/team-page.tsx");
  assert.match(team, /onClick=\{\(\) => saveTeam\(deviceStore\(\), next\)\}/);
  assert.match(team, /setLater\(latestOf\(r\.data\.later\)\)/);
  assert.match(team, /\{later && <NextSeasonTeam saved=\{saved\} later=\{later\} \/>\}/, "only the captain's view (Captain) reads later teams");
});

// Reviewer, PR 402: a team whose maker or a captain doesn't come back gets a new captain code.
const CO: CarryView = {
  ...VIEW,
  teams: [
    {
      id: "t1", name: "Sharks", divisionId: "d1", withdrawn: false, makerLeft: false,
      players: [
        { id: "r1", name: "Ann", role: "captain", onRecord: true, madeTeam: true },
        { id: "r2", name: "Bo", role: "captain", onRecord: true, madeTeam: false },
      ],
    },
  ],
};

test("leaving out the team's maker says, before sending, that the team gets a new captain code", async () => {
  const { NextSeasonForm } = await picker();
  const draw = (pick: CarryPick) => expand(NextSeasonForm({ view: CO, pick, form: { name: "Spring 2027", startsOn: "2027-04-06", weekday: "2" }, errors: {}, busy: false, onPick: () => {}, onForm: () => {}, onSend: () => {}, onCancel: () => {} }));
  assert.doesNotMatch(text(draw(emptyPick())), /Sharks gets a new captain code|You'll see/, "everyone back: no new code");
  const tree = draw({ teams: [], players: ["r1"] });
  const words = text(tree);
  assert.match(words, /Sharks gets a new captain code, because someone who could run the team with the old one isn't coming back\. You'll see the new code once, after you start\. Pass it to the captain\./);
  assert.match(text(all(tree, (n) => n.props.role === "status")), /1 team and 1 player come back\. 1 team gets a new captain code\./);
  const [start] = all(tree, (n) => n.type === "button" && text(n) === "Start next season");
  assert.equal(start.props.disabled, false, "a new code doesn't stop the step");
  // A team whose maker left during the season says so with everyone ticked.
  const left = expand(NextSeasonForm({ view: { ...CO, teams: [{ ...CO.teams[0], makerLeft: true }] }, pick: emptyPick(), form: { name: "Spring 2027", startsOn: "2027-04-06", weekday: "2" }, errors: {}, busy: false, onPick: () => {}, onForm: () => {}, onSend: () => {}, onCancel: () => {} }));
  assert.match(text(left), /Sharks gets a new captain code/);
});

test("new captain codes are shown once with a copy button each and go on Done; nothing else carries a code", async () => {
  const { NewCaptainCodes } = await picker();
  const reply = { season: { id: "s2", name: "Spring" }, teams: [{ id: "n1", name: "Sharks", from: "t1", players: 1, captainCode: "c".repeat(36) }, { id: "n2", name: "Rails", from: "t2", players: 2 }] };
  const codes = newCaptainCodes(reply);
  assert.deepEqual(codes, [{ teamId: "n1", name: "Sharks", code: "c".repeat(36) }]);
  assert.deepEqual(newCaptainCodes({ ...reply, teams: [{ id: "n2", name: "Rails", from: "t2", players: 2 }] }), []);
  let closed = 0;
  const tree = expand(NewCaptainCodes({ codes, onClose: () => void closed++ }));
  const words = text(tree);
  assert.match(words, /New captain codes, shown this once\. Pass each one to that team's captain: the old code doesn't open the new team\./);
  assert.match(words, new RegExp("Sharks" + "c".repeat(36)));
  assert.doesNotMatch(words, /Rails/);
  assert.deepEqual(all(tree, (n) => n.type === "button" && n.props["data-copy"] !== undefined).map((n) => [n.props["data-copy"], text(n)]), [["c".repeat(36), "Copy Sharks's captain code"]]);
  (all(tree, (n) => n.type === "button" && text(n) === "Done")[0].props.onClick as () => void)();
  assert.equal(closed, 1);
});

test("wiring: the manage screen shows the new codes before it reloads, and the operator's device never stores them", () => {
  const manage = read("app/leagues/(operator)/manage.tsx");
  assert.match(manage, /onMade: async \(id, text, made\) => \{\s*\/\/[^\n]*\n\s*setCodes\(made\);\s*setSaid\(text\);\s*await refresh\(\);/);
  assert.match(manage, /\{codes\.length > 0 && <NewCaptainCodes codes=\{codes\} onClose=\{\(\) => setCodes\(\[\]\)\} \/>\}/);
  const picked = read("app/leagues/(operator)/next-season.tsx");
  assert.match(picked, /onMade\(r\.data\.season\.id, CARRY_WORDS\.done\(r\.data\.teams\.length\), newCaptainCodes\(r\.data\)\)/);
  for (const src of [manage, picked]) assert.doesNotMatch(src, /localStorage|sessionStorage|saveTeam|console\./, "codes are never kept or logged");
});

// Reviewer, PR 402 (RR402): removing the person who holds the captain code gives the team a new
// one, answered once to the captain who removed them. This device keeps it in place of the old one
// (which stopped working) and the page shows it once to pass on.
test("after Remove: a new captain code in the reply replaces this device's old one; none leaves the saved team as it was", () => {
  const saved = { leagueId: "l1", seasonId: "s1", teamId: "t1", name: "Sharks", captainCode: "a".repeat(36), joinCode: "j".repeat(12) };
  assert.deepEqual(newCodeAfterRemove(saved, { left: true, captainCode: "n".repeat(36) } as never), { code: "n".repeat(36), save: { ...saved, captainCode: "n".repeat(36) } });
  for (const reply of [{ left: true }, { captainCode: "" }, { captainCode: 7 }, null, undefined]) assert.equal(newCodeAfterRemove(saved, reply as never), null);
  assert.match(CARRY_WORDS.holderRemoved("Ann"), /^Ann held the team's captain code, so the team has a new one\. The old code, and any phone or account that used it, no longer runs the team\.$/);
});

test("wiring: Remove keeps the new code on this device and shows it once with a copy button; it is never logged", () => {
  const team = read("app/leagues/team/team-page.tsx");
  assert.match(team, /const fresh = r\.ok \? newCodeAfterRemove\(saved, r\.data\) : null;\s*if \(fresh\) \{\s*setNewCode\(\{ code: fresh\.code, player: p\.name, kept: saveTeam\(deviceStore\(\), fresh\.save\) \}\);\s*onSaved\(\);/);
  assert.match(team, /\{newCode && <HolderNewCode \{\.\.\.newCode\} onClose=\{\(\) => setNewCode\(null\)\} \/>\}/);
  assert.match(team, /<CopyButton text=\{code\} label="Copy the new captain code" \/>/);
  assert.match(team, /\{kept \? CARRY_WORDS\.holderCodeKept : CARRY_WORDS\.holderCodeNotKept\}/);
  assert.doesNotMatch(team, /console\.|sessionStorage|localStorage/, "the code goes only through the saved-teams store");
});
