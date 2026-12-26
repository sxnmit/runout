import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { connect, type Db } from "./fake-db";

// Finishing a lives tournament with the result the director names, and events
// left running (#197). The database is the in-memory stand-in in fake-db.ts;
// packages/domain/tests/finish.test.ts checks the rules themselves.

const NAME = "9-Ball Lives";
const PLAYERS = ["Marcus T.", "Priya S.", "Dev K.", "Jo L."];
const HOUR = 60 * 60 * 1000;
const tabs = (page: Page) => page.getByRole("navigation", { name: "Sections" });
const syncStatus = (page: Page) => page.locator("header .live-dot");
const tables = (page: Page) => page.locator("section.card[aria-label^='Table']");
const drawOnScreen = (page: Page) => page.locator("section.card[aria-label$=' draw']");
const section = (page: Page) => page.getByRole("region", { name: "This event" });
const card = (page: Page) => page.getByRole("region", { name: "Finish the tournament" });
const leftRunning = (page: Page) => page.getByRole("status", { name: "Did this tournament finish?" });

/** Whether `button` is on screen and clear of the fixed tab bar (UI QA on #250). */
async function clearOfTabBar(page: Page, button: Locator) {
  const box = await button.boundingBox();
  const bar = await tabs(page).boundingBox();
  const height = page.viewportSize()?.height ?? 0;
  return box != null && bar != null && box.y >= 0 && box.y + box.height <= bar.y && box.y + box.height <= height;
}

async function device(browser: Browser, db: Db, opts: { down?: () => boolean; time?: number } = {}) {
  // The times below are Toronto's, and "Last updated" says the date only when it isn't today
  // on the device's own clock, so the device keeps Toronto time (CI's runner is on UTC).
  const context = await browser.newContext({ timezoneId: "America/Toronto" });
  await connect(context, db, { down: opts.down });
  const page = await context.newPage();
  if (opts.time != null) await page.clock.install({ time: opts.time });
  return page;
}

async function addPlayer(page: Page, name: string) {
  await page.getByLabel("Name").fill(name);
  const noRating = page.getByRole("button", { name: "Don't have a Fargo rating?" });
  if (await noRating.isVisible()) await noRating.click();
  await page.getByRole("button", { name: "Add player" }).click();
  await expect(page.locator(".person", { hasText: name })).toBeVisible();
}

/** A lives tournament with four players, round 1 on the tables. 4 x $30 less $5 each: $70 to 1st, $30 to 2nd. */
async function runningTournament(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Create and add players" }).click();
  await page.waitForURL(/\/t\/[a-z0-9]+$/);
  const id = page.url().split("/t/")[1];
  for (const name of PLAYERS) await addPlayer(page, name);
  await page.getByRole("button", { name: "Start with 4 players" }).click();
  await expect(tables(page).or(drawOnScreen(page)).first()).toBeVisible();
  if (await drawOnScreen(page).isVisible()) await page.getByRole("button", { name: "Skip" }).click();
  await expect(tables(page).first()).toBeVisible();
  return id;
}

test("Undo after a reload reopens the match and keeps the later payment correction", async ({ page, context }) => {
  const db: Db = new Map();
  await connect(context, db);
  const id = await runningTournament(page);
  const table = page.getByRole("region", { name: "Table 1", exact: true });
  await table.locator("button.player").first().click();
  await page.getByRole("button", { name: /^Confirm .* wins$/ }).click();
  await tabs(page).getByRole("button", { name: "Players" }).click();
  const person = page.locator(".person", { hasText: PLAYERS[0] });
  await person.getByRole("button", { name: "Paid", exact: true }).click();
  await expect(syncStatus(page)).toHaveText("Live");
  await page.reload();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(syncStatus(page)).toHaveText("Live");
  await tabs(page).getByRole("button", { name: "Players" }).click();
  await expect(person.getByRole("button", { name: "Not paid" })).toBeVisible();
  const saved = db.get(id)!.priv as { players: { paid: boolean }[]; matches: { winner: string | null }[] };
  expect(saved.players[0].paid).toBe(false);
  expect(saved.matches.every((m) => m.winner === null)).toBe(true);
});

test("a finished event keeps the earlier entry price when the director collects the last fee", async ({ page, context }) => {
  const db: Db = new Map();
  await connect(context, db);
  const id = await runningTournament(page);
  const playersTab = tabs(page).getByRole("button", { name: "Players" });
  const paid = (name: string) => page.locator(".person", { hasText: name }).getByRole("button", { name: /^(Not paid|Paid)$/ });
  await playersTab.click();
  await paid(PLAYERS[1]).click();
  await tabs(page).getByRole("button", { name: "Payouts" }).click();
  await page.getByLabel("Entry ($)").fill("40");
  await page.getByLabel("Entry ($)").blur();
  await openFinish(page);
  await card(page).getByLabel(/^Winner/).selectOption({ label: PLAYERS[0] });
  await card(page).getByLabel(/^Runner-up/).selectOption({ label: PLAYERS[1] });
  await card(page).getByRole("button", { name: "Finish it" }).click();
  await expect(page.getByRole("heading", { name: "Final" })).toBeVisible();
  await playersTab.click();
  await expect(paid(PLAYERS[0])).toBeDisabled();
  await expect(paid(PLAYERS[0])).toHaveAccessibleDescription(/locked at \$30/);
  await paid(PLAYERS[1]).click();
  await expect(syncStatus(page)).toHaveText("Live");
  await tabs(page).getByRole("button", { name: "Payouts" }).click();
  await expect(page.locator(".money", { hasText: "Collected so far" })).toContainText("$130");
  await expect(page.locator(".money", { hasText: "1st place" })).toContainText("$77");
  await expect(page.locator(".money", { hasText: "2nd place" })).toContainText("$33");
  expect(JSON.stringify(db.get(id)?.state)).not.toContain("paid");
});

async function openFinish(page: Page) {
  await tabs(page).getByRole("button", { name: "Payouts" }).click();
  await section(page).getByRole("button", { name: "Finish the tournament" }).click();
  await expect(card(page).getByText(`Finish ${NAME}?`)).toBeFocused();
}

test("AC1-4, 6, 7: a director finishes mid-round with a winner and runner-up; every public page shows it; Undo takes it back", async ({ browser }) => {
  const db: Db = new Map();
  const director = await device(browser, db);
  const id = await runningTournament(director);
  await expect(syncStatus(director)).toHaveText("Live");

  // Finish is offered beside End early.
  await tabs(director).getByRole("button", { name: "Payouts" }).click();
  await expect(section(director).getByRole("button", { name: "End early" })).toBeVisible();
  await openFinish(director);
  const finish = card(director).getByRole("button", { name: "Finish it" });
  await expect(finish).toBeDisabled();
  await expect(card(director).getByRole("alert")).toHaveCount(0);

  // AC2: the same player twice won't confirm, and the card says why.
  await card(director).getByLabel(/^Winner, 1st place \(\$70\)/).selectOption({ label: "Priya S." });
  await expect(card(director).getByRole("alert")).toHaveText("Pick the runner-up.");
  await card(director).getByLabel(/^Runner-up, 2nd place \(\$30\)/).selectOption({ label: "Priya S." });
  await expect(card(director).getByRole("alert")).toHaveText("The runner-up has to be someone other than the winner.");
  await expect(finish).toBeDisabled();
  await card(director).getByLabel(/^Runner-up/).selectOption({ label: "Marcus T." });
  await expect(card(director).getByRole("alert")).toHaveCount(0);
  await card(director).getByLabel("Note, shown to players (optional)").fill("Final played at the bar");
  // Reached with Tab, Finish it shows above the tab bar, not behind it.
  await director.keyboard.press("Tab");
  await expect(finish).toBeFocused();
  await expect.poll(() => clearOfTabBar(director, finish)).toBe(true);
  await finish.click();

  // AC1: done with places 1 and 2, no open matches, and nothing left to play.
  await expect(director.getByRole("heading", { name: "Final" })).toBeVisible();
  const result = director.getByRole("status", { name: "Result" });
  // The button is gone: focus, and the view, go to the result.
  await expect(result).toBeFocused();
  await expect(result).toBeInViewport();
  await expect(result).toContainText("Priya S.");
  await expect(result).toContainText("Runner-up: Marcus T.");
  // AC3: the Payouts tab shows 1st and 2nd as for any finish.
  await expect(director.locator(".money", { hasText: "1st place" })).toContainText("$70");
  await expect(director.locator(".money", { hasText: "2nd place" })).toContainText("$30");
  for (const button of ["Finish the tournament", "End early", "Cancel the event"]) {
    await expect(section(director).getByRole("button", { name: button })).toHaveCount(0);
  }
  await tabs(director).getByRole("button", { name: "Round" }).click();
  await expect(tables(director)).toHaveCount(0);
  await expect.poll(() => db.get(id)!.state.status).toBe("done");
  await expect(syncStatus(director)).toHaveText("Live");

  // AC7: the live view and board show the winner, and the Live dot is gone.
  const fan = await device(browser, db);
  await fan.goto(`/live/${id}`);
  const shown = fan.getByRole("status", { name: "Result" });
  await expect(shown).toContainText("Priya S.");
  await expect(shown).toContainText("Runner-up: Marcus T.");
  await expect(shown).toContainText("Final played at the bar");
  await expect(fan.locator("header .live-dot")).toHaveText("Finished");
  await expect(fan.locator(".list-row", { hasText: "Priya S." }).locator(".tag")).toHaveText("Winner");
  await expect(fan.locator(".list-row", { hasText: "Marcus T." }).locator(".tag")).toHaveText("2nd");
  await fan.goto(`/live/${id}/board`);
  await expect(fan.locator(".board-winner-name")).toHaveText("Priya S.");
  await expect(fan.getByText("Runner-up: Marcus T.")).toBeVisible();

  // AC6: the join page says it's over and takes no sign-ups.
  await fan.goto(`/join/${id}`);
  await expect(fan.getByText("This event is over")).toBeVisible();
  await expect(fan.getByLabel("Name", { exact: true })).toHaveCount(0);
  await expect(fan.getByRole("link", { name: "See the results" })).toHaveAttribute("href", `/live/${id}`);

  // AC4: Undo puts the round back exactly as it was, on the device that finished it.
  await director.getByRole("button", { name: "Undo" }).click();
  await expect(director.getByRole("heading", { name: "Round 1" })).toBeVisible();
  await expect(tables(director).first()).toBeVisible();
  await expect.poll(() => db.get(id)!.state.status).toBe("running");
  await expect.poll(() => db.get(id)!.state.finished ?? null).toBeNull();
  await fan.goto(`/live/${id}`);
  await expect(fan.locator("header .live-dot")).toHaveText("Live");

  await director.context().close();
  await fan.context().close();
});

test("AC9: a finish made offline stays on the phone and reaches the database when the connection returns", async ({ browser }) => {
  const db: Db = new Map();
  let down = false;
  const director = await device(browser, db, { down: () => down });
  const id = await runningTournament(director);
  await expect(syncStatus(director)).toHaveText("Live");

  down = true;
  await openFinish(director);
  await card(director).getByLabel(/^Winner/).selectOption({ label: "Dev K." });
  await card(director).getByLabel(/^Runner-up/).selectOption({ label: "Jo L." });
  await card(director).getByRole("button", { name: "Finish it" }).click();
  await expect(director.getByRole("status", { name: "Result" })).toContainText("Dev K.");
  await expect(syncStatus(director)).toHaveText("Saved offline");
  expect(db.get(id)!.state.status).toBe("running");

  down = false;
  await director.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(() => db.get(id)!.state.status, { timeout: 15_000 }).toBe("done");
  expect(db.get(id)!.state.finished?.winner).toBeTruthy();
  await expect(syncStatus(director)).toHaveText("Live");

  await director.context().close();
});

test("AC5, 7: after 12 quiet hours the director is asked whether it finished, Still playing hides it, and the live view stops saying Live", async ({ browser }) => {
  const db: Db = new Map();
  const start = Date.parse("2026-12-11T20:00:00-05:00");
  const director = await device(browser, db, { time: start });
  const id = await runningTournament(director);
  await expect(syncStatus(director)).toHaveText("Live");
  await expect(leftRunning(director)).toHaveCount(0);

  // A spectator a few minutes later sees it live.
  const fan = await device(browser, db, { time: start + 5 * 60_000 });
  await fan.goto(`/live/${id}`);
  await expect(fan.locator("header .live-dot")).toHaveText("Live");
  await fan.context().close();

  // 12 and a half hours on, with nothing changed.
  await director.clock.fastForward("12:30:00");
  await expect(leftRunning(director)).toBeVisible();
  await expect(leftRunning(director)).toContainText("Nothing has changed for 12 hours.");

  // "Finish it" goes straight to the finish card, "End early" to the split card.
  await leftRunning(director).getByRole("button", { name: "Finish it" }).click();
  await expect(card(director)).toBeVisible();
  await card(director).getByRole("button", { name: "Keep playing" }).click();
  await leftRunning(director).getByRole("button", { name: "End early" }).click();
  await expect(director.getByRole("region", { name: "End the tournament early" })).toBeVisible();
  await director.getByRole("button", { name: "Keep playing" }).click();

  // "Still playing" hides it, also after a reload, until the next 12 quiet hours.
  await leftRunning(director).getByRole("button", { name: "Still playing" }).click();
  await expect(leftRunning(director)).toHaveCount(0);
  await director.reload();
  await expect(director.getByRole("heading", { name: "Round 1" })).toBeVisible();
  await expect(leftRunning(director)).toHaveCount(0);
  await director.clock.fastForward("12:30:00");
  await expect(leftRunning(director)).toBeVisible();

  // A stale running event says when it last changed instead of Live.
  const late = await device(browser, db, { time: start + 13 * HOUR });
  await late.goto(`/live/${id}`);
  await expect(late.locator("header .live-dot")).toHaveText(/^Last updated Dec\.? 11/);
  await late.goto(`/live/${id}/board`);
  await expect(late.locator(".board-status .live-dot")).toHaveText(/^Last updated Dec\.? 11/);

  await director.context().close();
  await late.context().close();
});
