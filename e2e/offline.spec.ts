import { expect, test } from "@playwright/test";

test("an event in progress survives a reload with no connection", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready);

  await page.getByRole("button", { name: "Create and add players" }).click();
  await page.waitForURL(/\/t\/[a-z0-9]+$/);
  for (const name of ["Ann", "Ben", "Cy"]) {
    await page.getByLabel("Name").fill(name);
    const noRating = page.getByRole("button", { name: "Don't have a Fargo rating?" });
    if (await noRating.isVisible()) await noRating.click();
    await page.getByRole("button", { name: "Add player" }).click();
    await expect(page.locator(".person", { hasText: name })).toBeVisible();
  }
  // Wait until this page has been stored for offline use.
  await expect
    .poll(() => page.evaluate(async () => Boolean(await caches.match(window.location.pathname))))
    .toBe(true);

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator(".person", { hasText: "Cy" })).toBeVisible();

  // The night can carry on offline.
  await page.getByRole("button", { name: "Start with 3 players" }).click();
  await page.getByRole("button", { name: "Skip" }).click();
  await page.locator("section.card[aria-label^='Table'] button.player").first().click();
  await page.getByRole("button", { name: /^Confirm .* wins$/ }).click();
  await expect(page.getByRole("button", { name: "Undo" })).toBeEnabled();

  // And the start screen still lists it.
  await page.goto("/");
  await expect(page.getByRole("link", { name: /9-Ball Lives/ })).toBeVisible();
});
