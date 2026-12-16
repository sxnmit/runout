import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { addPlayer, createTournament, matchesOnTables, matchesWaiting, start, type Tournament } from "@runout/domain/engine";
import { seeded } from "./flows";

// Follow a player on the live view (#253): a card that says where the player is,
// and a tab title that changes when they are called. The event is seeded on the
// device the way the director's device stores it, as in board.spec.ts.

const NAMES = ["Marcus T.", "Priya S.", "Dev K.", "Jo L.", "Sam R.", "Alex W.", "Nina P.", "Chris D.", "Omar H.", "Alex W.", "Rafa B."];

function lives(names: string[], tables: number): Tournament {
  const rng = seeded(names.length * 7 + tables);
  let t = createTournament({ name: "Thursday 9-Ball Lives", tables }, rng);
  names.forEach((name, i) => {
    t = addPlayer(t, { name, rating: 380 + i * 35, paid: i !== 3 }, rng);
  });
  return t;
}

const drawnEarlier = (t: Tournament): Tournament => ({ ...t, draws: t.draws.map((d) => ({ ...d, at: d.at - 5 * 60_000 })) });

async function store(context: BrowserContext, event: { id: string }) {
  const page = await context.newPage();
  await page.goto("/");
  await page.evaluate(([slot, saved]) => localStorage.setItem(slot, saved), [`runout:t:${event.id}`, JSON.stringify({ t: event, key: "test-key", undo: [] })]);
  await page.close();
}

/** Counts calls to navigator.vibrate on this page, so a test can check it buzzed once. */
async function countVibrations(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { buzzes: number };
    w.buzzes = 0;
    Object.defineProperty(navigator, "vibrate", {
      configurable: true,
      value: () => {
        w.buzzes += 1;
        return true;
      },
    });
  });
}
const buzzes = (page: Page) => page.evaluate(() => (window as unknown as { buzzes: number }).buzzes);

const card = (page: Page) => page.locator("section.follow-card");

async function report(director: Page, table: number) {
  await director.locator(`section.card[aria-label='Table ${table}'] button.player`).first().click();
  await director.getByRole("button", { name: /^Confirm .* wins$/ }).click();
}

test("follow a player: the card follows the director and the tab title says when they're called", async ({ page, context }) => {
  // Eleven players on two tables: two matches on tables, three waiting, one bye.
  const t = drawnEarlier(start(lives(NAMES, 2), seeded(5)));
  const name = (id: string) => t.players.find((p) => p.id === id)?.name ?? "";
  const nextUp = matchesWaiting(t)[0];
  const followed = t.players.find((p) => p.id === nextUp.a);
  if (!followed) throw new Error("no player");
  await store(context, t);

  const live = await context.newPage();
  await live.setViewportSize({ width: 375, height: 812 });
  await countVibrations(live);
  const requests: string[] = [];
  live.on("request", (r) => requests.push(r.url()));
  await live.goto(`/live/${t.id}`);
  const title = await live.title();

  // Pick from the searchable list of everyone entered.
  await live.getByRole("button", { name: "Follow a player" }).click();
  const picker = live.getByRole("region", { name: "Follow a player" });
  await expect(picker.locator(".follow-choice")).toHaveCount(NAMES.length);
  // Two players share a name: both show, as separate rows with their lives.
  await picker.getByLabel("Find a player").fill("alex");
  await expect(picker.locator(".follow-choice")).toHaveCount(2);
  for (const row of await picker.locator(".follow-choice").all()) await expect(row.getByRole("img")).toHaveAccessibleName(/\d+ (life|lives)/);
  // Search ignores case and finds any part of the name.
  await picker.getByLabel("Find a player").fill(followed.name.slice(1, 4).toUpperCase());
  await picker.locator(".follow-choice", { hasText: followed.name }).filter({ hasText: "1st in line" }).first().click();

  await expect(card(live)).toContainText(followed.name);
  await expect(card(live).locator(".follow-text")).toHaveText("Up next: 1st in line for a table");
  await expect(card(live)).toContainText(`${followed.lives === 1 ? "1 life" : `${followed.lives} lives`} left`);
  // Picking someone is not a call.
  expect(await live.title()).toBe(title);
  expect(await buzzes(live)).toBe(0);

  // The director reports table 1; the followed player's match takes it on the next refresh.
  const firstOnTable = matchesOnTables(t)[0];
  await page.goto(`/t/${t.id}`);
  await report(page, firstOnTable.table ?? 1);
  await expect(card(live).locator(".follow-text")).toHaveText(`On table ${firstOnTable.table} vs ${name(nextUp.b)}, now`);
  await expect(card(live)).toHaveClass(/called/);
  await expect(card(live)).toContainText("You're up");
  await expect.poll(() => live.title()).toBe(`Table ${firstOnTable.table}: you're up`);
  expect(await buzzes(live)).toBe(1);

  // A refresh that changes nothing for this player buzzes no more.
  await report(page, 2);
  // The next waiting match takes table 2 on the live view; the followed player stays put.
  await expect(live.locator("section.card[aria-label='Table 2']")).toContainText(name(matchesWaiting(t)[1].a));
  await expect(card(live).locator(".follow-text")).toHaveText(`On table ${firstOnTable.table} vs ${name(nextUp.b)}, now`);
  expect(await buzzes(live)).toBe(1);
  expect(await live.title()).toBe(`Table ${firstOnTable.table}: you're up`);

  // The card stays in the page's flow and never covers the standings.
  const box = await card(live).boundingBox();
  const standings = await live.locator(".stack", { has: live.getByText("Standings", { exact: true }) }).locator(".list").boundingBox();
  if (!box || !standings) throw new Error("not on screen");
  expect(box.y + box.height <= standings.y || standings.y + standings.height <= box.y).toBe(true);
  expect(await live.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // The choice is kept on this device for this event: a reload still follows the player,
  // and the first copy after opening is not a call.
  await live.reload();
  await expect(card(live)).toContainText(followed.name);
  await expect(card(live)).not.toHaveClass(/called/);
  expect(await live.title()).toBe(title);
  expect(await live.evaluate((id) => localStorage.getItem(`runout:follow:${id}`), t.id)).toBe(followed.id);

  // Stop following clears it.
  await card(live).getByRole("button", { name: "Stop following" }).click();
  await expect(card(live)).toHaveCount(0);
  await expect(live.getByRole("button", { name: "Follow a player" })).toBeVisible();
  expect(await live.evaluate((id) => localStorage.getItem(`runout:follow:${id}`), t.id)).toBeNull();

  // Only the public copy: no private reads, and nothing about the followed player is sent.
  expect(requests.filter((url) => url.includes("/rpc/"))).toEqual([]);
  expect(requests.filter((url) => url.includes(followed.id))).toEqual([]);
});

test("two players with the same name are followed by id", async ({ context }) => {
  const t = drawnEarlier(start(lives(NAMES, 2), seeded(5)));
  const alexes = t.players.filter((p) => p.name === "Alex W.");
  await store(context, t);
  const live = await context.newPage();
  await live.goto(`/live/${t.id}`);
  await live.getByRole("button", { name: "Follow a player" }).click();
  const picker = live.getByRole("region", { name: "Follow a player" });
  await picker.getByLabel("Find a player").fill("Alex");
  const second = alexes[1];
  await picker.locator(".follow-choice").filter({ has: live.getByRole("img", { name: `${second.lives} ${second.lives === 1 ? "life" : "lives"}`, exact: true }) }).click();
  expect(await live.evaluate((id) => localStorage.getItem(`runout:follow:${id}`), t.id)).toBe(second.id);
});
