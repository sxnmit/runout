import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { addPlayer, createTournament, start, type Tournament } from "@runout/domain/engine";
import { connect, type Db } from "./fake-db";
import { seeded } from "./flows";

// After pictures for makeover parts 6 to 8: the Payouts tab before and during play, the
// director's round on a laptop (part 8's two columns) and the TV board. Same setup as
// makeover-shots.ts (made-up data on the stand-in database, fixed clock), run the same way:
//   MAKEOVER_OUT=/path/to/folder npx playwright test -c playwright.makeover.config.ts
// Files are <screen>.<phone|desktop|tv>.<light|dark>.png.

const OUT = path.resolve(process.env.MAKEOVER_OUT ?? "makeover-shots");
const SIZES = { phone: { width: 390, height: 844 }, desktop: { width: 1280, height: 800 } } as const;
const TV = { width: 1920, height: 1080 };
const THEMES = ["light", "dark"] as const;
const NOW = Date.parse("2026-12-10T20:15:00-05:00");
const KEY = "makeover-director-key";
const NAMES = ["Marcus T.", "Priya S.", "Dev K.", "Jo L.", "Sam R."];

function madeEarlier<T>(make: () => T): T {
  const realNow = Date.now;
  Date.now = () => NOW - 10 * 60_000;
  try {
    return make();
  } finally {
    Date.now = realNow;
  }
}

/** Five players, one not paid. Started when asked, with the draw made ten minutes ago. */
const event = (started: boolean): Tournament =>
  madeEarlier(() => {
    const rng = seeded(42);
    let t = createTournament({ name: "Thursday 9-Ball Lives", date: "2026-12-10", entryFee: 30, tables: 2 }, rng);
    NAMES.forEach((name, i) => {
      t = addPlayer(t, { name, rating: 420 + i * 60, paid: i !== 3 }, rng);
    });
    return started ? start(t, rng) : t;
  });

async function device(browser: Browser, viewport: { width: number; height: number }, theme: (typeof THEMES)[number], db: Db) {
  const context = await browser.newContext({ viewport, colorScheme: theme, reducedMotion: "reduce", timezoneId: "America/Toronto", locale: "en-CA" });
  await context.clock.setFixedTime(NOW);
  await connect(context, db);
  return context;
}

async function director(page: Page, t: Tournament) {
  await page.goto("/");
  await page.evaluate(
    ([slot, saved]) => localStorage.setItem(slot, saved),
    [`runout:t:${t.id}`, JSON.stringify({ t, key: KEY, undo: [], rev: 0, unsent: true })],
  );
  await page.goto(`/t/${t.id}`);
  await expect(page.locator("header .sync")).toHaveText("Saved");
}

const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name }).click();
const shot = (page: Page, name: string, size: string, theme: string) =>
  page.screenshot({ path: path.join(OUT, `${name}.${size}.${theme}.png`), fullPage: true, animations: "disabled", caret: "hide" });

for (const size of Object.keys(SIZES) as (keyof typeof SIZES)[]) {
  for (const theme of THEMES) {
    test(`makeover parts 6 to 8, ${size}, ${theme}`, async ({ browser }) => {
      const db: Db = new Map();
      const context = await device(browser, SIZES[size], theme, db);
      const page = await context.newPage();

      // Before the start: settings folded by default, then opened to show the deposit switch.
      await director(page, event(false));
      await tab(page, "Payouts");
      const settings = page.getByRole("button", { name: "Event settings" });
      await expect(settings).toHaveAttribute("aria-expanded", "false");
      await settings.click();
      await expect(settings).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByRole("switch", { name: "Deposit needed to hold a spot" })).toBeVisible();
      await shot(page, "payouts-setup", size, theme);

      // During play: the round (two columns on a laptop), then Payouts with the settings folded.
      const running = event(true);
      await director(page, running);
      await expect(page.locator("section.card[aria-label^='Table']")).toHaveCount(2);
      await shot(page, "round", size, theme);
      await tab(page, "Players");
      await shot(page, "players-running", size, theme);
      await tab(page, "Payouts");
      await expect(page.getByText("Still owing: Jo L.")).toBeVisible();
      await shot(page, "payouts-running", size, theme);

      if (size === "desktop") {
        const board = await context.newPage();
        await board.setViewportSize(TV);
        await board.goto(`/live/${running.id}/board`);
        await expect(board.getByRole("region", { name: /^Table \d+$/ })).toHaveCount(2);
        await board.screenshot({ path: path.join(OUT, `board.tv.${theme}.png`), animations: "disabled", caret: "hide" });
      }
      await context.close();
    });
  }
}
