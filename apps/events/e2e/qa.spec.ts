import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test as base, type Browser, type ConsoleMessage, type Locator, type Page } from "@playwright/test";
import { type Db, type Options } from "./fake-db";
import type { Device, JourneyResult, Step } from "./qa-report";
import { addPlayer, createLivesTournament, openSignups, openSignupsTab, playerDevice, signUp, skipDraw, tables, type LivesPlayer } from "./flows";

// The QA walk-through: the main journeys on a production build (next build + next start)
// against the stand-in database, at phone and desktop width, with a full-page screenshot
// of every step, an axe accessibility scan of every step and the console errors of every
// device. .github/workflows/qa.yml runs it on each pull request into dev (`npm run qa` in
// apps/events) and uploads the pictures and the report (e2e/qa-report.ts) as an artifact,
// which UI QA reads before signing off.
//
// A broken flow or an uncaught error in the page fails the run. Accessibility findings and
// console errors are reported for UI QA to judge, not failed on, until there is a baseline.
// Made-up names, 555 numbers and example.com addresses only.

const OUT = path.resolve(process.env.QA_DIR ?? "qa-report");
const SIZES = {
  phone: { width: 390, height: 844 },
  desktop: { width: 1440, height: 900 },
  tv: { width: 1920, height: 1080 },
} satisfies Record<Device, { width: number; height: number }>;

/** The checks axe runs: WCAG 2.1 A and AA. */
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
/** The address the build talks to instead of a database (see the qa script); its errors are the stand-in's, not the app's. */
const STAND_IN = "127.0.0.1:54321";

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 50);

/** One journey on one device size: makes the devices, takes the pictures, keeps the findings. */
class Walk {
  readonly steps: Step[] = [];
  readonly pageErrors: string[] = [];
  readonly notes: string[] = [];
  private consoleErrors: string[] = [];
  private standInErrors = 0;
  private readonly started = Date.now();

  constructor(
    readonly journey: string,
    readonly title: string,
    readonly device: Device,
    private readonly browser: Browser,
    readonly db: Db = new Map(),
  ) {}

  /** A new device on the stand-in database, at this walk's size unless one is given. `options` as connect's. */
  async open(who: string, device: Device = this.device, options: Options = {}) {
    const page = await playerDevice(
      this.browser,
      this.db,
      {
        viewport: SIZES[device],
        colorScheme: "light",
        locale: "en-CA",
        timezoneId: "America/Toronto",
      },
      options,
    );
    const context = page.context();
    context.on("console", (m: ConsoleMessage) => {
      if (m.type() !== "error") return;
      if (m.location().url.includes(STAND_IN) || m.text().includes(STAND_IN)) this.standInErrors++;
      else this.consoleErrors.push(`${who}: ${m.text()}`.slice(0, 500));
    });
    context.on("weberror", (e) => {
      const line = `${who}: ${e.error().message}`.slice(0, 500);
      this.pageErrors.push(line);
      this.consoleErrors.push(line);
    });
    return page;
  }

  /** A full-page picture of the page as it is now, with its axe findings and the console errors since the last step. */
  async shot(page: Page, title: string, who: string) {
    await base.step(`${this.steps.length + 1}. ${title}`, async () => {
      await page.evaluate(() => document.fonts.ready);
      const n = this.steps.length + 1;
      const file = `${this.journey}.${this.device}.${String(n).padStart(2, "0")}-${slug(title)}.png`;
      const scan = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      // The whole page, taken with a window as tall as the page rather than as a full-page shot,
      // so bars fixed to the bottom (the director's tabs) stay at the bottom (as screens.spec.ts does).
      const size = page.viewportSize() ?? SIZES[this.device];
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      await page.setViewportSize({ width: size.width, height: Math.min(Math.max(height, size.height), 4000) });
      await page.screenshot({ path: path.join(OUT, "shots", file), animations: "disabled", caret: "hide" });
      await page.setViewportSize(size);
      const axe = scan.violations.map((v) => ({
        id: v.id,
        impact: v.impact ?? "unknown",
        help: v.help,
        nodes: v.nodes.length,
        targets: v.nodes.slice(0, 3).map((node) => node.target.join(" ")),
      }));
      this.steps.push({ n, title, who, path: new URL(page.url()).pathname, file, consoleErrors: this.consoleErrors, axe });
      this.consoleErrors = [];
    });
  }

  async save(status: string, error: string | null) {
    const result: JourneyResult = {
      journey: this.journey,
      title: this.title,
      device: this.device,
      size: `${SIZES[this.device].width}x${SIZES[this.device].height}`,
      status,
      error,
      steps: this.steps,
      pageErrors: this.pageErrors,
      standInErrors: this.standInErrors,
      notes: this.notes,
      ms: Date.now() - this.started,
    };
    await mkdir(path.join(OUT, "results"), { recursive: true });
    await writeFile(path.join(OUT, "results", `${this.journey}.${this.device}.json`), JSON.stringify(result, null, 2));
  }
}

/** `walk(name, title, device)` starts a walk; its findings are saved however the test ends. */
const test = base.extend<{ walk: (journey: string, title: string, device: Device) => Walk }>({
  walk: async ({ browser }, provide, testInfo) => {
    let current: Walk | null = null;
    await provide((journey, title, device) => (current = new Walk(journey, title, device, browser)));
    const walk = current as Walk | null;
    if (!walk) return;
    // A step's errors that came after its picture belong to the end of the walk.
    const error = testInfo.errors.map((e) => e.message ?? String(e)).join("\n").slice(0, 2000) || null;
    await walk.save(testInfo.status ?? "unknown", error);
  },
});

/** Four players with one life each, so an event runs to its final in three games. */
const FOUR: LivesPlayer[] = [
  { name: "Marcus T.", rating: "650", lives: 1, paid: true },
  { name: "Priya S.", rating: "600", lives: 1, paid: true },
  { name: "Dev K.", rating: "650", lives: 1, paid: false },
  { name: "Omar H.", rating: "600", lives: 1, paid: true },
];

/** Creates the event on the director's device and waits until it has reached the database. */
async function createEvent(page: Page) {
  const id = await createLivesTournament(page);
  await expect(page.locator("header .live-dot")).toHaveText("Live");
  return id;
}

/** Starts the event with the given players and gets past the draw to the tables. */
async function startEvent(page: Page, players: LivesPlayer[]) {
  for (const p of players) await addPlayer(page, p);
  await page.getByRole("button", { name: `Start with ${players.length} players` }).click();
  await expect(page.getByRole("heading", { name: "Round 1" })).toBeVisible();
  await skipDraw(page);
  await expect(tables(page)).toHaveCount(2);
}

/** Reports the first player on the first table as the winner, and confirms it. */
async function reportOne(page: Page) {
  await tables(page).first().locator("button.player").first().click();
  await page.getByRole("button", { name: /^Confirm .* wins$/ }).click();
}

/** Plays every remaining game until the final result is up. */
async function finish(page: Page) {
  for (let games = 0; ; games++) {
    expect(games).toBeLessThan(20);
    await skipDraw(page);
    if ((await tables(page).count()) === 0) break;
    await reportOne(page);
  }
  await expect(page.getByRole("heading", { name: "Final" })).toBeVisible();
}

/** Waits for `ready`, skipping a draw that is still playing on a viewer's screen, like the director can. */
async function settle(page: Page, ready: Locator) {
  const skip = page.getByRole("button", { name: "Skip" });
  await expect(ready.or(skip).first()).toBeVisible({ timeout: 20_000 });
  if (await skip.isVisible()) await skip.click();
}

const PHONE_AND_DESKTOP: Device[] = ["phone", "desktop"];

for (const device of PHONE_AND_DESKTOP) {
  test(`director creates and runs an event, on ${device}`, async ({ walk }) => {
    const w = walk("director-runs-event", "Director creates and runs an event", device);
    const director = await w.open("director");
    await director.goto("/");
    await expect(director.getByRole("button", { name: "Create and add players" })).toBeVisible();
    await w.shot(director, "Home: new event", "director");

    await createEvent(director);
    await w.shot(director, "New event: Players tab, empty", "director");

    // A rating is expected unless the director says the player has none.
    await director.getByLabel("Name").fill("No Rating Yet");
    await director.getByRole("button", { name: "Add player" }).click();
    await expect(director.locator("form [role=alert]")).toContainText("Enter a Fargo rating");
    await w.shot(director, "Players: error when the rating is missing", "director");

    for (const p of FOUR) await addPlayer(director, p);
    await w.shot(director, "Players: four added, one not paid", "director");

    await director.getByRole("button", { name: "Start with 4 players" }).click();
    await expect(director.getByRole("region", { name: "Round 1 draw" })).toBeVisible();
    await w.shot(director, "Round 1 draw", "director");

    await skipDraw(director);
    await expect(tables(director)).toHaveCount(2);
    await w.shot(director, "Round 1: two tables in play", "director");

    await tables(director).first().locator("button.player").first().click();
    await expect(director.getByRole("button", { name: /^Confirm .* wins$/ })).toBeVisible();
    await w.shot(director, "Confirm the winner", "director");
    await director.getByRole("button", { name: /^Confirm .* wins$/ }).click();

    await finish(director);
    await w.shot(director, "Final result", "director");

    await director.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Payouts" }).click();
    await expect(director.getByText("Still owing: Dev K.")).toBeVisible();
    await w.shot(director, "Payouts", "director");

    expect(w.pageErrors).toEqual([]);
  });

  test(`player signs up through the shared link, on ${device}`, async ({ walk }) => {
    const w = walk("player-signup", "Player sign-up through the shared link", device);
    w.notes.push("Players can't cancel their own sign-up in the app today; the director removing a sign-up is the cancel path covered here.");
    const director = await w.open("director");
    const id = await createEvent(director);
    await openSignupsTab(director);
    await expect(director.getByRole("button", { name: "Sign-ups are closed. Tap to open" })).toBeVisible();
    await w.shot(director, "Director: Sign-ups tab, closed", "director");

    const ann = await w.open("player 1");
    await ann.goto(`/join/${id}`);
    await expect(ann.getByText("Sign-ups are not open for this event.")).toBeVisible();
    await w.shot(ann, "Player: link before sign-ups open", "player 1");

    await openSignups(director, 1);
    await w.shot(director, "Director: sign-ups open, one spot", "director");

    await ann.reload();
    await expect(ann.getByLabel("Name", { exact: true })).toBeVisible();
    await w.shot(ann, "Player: register page", "player 1");

    await ann.getByRole("button", { name: "Sign up", exact: true }).click();
    await expect(ann.locator("form [role=alert]")).toHaveText("Enter your name");
    await w.shot(ann, "Player: form error", "player 1");

    await signUp(ann, id, "Ann Lee", "(416) 555-0199", { email: "ann@example.com", rating: "640", submit: false });
    await w.shot(ann, "Player: form filled in", "player 1");
    await ann.getByRole("button", { name: "Sign up", exact: true }).click();
    await expect(ann.getByRole("status")).toContainText("You're in");
    await w.shot(ann, "Player: signed up", "player 1");

    const ben = await w.open("player 2");
    await signUp(ben, id, "Ben Ortiz", "416-555-0102");
    await expect(ben.getByRole("status")).toContainText("You're on the waiting list");
    await w.shot(ben, "Second player: waiting list", "player 2");

    await expect(director.getByText("Waiting list (1)")).toBeVisible({ timeout: 12_000 });
    await w.shot(director, "Director: one confirmed, one waiting", "director");

    await director.locator(".person", { hasText: "Ann Lee" }).getByRole("button", { name: "Remove" }).click();
    await expect(director.getByText("Confirmed (1)")).toBeVisible();
    await expect(director.getByText("Removed (1)")).toBeVisible();
    const benRow = director.locator(".person", { hasText: "Ben Ortiz" });
    await expect(benRow.getByRole("button", { name: "Add to players" })).toBeVisible();
    await w.shot(director, "Director: a sign-up removed, the waiting list moves up", "director");

    // Restoring Ann puts her back on the waiting list: Ben now holds the only spot.
    await director.locator(".person", { hasText: "Ann Lee" }).getByRole("button", { name: "Restore" }).click();
    await expect(director.getByText("Waiting list (1)")).toBeVisible();
    await expect(director.getByText("Removed (1)")).toHaveCount(0);
    await w.shot(director, "Director: a removed sign-up restored to the waiting list", "director");

    await benRow.getByRole("button", { name: "Add to players" }).click();
    await expect(benRow).toContainText("In the player list");
    await w.shot(director, "Director: sign-up added to the player list", "director");

    await director.getByRole("button", { name: "Sign-ups are open" }).click();
    await expect(director.getByRole("button", { name: "Sign-ups are closed. Tap to open" })).toBeVisible();
    await ann.reload();
    await expect(ann.getByText("Sign-ups are closed for now.")).toBeVisible();
    await w.shot(ann, "Player: sign-ups closed", "player 1");

    // Each player's own list of the events they signed up for on their phone (/me).
    await ben.getByRole("link", { name: "My sign-ups" }).click();
    // Ben was told "waiting list", so his name on the confirmed list is a name match, not a certainty.
    await expect(ben.locator(".my-row .pill")).toHaveText("Name confirmed");
    await w.shot(ben, "Second player: My sign-ups, moved up from the waiting list", "player 2");
    await ann.goto("/me");
    await expect(ann.locator(".my-row .pill")).toHaveText("Not confirmed");
    await w.shot(ann, "Player: My sign-ups after the host took the spot back", "player 1");
    await ann.getByRole("button", { name: /^Remove .* from this device$/ }).click();
    await w.shot(ann, "Player: removing an event from this device asks first", "player 1");
    await ann.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(ann.getByRole("heading", { name: "No sign-ups on this device yet" })).toBeVisible();
    await w.shot(ann, "Player: My sign-ups, empty", "player 1");

    expect(w.pageErrors).toEqual([]);
  });

  test(`a viewer follows the live view, on ${device}`, async ({ walk }) => {
    const w = walk("live-view", "Live view (public)", device);
    const director = await w.open("director");
    const id = await createEvent(director);
    await startEvent(director, FOUR);

    const viewer = await w.open("viewer");
    await viewer.goto(`/live/${id}`);
    await settle(viewer, tables(viewer).first());
    await expect(tables(viewer)).toHaveCount(2, { timeout: 15_000 });
    await w.shot(viewer, "Live view: round in play", "viewer");

    await reportOne(director);
    await expect(tables(viewer)).toHaveCount(1, { timeout: 15_000 });
    await w.shot(viewer, "Live view: after a result", "viewer");

    await finish(director);
    await expect(viewer.locator(".banner .title")).toHaveText(await director.locator(".banner .title").innerText(), { timeout: 15_000 });
    await expect(viewer.getByText("How each round was drawn")).toBeVisible();
    await expect(viewer.getByRole("button", { name: /Confirm|Undo|Add player/ })).toHaveCount(0);
    await w.shot(viewer, "Live view: final result", "viewer");

    expect(w.pageErrors).toEqual([]);
  });
}

for (const device of PHONE_AND_DESKTOP) {
  test(`the director's save states when the server answers 403, 409, 413 and 503, on ${device}`, async ({ walk }) => {
    const w = walk("save-states", "Director: what each answer of the save route looks like", device);
    // The server's routes on (the cutover), answering each save as set here.
    let answer: { status: number; code: string; message: string } | null = null;
    const director = await w.open("director", device, { server: true, saveAnswer: () => answer });
    await createEvent(director);
    const badge = director.locator("header .live-dot");
    const add = (name: string) => addPlayer(director, { name, rating: "", lives: 3, paid: true });
    await add("Marcus T.");
    await expect(badge).toHaveText("Live");

    answer = { status: 403, code: "wrong-key", message: "That is not the director key for this event." };
    await add("Priya S.");
    await expect(badge).toHaveText("Not saved");
    await expect(director.locator(".save-notice")).toBeVisible();
    await w.shot(director, "403: Not saved, with what to do", "director");

    answer = { status: 413, code: "too-large", message: "That event is too big to save. Nothing was saved." };
    await add("Dev K.");
    await expect(director.locator(".save-notice")).toContainText("too big to save");
    await w.shot(director, "413: Not saved, too big", "director");

    answer = { status: 503, code: "unavailable", message: "Could not reach the database. Nothing was saved. Try again in a moment." };
    await add("Omar H.");
    await expect(badge).toHaveText("Saved offline");
    await expect(director.locator(".save-notice")).toHaveCount(0);
    await w.shot(director, "503: Saved offline, trying again", "director");

    // The next retry is answered 409: the database's copy comes back, and the director is told.
    answer = { status: 409, code: "stale", message: "Another device changed this event first. Nothing was changed." };
    await expect(director.getByText("Another device changed this event first.")).toBeVisible({ timeout: 15_000 });
    await w.shot(director, "409: another device saved first", "director");

    expect(w.pageErrors).toEqual([]);
  });
}

for (const device of ["tv", "desktop"] as Device[]) {
  test(`the bar's TV shows the board, on ${device}`, async ({ walk }) => {
    const w = walk("board", "Bar TV board", device);
    const director = await w.open("director", "phone");
    const id = await createEvent(director);
    await startEvent(director, FOUR);

    const tv = await w.open("tv");
    await tv.goto(`/live/${id}`);
    await tv.getByRole("link", { name: "Big-screen board" }).click();
    await tv.waitForURL(`**/live/${id}/board`);
    await settle(tv, tv.getByRole("region", { name: /^Table \d+$/ }).first());
    await expect(tv.getByRole("region", { name: /^Table \d+$/ })).toHaveCount(2, { timeout: 20_000 });
    await w.shot(tv, "Board: round in play", "tv");

    await reportOne(director);
    // Every table stays on the board; the one whose match ended shows as free.
    await expect(tv.locator(".board-table.idle")).toHaveCount(1, { timeout: 15_000 });
    await w.shot(tv, "Board: after a result", "tv");

    const fits = await tv.evaluate(
      () => document.documentElement.scrollHeight <= window.innerHeight && document.documentElement.scrollWidth <= window.innerWidth,
    );
    if (!fits) w.notes.push("The board scrolls at this size: it is meant to fit one screen.");

    expect(w.pageErrors).toEqual([]);
  });
}
