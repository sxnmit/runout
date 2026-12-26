// A hall's public page (/venues/<id>) lists the leagues played there (GET
// /api/v1/leagues/at/:hallId, 0237) and links to the hall's leaderboard; a
// venue's staff page links owners and managers to the rankings desk
// (lib/venue-rankings.ts). The card is drawn by tests/mini-react.ts with the
// league call stood in, so nothing is sent anywhere.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { atHallPath, atHallView, HALL_LEAGUES_WORDS, type LeaguesAtHallReply } from "../lib/leagues/at-hall.ts";
import type { LeagueResult } from "../lib/leagues/api.ts";
import type { FoundLeague } from "../lib/leagues/near.ts";
import { leaderboardPath, mayUseRankingsDesk, rankingsDeskPath, staffRankingsLinks } from "../lib/venue-rankings.ts";
import { dataUrl, fileUrl, loadModule, Mini, nodes, reactStub, settle, text, type El } from "./mini-react.ts";

const root = new URL("..", import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

const HALL = "e0000000-0000-4000-8000-0000000000e1";
const OTHER = "e0000000-0000-4000-8000-0000000000e2";
const ACCOUNT = "f0000000-0000-4000-8000-0000000000f1";

const league = (id: string, name: string, status: "open" | "running", teams = 2): FoundLeague => ({
  id,
  name,
  distanceKm: null,
  hall: { id: HALL, name: "Shy Lounge", addressLine: "1 Queen St W", city: "Toronto", region: "ON", country: "CA" },
  seasons: [{ id: `${id}-s`, name: "Winter 2027", gameType: "8-ball", status, startsOn: "2027-01-12", weekday: 2, rosterMin: 3, rosterMax: 6, teams }],
});
const aces = league("11111111-1111-4111-8111-111111111111", "Aces Tuesday", "open");
const bank = league("22222222-2222-4222-8222-222222222222", "Bank Shot Monday", "running", 6);
const ok = (leagues: FoundLeague[]): LeagueResult<LeaguesAtHallReply> => ({ ok: true, data: { leagues } });
const fail = (code: string, message = "the server's words"): LeagueResult<LeaguesAtHallReply> => ({ ok: false, error: { code, message, fields: [] } as never });

test("the view: nothing while it reads, no card for a hall with none or where leagues are off, one line and Try again on a failure", () => {
  assert.deepEqual(atHallView(null), { kind: "loading" });
  assert.deepEqual(atHallView(ok([])), { kind: "none" });
  assert.deepEqual(atHallView(fail("use-legacy")), { kind: "none" });
  assert.deepEqual(atHallView(fail("offline")), { kind: "problem", message: HALL_LEAGUES_WORDS.problem });
  assert.deepEqual(atHallView(fail("internal", "Something broke: stack trace")), { kind: "problem", message: HALL_LEAGUES_WORDS.problem }, "never the server's raw words");
  assert.deepEqual(atHallView(fail("rate-limited", "Too many league searches. Try again in 1 minute.")), { kind: "problem", message: "Too many league searches. Try again in 1 minute." });
  assert.equal((atHallView(ok([aces, bank])) as { line: string }).line, "2 leagues here, 1 taking teams.");
  assert.equal((atHallView(ok([bank])) as { line: string }).line, "1 league plays here.");
  assert.equal((atHallView(ok([bank, { ...bank, id: "x" }])) as { line: string }).line, "2 leagues play here.");
  assert.equal(atHallPath("a/b"), "/at/a%2Fb");
});

type CardMod = { HallPublicLeagues: (p: { hallId: string }) => El; HallRankingsLink: (p: { venueAccountId: string | null; name: string }) => El | null };

async function drawCard(answer: (path: string) => Promise<LeagueResult<LeaguesAtHallReply>>, hallId = HALL) {
  const holder: { current: Mini | null } = { current: null };
  const react = reactStub(holder);
  const sent: { method: string; path: string; opts: unknown }[] = [];
  const g = globalThis as Record<string, unknown>;
  const n = Math.random().toString(36).slice(2);
  g[`__call${n}`] = (method: string, path: string, opts?: unknown) => {
    sent.push({ method, path, opts });
    return answer(path);
  };
  const mod = await loadModule<CardMod>("components/hall-public-leagues.tsx", {
    ...react,
    "@/lib/leagues/api": dataUrl(`export const leagueCall = (...a) => globalThis.__call${n}(...a);`),
    "@/lib/leagues/at-hall": fileUrl("lib/leagues/at-hall.ts"),
    "@/lib/leagues/near": fileUrl("lib/leagues/near.ts"),
    "@/lib/venue-rankings": fileUrl("lib/venue-rankings.ts"),
    "@/app/leagues/leagues.css": dataUrl(""),
  });
  const props = { hallId };
  const m = new Mini(() => ({ type: mod.HallPublicLeagues, props }));
  holder.current = m;
  m.render();
  await settle();
  return { m, sent, mod, props, holder, shown: () => text(m.tree) };
}

test("the card lists each league with its seasons: open ones register a team, ones in play show standings; read with no sign-in", async () => {
  const c = await drawCard(async () => ok([aces, bank]));
  assert.deepEqual(c.sent, [{ method: "GET", path: `/at/${HALL}`, opts: undefined }], "one public read: no key, no sign-in token");
  const links = nodes(c.m.tree).filter((x) => x.type === "a");
  const byText = (words: string) => links.filter((l) => text(l) === words).map((l) => l.props.href);
  assert.deepEqual(byText("Aces Tuesday"), [`/leagues/${aces.id}`]);
  assert.deepEqual(byText("Register a team"), [`/leagues/${aces.id}?season=${aces.seasons[0].id}&team=new`]);
  assert.deepEqual(byText("See standings"), [`/leagues/${bank.id}?season=${bank.seasons[0].id}`]);
  assert.match(c.shown(), /Leagues here/);
  assert.match(c.shown(), /2 leagues here, 1 taking teams\./);
  assert.match(c.shown(), /Taking teams/);
  assert.match(c.shown(), /In play/);
  assert.match(c.shown(), /Tuesday nights · 8-ball/);
  assert.match(c.shown(), /2 teams so far · 3 to 6 players a team/);
  assert.match(c.shown(), /6 teams/);
});

test("a hall with no leagues, or where leagues are off, shows no card at all", async () => {
  for (const answer of [ok([]), fail("use-legacy")]) {
    const c = await drawCard(async () => answer);
    assert.equal(c.m.tree, null);
  }
});

test("a failed read says so in one line; Try again reads once more and keeps the card while it does", async () => {
  let n = 0;
  let release: () => void = () => {};
  const c = await drawCard(async () => {
    n++;
    if (n === 1) return fail("offline");
    await new Promise<void>((r) => (release = r));
    return ok([aces]);
  });
  assert.match(c.shown(), new RegExp(HALL_LEAGUES_WORDS.problem.replace(/\./g, "\\.")));
  const retry = nodes(c.m.tree).find((x) => x.type === "button" && text(x) === "Try again");
  assert.ok(retry);
  (retry.props.onClick as () => void)();
  await settle();
  assert.equal(c.sent.length, 2);
  assert.match(c.shown(), /Leagues here.*Loading/, "the card stays, with Loading, while it reads again");
  release();
  await settle();
  assert.match(c.shown(), /Aces Tuesday/);
});

test("an answer for the hall the page showed before is never shown on the next hall's page", async () => {
  const held: Record<string, () => void> = {};
  const c = await drawCard((path) =>
    path.endsWith(HALL)
      ? new Promise((r) => (held[HALL] = () => r(ok([aces]))))
      : Promise.resolve(ok([{ ...bank, hall: { ...bank.hall, id: OTHER } }])),
  );
  c.props.hallId = OTHER;
  c.m.render();
  await settle();
  held[HALL]();
  await settle();
  assert.match(c.shown(), /Bank Shot Monday/);
  assert.doesNotMatch(c.shown(), /Aces Tuesday/);
});

test("the leaderboard link shows only when the hall's staff linked a venue account, and uses that account's id", async () => {
  const c = await drawCard(async () => ok([]));
  assert.equal(c.mod.HallRankingsLink({ venueAccountId: null, name: "Shy Lounge" }), null);
  const board = new Mini(() => ({ type: c.mod.HallRankingsLink, props: { venueAccountId: ACCOUNT, name: "Shy Lounge" } }));
  c.holder.current = board;
  board.render();
  const link = nodes(board.tree).find((x) => x.type === "a");
  assert.ok(link);
  assert.equal(link.props.href, `/rankings?venue=${ACCOUNT}`);
  assert.equal(link.props["aria-label"], "Shy Lounge leaderboard");
  const page = read("components/venues.tsx");
  assert.ok(page.includes("<HallPublicLeagues hallId={v.id} />"), "the hall page lists its leagues by the hall page's id");
  assert.ok(page.includes("<HallRankingsLink venueAccountId={v.venueAccountId} name={v.name} />"), "and links the leaderboard by its venue account");
});

test("owners and managers get the rankings desk from their venues; staff get the leaderboard only", () => {
  assert.equal(rankingsDeskPath(ACCOUNT), `/rankings/manage/${ACCOUNT}`);
  assert.equal(leaderboardPath(ACCOUNT), `/rankings?venue=${ACCOUNT}`);
  assert.deepEqual(
    ["owner", "manager", "staff", null, undefined].map((r) => mayUseRankingsDesk(r as never)),
    [true, true, false, false, false],
  );
  assert.deepEqual(staffRankingsLinks(ACCOUNT, "manager").map((l) => l.href), [`/rankings/manage/${ACCOUNT}`, `/rankings?venue=${ACCOUNT}`]);
  assert.deepEqual(staffRankingsLinks(ACCOUNT, "owner").map((l) => l.href), [`/rankings/manage/${ACCOUNT}`, `/rankings?venue=${ACCOUNT}`]);
  assert.deepEqual(staffRankingsLinks(ACCOUNT, "staff").map((l) => l.href), [`/rankings?venue=${ACCOUNT}`]);
  const staffPage = read("components/venue-staff.tsx");
  assert.match(staffPage, /staffRankingsLinks\(venueId, view\.role\)\.map/, "the staff page draws the links for the signed-in person's role there");
  assert.match(staffPage, /mayUseRankingsDesk\(v\.role\) && \(/, "Your venues links the desk beside each venue an owner or manager runs");
  assert.match(staffPage, /href=\{rankingsDeskPath\(v\.venueId\)\}/);
});
