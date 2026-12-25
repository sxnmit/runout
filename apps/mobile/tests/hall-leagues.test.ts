// A hall's page on the phone (app/venues/[id].tsx) lists the leagues played there (GET
// /api/v1/leagues/at/:hallId, 0237, read with no sign-in) and links to the hall's own
// leaderboard (/rankings?venueId=, the venue account its staff linked). The cards are pressed
// in Node: the .tsx is transpiled and its imports swapped for stand-ins.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { createApi, type ApiCall } from "../lib/api.ts";
import { fetchHallLeagues, HALL_LEAGUES_WORDS, hallBoardPath, hallLeaguesView, seasonStart, seasonStep, seasonTeams, seasonWhen, type HallLeague, type HallLeaguesView, type LeaguesAtHallReply } from "../components/finder/hall-leagues.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = "https://runout-dev.example";
const HALL = "e0000000-0000-4000-8000-0000000000e1";
const ACCOUNT = "f0000000-0000-4000-8000-0000000000f1";

const league = (id: string, name: string, status: "open" | "running", teams = 2): HallLeague => ({
  id,
  name,
  seasons: [{ id: `${id}-s`, name: "Winter 2027", gameType: "8-ball", status, startsOn: "2027-01-12", weekday: 2, rosterMin: 3, rosterMax: 6, teams }],
});
const aces = league("11111111-1111-4111-8111-111111111111", "Aces Tuesday", "open");
const bank = league("22222222-2222-4222-8222-222222222222", "Bank Shot Monday", "running", 6);
const ok = (leagues: HallLeague[]): ApiCall<LeaguesAtHallReply> => ({ ok: true, data: { leagues }, status: 200 });
const fail = (code: string, message = "the server's words"): ApiCall<LeaguesAtHallReply> => ({ ok: false, code: code as "internal", message, field: null, status: 500 });

test("the hall's leagues are read with no sign-in, even when someone is signed in, at the hall page's id", async () => {
  const seen: { url: string; auth: string | null }[] = [];
  const api = createApi({
    baseUrl: BASE,
    getToken: async () => "signed-in-token",
    fetch: (async (url: string, init: RequestInit) => {
      seen.push({ url: String(url), auth: new Headers(init.headers).get("authorization") });
      return new Response(JSON.stringify({ data: { leagues: [aces] } }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch,
  });
  const r = await fetchHallLeagues(api, HALL);
  assert.ok(r.ok);
  assert.deepEqual(seen, [{ url: `${BASE}/api/v1/leagues/at/${HALL}`, auth: null }]);
  await fetchHallLeagues(api, "a/b");
  assert.equal(seen[1].url, `${BASE}/api/v1/leagues/at/a%2Fb`);
});

test("the view: no card while it reads, for a hall with none or where leagues are off; one line on a failure", () => {
  assert.deepEqual(hallLeaguesView(null), { kind: "loading" });
  assert.deepEqual(hallLeaguesView(ok([])), { kind: "none" });
  for (const code of ["use-legacy", "no-server", "cancelled"]) assert.deepEqual(hallLeaguesView(fail(code)), { kind: "none" }, code);
  assert.deepEqual(hallLeaguesView(fail("internal", "stack trace")), { kind: "problem", message: HALL_LEAGUES_WORDS.problem });
  assert.deepEqual(hallLeaguesView(fail("rate-limited", "Too many league searches. Try again in 1 minute.")), { kind: "problem", message: "Too many league searches. Try again in 1 minute." });
  assert.equal((hallLeaguesView(ok([aces, bank])) as { line: string }).line, "2 leagues here, 1 taking teams.");
  assert.equal((hallLeaguesView(ok([bank])) as { line: string }).line, "1 league plays here.");
  assert.equal(seasonStart(aces.seasons[0]), "Starts Tue, Jan 12");
  assert.equal(seasonStart(bank.seasons[0]), "Started Tue, Jan 12");
  assert.equal(seasonWhen(aces.seasons[0]), "Tuesday nights · 8-ball");
  assert.equal(seasonTeams(aces.seasons[0]), "2 teams so far");
  assert.equal(seasonTeams({ status: "open", teams: 0 }), "No teams yet");
  assert.equal(seasonTeams(bank.seasons[0]), "6 teams");
  assert.deepEqual(seasonStep(aces.id, aces.seasons[0]), { label: "Register a team", path: `/leagues/team/new?leagueId=${aces.id}&seasonId=${aces.seasons[0].id}`, primary: true });
  assert.deepEqual(seasonStep(bank.id, bank.seasons[0]), { label: "See standings", path: `/leagues/${bank.id}/${bank.seasons[0].id}`, primary: false });
  assert.equal(hallBoardPath(ACCOUNT), `/rankings?venueId=${ACCOUNT}`);
});

// ---- the cards ----

type El = { type: unknown; props: Record<string, unknown> };
const named = (names: string[]) => names.map((n) => `export function ${n}() { return null; }`).join("\n");
const STUBS: Record<string, string> = {
  "react/jsx-runtime": `export const Fragment = "Fragment"; export function jsx(type, props) { return { type, props }; } export const jsxs = jsx;`,
  "react-native": `export const View = "View"; export const Pressable = "Pressable";`,
  "lucide-react-native": named(["ChevronRight"]),
  "@/components/finder/badge": named(["Badge"]),
  "@/components/ui/button": named(["Button"]),
  "@/components/ui/card": named(["Card", "CardHeader", "CardTitle", "CardContent"]),
  "@/components/ui/icon": named(["Icon"]),
  "@/components/ui/text": named(["Text"]),
};
const dir = mkdtempSync(join(tmpdir(), "hall-leagues-"));
after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
async function loadCards() {
  const out = ts.transpileModule(readFileSync(join(here, "components/finder/hall-leagues-card.tsx"), "utf8"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const code = out.replace(/from\s+["']([^"']+)["']/g, (_m, spec: string) => {
    if (spec === "./hall-leagues.ts") return `from ${JSON.stringify(pathToFileURL(join(here, "components/finder/hall-leagues.ts")).href)}`;
    assert.ok(spec in STUBS, `the cards import ${spec}, which this test doesn't know`);
    const stub = join(dir, `stub-${n++}.mjs`);
    writeFileSync(stub, STUBS[spec]);
    return `from ${JSON.stringify(pathToFileURL(stub).href)}`;
  });
  const file = join(dir, `cards-${n++}.mjs`);
  writeFileSync(file, code);
  return (await import(pathToFileURL(file).href)) as {
    HallLeaguesCard: (p: { view: HallLeaguesView; onRetry: () => void; open: (path: string) => void }) => El | null;
    HallRankingsCard: (p: { venueAccountId: string | null; name: string; open: (path: string) => void }) => El | null;
  };
}
const isEl = (v: unknown): v is El => typeof v === "object" && v !== null && "type" in v && "props" in v;
function all(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((x) => all(x, out));
  else if (isEl(node)) {
    out.push(node);
    for (const v of Object.values(node.props)) if (v && typeof v === "object") all(v, out);
  }
  return out;
}
const textOf = (node: unknown): string => (typeof node === "string" ? node : Array.isArray(node) ? node.map(textOf).join("") : isEl(node) ? textOf(node.props.children) : "");
const kindOf = (e: El) => (typeof e.type === "function" ? (e.type as { name: string }).name : String(e.type));
const pressables = (tree: unknown) => all(tree).filter((e) => kindOf(e) === "Button" || kindOf(e) === "Pressable");

test("the Leagues here card: each season's button opens its own step, and there is no card for none", async () => {
  const { HallLeaguesCard } = await loadCards();
  const opened: string[] = [];
  let retried = 0;
  const props = { onRetry: () => retried++, open: (p: string) => opened.push(p) };
  assert.equal(HallLeaguesCard({ ...props, view: { kind: "none" } }), null);
  assert.equal(HallLeaguesCard({ ...props, view: { kind: "loading" } }), null);

  const tree = HallLeaguesCard({ ...props, view: hallLeaguesView(ok([aces, bank])) });
  const text = textOf(tree);
  for (const words of ["Leagues here", "2 leagues here, 1 taking teams.", "Aces Tuesday", "Bank Shot Monday", "Taking teams", "In play", "Starts Tue, Jan 12 · Tuesday nights · 8-ball", "6 teams"]) {
    assert.ok(text.includes(words), `shows "${words}" (saw ${text})`);
  }
  const buttons = pressables(tree);
  assert.deepEqual(buttons.map((b) => b.props.accessibilityLabel), ["Register a team: Aces Tuesday, Winter 2027", "See standings: Bank Shot Monday, Winter 2027"]);
  for (const b of buttons) (b.props.onPress as () => void)();
  assert.deepEqual(opened, [seasonStep(aces.id, aces.seasons[0]).path, seasonStep(bank.id, bank.seasons[0]).path]);
  assert.equal(retried, 0);

  const problem = HallLeaguesCard({ ...props, view: hallLeaguesView(fail("offline")) });
  assert.ok(textOf(problem).includes(HALL_LEAGUES_WORDS.problem));
  const [retry] = pressables(problem);
  (retry.props.onPress as () => void)();
  assert.equal(retried, 1);
});

test("the Rankings card opens the hall's leaderboard by its venue account, and isn't there without one", async () => {
  const { HallRankingsCard } = await loadCards();
  const opened: string[] = [];
  assert.equal(HallRankingsCard({ venueAccountId: null, name: "Shy Lounge", open: (p) => opened.push(p) }), null);
  const tree = HallRankingsCard({ venueAccountId: ACCOUNT, name: "Shy Lounge", open: (p) => opened.push(p) });
  const [link] = pressables(tree);
  assert.equal(link.props.role, "link");
  assert.equal(link.props.accessibilityLabel, "Shy Lounge leaderboard");
  (link.props.onPress as () => void)();
  assert.deepEqual(opened, [`/rankings?venueId=${ACCOUNT}`]);
});

test("the hall page reads the leagues for its own id, drops an answer for another hall, and draws both cards", () => {
  const src = readFileSync(join(here, "app/venues/[id].tsx"), "utf8");
  assert.match(src, /fetchHallLeagues\(api, hallId, controller\.signal\)/);
  // A read for a hall the screen has left (aborted) never sets the leagues, and leaving aborts it.
  assert.match(src, /if \(!controller\.signal\.aborted\) setLeagues\(\{ hallId, tries: leagueTries, call \}\);/);
  assert.match(src, /setLeagues\(\{ hallId, tries: leagueTries, call \}\);\s*\}\);\s*return \(\) => controller\.abort\(\);\s*\}, \[hallId, leagueTries\]\);/);
  assert.match(src, /leagues && leagues\.hallId === hallId && leagues\.tries === leagueTries \? leagues\.call : null/);
  assert.ok(src.includes("<HallLeaguesCard view={leaguesView} onRetry={() => setLeagueTries((n) => n + 1)} open={open} />"));
  assert.ok(src.includes("<HallRankingsCard venueAccountId={v.venueAccountId} name={v.name} open={open} />"));
});
