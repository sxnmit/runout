import http from "node:http";
import type { AddressInfo } from "node:net";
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

test("a reload on a connection that stalls opens the saved copy", async ({ browser, baseURL }) => {
  // The app is reached through a small proxy that can be told to accept
  // requests and then never answer, which is how bad venue wifi behaves.
  const app = new URL(baseURL ?? "");
  let stalled = false;
  const held: http.ServerResponse[] = [];
  const proxy = http.createServer((req, res) => {
    if (stalled) return void held.push(res);
    const upstream = http.request(
      { host: app.hostname, port: app.port, path: req.url, method: req.method, headers: { ...req.headers, host: app.host } },
      (reply) => {
        res.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.pipe(res);
      },
    );
    upstream.on("error", () => res.destroy());
    req.pipe(upstream);
  });
  await new Promise<void>((resolve) => proxy.listen(0, resolve));
  const context = await browser.newContext({ baseURL: `http://localhost:${(proxy.address() as AddressInfo).port}` });

  try {
    const page = await context.newPage();
    await page.goto("/");
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.getByRole("button", { name: "Create and add players" }).click();
    await page.waitForURL(/\/t\/[a-z0-9]+$/);
    await page.getByRole("button", { name: "Don't have a Fargo rating?" }).click();
    for (const name of ["Ann", "Ben"]) {
      await page.getByLabel("Name").fill(name);
      await page.getByRole("button", { name: "Add player" }).click();
      await expect(page.locator(".person", { hasText: name })).toBeVisible();
    }
    await expect
      .poll(() => page.evaluate(async () => Boolean(await caches.match(window.location.pathname))))
      .toBe(true);
    // Load once more through the worker, so it is the worker that has to cope with the stall.
    await page.reload();
    await expect(page.locator(".person", { hasText: "Ben" })).toBeVisible();

    stalled = true;
    const started = Date.now();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator(".person", { hasText: "Ben" })).toBeVisible();
    // It gave the network a few seconds, then stopped waiting.
    expect(Date.now() - started).toBeLessThan(12_000);
    expect(held.length).toBeGreaterThan(0);

    // And the event can still be run.
    await page.getByRole("button", { name: "Start with 2 players" }).click();
    await page.getByRole("button", { name: "Skip" }).click();
    await expect(page.locator("section.card[aria-label='Table 1']")).toBeVisible();
  } finally {
    for (const res of held) res.destroy();
    await context.close();
    proxy.close();
  }
});
