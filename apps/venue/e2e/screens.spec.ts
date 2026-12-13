import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";

// Screenshots of the venue app's pages for pull request descriptions, like
// apps/events/e2e/screens.spec.ts. The "screens" job in .github/workflows/screenshots.yml
// runs this file (`npm run screens` in apps/venue) into the same folder as the events
// app's pictures, so names start with "venue-" and the titles go in their own
// screens.venue.json. The pages hold no data yet; once they do, use made-up data only.

const OUT = path.resolve(process.env.SCREENS_DIR ?? "screenshots");
const SIZES = {
  phone: { width: 390, height: 844 },
  desktop: { width: 1440, height: 900 },
} as const;
type Device = keyof typeof SIZES;

type Screen = { name: string; title: string; path: string; heading: string };

const SCREENS: Screen[] = [
  { name: "venue-floor", title: "Venue: Floor", path: "/floor", heading: "Floor" },
  { name: "venue-admin", title: "Venue: Admin", path: "/admin", heading: "Admin" },
  { name: "venue-admin-rates", title: "Venue: Admin, Rates", path: "/admin/rates", heading: "Rates" },
];

async function open(browser: Browser, device: Device, screen: Screen): Promise<Page> {
  const context = await browser.newContext({ viewport: SIZES[device] });
  const page = await context.newPage();
  await page.goto(screen.path);
  await expect(page.getByRole("heading", { level: 1, name: screen.heading })).toBeVisible();
  return page;
}

for (const screen of SCREENS) {
  for (const device of ["phone", "desktop"] as const) {
    test(`${screen.name} on ${device}`, async ({ browser }) => {
      const page = await open(browser, device, screen);
      try {
        await page.evaluate(() => document.fonts.ready);
        // A window as tall as the page, rather than a full-page shot, so the tab bar stays at the bottom.
        const height = await page.evaluate(() => document.documentElement.scrollHeight);
        await page.setViewportSize({ width: SIZES[device].width, height: Math.min(Math.max(height, SIZES[device].height), 4000) });
        await page.screenshot({ path: path.join(OUT, `${screen.name}.${device}.png`), animations: "disabled", caret: "hide" });
      } finally {
        await page.context().close();
      }
    });
  }
}

/** The titles, for the table in the pull request. Read by .github/scripts/screenshots.mjs. */
test.afterAll(async () => {
  await mkdir(OUT, { recursive: true });
  const titles = Object.fromEntries(SCREENS.map((s) => [s.name, s.title]));
  await writeFile(path.join(OUT, "screens.venue.json"), JSON.stringify(titles, null, 2));
});
