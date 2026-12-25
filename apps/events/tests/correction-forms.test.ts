// The director's Edit form on the web Sign-ups tab (sign-ups and team requests): the real
// components in components/correction-forms.tsx, drawn by a small harness and pressed like a
// director would (type, Save, Cancel), on the real corrector from @runout/domain. The tab's own
// wiring (an Edit button on each row, the form in place of the row's buttons, a reread after a
// Save) is read from its source.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { signupCorrector, signupDraft, teamDraft, teamRequestCorrector, type SendOutcome } from "@runout/domain/director/correction";
import type { Registration } from "@runout/domain/signup";
import type { TeamRequest } from "@runout/domain/team-signup";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(here, path), "utf8");
const repo = join(here, "..", "..");

type Node = { type: unknown; props: Record<string, unknown> & { children?: unknown } };

/** A module from source text, as a data: URL Node can import. */
const moduleUrl = (code: string) => `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;

const JSX = moduleUrl(`
  const el = (type, props, key) => ({ type, props: props ?? {}, key });
  export const jsx = el, jsxs = el, Fragment = "Fragment";
`);
// The forms use no hook; useCorrector (the tab's) is not drawn here.
const REACT = moduleUrl(`export const useState = () => { throw new Error("no hooks here"); }; export const useSyncExternalStore = useState;`);

/** components/correction-forms.tsx compiled, with its imports pointed at the stubs and the real domain module. */
async function forms() {
  const out = ts.transpileModule(read("components/correction-forms.tsx"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const domain = pathToFileURL(join(repo, "packages/domain/src/director/correction.ts")).href;
  const code = out
    .replace(/from "react\/jsx-runtime"/g, `from "${JSX}"`)
    .replace(/from "react"/g, `from "${REACT}"`)
    .replace(/from "@runout\/domain\/director\/correction"/g, `from "${domain}"`);
  return (await import(moduleUrl(code))) as typeof import("../components/correction-forms.tsx");
}

/** Draws function components in place, so the tree holds only elements. */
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

const button = (tree: unknown, label: string) => {
  const found = all(tree, (n) => n.type === "button" && text(n) === label);
  assert.equal(found.length, 1, `one ${label} button`);
  return found[0];
};
const input = (tree: unknown, label: string) => {
  const field = all(tree, (n) => n.type === "label" && text(n).startsWith(label));
  assert.equal(field.length, 1, `one ${label} field`);
  return all(field[0], (n) => n.type === "input")[0];
};
const type = (tree: unknown, label: string, value: string) => (input(tree, label).props.onChange as (e: unknown) => void)({ target: { value } });
const submit = (tree: unknown) => {
  const [form] = all(tree, (n) => n.type === "form");
  let prevented = false;
  (form.props.onSubmit as (e: unknown) => void)({ preventDefault: () => void (prevented = true) });
  assert.ok(prevented, "the browser never submits the form itself");
};

const reg: Registration = { id: "r1", playerId: "p1", name: "Ann Lee", phone: "416-555-0101", email: null, fargoId: null, fargoRating: 600, skill: 5, status: "confirmed", at: 1 };

function held() {
  const calls: { id: string; draft: unknown; answer: (o: SendOutcome) => void }[] = [];
  return { calls, send: (id: string, draft: unknown) => new Promise<SendOutcome>((answer) => calls.push({ id, draft, answer })) };
}

test("a sign-up's form starts with what the row holds; typing changes the draft; Save sends once and the form closes when the server takes it", async () => {
  const { SignupEditForm } = await forms();
  const h = held();
  const corrector = signupCorrector({ send: h.send });
  corrector.open(reg.id, signupDraft(reg));
  let saves = 0;
  const draw = () => expand(SignupEditForm({ name: reg.name, state: corrector.state()!, corrector, inPlayers: false, onSave: () => void (saves++, corrector.save()) }));
  let tree = draw();
  assert.deepEqual(
    ["Name", "Phone", "Email (optional)"].map((l) => input(tree, l).props.value),
    ["Ann Lee", "416-555-0101", ""],
  );
  assert.deepEqual(["Name", "Phone", "Email (optional)"].map((l) => input(tree, l).props.type), ["text", "tel", "email"]);
  assert.equal(all(tree, (n) => n.type === "form")[0].props["aria-label"], "Edit Ann Lee");
  assert.doesNotMatch(text(tree), /player list keeps/, "no player-list note for a sign-up not in the list");
  type(tree, "Email (optional)", "ann@example.com");
  tree = draw();
  assert.equal(input(tree, "Email (optional)").props.value, "ann@example.com");
  submit(tree);
  assert.equal(saves, 1);
  tree = draw();
  assert.equal(button(tree, "Saving").props.disabled, true, "Save is off while it is on its way");
  assert.equal(button(tree, "Cancel").props.disabled, true);
  assert.equal(input(tree, "Name").props.readOnly, true);
  submit(tree);
  assert.equal(h.calls.length, 1, "a second Save while the first is on its way sends nothing");
  assert.deepEqual(h.calls[0].draft, { name: "Ann Lee", phone: "416-555-0101", email: "ann@example.com" });
  h.calls[0].answer({ ok: true });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(corrector.state(), null, "the form closed");
});

test("a problem or a refusal shows under the fields as an alert, with what was typed kept; Cancel closes the form and sends nothing", async () => {
  const { SignupEditForm } = await forms();
  const h = held();
  const corrector = signupCorrector({ send: h.send });
  corrector.open(reg.id, signupDraft(reg));
  const draw = () => expand(SignupEditForm({ name: reg.name, state: corrector.state()!, corrector, inPlayers: true, onSave: () => void corrector.save() }));
  let tree = draw();
  assert.match(text(tree), /Already in the player list: the list keeps the name it was added with\./);
  type(tree, "Phone", "12");
  submit(draw());
  await new Promise((r) => setTimeout(r, 0));
  tree = draw();
  const [alert] = all(tree, (n) => n.props.role === "alert");
  assert.equal(text(alert), "That does not look like a phone number");
  assert.equal(h.calls.length, 0);
  type(tree, "Phone", "416-555-0102");
  submit(draw());
  h.calls[0].answer({ ok: false, message: "Another sign-up for this event already has that phone number." });
  await new Promise((r) => setTimeout(r, 0));
  tree = draw();
  assert.equal(text(all(tree, (n) => n.props.role === "alert")[0]), "Another sign-up for this event already has that phone number.");
  assert.equal(input(tree, "Phone").props.value, "416-555-0102");
  (button(tree, "Cancel").props.onClick as () => void)();
  assert.equal(corrector.state(), null);
  assert.equal(h.calls.length, 1);
});

test("a team request's form has the team, the captain's contact and each player's name with their SL; Save sends the corrected request", async () => {
  const { TeamRequestEditForm } = await forms();
  const r: TeamRequest = { id: "t1", teamName: "Rail Birds", captainName: "Marcus", phone: "416-555-0101", email: "cap@example.com", players: [{ name: "Ann", sl: 3 }, { name: "Bo", sl: 5 }], waitlist: false, status: "new", at: 1 };
  const h = held();
  const corrector = teamRequestCorrector({ send: h.send });
  corrector.open(r.id, teamDraft(r));
  const draw = () => expand(TeamRequestEditForm({ teamName: r.teamName, state: corrector.state()!, corrector, onSave: () => void corrector.save() }));
  let tree = draw();
  assert.deepEqual(
    ["Team name", "Captain's name", "Captain's phone", "Email (optional)", "Player 1 (SL 3)", "Player 2 (SL 5)"].map((l) => input(tree, l).props.value),
    ["Rail Birds", "Marcus", "416-555-0101", "cap@example.com", "Ann", "Bo"],
  );
  type(tree, "Player 2 (SL 5)", "Bob");
  tree = draw();
  type(tree, "Captain's phone", "416-555-0199");
  submit(draw());
  assert.deepEqual(h.calls.map((c) => c.draft), [
    { teamName: "Rail Birds", captainName: "Marcus", captainPhone: "416-555-0199", email: "cap@example.com", players: [{ name: "Ann", sl: 3 }, { name: "Bob", sl: 5 }] },
  ]);
  assert.deepEqual(r.players[1], { name: "Bo", sl: 5 });
});

test("the Sign-ups tabs put an Edit button on every row, the form in place of the row's buttons, and read the list again after a Save", () => {
  const players = read("components/signups.tsx");
  assert.match(players, /corrector\.open\(e\.id, signupDraft\(e\)\)/);
  assert.match(players, /editForm\(e, added\) \?\? \(/, "a listed row's buttons give way to the form");
  assert.match(players, /editForm\(e, inList != null\) \?\? <div className="person-actions">\{editButton\(e\)\}<\/div>/, "a cancelled row has Edit too");
  assert.match(players, /editSignupDetails\(id, directorKey, registrationId, details\)/);
  assert.match(players, /if \(\(await corrector\.save\(\)\) !== "saved"\) return;\s+say\(savedMessage\(name, corrector\.note\(\)\)\);\s+await refresh\(\);/);
  assert.match(
    players,
    /if \(result\.ok\) return result\.value\.phoneOnAnotherRecord \? \{ ok: true, note: CORRECTION_WORDS\.phoneOnAnotherRecord \} : \{ ok: true \};/,
    "the server's word that the phone is on another record becomes the tab's note",
  );
  assert.match(players, /if \(result\.notDirector\) refuse\(\);/, "a wrong key drops the list as the other changes do");
  assert.match(players, /Remove\s*<\/button>\s*\)\}\s*\{\/\* Last, so the main action leads\. \*\/\}\s*\{editButton\(e\)\}\s*<\/div>/, "Edit is last in a listed row");
  assert.equal(players.match(/\{editButton\(e\)\}/g)?.length, 2, "Edit appears only last in a listed row and alone in a cancelled one");
  const teams = read("components/team-signups.tsx");
  assert.match(teams, /editing\.corrector\.open\(r\.id, teamDraft\(r\)\)/);
  assert.match(teams, /\{open \? \(\s+<TeamRequestEditForm/, "a request card's buttons give way to the form");
  assert.match(teams, /correction\?\.id === r\.id && <TeamRequestEditForm/, "a declined request can be corrected too");
  assert.match(teams, /editTeamRequest\(e\.id, directorKey, requestId, team\)/);
  assert.match(teams, /if \(\(await corrector\.save\(\)\) !== "saved"\) return;\s+say\(savedLine\(name\)\);\s+await refresh\(\);/);
  assert.match(teams, /Decline\s*<\/button>\s*\{\/\* Last, so the main action leads\. \*\/\}\s*<EditButton r=\{r\} editing=\{editing\} \/>\s*<\/div>/, "Edit is last on a request card");
  assert.match(teams, /Restore\s*<\/button>\s*\)\}\s*\{correction\?\.id !== r\.id && <EditButton r=\{r\} editing=\{editing\} \/>\}\s*<\/div>/, "Edit is last on a declined request");
  assert.equal(teams.match(/<EditButton /g)?.length, 2);
});

test("a correction goes only through the server's route; with the route off nothing is sent the old way", () => {
  const api = read("lib/signup-api.ts");
  assert.match(api, /signupDetailsOnServer\(\{ id, key, registrationId, \.\.\.details \}/);
  assert.match(api, /async \(\) => \(\{ ok: false, error: NO_CORRECTIONS_HERE \}\)/);
  assert.equal(api.match(/async \(\) => \(\{ ok: false, error: NO_CORRECTIONS_HERE \}\)/g)?.length, 2, "a team request's correction has no old way either");
  assert.match(api, /teamRequestDetailsOnServer\(\{ id, key, requestId, team \}/, "a team request's correction is the server's route, where wrong keys are limited");
  assert.doesNotMatch(api, /edit_team_request|editTeamRequestAction/);
});
