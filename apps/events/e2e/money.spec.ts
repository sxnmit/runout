import { expect, test, type Page } from "@playwright/test";

// Money the director types and the record of what was taken.
// #162: a typo in a dollar field is refused with a reason, never saved as $0.
// #163: changing the entry fee changes what new payments are, not what was
// already collected, and a finished event's money settings are locked.

const tabs = (page: Page) => page.getByRole("navigation", { name: "Sections" });
const tables = (page: Page) => page.locator("section.card[aria-label^='Table']");
const drawOnScreen = (page: Page) => page.locator("section.card[aria-label$=' draw']");
const money = (page: Page, label: string | RegExp) => page.locator(".money", { hasText: label }).locator("b");
// The "$N pot" in the header above every tab of the director's screen.
const headerPot = (page: Page) => page.locator(".round-head .stats span", { hasText: "pot" });
// The reason under a field. Not getByRole("alert"): Next's route announcer is an alert too.
const fieldError = (page: Page) => page.locator(".field-error");

async function createWithEntry(page: Page, entry: string) {
  await page.goto("/");
  await page.getByLabel("Entry fee ($)").fill(entry);
  await page.getByRole("button", { name: "Create and add players" }).click();
  await page.waitForURL(/\/t\/[a-z0-9]+$/);
}

/** A player on one life (a 650 rating), paid or not. */
async function addPlayer(page: Page, name: string, paid: boolean) {
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Fargo rating").fill("650");
  await page.getByRole("checkbox").setChecked(paid);
  await page.getByRole("button", { name: "Add player" }).click();
  await expect(page.locator(".person", { hasText: name })).toBeVisible();
}

async function playToTheEnd(page: Page) {
  for (let games = 0; games < 10; games++) {
    await expect(tables(page).or(drawOnScreen(page)).or(page.locator(".banner")).first()).toBeVisible();
    if (await drawOnScreen(page).isVisible()) await page.getByRole("button", { name: "Skip" }).click();
    if (await page.locator(".banner").isVisible()) return;
    if ((await tables(page).count()) === 0) continue;
    await tables(page).first().locator("button.player").first().click();
    await page.getByRole("button", { name: /^Confirm .* wins$/ }).click();
  }
  await expect(page.getByRole("heading", { name: "Final" })).toBeVisible();
}

test("a typo in the entry fee is refused on the new event form, not created as $0", async ({ page }) => {
  await page.goto("/");
  const fee = page.getByLabel("Entry fee ($)");
  await fee.fill("2O");
  await page.getByRole("button", { name: "Create and add players" }).click();
  await expect(fieldError(page)).toHaveText("Enter a whole dollar amount, like 20");
  await expect(fee).toHaveAttribute("aria-invalid", "true");
  await expect(fee).toBeFocused();
  expect(new URL(page.url()).pathname).toBe("/");

  // Cents and negatives each say why.
  await fee.fill("20.50");
  await expect(fieldError(page)).toHaveText("Whole dollars only, like 20");
  await fee.fill("-5");
  await expect(fieldError(page)).toHaveText("An amount can't be negative");

  // Fixing it clears the reason and creates the event at the amount typed.
  await fee.fill("20");
  await expect(fieldError(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Create and add players" }).click();
  await page.waitForURL(/\/t\/[a-z0-9]+$/);
  await expect(page.getByRole("checkbox", { name: "Paid $20" })).toBeVisible();
});

test("a free event is typed as 0, and tables must be a whole number", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("0 for a free event")).toBeVisible();
  await page.getByLabel("Tables").fill("2O");
  await page.getByLabel("Entry fee ($)").fill("0");
  await page.getByRole("button", { name: "Create and add players" }).click();
  await expect(fieldError(page)).toHaveText("Enter a whole number, like 2");
  await expect(page.getByLabel("Tables")).toBeFocused();
  await page.getByLabel("Tables").fill("3");
  await page.getByRole("button", { name: "Create and add players" }).click();
  await page.waitForURL(/\/t\/[a-z0-9]+$/);
  await expect(page.getByRole("checkbox", { name: "Paid $0" })).toBeVisible();
});

test("a typo in a Payouts dollar field is refused and the saved amount stays", async ({ page }) => {
  await createWithEntry(page, "30");
  // Unpaid, so the pot follows the entry fee.
  await addPlayer(page, "Ann Fakename", false);
  await tabs(page).getByRole("button", { name: "Payouts" }).click();
  const entry = page.getByLabel("Entry ($)");
  const cut = page.getByLabel("Your cut each ($)");

  await entry.fill("2O");
  await entry.press("Enter");
  await expect(fieldError(page)).toHaveText("Enter a whole dollar amount, like 20");
  await expect(entry).toHaveValue("2O");
  // The reason under Entry does not push the other two inputs out of line.
  const split = page.getByLabel("1st gets (%)");
  const tops = await Promise.all([entry, cut, split].map(async (f) => (await f.boundingBox())!.y));
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(1);
  await cut.click();
  // Leaving the field does not save it either: the pot is still worked out from $30.
  await expect(entry).toHaveAttribute("aria-invalid", "true");
  await expect(money(page, /players ×/)).toHaveText("$30");

  await entry.fill("40");
  await expect(fieldError(page)).toHaveCount(0);
  await entry.press("Enter");
  await expect(money(page, /players ×/)).toHaveText("$40");
  // The split refuses what it can't be, instead of quietly saving 50.
  await split.fill("30");
  await split.press("Enter");
  await expect(fieldError(page)).toHaveText("At least 50");
  await expect(split).toHaveValue("30");
});

test("a cut above the entry is refused, so the prizes never drop to $0 without a word", async ({ page }) => {
  await createWithEntry(page, "30");
  await addPlayer(page, "Ann Fakename", true);
  await addPlayer(page, "Ben Fakename", true);
  await tabs(page).getByRole("button", { name: "Payouts" }).click();
  const entry = page.getByLabel("Entry ($)");
  const cut = page.getByLabel("Your cut each ($)");

  await cut.fill("50");
  await cut.press("Enter");
  await expect(fieldError(page)).toHaveText("Your cut can't be more than the entry fee ($30)");
  await expect(money(page, "Your cut")).toHaveText("$10");
  await expect(money(page, "1st place")).not.toHaveText("$0");
  await cut.fill("5");
  await cut.press("Enter");
  await expect(fieldError(page)).toHaveCount(0);

  // The same clash from the other side: an entry below the cut.
  await entry.fill("3");
  await entry.press("Enter");
  await expect(fieldError(page)).toHaveText("The entry fee can't be less than your cut ($5)");
  await expect(money(page, /players ×/)).toHaveText("$60");
});

test("changing the entry keeps what was collected, and a finished event's money is locked", async ({ page }) => {
  await createWithEntry(page, "20");
  await addPlayer(page, "Ann Fakename", true);
  await addPlayer(page, "Ben Fakename", true);
  await addPlayer(page, "Cy Fakename", false);

  await tabs(page).getByRole("button", { name: "Payouts" }).click();
  await expect(money(page, "Collected so far (2 of 3)")).toHaveText("$40");
  await expect(headerPot(page)).toHaveText("$60 pot");
  const entry = page.getByLabel("Entry ($)");
  await entry.fill("50");
  await entry.press("Enter");
  // Money already taken stays as it was taken. Cy still owes the new entry.
  await expect(money(page, "Collected so far (2 of 3)")).toHaveText("$40");
  await expect(page.getByText("2 players paid before the entry changed to $50.")).toBeVisible();
  // $40 paid + $50 owing = $90, less 3 × $5 cut = $75: $53 and $22.
  await expect(money(page, "Entries (3 players)")).toHaveText("$90");
  // The header above says the same, not 3 x $50.
  await expect(headerPot(page)).toHaveText("$90 pot");
  await expect(money(page, "1st place")).toHaveText("$53");
  await expect(money(page, "2nd place")).toHaveText("$22");

  // Cy pays now, at the new entry.
  await tabs(page).getByRole("button", { name: /^Players/ }).click();
  await page.locator(".person", { hasText: "Cy Fakename" }).getByRole("button", { name: "Not paid" }).click();
  await page.getByRole("button", { name: "Start with 3 players" }).click();
  await playToTheEnd(page);

  await tabs(page).getByRole("button", { name: "Payouts" }).click();
  await expect(money(page, "Collected so far (3 of 3)")).toHaveText("$90");
  await expect(headerPot(page)).toHaveText("$90 pot");
  await expect(entry).toBeDisabled();
  await expect(page.getByLabel("Your cut each ($)")).toBeDisabled();
  await expect(page.getByLabel("1st gets (%)")).toBeDisabled();
  await expect(page.getByText("The event is finished, so the entry, your cut and the split are locked.")).toBeVisible();
  // A screen reader hears why each one is locked.
  for (const label of ["Entry ($)", "Your cut each ($)", "1st gets (%)"]) {
    await expect(page.getByLabel(label)).toHaveAccessibleDescription(/The event is finished, so the entry, your cut and the split are locked/);
  }

  // After a reload it is still the record of the night.
  await page.reload();
  await tabs(page).getByRole("button", { name: "Payouts" }).click();
  await expect(money(page, "Collected so far (3 of 3)")).toHaveText("$90");
  await expect(headerPot(page)).toHaveText("$90 pot");
  await expect(page.getByLabel("Entry ($)")).toHaveValue("50");
  // The header is the same on every tab.
  await tabs(page).getByRole("button", { name: "Round" }).click();
  await expect(headerPot(page)).toHaveText("$90 pot");
});
