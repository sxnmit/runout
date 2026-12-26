import { expect, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import { connect, type Db } from "./fake-db";

// Steps the browser tests share: the director's and players' devices on the stand-in
// database, adding players, opening sign-ups and getting past a draw. Used by the specs
// and by the QA walk-through (qa.spec.ts).

/** The same numbers on every run, for draws made in a test. */
export function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export const tables = (page: Page) => page.locator("section.card[aria-label^='Table']");
export const drawOnScreen = (page: Page) => page.locator("section.card[aria-label$=' draw']");

/** Waits for the screen to settle after a change, and skips the draw if one is playing. */
export async function skipDraw(page: Page) {
  await expect(tables(page).or(drawOnScreen(page)).or(page.locator(".banner")).first()).toBeVisible();
  if (await drawOnScreen(page).isVisible()) await page.getByRole("button", { name: "Skip" }).click();
}

/** Creates a lives tournament from the home page and returns its id. */
export async function createLivesTournament(page: Page): Promise<string> {
  await page.goto("/");
  await page.getByRole("button", { name: "Create and add players" }).click();
  await page.waitForURL(/\/t\/[a-z0-9]+$/);
  return page.url().split("/t/")[1];
}

export type LivesPlayer = { name: string; rating: string; lives: number; paid: boolean };

/** Adds a player from the Players tab, by Fargo rating or, with no rating, by lives. */
export async function addPlayer(page: Page, p: LivesPlayer) {
  // Exact: the life buttons' labels carry each player's name, and a name like "Testname" contains "name".
  await page.getByLabel("Name", { exact: true }).fill(p.name);
  const noRating = page.getByRole("button", { name: "Don't have a Fargo rating?" });
  const hasRating = page.getByRole("button", { name: "Have a Fargo rating?", exact: true });
  if (p.rating === "") {
    // The counter replaces the rating field and starts at 3.
    if (await noRating.isVisible()) await noRating.click();
    await expect(page.getByLabel("Lives", { exact: true })).toHaveValue("3");
    await page.getByLabel("Lives", { exact: true }).fill(String(p.lives));
  } else {
    if (await hasRating.isVisible()) await hasRating.click();
    await page.getByLabel("Fargo rating").fill(p.rating);
    await expect(page.locator("#rating-lives")).toHaveText(`Gives you ${p.lives} ${p.lives === 1 ? "life" : "lives"} based on the rating chart.`);
  }
  await page.getByRole("checkbox").setChecked(p.paid);
  await page.getByRole("button", { name: "Add player" }).click();
  const row = page.locator(".person", { hasText: p.name });
  await expect(row).toBeVisible();
  await expect(row.locator(".ball")).toHaveCount(p.lives);
}

/** The director's device with a new event on it, once the event has reached the database. */
export async function directorWithEvent(browser: Browser, db: Db, options: BrowserContextOptions = {}) {
  const context = await browser.newContext(options);
  await connect(context, db);
  const page = await context.newPage();
  await page.goto("/");
  await page.getByRole("button", { name: "Create and add players" }).click();
  await page.waitForURL(/\/t\/[a-z0-9]+$/);
  const id = page.url().split("/t/")[1];
  // The event has to reach the database before anyone can sign up for it.
  await expect(page.locator("header .live-dot")).toHaveText("Live");
  return { page, id };
}

/** Another device (a player's phone, a stranger, the bar's TV) on the same database. */
export async function playerDevice(browser: Browser, db: Db, options: BrowserContextOptions = {}) {
  const context = await browser.newContext(options);
  await connect(context, db);
  return context.newPage();
}

export const openSignupsTab = (page: Page) =>
  page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Sign-ups" }).click();

/** Opens sign-ups from the director's Sign-ups tab, with a limit on spots if given. */
export async function openSignups(page: Page, spots?: number) {
  await openSignupsTab(page);
  await page.getByRole("button", { name: "Sign-ups are closed. Tap to open" }).click();
  await expect(page.getByRole("button", { name: "Sign-ups are open" })).toBeVisible();
  if (spots != null) {
    await page.getByLabel("Spots (0 for no limit)").fill(String(spots));
    await page.getByLabel("Spots (0 for no limit)").blur();
    await expect(page.getByLabel("Spots (0 for no limit)")).toHaveValue(String(spots));
  }
}

/**
 * Fills the register form on the player's device. Submits unless `submit` is false.
 * A phone that holds a sign-up for the event shows that sign-up, not the form:
 * `someoneElse` taps "Sign up someone else on this phone" first, as the next
 * person at a shared phone does.
 */
export async function signUp(
  page: Page,
  id: string,
  name: string,
  phone: string,
  extra: { email?: string; rating?: string; fargoId?: string; submit?: boolean; someoneElse?: boolean } = {},
) {
  await page.goto(`/join/${id}`);
  if (extra.someoneElse) await page.getByRole("button", { name: "Sign up someone else on this phone" }).click();
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Phone", { exact: true }).fill(phone);
  if (extra.email || extra.rating || extra.fargoId) {
    await page.getByRole("button", { name: "Add email or rating (optional)" }).click();
    if (extra.email) await page.getByLabel("Email", { exact: true }).fill(extra.email);
    if (extra.rating) await page.getByLabel("Fargo rating").fill(extra.rating);
    if (extra.fargoId) await page.getByLabel("Fargo ID").fill(extra.fargoId);
  }
  if (extra.submit === false) return;
  // When the spots are full the same button says it is the waiting list.
  await page.getByRole("button", { name: /^(Sign up|Join the waiting list)$/ }).click();
}
