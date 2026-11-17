import { expect, test, type Page } from "@playwright/test";

// Ratings chosen to hit every row of the lives chart, plus one unrated player.
const PLAYERS: { name: string; rating: string; lives: number; paid: boolean }[] = [
  { name: "Marcus T.", rating: "650", lives: 1, paid: true },
  { name: "Priya S.", rating: "560", lives: 2, paid: true },
  { name: "Dev K.", rating: "500", lives: 3, paid: true },
  { name: "Jo L.", rating: "420", lives: 4, paid: false },
  { name: "Sam R.", rating: "380", lives: 5, paid: true },
  { name: "Alex W.", rating: "", lives: 3, paid: true },
  { name: "Nina P.", rating: "530", lives: 2, paid: true },
  { name: "Chris D.", rating: "459", lives: 4, paid: true },
  { name: "Omar H.", rating: "600", lives: 1, paid: true },
];

function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const tables = (page: Page) => page.locator("section.card[aria-label^='Table']");

async function createLivesTournament(page: Page): Promise<string> {
  await page.goto("/");
  await page.getByRole("button", { name: "Create and add players" }).click();
  await page.waitForURL(/\/t\/[a-z0-9]+$/);
  return page.url().split("/t/")[1];
}

async function addPlayer(page: Page, p: (typeof PLAYERS)[number]) {
  await page.getByLabel("Name").fill(p.name);
  await page.getByLabel("Fargo rating (optional)").fill(p.rating);
  await expect(page.locator(".stepper span")).toHaveText(String(p.lives));
  await page.getByRole("checkbox").setChecked(p.paid);
  await page.getByRole("button", { name: "Add player" }).click();
  await expect(page.locator(".person", { hasText: p.name })).toBeVisible();
}

test("a lives tournament runs from sign-up to payouts", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  const id = await createLivesTournament(page);
  for (const p of PLAYERS) await addPlayer(page, p);
  const totalLives = PLAYERS.reduce((s, p) => s + p.lives, 0);

  await page.getByRole("button", { name: `Start with ${PLAYERS.length} players` }).click();
  await expect(page.getByRole("heading", { name: "In play" })).toBeVisible();
  // Nine players: two tables in play, a pair on deck, and three more waiting.
  await expect(tables(page)).toHaveCount(2);
  await expect(page.locator(".on-deck")).toContainText("Next free table");
  await expect(page.getByText(/^Waiting: /)).toBeVisible();

  // A tap alone changes nothing until it is confirmed.
  await tables(page).first().locator("button.player").first().click();
  await expect(page.getByRole("button", { name: /^Confirm .* wins$/ })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: /^Confirm/ })).toHaveCount(0);

  const rng = seeded(11);
  let games = 0;
  let undone = false;
  while ((await tables(page).count()) > 0) {
    const card = tables(page).nth(Math.floor(rng() * (await tables(page).count())));
    const before = await page.locator(".content").innerText();
    const table = await card.getAttribute("aria-label");
    const onDeck = await page.locator(".on-deck strong").allInnerTexts();
    await card.locator("button.player").nth(Math.floor(rng() * 2)).click();
    await page.getByRole("button", { name: /^Confirm .* wins$/ }).click();
    games++;
    // The pair that was on deck takes the table that just came free.
    if (onDeck.length === 2) {
      const refilled = page.locator(`section.card[aria-label='${table}']`);
      await expect(refilled).toContainText(onDeck[0]);
      await expect(refilled).toContainText(onDeck[1]);
    }
    if (games === 6 && !undone) {
      // Undo puts the tables back exactly as they were.
      await page.getByRole("button", { name: "Undo" }).click();
      await expect(page.locator(".content")).toHaveText(before, { useInnerText: true });
      undone = true;
      games--;
    }
    expect(games).toBeLessThan(200);
  }

  await expect(page.getByRole("heading", { name: "Result" })).toBeVisible();
  const winner = await page.locator(".banner .title").innerText();
  expect(PLAYERS.map((p) => p.name)).toContain(winner);
  // One life is lost per game and the winner keeps at least one.
  expect(games).toBeLessThan(totalLives);
  expect(games).toBeGreaterThanOrEqual(totalLives - 5);

  await page.getByRole("button", { name: "Payouts" }).click();
  await page.getByLabel("Your cut each ($)").fill("5");
  await page.getByLabel("Your cut each ($)").blur();
  // 9 x $30 = $270, minus 9 x $5 = $225 prize pool, split 70/30 (rounded).
  await expect(page.locator(".money", { hasText: "1st place" })).toContainText("$158");
  await expect(page.locator(".money", { hasText: "2nd place" })).toContainText("$67");
  await expect(page.getByText("Still owing: Jo L.")).toBeVisible();

  // The public live view shows the same result.
  const live = await context.newPage();
  await live.goto(`/live/${id}`);
  await expect(live.locator(".banner .title")).toHaveText(winner);
  await expect(live.getByRole("button", { name: /Confirm|Undo|Add player/ })).toHaveCount(0);

  expect(errors).toEqual([]);
});

test("the player list locks at the start, and the wrong link is handled", async ({ page }) => {
  const id = await createLivesTournament(page);
  for (const p of PLAYERS.slice(0, 4)) await addPlayer(page, p);
  await page.getByRole("button", { name: "Start with 4 players" }).click();

  // After the first draw there is no way to add or remove a player.
  await page.getByRole("button", { name: /^Players/ }).click();
  await expect(page.locator(".person")).toHaveCount(4);
  await expect(page.getByRole("button", { name: "Add player" })).toHaveCount(0);
  await expect(page.getByLabel("Name")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove", exact: true })).toHaveCount(0);

  // A player in a live match cannot be knocked out by hand.
  await page.getByRole("button", { name: "Tables" }).click();
  const playing = await tables(page).first().locator("button.player .name").first().innerText();
  await page.getByRole("button", { name: /^Players/ }).click();
  const row = page.locator(".person", { hasText: playing });
  const lives = await row.locator(".ball").count();
  for (let i = 0; i < lives; i++) await row.getByRole("button", { name: `Remove a life from ${playing}` }).click();
  await expect(page.getByRole("status")).toHaveText("Finish this player's current match first");

  // A lives tournament opened through the team route explains itself.
  await page.goto(`/team/${id}`);
  await expect(page.getByText("This link opens a different kind of event.")).toBeVisible();
  await page.getByRole("link", { name: "Open it the right way" }).click();
  await expect(page.getByRole("heading", { name: "In play" })).toBeVisible();
});

test("unknown links fail politely", async ({ page }) => {
  await page.goto("/t/doesnotexist");
  await expect(page.getByText("This event isn't saved on this device.")).toBeVisible();
  const response = await page.goto("/no/such/page");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Nothing here" })).toBeVisible();
});
