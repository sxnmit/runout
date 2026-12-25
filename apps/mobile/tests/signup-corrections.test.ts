// A director corrects a sign-up's or a team request's details on the phone (privacy notice:
// "ask the event's director"): the controllers' edit calls against the tests' fake server and
// database (which decide with the same rules as 0230 and the route), the team call's request,
// and the edit forms in components/director/signups/correction-forms.tsx drawn by a small harness and
// pressed (type, Save, Cancel) on the real corrector from @runout/domain. The sheet's and the
// cards' wiring is read from the source.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { signupCorrector, signupDraft, teamDraft, teamRequestCorrector, type SendOutcome } from "@runout/domain/director/correction";
import { toPublic } from "@runout/domain/teams";
import { CHANGE_NO_ANSWER, createSignupsController } from "../lib/director/signups.ts";
import { createTeamSignupsController } from "../lib/director/team-signups.ts";
import { NO_SUCH_REQUEST, TEAM_WRONG_KEY, createTeamSignupServer } from "../lib/team-signup-server.ts";
import { directorKey, lives } from "./dms1-fakes.ts";
import { WRONG_KEY, fakeSignupServer, person } from "./dms3-fakes.ts";
import { teamEvent, withTeams } from "./dms7-fixtures.ts";
import { CONFIG, ORIGIN, captain, fakeTeamDb } from "./dms8-fakes.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(here, path), "utf8");
const repo = join(here, "..", "..");

// ---------------------------------------------------------------------------
// The sign-ups controller's edit
// ---------------------------------------------------------------------------

function players(names: string[]) {
  const fake = fakeSignupServer();
  const key = directorKey();
  const t = lives("Thursday Lives");
  fake.seed(t.id, key, { open: true, cap: null });
  for (const n of names) fake.signUp(t.id, person(n));
  const signups = createSignupsController({ id: t.id, key, server: fake.server });
  const reg = (name: string) => fake.regs(t.id).find((x) => x.name === name)!;
  return { fake, key, t, signups, reg };
}

test("edit sends the details once to the server's route, then reads the list again so the tab shows them", async () => {
  const s = players(["Ann", "Bo"]);
  await s.signups.refresh();
  const ann = s.reg("Ann");
  const lists = s.fake.lists().length;
  assert.deepEqual(await s.signups.edit(ann.id, { name: "Ann Lee", phone: "416-555-0199", email: "" }), { ok: true, phoneChanged: true }, "a phone change carries the fixed line's flag");
  const sent = s.fake.calls.filter((c) => c.kind === "details");
  assert.deepEqual(sent.map((c) => [c.registrationId, c.details]), [[ann.id, { name: "Ann Lee", phone: "416-555-0199", email: "" }]]);
  assert.equal(s.fake.lists().length, lists + 1, "the list is read again");
  const shown = s.signups.state().list?.registrations.find((r) => r.id === ann.id);
  assert.deepEqual([shown?.name, shown?.phone, shown?.email], ["Ann Lee", "416-555-0199", null]);
});

test("every phone change comes back with the same flag, whether or not the phone is on another event's sign-up; the other sign-up is untouched", async () => {
  const s = players(["Ann"]);
  s.fake.seed("other001", directorKey(), { open: true, cap: null });
  s.fake.signUp("other001", { ...person("Bob"), phone: "416-555-0177" });
  await s.signups.refresh();
  const ann = s.reg("Ann");
  assert.deepEqual(await s.signups.edit(ann.id, { name: "Ann", phone: "416-555-0166", email: ann.email ?? "" }), { ok: true, phoneChanged: true }, "a phone nobody has");
  assert.deepEqual(await s.signups.edit(ann.id, { name: "Ann", phone: "416-555-0177", email: ann.email ?? "" }), { ok: true, phoneChanged: true }, "Bob's phone: the same answer");
  assert.equal(s.fake.regs("other001")[0].phone, "416-555-0177");
  assert.equal(s.fake.regs("other001")[0].name, "Bob");
  assert.deepEqual(await s.signups.edit(ann.id, { name: "Ann Lee", phone: "416-555-0177", email: ann.email ?? "" }), { ok: true }, "no phone change: no flag");
});

test("a refusal comes back in the server's words and changes nothing; no answer is never sent again; a wrong key drops the list", async () => {
  const s = players(["Ann", "Bo"]);
  await s.signups.refresh();
  const annId = s.reg("Ann").id;
  const taken = await s.signups.edit(annId, { name: "Ann", phone: s.reg("Bo").phone, email: "" });
  assert.deepEqual(taken, { ok: false, reason: "refused", message: "Another sign-up for this event already has that phone number." });
  s.fake.state.loseNextReply = true;
  const lost = await s.signups.edit(annId, { name: "Ann B", phone: "416-555-0177", email: "" });
  assert.deepEqual(lost, { ok: false, reason: "no-answer", message: CHANGE_NO_ANSWER });
  assert.equal(s.fake.calls.filter((c) => c.kind === "details").length, 2, "sent once each, never again");
  const other = createSignupsController({ id: s.t.id, key: directorKey(), server: s.fake.server });
  const wrong = await other.edit(annId, { name: "X", phone: "416-555-0100", email: "" });
  assert.equal(wrong.ok, false, "nothing loaded yet: nothing sent");
  await other.refresh();
  assert.equal(other.state().notDirector, true);
  assert.equal(other.state().problem, WRONG_KEY);
  assert.deepEqual(await other.edit(annId, { name: "X", phone: "416-555-0100", email: "" }), { ok: false, reason: "not-director", message: WRONG_KEY });
  assert.equal(s.fake.calls.filter((c) => c.kind === "details").length, 2, "a refused key sends no correction");
});

// ---------------------------------------------------------------------------
// The team call and the team controller's edit
// ---------------------------------------------------------------------------

function teams() {
  const db = fakeTeamDb();
  const key = directorKey();
  const e = withTeams(teamEvent(), ["Breakers"], [0]);
  db.seed(e.id, key, () => toPublic(e), { open: true });
  const server = createTeamSignupServer({ config: CONFIG, request: db.request, origin: ORIGIN, fetch: db.route });
  const tab = createTeamSignupsController({ id: e.id, key, server });
  const rail = captain("Rail Riders", [
    ["Jo", 5],
    ["Kai", 5],
    ["Lu", 5],
  ]);
  db.ask(e.id, rail);
  const cue = captain("Cue Crew", [
    ["Gus", 4],
    ["Hal", 4],
    ["Ivy", 4],
  ]);
  db.ask(e.id, cue);
  const id = (name: string) => db.requests(e.id).find((r) => r.teamName === name)!.id;
  return { db, key, e, server, tab, rail, cue, id };
}

test("a team correction is one PUT to the server's route, key in the header only, cleaned as a request is sent, checked first; a bad id sends nothing", async () => {
  const s = teams();
  const fixed = { ...s.rail, teamName: "  Rail   Riders II ", captainPhone: " 416-555-0188 ", email: "", players: s.rail.players.map((p, i) => (i === 0 ? { ...p, name: "Jo  Ann" } : p)) };
  const requestId = s.id("Rail Riders");
  const answer = await s.server.edit(s.e.id, s.key, requestId, fixed);
  assert.equal(answer.ok, true);
  const [call] = s.db.of("route");
  assert.equal(call.method, "PUT");
  assert.equal(call.url, `${ORIGIN}/api/v1/events/${s.e.id}/team-requests/${requestId}/details`);
  assert.equal(call.headers.authorization, `Bearer ${s.key}`);
  assert.ok(!call.body.includes(s.key), "the key is never in the body");
  assert.deepEqual(call.args, {
    teamName: "Rail Riders II",
    captainName: s.rail.captainName,
    captainPhone: "416-555-0188",
    email: "",
    players: [
      { name: "Jo Ann", sl: 5 },
      { name: "Kai", sl: 5 },
      { name: "Lu", sl: 5 },
    ],
  });
  assert.equal(s.db.calls.filter((c) => c.fn !== "route" && c.url.includes("edit")).length, 0, "nothing goes to the database's REST API");
  assert.deepEqual(await s.server.edit(s.e.id, s.key, "drop table", fixed), { ok: false, kind: "refused", message: NO_SUCH_REQUEST });
  const blank = await s.server.edit(s.e.id, s.key, s.id("Cue Crew"), { ...s.cue, teamName: " " });
  assert.equal(blank.ok, false);
  assert.equal(s.db.of("route").length, 1, "the form's checks refuse before anything is sent");
  assert.deepEqual(await s.server.edit(s.e.id, directorKey(), s.id("Cue Crew"), s.cue), { ok: false, kind: "not-director", message: TEAM_WRONG_KEY });
  // No server set in this build: nothing is sent.
  const offline = createTeamSignupServer({ config: CONFIG, request: s.db.request, fetch: s.db.route });
  assert.deepEqual(await offline.edit(s.e.id, s.key, s.id("Cue Crew"), s.cue), { ok: false, kind: "not-connected", message: "The database is not connected." });
  assert.equal(s.db.of("route").length, 2);
});

test("the team tab's edit sends once, reads the list again, and answers a refusal in the database's words", async () => {
  const s = teams();
  await s.tab.refresh();
  const ok = await s.tab.edit(s.id("Cue Crew"), { ...s.cue, captainName: "Gus Lee" });
  assert.deepEqual(ok, { ok: true });
  assert.equal(s.tab.state().admin?.requests.find((r) => r.teamName === "Cue Crew")?.captainName, "Gus Lee", "the list was read again");
  const taken = await s.tab.edit(s.id("Cue Crew"), { ...s.cue, teamName: "Rail Riders" });
  assert.deepEqual(taken, { ok: false, reason: "refused", message: "Another team already has that name." });
  assert.equal(s.tab.state().busy, null, "the buttons are back once the answer came");
  const gone = await s.tab.edit("8d000000-0000-4000-8000-999999999999", s.cue);
  assert.deepEqual(gone, { ok: false, reason: "refused", message: NO_SUCH_REQUEST });
});

// ---------------------------------------------------------------------------
// The forms, drawn and pressed
// ---------------------------------------------------------------------------

type Node = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
const moduleUrl = (code: string) => `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
const JSX = moduleUrl(`const el = (type, props, key) => ({ type, props: props ?? {}, key }); export const jsx = el, jsxs = el, Fragment = "Fragment";`);
const RN = moduleUrl(`export const View = "View";`);
const KIT = moduleUrl(`export const Button = "Button", Input = "Input", Text = "Text";`);

async function forms() {
  const out = ts.transpileModule(read("components/director/signups/correction-forms.tsx"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const domain = pathToFileURL(join(repo, "packages/domain/src/director/correction.ts")).href;
  const code = out
    .replace(/from "react\/jsx-runtime"/g, `from "${JSX}"`)
    .replace(/from "react-native"/g, `from "${RN}"`)
    .replace(/from "@\/components\/ui\/(button|input|text)"/g, `from "${KIT}"`)
    .replace(/from "@runout\/domain\/director\/correction"/g, `from "${domain}"`);
  assert.doesNotMatch(code, /from "@\//, "every app import is stubbed");
  return (await import(moduleUrl(code))) as typeof import("../components/director/signups/correction-forms.tsx");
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
const button = (tree: unknown, label: string) => {
  const found = all(tree, (n) => n.type === "Button" && text(n) === label);
  assert.equal(found.length, 1, `one ${label} button`);
  return found[0];
};
/** The Input labelled by the Text whose words are `label` (nativeID / aria-labelledby). */
const input = (tree: unknown, label: string) => {
  const [lab] = all(tree, (n) => n.type === "Text" && text(n) === label && typeof n.props.nativeID === "string");
  assert.ok(lab, `a ${label} label`);
  const [field] = all(tree, (n) => n.type === "Input" && n.props["aria-labelledby"] === lab.props.nativeID);
  assert.ok(field, `the ${label} field`);
  return field;
};
const type = (tree: unknown, label: string, value: string) => (input(tree, label).props.onChangeText as (t: string) => void)(value);
const press = (node: Node) => (node.props.onPress as () => void)();

function held() {
  const calls: { id: string; draft: unknown; answer: (o: SendOutcome) => void }[] = [];
  return { calls, send: (id: string, draft: unknown) => new Promise<SendOutcome>((answer) => calls.push({ id, draft, answer })) };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const reg = { id: "r1", playerId: "p1", name: "Ann Lee", phone: "416-555-0101", email: "ann@example.com", fargoId: null, fargoRating: 600, skill: 5, status: "confirmed" as const, at: 1 };

test("the sheet's form: fields start with the sign-up, typing edits the draft, Save sends once and is off while on its way, the form closes when taken", async () => {
  const { SignupEditForm } = await forms();
  const h = held();
  const c = signupCorrector({ send: h.send });
  c.open(reg.id, signupDraft(reg));
  const draw = () => expand(SignupEditForm({ name: reg.name, state: c.state()!, corrector: c, inPlayers: false, onSave: () => void c.save() }));
  let tree = draw();
  assert.deepEqual(["Name", "Phone", "Email (optional)"].map((l) => input(tree, l).props.value), ["Ann Lee", "416-555-0101", "ann@example.com"]);
  assert.deepEqual(["Name", "Phone", "Email (optional)"].map((l) => input(tree, l).props.keyboardType), ["default", "phone-pad", "email-address"]);
  type(tree, "Name", "Ann Leigh");
  tree = draw();
  press(button(tree, "Save"));
  tree = draw();
  assert.equal(button(tree, "Saving").props.disabled, true);
  assert.equal(button(tree, "Cancel").props.disabled, true);
  assert.equal(input(tree, "Name").props.editable, false);
  press(button(tree, "Saving"));
  // Return in a field saves too: still once.
  (input(tree, "Phone").props.onSubmitEditing as () => void)();
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.calls[0].draft, { name: "Ann Leigh", phone: "416-555-0101", email: "ann@example.com" });
  h.calls[0].answer({ ok: true });
  await tick();
  assert.equal(c.state(), null);
});

test("the sheet's form shows a problem or a refusal as an alert and keeps what was typed; Cancel sends nothing", async () => {
  const { SignupEditForm } = await forms();
  const h = held();
  const c = signupCorrector({ send: h.send });
  c.open(reg.id, signupDraft(reg));
  const draw = () => expand(SignupEditForm({ name: reg.name, state: c.state()!, corrector: c, inPlayers: true, onSave: () => void c.save() }));
  let tree = draw();
  assert.match(text(tree), /the list keeps the name it was added with/);
  type(tree, "Email (optional)", "nope");
  press(button(draw(), "Save"));
  await tick();
  tree = draw();
  assert.equal(text(all(tree, (n) => n.props.role === "alert")[0]), "That does not look like an email address");
  assert.equal(input(tree, "Email (optional)").props.value, "nope");
  press(button(tree, "Cancel"));
  assert.equal(c.state(), null);
  assert.equal(h.calls.length, 0);
});

test("the team card's form has the team, the captain's contact and each player with their SL; Save sends the corrected request", async () => {
  const { TeamRequestEditForm } = await forms();
  const r = { id: "t1", teamName: "Rail Riders", captainName: "Jo", phone: "416-555-0101", email: null, players: [{ name: "Jo", sl: 6 }, { name: "Kai", sl: 6 }], waitlist: false, status: "new" as const, at: 1 };
  const h = held();
  const c = teamRequestCorrector({ send: h.send });
  c.open(r.id, teamDraft(r));
  const draw = () => expand(TeamRequestEditForm({ teamName: r.teamName, state: c.state()!, corrector: c, onSave: () => void c.save() }));
  let tree = draw();
  assert.deepEqual(
    ["Team name", "Captain's name", "Captain's phone", "Email (optional)", "Player 1 (SL 6)", "Player 2 (SL 6)"].map((l) => input(tree, l).props.value),
    ["Rail Riders", "Jo", "416-555-0101", "", "Jo", "Kai"],
  );
  type(tree, "Player 2 (SL 6)", "Kai Lu");
  tree = draw();
  press(button(tree, "Save"));
  assert.deepEqual(h.calls.map((x) => x.draft), [{ teamName: "Rail Riders", captainName: "Jo", captainPhone: "416-555-0101", email: "", players: [{ name: "Jo", sl: 6 }, { name: "Kai Lu", sl: 6 }] }]);
});

test("the sheet has Edit details and shows the form in place of its actions; the cards and declined rows have Edit; the tabs say Saved", () => {
  const sheet = read("components/director/signups/actions.tsx");
  assert.match(sheet, /corrector\.open\(row\.registration\.id, signupDraft\(row\.registration\)\)/);
  assert.match(sheet, /\{editing \|\| question \? null : row\.actions\.map/, "the actions give way to the form");
  assert.match(sheet, /<SignupEditForm name=\{row\.registration\.name\} state=\{editing\}/);
  assert.match(sheet, /corrector\.cancel\(\);\s+onClose\(\);/, "closing the sheet closes the form");
  const tab = read("app/director/[id]/signups.tsx");
  assert.match(tab, /if \(\(await corrector\.save\(\)\) !== "saved"\) return;\s+setSheetFor\(null\);\s+setMessage\(savedMessage\(name, corrector\.note\(\)\)\);/);
  assert.match(tab, /"phoneChanged" in r && r\.phoneChanged \? \{ ok: true, note: CORRECTION_WORDS\.phoneChanged \} : \{ ok: true \}/);
  assert.match(tab, /edit\.current\(registrationId, details\)/);
  const card = read("components/director/team/request-card.tsx");
  assert.match(card, /\{open \? \(\s+<TeamRequestEditForm/);
  assert.match(card, /<EditButton id=\{card\.id\} teamName=\{card\.teamName\} editing=\{editing\} \/>/);
  const teamTab = read("app/director/team/[id]/signups.tsx");
  assert.match(teamTab, /<EditButton id=\{row\.id\} teamName=\{row\.teamName\} editing=\{editing\} \/>/, "a declined request has Edit");
  assert.match(teamTab, /if \(r\) corrector\.open\(r\.id, teamDraft\(r\)\);/);
  assert.match(teamTab, /if \(\(await corrector\.save\(\)\) === "saved"\) setSaid\(savedLine\(name\)\);/);
});
