import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { addPlayer, createTournament, matchesOnTables, reportWinner, start, toPublic, type Tournament } from "@runout/domain/engine";
import { createTeamEvent } from "@runout/domain/teams";
import { connect, type Db } from "./fake-db";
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
  // During play the links are folded away under "Event settings".
  await page.getByRole("button", { name: "Event settings" }).click();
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

  board = await openBoard(context, "doesnotexist");
  // The database in these tests never answers, so this waits out the request timeout.
  await expect(board.getByText("This tournament hasn't been published yet. Check back in a moment.")).toBeVisible({ timeout: 15_000 });
});

test("the board stops saying Live when updates stop arriving, and says when the last one came", async ({ browser }) => {
  // Twenty seconds without an update has to pass on the board's own clock.
  test.setTimeout(90_000);
  const t = drawnEarlier(start(lives(NAMES, 2), seeded(5)));
  // A spectator's TV: the event is only in the database, never on this device.
  const db: Db = new Map([[t.id, { key: "test-key", state: toPublic(t), priv: t, rev: 1 }]]);
  let down = false;
  const tv = await browser.newContext({ viewport: TV });
  await connect(tv, db, { down: () => down });
  const board = await tv.newPage();
  await board.goto(`/live/${t.id}/board`);
  const status = board.locator(".board-status .connection");
  await expect(status).toHaveText("Live");

  // The hall's wifi drops. The tables stay up, but the board no longer claims to be live.
  down = true;
  await expect(status).toContainText("Reconnecting", { timeout: 40_000 });
  await expect(status).toContainText(/Last update \d{1,2}:\d{2}/);
  await expect(board.getByRole("region", { name: /^Table \d+$/ })).toHaveCount(2);

  // It comes back on its own with the next check.
  down = false;
  await expect(status).toHaveText("Live", { timeout: 15_000 });
  await tv.close();
});
