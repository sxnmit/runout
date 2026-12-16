import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { addPlayer, createTournament, reportWinner, start, type Tournament } from "@runout/domain/engine";
import type { Registration } from "@runout/domain/signup";
import { connect, type Db } from "./fake-db";
import { seeded } from "./flows";

// Before and after pictures for the UI makeover: the same screens on the same made-up
// data, phone and desktop, light and dark. Not part of any CI project. Run from apps/events
// after a build, with a Chromium installed:
//   MAKEOVER_OUT=/path/to/folder npx playwright test -c playwright.makeover.config.ts
// (On a machine without Chrome installed, Playwright needs `npx playwright install chromium` first.)
// Files are <screen>.<device>.<theme>.png, so a before and an after folder line up.

const OUT = path.resolve(process.env.MAKEOVER_OUT ?? "makeover-shots");
const SIZES = { phone: { width: 390, height: 844 }, desktop: { width: 1280, height: 800 } } as const;
const THEMES = ["light", "dark"] as const;
const NOW = Date.parse("2026-12-10T20:15:00-05:00");
const KEY = "makeover-director-key";
const NAMES = ["Marcus T.", "Priya S.", "Dev K.", "Jo L."];

function madeEarlier<T>(make: () => T): T {
  const realNow = Date.now;
  Date.now = () => NOW - 10 * 60_000;
  try {
    return make();
  } finally {
    Date.now = realNow;
  }
}

// Each event gets its own seed, so its own id: two events with one id would collide in the stand-in database.
const event = (players: number, seed = 42): Tournament =>
  madeEarlier(() => {
    const rng = seeded(seed);
    let t = createTournament({ name: "Thursday 9-Ball Lives", date: "2026-12-10", entryFee: 30, tables: 2 }, rng);
    NAMES.slice(0, players).forEach((name, i) => {
      t = addPlayer(t, { name, rating: i === 2 ? null : 420 + i * 60, paid: i !== 3 }, rng);
    });
    return t;
  });

/** Round 1 under way with one result in (part 4). */
const running = (): Tournament =>
  madeEarlier(() => {
    const rng = seeded(7);
    const t = start(event(4, 43), rng);
    const first = t.matches.find((m) => m.table != null && !m.winner);
    return first ? reportWinner(t, first.id, first.a, rng) : t;
  });

/** Played to the end, the first player named always winning (part 4). */
const finished = (): Tournament =>
  madeEarlier(() => {
    const rng = seeded(7);
    let t = start(event(4, 44), rng);
    for (let guard = 0; t.status !== "done" && guard < 100; guard++) {
      const next = t.matches.find((m) => m.table != null && !m.winner);
      if (!next) break;
      t = reportWinner(t, next.id, next.a, rng);
    }
    return t;
  });

/** A second event for the join page, so its id differs from the director's (part 5). */
const joinEvent = (): Tournament =>
  madeEarlier(() => createTournament({ name: "Friday 8-Ball Lives", date: "2026-12-11", entryFee: 30, tables: 2 }, seeded(45)));

const reg = (n: number, name: string, extra: Partial<Registration> = {}): Registration => ({
  id: `reg-${n}`,
  playerId: `player-${n}`,
  name,
  phone: `416-555-010${n}`,
  email: null,
  fargoId: null,
  fargoRating: null,
  skill: null,
  status: "confirmed",
  at: NOW - (60 - n * 5) * 60_000,
  ...extra,
});
const REGISTRATIONS = [
  reg(1, "Ann Lee", { email: "ann@example.com", fargoRating: 640 }),
  reg(2, "Ben Ortiz", { fargoRating: 520 }),
  reg(3, "Cara Diaz"),
  reg(4, "Dan Wu", { email: "dan@example.com", fargoRating: 455, status: "waitlisted" }),
];

async function device(browser: Browser, size: keyof typeof SIZES, theme: (typeof THEMES)[number], db: Db) {
  const context = await browser.newContext({
    viewport: SIZES[size],
    colorScheme: theme,
    reducedMotion: "reduce",
    timezoneId: "America/Toronto",
    locale: "en-CA",
  });
  await context.clock.setFixedTime(NOW);
  await connect(context, db);
  return context;
}

async function director(page: Page, t: Tournament) {
  await page.goto("/");
  await page.evaluate(
    ([slot, saved, index]) => {
      localStorage.setItem(slot, saved);
      localStorage.setItem("runout:index", index);
    },
    [
      `runout:t:${t.id}`,
      JSON.stringify({ t, key: KEY, undo: [], rev: 0, unsent: true }),
      JSON.stringify([{ id: t.id, name: t.name, date: t.date, updatedAt: t.updatedAt }]),
    ],
  );
  await page.goto(`/t/${t.id}`);
  // Before the makeover the save status was `.live-dot` saying Live; after, `.sync` saying Saved.
  await expect(page.locator("header .sync, header .live-dot")).toHaveText(/^(Live|Saved)$/);
}

const shot = (page: Page, name: string, size: string, theme: string, full = true) =>
  page.screenshot({ path: path.join(OUT, `${name}.${size}.${theme}.png`), fullPage: full, animations: "disabled", caret: "hide" });

for (const size of Object.keys(SIZES) as (keyof typeof SIZES)[]) {
  for (const theme of THEMES) {
    test(`makeover screens, ${size}, ${theme}`, async ({ browser }) => {
      const db: Db = new Map();
      const context = await device(browser, size, theme, db);
      const page = await context.newPage();

      await page.goto("/");
      await expect(page.getByRole("button", { name: "Create and add players" })).toBeVisible();
      await shot(page, "home", size, theme);

      const empty = event(0, 41);
      await director(page, empty);
      await shot(page, "players-empty", size, theme);

      const four = event(4);
      await director(page, four);
      await expect(page.locator(".person")).toHaveCount(4);
      await shot(page, "players-four", size, theme);
      await page.locator("header").screenshot({ path: path.join(OUT, `header.${size}.${theme}.png`), animations: "disabled" });

      const row = db.get(four.id);
      if (!row) throw new Error("the event never reached the stand-in database");
      row.signup = { open: true, cap: 3, registrations: structuredClone(REGISTRATIONS) };
      await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Sign-ups" }).click();
      await expect(page.locator(".person", { hasText: "Ann Lee" })).toBeVisible();
      await shot(page, "signups", size, theme);

      // Part 4: the director's round view, a winner picked, the final result, and the live view.
      const table = page.locator("section.card[aria-label^='Table']");
      const inPlay = running();
      await director(page, inPlay);
      await expect(table.first()).toBeVisible();
      await shot(page, "round", size, theme);
      await table.first().locator("button.player").first().click();
      await shot(page, "round-pick", size, theme);
      await page.goto(`/live/${inPlay.id}`);
      await expect(table.first()).toBeVisible();
      await shot(page, "live", size, theme);
      await director(page, finished());
      await expect(page.locator(".banner .title")).toBeVisible();
      await shot(page, "round-final", size, theme);

      // Part 5: the join page on a player's phone, which remembers nobody yet.
      const j = joinEvent();
      await director(page, j);
      const joinRow = db.get(j.id);
      if (!joinRow) throw new Error("the join event never reached the stand-in database");
      const player = await device(browser, size, theme, db);
      const fan = await player.newPage();
      await fan.goto(`/join/${j.id}`);
      await expect(fan.getByText("Sign-ups are not open for this event.")).toBeVisible();
      await shot(fan, "join-not-open", size, theme);

      joinRow.signup = { open: true, cap: 4, registrations: structuredClone(REGISTRATIONS.slice(0, 2)) };
      await fan.reload();
      await expect(fan.getByLabel("Name", { exact: true })).toBeVisible();
      await shot(fan, "join", size, theme);
      await fan.getByRole("button", { name: "Sign up", exact: true }).click();
      await expect(fan.locator("form [role=alert]").first()).toBeVisible();
      await shot(fan, "join-errors", size, theme);
      await fan.getByLabel("Name", { exact: true }).fill("Eli Park");
      await fan.getByLabel("Phone", { exact: true }).fill("416-555-0199");
      await fan.getByRole("button", { name: "Sign up", exact: true }).click();
      await expect(fan.getByRole("status")).toContainText("You're in");
      await shot(fan, "join-in", size, theme);

      joinRow.signup.cap = 3;
      const second = await (await device(browser, size, theme, db)).newPage();
      await second.goto(`/join/${j.id}`);
      await second.getByLabel("Name", { exact: true }).fill("Fay Chen");
      await second.getByLabel("Phone", { exact: true }).fill("416-555-0188");
      await second.getByRole("button", { name: "Join the waiting list" }).click();
      await expect(second.getByRole("status")).toContainText("waiting list");
      await shot(second, "join-waiting", size, theme);

      joinRow.signup.open = false;
      await second.reload();
      await expect(second.getByText("Sign-ups are closed for now.")).toBeVisible();
      await shot(second, "join-closed", size, theme);

      await second.context().close();
      await player.close();
      await context.close();
    });
  }
}
