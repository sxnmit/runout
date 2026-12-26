// Start next season on the phone (docs/decisions/0048-next-season.md): the operator's read and
// step with this phone's device key; the picker (components/leagues/next-season-operator.tsx)
// drawn with stand-ins for the kit and pressed like an operator would, on the real rules from
// @runout/domain/league-carry; what a captain's phone keeps for the new team; and the screens'
// wiring, read from their source.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { emptyPick, type CarryPick } from "@runout/domain/league-carry";
import { createApi } from "../lib/api.ts";
import { KEY_STOPPED, newCaptainCodes, readNextSeason, runNextPath, type CarryView } from "../components/leagues/operator.ts";
import { KEEP_FAILED, keepForNextSeason, latestOf, type LaterTeam } from "../components/leagues/next-season.ts";
import type { TeamCode } from "../components/leagues/codes.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..", "..");
const read = (f: string) => readFileSync(join(root, f), "utf8");
const BASE = "https://runout-dev.vercel.app";
const L = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const DEVICE_KEY = `rk1_${"K".repeat(43)}`;
const TOKEN = "sign-in-token-of-a";

type Seen = { url: string; method: string; headers: Record<string, string> };
function server(status: number, body: unknown) {
  const seen: Seen[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    seen.push({ url: String(url).replace(`${BASE}/api/v1`, ""), method: String(init.method), headers: init.headers as Record<string, string> });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof globalThis.fetch;
  return { api: createApi({ baseUrl: BASE, fetch, getToken: async () => TOKEN }), seen };
}

const VIEW: CarryView = {
  from: { id: S, name: "Winter 2027", status: "done" },
  settings: { name: "Winter 2027", gameType: "8-ball", format: "team-round-robin", startsOn: "2027-01-12", weekday: 2, rounds: 1, gamesPerMatch: 9, pointsWin: 2, pointsTie: 1, pointsLoss: 0, rosterMin: 3, rosterMax: 8, playoffTeams: 4, skipDates: [] },
  divisions: [{ id: "d1", name: "North", sort: 0 }],
  teams: [
    { id: "t1", name: "Sharks", divisionId: "d1", withdrawn: false, makerLeft: false, players: [{ id: "r1", name: "Ann", role: "captain", onRecord: true, madeTeam: true }, { id: "r2", name: "Bo", role: "player", onRecord: true, madeTeam: false }, { id: "r3", name: "Former player", role: "player", onRecord: false, madeTeam: false }] },
    { id: "t2", name: "Cues", divisionId: "d1", withdrawn: true, makerLeft: false, players: [{ id: "r4", name: "Cy", role: "captain", onRecord: true, madeTeam: true }] },
  ],
};

test("the picker's read goes with this phone's device key and never the sign-in token; a stopped key says so", async () => {
  const ok = server(200, { data: VIEW });
  const out = await readNextSeason(ok.api, L, DEVICE_KEY, S);
  assert.deepEqual(out, { ok: true, data: VIEW, said: "" });
  assert.equal(ok.seen.length, 1);
  assert.deepEqual([ok.seen[0].method, ok.seen[0].url], ["GET", `/leagues/${L}/seasons/${S}/next`]);
  assert.equal(ok.seen[0].headers.authorization, `Bearer ${DEVICE_KEY}`);
  assert.ok(!JSON.stringify(ok.seen[0].headers).includes(TOKEN));
  const stopped = server(403, { error: { code: "wrong-key", message: "x", fields: [] } });
  assert.deepEqual(await readNextSeason(stopped.api, L, DEVICE_KEY, S), { ok: false, message: KEY_STOPPED, field: null, code: "wrong-key" });
  const refused = server(422, { error: { code: "refused", message: "A next season starts from one that has started.", fields: [] } });
  const r = await readNextSeason(refused.api, L, DEVICE_KEY, S);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.code, "refused");
  assert.equal(runNextPath("a b", "c/d"), "/leagues/run/a%20b/next?from=c%2Fd");
});

test("a captain's phone keeps the same captain code for the new team, and never a join code, roster row or leave code", async () => {
  const put: TeamCode[] = [];
  const held: TeamCode = { leagueId: L, seasonId: S, teamId: "t1", teamName: "Sharks", role: "captain", captainCode: DEVICE_KEY, joinCode: "j".repeat(12), rosterId: "r1", leaveCode: "x".repeat(36), playerName: "Ann", at: "2027-01-01T00:00:00.000Z" };
  const later: LaterTeam = { seasonId: "s2", seasonName: "Spring", seasonStatus: "draft", teamId: "t9", teamName: "Sharks" };
  const out = await keepForNextSeason({ put: async (e) => (put.push(e), e) }, held, later, () => new Date("2027-03-01T12:00:00Z"));
  assert.deepEqual(out, { ok: true, path: `/leagues/team/${L}/s2/t9`, team: put[0] });
  assert.deepEqual(put, [{ leagueId: L, seasonId: "s2", teamId: "t9", teamName: "Sharks", role: "captain", captainCode: DEVICE_KEY, at: "2027-03-01T12:00:00.000Z" }]);
  assert.deepEqual(await keepForNextSeason({ put: async () => Promise.reject(new Error("full")) }, held, later), { ok: false, message: KEEP_FAILED });
  const player = { ...held, role: "player" as const, captainCode: undefined };
  const none: TeamCode[] = [];
  assert.deepEqual(await keepForNextSeason({ put: async (e) => (none.push(e), e) }, player, later), { ok: false, message: KEEP_FAILED });
  assert.equal(none.length, 0, "a player's phone keeps nothing for the new team");
  assert.equal(latestOf([later, { ...later, seasonId: "s3" }])?.seasonId, "s3");
  assert.equal(latestOf(undefined), null);
  assert.equal(latestOf("not a list" as never), null);
});

// ---- the picker, drawn ----------------------------------------------------------------------

type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
const url = (code: string) => `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
const el = (name: string) => `export const ${name} = (props) => ({ type: ${JSON.stringify(name)}, props });`;
const STUBS: Record<string, string> = {
  "react/jsx-runtime": url(`export const jsx = (type, props) => (typeof type === "function" ? type(props ?? {}) : { type, props: props ?? {} }); export const jsxs = jsx; export const Fragment = "Fragment";`),
  "expo-router": url(`export const router = { push: (h) => (globalThis.__pushed = h) };`),
  "react-native": url(el("View")),
  react: url(`export const useState = (v) => [globalThis.__said ?? v, (x) => (globalThis.__said = x)];`),
  "@/lib/copy-text": url(`export const copyText = async (t) => ((globalThis.__copied = t), globalThis.__copyFails ? "failed" : "copied");`),
  "@/components/account/parts": url(el("CheckRow")),
  "@/components/finder/badge": url(el("Badge")),
  "@/components/ui/button": url(el("Button")),
  "@/components/ui/card": url(["Card", "CardContent", "CardDescription", "CardFooter", "CardHeader", "CardTitle"].map(el).join("\n")),
  "@/components/ui/text": url(el("Text")),
  "./parts": url(["Choice", "Field", "Said"].map(el).join("\n")),
  "./operator": url(`export const runNextPath = (l, s) => "/leagues/run/" + l + "/next?from=" + s; export const WEEKDAYS = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];`),
  "./view": url(`export const dayLabel = (d) => "day " + d;`),
  "@runout/domain/league-carry": pathToFileURL(join(repo, "packages/domain/src/league-carry.ts")).href,
};

async function picker() {
  const out = ts.transpileModule(read("components/leagues/next-season-operator.tsx"), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const code = out.replace(/from "([^"]+)"/g, (m, spec: string) => {
    assert.ok(STUBS[spec], `a stand-in for ${spec}`);
    return `from "${STUBS[spec]}"`;
  });
  return (await import(url(code))) as typeof import("../components/leagues/next-season-operator.tsx");
}

function all(node: unknown, keep: (n: El) => boolean, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((c) => all(c, keep, out));
  else if (node && typeof node === "object" && "type" in node) {
    const n = node as El;
    if (keep(n)) out.push(n);
    all(n.props.children, keep, out);
  }
  return out;
}
const words = (node: unknown): string =>
  Array.isArray(node) ? node.map(words).join(" ") : node && typeof node === "object" && "props" in node ? words((node as El).props.children) : node == null || node === false ? "" : String(node);
const row = (tree: unknown, name: string) => {
  const found = all(tree, (n) => n.type === "CheckRow" && all(n.props.children, (c) => c.type === "Text" && words(c) === name).length > 0);
  assert.equal(found.length, 1, `one ${name} row`);
  return found[0];
};

test("the picker: everyone who can come is ticked; withdrawn teams and people off record can't be", async () => {
  const { NextSeasonPicker } = await picker();
  const tree = NextSeasonPicker({ view: VIEW, pick: emptyPick(), form: { name: "Spring", startsOn: "2027-04-06", weekday: "2" }, errors: {}, busy: false, onPick() {}, onForm() {}, onSend() {} });
  assert.deepEqual(["Sharks", "Ann", "Bo"].map((n) => [row(tree, n).props.checked, !!row(tree, n).props.disabled]), [[true, false], [true, false], [true, false]]);
  assert.deepEqual([row(tree, "Former player").props.checked, row(tree, "Former player").props.disabled], [false, true]);
  assert.deepEqual([row(tree, "Cues").props.checked, row(tree, "Cues").props.disabled], [false, true]);
  const text = words(tree);
  assert.match(text, /1 team and 2 players come back\./);
  assert.match(text, /No longer on record/);
  assert.match(text, /Withdrew last season/);
  assert.doesNotMatch(text, /\bCy\b/);
});

test("the picker: unticking changes the pick; a team with no captain says so on its row and Start is off", async () => {
  const { NextSeasonPicker } = await picker();
  let pick: CarryPick = emptyPick();
  let sent = 0;
  const draw = () => NextSeasonPicker({ view: VIEW, pick, form: { name: "Spring", startsOn: "2027-04-06", weekday: "2" }, errors: {}, busy: false, onPick: (p) => void (pick = p), onForm() {}, onSend: () => void sent++ });
  (row(draw(), "Ann").props.onChange as () => void)();
  assert.deepEqual(pick, { teams: [], players: ["r1"] });
  let tree = draw();
  assert.match(String(row(tree, "Sharks").props.problem), /Sharks needs one of its captains to come back/);
  const start = () => all(draw(), (n) => n.type === "Button" && /Start next season/.test(words(n)))[0];
  assert.equal(start().props.disabled, true);
  (row(tree, "Sharks").props.onChange as () => void)();
  tree = draw();
  assert.equal(row(tree, "Bo").props.disabled, true, "a team left out has its players off too");
  assert.equal(start().props.disabled, false);
  (start().props.onPress as () => void)();
  assert.equal(sent, 1);
});

test("the start card goes to the next-season screen for that season", async () => {
  const { StartNextCard } = await picker();
  const card = StartNextCard({ leagueId: L, seasonId: S });
  (all(card, (n) => n.type === "Button")[0].props.onPress as () => void)();
  assert.equal((globalThis as { __pushed?: string }).__pushed, `/leagues/run/${L}/next?from=${S}`);
});

test("wiring: only a started season of a live league offers it; nothing is read without the league's key; the team page reads later teams for a captain only", () => {
  const season = read("app/leagues/run/[leagueId]/[seasonId].tsx");
  assert.match(season, /\{!league\.archived && carryFromRefusal\(season\.status\) === null \? <StartNextCard/);
  assert.match(season, /\/\^\\d\{1,3\}\$\/\.test\(made\)/, "the landing note is a team count, never words from the address");
  const next = read("app/leagues/run/[leagueId]/next.tsx");
  assert.match(next, /if \(!key \|\| !from\) return \{ ok: true, data: null \}/);
  assert.match(next, /const gate = gateScreen\(access, stopped, forget\);\n\s+if \(gate\) return gate;/);
  assert.match(next, /kind: "next-season"/);
  assert.doesNotMatch(next, /codes\.put|TeamCodes|teamCodes|captainCode|joinCode|leaveCode/, "the operator's phone keeps no team code");
  // New captain codes are held on this screen until Done, never put in the address.
  assert.match(next, /if \(codes\.length > 0\) return setMade\(\{ path, codes \}\);/);
  assert.match(next, /const path = `\$\{runSeasonPath\(leagueId, out\.data\.season\.id\)\}\?made=\$\{out\.data\.teams\.length\}`;/);
  assert.match(next, /<NewCaptainCodesCard codes=\{made\.codes\} onDone=\{\(\) => router\.replace\(made\.path as Href\)\} \/>/);
  const team = read("app/leagues/team/[leagueId]/[seasonId]/[teamId].tsx");
  assert.match(team, /team\?\.ok && team\.data\.as === "captain" \? latestOf\(team\.data\.later\) : null/);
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

test("the picker says on the team's card, before sending, that leaving out its maker gives it a new captain code", async () => {
  const { NextSeasonPicker } = await picker();
  const draw = (pick: CarryPick) => NextSeasonPicker({ view: CO, pick, form: { name: "Spring", startsOn: "2027-04-06", weekday: "2" }, errors: {}, busy: false, onPick() {}, onForm() {}, onSend() {} });
  assert.doesNotMatch(words(draw(emptyPick())), /Sharks gets a new captain code|You'll see/);
  const tree = draw({ teams: [], players: ["r1"] });
  const notice = all(tree, (n) => n.type === "Text" && /gets a new captain code/.test(words(n)));
  assert.equal(notice.length, 1);
  assert.match(words(notice[0]), /^Sharks gets a new captain code, because someone who could run the team with the old one isn't coming back\. You'll see the new code once, after you start\. Pass it to the captain\.$/);
  assert.match(words(tree), /1 team gets a new captain code\. You'll see it once, after you start\./);
  assert.equal(all(tree, (n) => n.type === "Button" && /Start next season/.test(words(n)))[0].props.disabled, false);
});

test("the new codes card shows each code once, copies it, and goes to the season on Done", async () => {
  const { NewCaptainCodesCard } = await picker();
  const reply = { season: { id: "s2" } as never, teams: [{ id: "n1", name: "Sharks", from: "t1", players: 1, captainCode: "c".repeat(36) }, { id: "n2", name: "Rails", from: "t2", players: 2 }] };
  const codes = newCaptainCodes(reply);
  assert.deepEqual(codes, [{ teamId: "n1", name: "Sharks", code: "c".repeat(36) }]);
  let done = 0;
  const g = globalThis as { __said?: unknown; __copied?: string; __copyFails?: boolean };
  g.__said = undefined;
  const card = NewCaptainCodesCard({ codes, onDone: () => void done++ });
  const shown = all(card, (n) => n.type === "Text" && n.props.selectable === true);
  assert.deepEqual(shown.map((n) => [words(n), n.props["aria-label"]]), [["c".repeat(36), "Captain code for Sharks"]]);
  assert.match(words(card), /New captain codes, shown this once\. Pass each one to that team's captain: the old code doesn't open the new team\./);
  assert.doesNotMatch(words(card), /Rails/);
  const copy = all(card, (n) => n.type === "Button" && /Copy Sharks's code/.test(words(n)))[0];
  await (copy.props.onPress as () => Promise<void>)();
  assert.equal(g.__copied, "c".repeat(36));
  assert.equal(g.__said, "Sharks's captain code copied.");
  g.__copyFails = true;
  await (copy.props.onPress as () => Promise<void>)();
  assert.match(String(g.__said), /Couldn't copy/);
  g.__copyFails = false;
  g.__said = undefined;
  (all(card, (n) => n.type === "Button" && words(n) === "Done")[0].props.onPress as () => void)();
  assert.equal(done, 1);
});
