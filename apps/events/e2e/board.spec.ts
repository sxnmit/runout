import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { addPlayer, createTournament, matchesOnTables, reportWinner, start, updateSettings, type Tournament } from "@runout/domain/engine";
import { createTeamEvent } from "@runout/domain/teams";
import { cancelEvent } from "@runout/domain/lifecycle";
import { seeded } from "./flows";

// The board is one screen on a TV. These tests seed an event the way the
// director's device stores it, then read the board at 1920x1080.

const TV = { width: 1920, height: 1080 };
const NAMES = ["Marcus T.", "Priya S.", "Dev K.", "Jo L.", "Sam R.", "Alex W.", "Nina P.", "Chris D.", "Omar H."];

function lives(names: string[], tables: number): Tournament {
  const rng = seeded(names.length * 7 + tables);
  let t = createTournament({ name: "Thursday 9-Ball Lives", tables }, rng);
  names.forEach((name, i) => {
    t = addPlayer(t, { name, rating: 380 + i * 35, paid: i !== 3 }, rng);
  });
  return t;
}

/** The same event with its draws made a while ago, so a screen opening now goes straight to the tables. */
const drawnEarlier = (t: Tournament): Tournament => ({ ...t, draws: t.draws.map((d) => ({ ...d, at: d.at - 5 * 60_000 })) });

/** Puts an event on this device as if it had been created here. */
async function store(context: BrowserContext, event: { id: string }) {
  const page = await context.newPage();
  await page.goto("/");
  await page.evaluate(([slot, saved]) => localStorage.setItem(slot, saved), [`runout:t:${event.id}`, JSON.stringify({ t: event, key: "test-key", undo: [] })]);
  await page.close();
}

async function openBoard(context: BrowserContext, id: string) {
  const board = await context.newPage();
  await board.setViewportSize(TV);
  await board.goto(`/live/${id}/board`);
  return board;
}

const tile = (page: Page, table: number) => page.getByRole("region", { name: `Table ${table}`, exact: true });
const sides = (scope: ReturnType<Page["locator"]>) => scope.locator(".board-side .name").allInnerTexts();
const nextCalls = async (board: Page) => {
  const rows = board.getByRole("region", { name: "Up next" }).getByRole("listitem");
  return Promise.all((await rows.all()).map((row) => sides(row)));
};
const fitsOneScreen = (board: Page) =>
  board.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight && document.documentElement.scrollWidth <= window.innerWidth);
const nameSize = (board: Page) => board.locator(".board-table .name").first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

test("the board shows every table and the next calls, and follows the director", async ({ page, context }) => {
  const t = drawnEarlier(start(lives(NAMES, 2), seeded(5)));
  const name = (id: string) => t.players.find((p) => p.id === id)?.name ?? "";
  const [first, second, third, fourth] = t.matches.map((m) => [name(m.a), name(m.b)]);
  const bye = name(t.draws[0].bye ?? "");
  await store(context, t);

  // The board is reached from the live view by a plainly named link.
  const board = await context.newPage();
  await board.setViewportSize(TV);
  const requests: string[] = [];
  board.on("request", (r) => requests.push(r.url()));
  await board.goto(`/live/${t.id}`);
  await board.getByRole("link", { name: "Big-screen board" }).click();
  await board.waitForURL(`**/live/${t.id}/board`);
  // The round was drawn a while ago, so the board does not play the draw again.
  await expect(board.getByRole("region", { name: "Round 1 draw" })).toHaveCount(0);

  await expect(board.getByRole("heading", { name: "Round 1" })).toBeVisible();
  await expect(board.getByText("Thursday 9-Ball Lives")).toBeVisible();
  await expect(board.getByText("9 of 9 left")).toBeVisible();
  await expect(board.getByRole("region", { name: /^Table \d+$/ })).toHaveCount(2);
  expect(await sides(tile(board, 1))).toEqual(first);
  expect(await sides(tile(board, 2))).toEqual(second);
  expect(await nextCalls(board)).toEqual([third, fourth]);
  await expect(board.getByText("Bye this round")).toBeVisible();
  await expect(board.locator(".board-bye .name")).toHaveText(bye);
  // Lives are public and shown beside each name.
  const firstPlayer = t.players.find((p) => p.name === first[0]);
  await expect(tile(board, 1).locator(".board-side").first().getByRole("img")).toHaveAccessibleName(`${firstPlayer?.lives} ${firstPlayer?.lives === 1 ? "life" : "lives"}`);

  // Two tables fill a TV without scrolling, in type that carries across a room.
  expect(await fitsOneScreen(board)).toBe(true);
  expect(await nameSize(board)).toBeGreaterThanOrEqual(80);
  // Nothing on it needs a hand: no button but the theme switch, and no draw to skip.
  await expect(board.getByRole("button")).toHaveCount(1);
  await expect(board.getByRole("button", { name: /^Theme/ })).toBeVisible();

  // The director reports table 2. The board follows on its own.
  await page.goto(`/t/${t.id}`);
  await page.locator("section.card[aria-label='Table 2'] button.player").first().click();
  await page.getByRole("button", { name: `Confirm ${second[0]} wins` }).click();
  await expect.poll(() => sides(tile(board, 2))).toEqual(third);
  expect(await sides(tile(board, 1))).toEqual(first);
  expect(await nextCalls(board)).toEqual([fourth]);

  // The director's links include the board.
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Payouts" }).click();
  await page.getByRole("button", { name: "Share big-screen board" }).click();
  await expect(page.getByRole("status")).toHaveText("Board link copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`/live/${t.id}/board$`));

  // The board reads the public copy only: it never asks for the director's.
  expect(requests.filter((url) => url.includes("/rpc/"))).toEqual([]);
  const shown = await board.locator("main").innerText();
  for (const secret of ["paid", "Paid", "$", "380", "485", "test-key"]) expect(shown).not.toContain(secret);
});

test("a hall of 24 tables fits one screen and long names stay inside their tiles", async ({ context }) => {
  const long = ["Bartholomew Featherstonehaugh-Cholmondeley", "Christopher Montgomery-Smythe the Third"];
  const field = [...long, ...Array.from({ length: 58 }, (_, i) => `${NAMES[i % NAMES.length]} ${i + 1}`)];
  const t = drawnEarlier(start(lives(field, 24), seeded(8)));
  await store(context, t);
  const board = await openBoard(context, t.id);

  const tiles = board.getByRole("region", { name: /^Table \d+$/ });
  await expect(tiles).toHaveCount(24);
  // 60 players: 30 matches, 24 on tables, the next 5 listed and the last one counted.
  expect(await nextCalls(board)).toHaveLength(5);
  await expect(board.getByText("+1 more waiting")).toBeVisible();
  for (const who of long) await expect(board.getByText(who, { exact: true })).toBeVisible();

  expect(await fitsOneScreen(board)).toBe(true);
  expect(await nameSize(board)).toBeGreaterThanOrEqual(26);
  const stray = await tiles.evaluateAll((els) =>
    els.filter((el) => {
      const box = el.getBoundingClientRect();
      const inside = box.left >= 0 && box.top >= 0 && box.right <= window.innerWidth && box.bottom <= window.innerHeight;
      return !inside || el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight;
    }).length,
  );
  expect(stray).toBe(0);
});

test("a new draw is dealt on the board before the tables appear, with nothing to tap", async ({ context }) => {
  const t = start(lives(NAMES, 2), seeded(5));
  await store(context, t);
  const board = await openBoard(context, t.id);

  // Every name is shown in the deck first, large enough for the room.
  const draw = board.getByRole("region", { name: "Round 1 draw" });
  await expect(draw.getByText("9 players in the deck. Check your name is here.")).toBeVisible();
  for (const who of NAMES) await expect(draw.getByText(who, { exact: true })).toBeVisible();
  const cardSize = () => draw.locator(".pcard-face").first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(await cardSize()).toBeGreaterThanOrEqual(60);
  expect(await fitsOneScreen(board)).toBe(true);
  // Nobody can reach a TV, so there is no Skip: the draw plays through on its own.
  await expect(board.getByRole("button")).toHaveCount(1);
  await expect(board.getByRole("button", { name: /^Theme/ })).toBeVisible();

  // The cards are dealt into the bye and the matches, still on one screen.
  await expect(draw.getByText("Match 4", { exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(draw.getByText("Bye", { exact: true })).toBeVisible();
  expect(await cardSize()).toBeGreaterThanOrEqual(40);
  expect(await fitsOneScreen(board)).toBe(true);

  // When the last card is down, the tables take over.
  await expect(tile(board, 1)).toBeVisible({ timeout: 20_000 });
  await expect(draw).toHaveCount(0);
  const name = (id: string) => t.players.find((p) => p.id === id)?.name ?? "";
  expect(await sides(tile(board, 1))).toEqual([name(t.matches[0].a), name(t.matches[0].b)]);
});

test("the board is honest before the start, after the finish, and for events with no tables", async ({ context }) => {
  const waiting = lives(NAMES.slice(0, 3), 2);
  await store(context, waiting);
  let board = await openBoard(context, waiting.id);
  await expect(board.getByRole("heading", { name: "Sign-up" })).toBeVisible();
  await expect(board.getByText("3 signed up")).toBeVisible();
  await expect(board.getByText("Tables and next calls show here when the first round is drawn.")).toBeVisible();
  await expect(board.getByText("Priya S.", { exact: true })).toBeVisible();
  await expect(board.getByRole("region", { name: /^Table/ })).toHaveCount(0);

  const rng = seeded(4);
  let finished = start(lives(NAMES.slice(0, 4), 2), rng);
  while (finished.status === "running") {
    const m = matchesOnTables(finished)[0];
    finished = reportWinner(finished, m.id, m.a, rng);
  }
  const last = finished.matches[finished.matches.length - 1];
  await store(context, finished);
  board = await openBoard(context, finished.id);
  await expect(board.getByRole("heading", { name: "Final" })).toBeVisible();
  await expect(board.locator(".board-winner-name")).toHaveText(finished.players.find((p) => p.id === last.a)?.name ?? "");
  await expect(board.getByText(`Runner-up: ${finished.players.find((p) => p.id === last.b)?.name}`)).toBeVisible();
  await expect(board.getByRole("region", { name: /^Table/ })).toHaveCount(0);
  expect(await fitsOneScreen(board)).toBe(true);

  // Team events have no match play yet, and the board says so instead of showing empty tables.
  const team = createTeamEvent({ name: "Triple Threat" }, seeded(2));
  await store(context, team);
  board = await openBoard(context, team.id);
  await expect(board.getByText("Triple Threat")).toBeVisible();
  await expect(board.getByText("No tables to show. Match play for team events is not on the board yet.")).toBeVisible();

  // A cancelled team event says so, as a cancelled tournament does.
  await store(context, cancelEvent(team, "Hall double-booked"));
  board = await openBoard(context, team.id);
  await expect(board.getByRole("heading", { name: "Cancelled" })).toBeVisible();
  await expect(board.locator(".board-winner-name")).toHaveText("This event was cancelled");
  await expect(board.getByText("Hall double-booked")).toBeVisible();
  await expect(board.getByText(/No tables to show/)).toHaveCount(0);

  board = await openBoard(context, "doesnotexist");
  // The database in these tests never answers, so this waits out the request timeout.
  await expect(board.getByText("This tournament hasn't been published yet. Check back in a moment.")).toBeVisible({ timeout: 15_000 });
});

// Calls: a match that newly gets a table shows in a banner over the board.

const calls = (board: Page) => board.locator(".board-call");
const callTables = (board: Page) => board.locator(".board-call-table").allInnerTexts();
const callNames = (board: Page) => board.locator(".board-call-names").allInnerTexts();
/** The smallest type in the banner, in px. */
const smallestCallText = (board: Page) =>
  board.locator(".board-calls-banner").evaluate((banner) => {
    const sizes = [banner, ...banner.querySelectorAll("*")].filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim())).map((el) => parseFloat(getComputedStyle(el).fontSize));
    return Math.min(...sizes);
  });
/** Whether every name in the banner is shown in full, inside the banner and the screen. */
const callsInFull = (board: Page) =>
  board.locator(".board-calls-banner").evaluate((banner) => {
    const box = banner.getBoundingClientRect();
    const names = [...banner.querySelectorAll(".board-call-names")];
    return banner.scrollHeight <= banner.clientHeight && box.bottom <= window.innerHeight && names.every((el) => el.scrollWidth <= el.clientWidth);
  });
/** The names of the match on table `table`, as the board will show them. */
const onTable = (t: Tournament, table: number) => {
  const m = matchesOnTables(t).find((x) => x.table === table);
  return [m?.a, m?.b].map((id) => t.players.find((p) => p.id === id)?.name ?? "");
};
/** Reports table `table`'s match for its first player, as the director's device would. */
function finish(t: Tournament, table: number): Tournament {
  const m = matchesOnTables(t).find((x) => x.table === table);
  if (!m) throw new Error(`no match on table ${table}`);
  return reportWinner(t, m.id, m.a, seeded(table));
}

test("a match that gets a table is called over the board for 45 seconds, and its tile keeps a mark", async ({ page, context }) => {
  const t = drawnEarlier(start(lives(NAMES, 2), seeded(5)));
  const name = (id: string) => t.players.find((p) => p.id === id)?.name ?? "";
  // The first match in line, which takes table 2 when it is free.
  const third = [name(t.matches[2].a), name(t.matches[2].b)];
  await store(context, t);
  await context.clock.install();
  const board = await openBoard(context, t.id);
  await expect(tile(board, 1)).toBeVisible();

  // Matches already on tables when the board opens are not called.
  await expect(board.getByRole("status")).toHaveText("");
  await expect(board.locator(".board-table.called")).toHaveCount(0);

  // The director reports table 2: the first match in line takes it and is called.
  await page.goto(`/t/${t.id}`);
  await page.locator("section.card[aria-label='Table 2'] button.player").first().click();
  await page.getByRole("button", { name: /^Confirm .+ wins$/ }).click();
  const status = board.getByRole("status");
  await expect(status).toContainText("Now calling", { timeout: 15_000 });
  expect(await callTables(board)).toEqual(["Table 2"]);
  expect(await callNames(board)).toEqual([`${third[0]} vs ${third[1]}`]);
  await expect(tile(board, 2)).toHaveClass(/\bcalled\b/);
  await expect(tile(board, 2)).toContainText("Just called");
  await expect(tile(board, 1)).not.toHaveClass(/\bcalled\b/);

  // Read from across the room: nothing in the banner under 32 px, names in full, still one screen, nothing to tap.
  expect(await smallestCallText(board)).toBeGreaterThanOrEqual(32);
  expect(await callsInFull(board)).toBe(true);
  expect(await fitsOneScreen(board)).toBe(true);
  await expect(board.getByRole("button")).toHaveCount(1);

  // After 45 seconds the banner goes; the tile keeps its mark for a few minutes.
  await context.clock.fastForward(46_000);
  await expect(calls(board)).toHaveCount(0);
  await expect(status).toHaveText("");
  await expect(tile(board, 2)).toHaveClass(/\bcalled\b/);
  await context.clock.fastForward(3 * 60_000);
  await expect(tile(board, 2)).not.toHaveClass(/\bcalled\b/);
  await expect(tile(board, 2)).not.toContainText("Just called");
});

test("several calls show together lowest table first, and a burst after a gap shows only the latest", async ({ context }) => {
  const long = ["Bartholomew Featherstonehaugh-Cholmondeley", "Christopher Montgomery-Smythe the Third"];
  const field = [...long, ...Array.from({ length: 18 }, (_, i) => `${NAMES[i % NAMES.length]} Longername ${i + 1}`)];
  const t0 = drawnEarlier(start(lives(field, 2), seeded(3)));
  await store(context, t0);
  const board = await openBoard(context, t0.id);
  await expect(tile(board, 1)).toBeVisible();

  // Five tables open at once: three are named, lowest first, and the other two are counted.
  const t1 = updateSettings(t0, { tables: 7 });
  await store(context, t1);
  await expect(calls(board)).toHaveCount(3, { timeout: 15_000 });
  expect(await callTables(board)).toEqual(["Table 3", "Table 4", "Table 5"]);
  expect(await callNames(board)).toEqual([3, 4, 5].map((n) => onTable(t1, n).join(" vs ")));
  await expect(board.getByText("and 2 more", { exact: true })).toBeVisible();
  expect(await smallestCallText(board)).toBeGreaterThanOrEqual(32);
  expect(await callsInFull(board)).toBe(true);
  // Names stay in full on a smaller TV too.
  await board.setViewportSize({ width: 1280, height: 720 });
  expect(await callsInFull(board)).toBe(true);
  await board.setViewportSize(TV);

  // The board misses a copy (the wifi dropped): two results come in at once.
  // Only the latest change is called; the earlier one is not replayed.
  const t2 = finish(finish(t1, 3), 4);
  await store(context, t2);
  await expect(board.getByText(onTable(t2, 4).join(" vs "), { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(board.getByText(onTable(t2, 3).join(" vs "), { exact: true })).toHaveCount(0);
  // The finished matches leave the banner.
  expect(await callTables(board)).toEqual(["Table 4", "Table 5", "Table 6"]);
  await expect(board.getByText("and 1 more", { exact: true })).toBeVisible();
});

test("a board opened with sound on asks for one tap, then chimes on each call; without it, never", async ({ page, context }) => {
  await context.addInitScript(() => {
    const w = window as unknown as { chimes: number; AudioContext: typeof AudioContext };
    w.chimes = 0;
    const Real = w.AudioContext;
    w.AudioContext = class extends Real {
      createOscillator() {
        w.chimes++;
        return super.createOscillator();
      }
    };
  });
  const chimes = (p: Page) => p.evaluate(() => (window as unknown as { chimes: number }).chimes);
  const t = drawnEarlier(start(lives(NAMES, 2), seeded(5)));
  await store(context, t);

  const quiet = await openBoard(context, t.id);
  const loud = await context.newPage();
  await loud.setViewportSize(TV);
  await loud.goto(`/live/${t.id}/board?sound=on`);
  await expect(tile(quiet, 1)).toBeVisible();

  // Without ?sound=on there is nothing to tap; with it, one button.
  await expect(quiet.getByRole("button")).toHaveCount(1);
  await expect(loud.getByRole("button")).toHaveCount(2);
  const turnOn = loud.getByRole("button", { name: "Turn on sound" });
  await turnOn.click();
  await expect(turnOn).toHaveCount(0);
  await expect(loud.getByText("Sound on", { exact: true })).toBeFocused();
  await expect(loud.getByRole("button")).toHaveCount(1);
  const afterTap = await chimes(loud);
  expect(afterTap).toBeGreaterThan(0);

  await page.goto(`/t/${t.id}`);
  await page.locator("section.card[aria-label='Table 2'] button.player").first().click();
  await page.getByRole("button", { name: /^Confirm .+ wins$/ }).click();
  await expect(loud.getByRole("status")).toContainText("Now calling", { timeout: 15_000 });
  await expect(quiet.getByRole("status")).toContainText("Now calling", { timeout: 15_000 });
  await expect.poll(() => chimes(loud)).toBeGreaterThan(afterTap);
  expect(await chimes(quiet)).toBe(0);
});

test("a finished event shows no banner", async ({ context }) => {
  const rng = seeded(4);
  let t = drawnEarlier(start(lives(NAMES.slice(0, 4), 2), rng));
  await store(context, t);
  const board = await openBoard(context, t.id);
  await expect(tile(board, 1)).toBeVisible();
  while (t.status === "running") t = finish(t, matchesOnTables(t)[0].table ?? 1);
  await store(context, t);
  await expect(board.getByRole("heading", { name: "Final" })).toBeVisible({ timeout: 15_000 });
  await expect(calls(board)).toHaveCount(0);
  await expect(board.getByRole("status")).toHaveText("");
});
