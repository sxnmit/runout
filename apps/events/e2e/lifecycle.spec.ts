import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { connect, deletedIds, type Db } from "./fake-db";

// The life of an event as a whole (#82): calling it off and opening it again,
// stopping a lives tournament early, taking it off one phone, and deleting it
// for everyone. The database is the in-memory stand-in in fake-db.ts;
// packages/db/tests/lifecycle.test.ts checks the real script.

const NAME = "9-Ball Lives";
const tabs = (page: Page) => page.getByRole("navigation", { name: "Sections" });
const syncStatus = (page: Page) => page.locator("header .live-dot");
const tables = (page: Page) => page.locator("section.card[aria-label^='Table']");
const drawOnScreen = (page: Page) => page.locator("section.card[aria-label$=' draw']");
const heading = (page: Page) => page.locator('h1[data-focus="event-heading"]');

/** Whether `button` is on screen and clear of the fixed tab bar (UI QA on #131). */
async function clearOfTabBar(page: Page, button: Locator) {
  const box = await button.boundingBox();
  const bar = await tabs(page).boundingBox();
  const height = page.viewportSize()?.height ?? 0;
  return box != null && bar != null && box.y >= 0 && box.y + box.height <= bar.y && box.y + box.height <= height;
}

async function device(browser: Browser, db: Db | null, opts: { down?: () => boolean } = {}) {
  const context = await browser.newContext();
  if (db) await connect(context, db, opts);
  return context.newPage();
}

async function newLivesEvent(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Create and add players" }).click();
  await page.waitForURL(/\/t\/[a-z0-9]+$/);
  return page.url().split("/t/")[1];
}

async function addPlayer(page: Page, name: string) {
  await page.getByLabel("Name").fill(name);
  const noRating = page.getByRole("button", { name: "Don't have a Fargo rating?" });
  if (await noRating.isVisible()) await noRating.click();
  await page.getByRole("button", { name: "Add player" }).click();
  await expect(page.locator(".person", { hasText: name })).toBeVisible();
}

async function directorLink(page: Page, id: string) {
  const key = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)!).key as string, `runout:t:${id}`);
  return `/t/${id}#k=${key}`;
}

async function signUp(page: Page, id: string, name: string, phone: string) {
  await page.goto(`/join/${id}`);
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Phone", { exact: true }).fill(phone);
  await page.getByRole("button", { name: /^(Sign up|Join the waiting list)$/ }).click();
  await expect(page.getByRole("status")).toContainText("You're in");
}

async function skipDraw(page: Page) {
  await expect(tables(page).or(drawOnScreen(page)).first()).toBeVisible();
  if (await drawOnScreen(page).isVisible()) await page.getByRole("button", { name: "Skip" }).click();
}

test("a cancelled event says so on every public page, closes sign-ups, and reopens as it was", async ({ browser }) => {
  const db: Db = new Map();
  const director = await device(browser, db);
  const id = await newLivesEvent(director);
  await addPlayer(director, "Marcus T.");
  await tabs(director).getByRole("button", { name: "Sign-ups" }).click();
  await director.getByRole("button", { name: "Sign-ups are closed. Tap to open" }).click();
  await expect(syncStatus(director)).toHaveText("Live");

  const player = await device(browser, db);
  await signUp(player, id, "Ann Lee", "416-555-0101");

  // Cancel, with a reason the players will read.
  await tabs(director).getByRole("button", { name: "Payouts" }).click();
  const section = director.getByRole("region", { name: "This event" });
  await expect(section.getByRole("button", { name: "End early" })).toHaveCount(0);
  await section.getByRole("button", { name: "Cancel the event" }).click();
  const confirm = director.getByRole("region", { name: "Cancel the event" });
  await expect(confirm).toContainText("Nothing is deleted, and you can reopen it.");
  await confirm.getByLabel("Reason, shown to players (optional)").fill("Venue lost power");
  await expect.poll(() => clearOfTabBar(director, confirm.getByRole("button", { name: "Yes, cancel it" }))).toBe(true);
  await confirm.getByRole("button", { name: "Yes, cancel it" }).click();

  // The button is gone: focus moves to the banner that says what happened.
  const banner = director.locator(".banner.called-off");
  await expect(banner).toContainText("Venue lost power");
  await expect(banner).toBeFocused();
  await expect(director.getByRole("heading", { name: "Cancelled" })).toBeVisible();
  await expect(syncStatus(director)).toHaveText("Live");
  await expect.poll(() => db.get(id)!.state.cancelled).toBeTruthy();

  // Nothing in play can change while it's called off.
  await tabs(director).getByRole("button", { name: /^Players/ }).click();
  await expect(director.getByRole("button", { name: "Add player" })).toHaveCount(0);
  await expect(director.getByRole("button", { name: /^Start with/ })).toHaveCount(0);
  await tabs(director).getByRole("button", { name: "Sign-ups" }).click();
  await expect(director.getByRole("button", { name: "Closed: the event is cancelled" })).toBeDisabled();

  // Everyone with a link is told.
  await player.goto(`/live/${id}`);
  await expect(player.getByText("This event was cancelled")).toBeVisible();
  await expect(player.getByText("Venue lost power")).toBeVisible();
  await expect(player.locator("header .live-dot")).toHaveText("Cancelled");
  await player.goto(`/join/${id}`);
  await expect(player.getByText("This event was cancelled")).toBeVisible();
  await expect(player.getByText("Sign-ups are closed. If you paid an entry fee, check with the host.")).toBeVisible();
  await expect(player.getByLabel("Name", { exact: true })).toHaveCount(0);
  // Ann's phone hides the form anyway (it holds her sign-up), so a fresh phone
  // is what shows the form is gone while the event is called off.
  const ben = await device(browser, db);
  await ben.goto(`/join/${id}`);
  await expect(ben.getByText("This event was cancelled")).toBeVisible();
  await expect(ben.getByLabel("Name", { exact: true })).toHaveCount(0);
  await player.goto(`/live/${id}/board`);
  await expect(player.getByText("This event was cancelled")).toBeVisible();

  // Reopen: everything is as it was, and sign-up works again.
  await banner.getByRole("button", { name: "Reopen the event" }).click();
  await expect(banner).toHaveCount(0);
  await expect(heading(director)).toBeFocused();
  await expect(director.getByRole("button", { name: "Sign-ups are open" })).toBeEnabled();
  await expect.poll(() => db.get(id)!.state.cancelled ?? null).toBeNull();
  // Ann's phone keeps her sign-up, so it shows her spot again, as it was.
  await player.goto(`/join/${id}`);
  await expect(player.getByRole("status")).toContainText("You're in");
  await expect(player.getByRole("status")).toContainText("Signed up as Ann Lee.");
  // Someone new signs up on their own phone, which now shows the form again.
  await signUp(ben, id, "Ben Ortiz", "416-555-0102");
  await tabs(director).getByRole("button", { name: /^Players/ }).click();
  await expect(director.locator(".person", { hasText: "Marcus T." })).toBeVisible();
  await expect(director.getByRole("button", { name: "Add player" })).toBeVisible();

  await director.context().close();
  await player.context().close();
  await ben.context().close();
});

test("a director stops a lives tournament early, the players still in split the prize, and undo takes it back", async ({ browser }) => {
  const db: Db = new Map();
  const director = await device(browser, db);
  const id = await newLivesEvent(director);
  for (const name of ["Marcus T.", "Priya S.", "Dev K.", "Jo L."]) await addPlayer(director, name);
  await director.getByRole("button", { name: "Start with 4 players" }).click();
  await skipDraw(director);

  // 4 × $30, less a $5 cut each, is a $100 prize: $25 each.
  await tabs(director).getByRole("button", { name: "Payouts" }).click();
  await director.getByRole("region", { name: "This event" }).getByRole("button", { name: "End early" }).click();
  const confirm = director.getByRole("region", { name: "End the tournament early" });
  await expect(confirm.getByText(`End ${NAME} now?`)).toBeFocused();
  // "Keep playing" changes nothing and hands the keyboard back to the button that asked.
  await confirm.getByRole("button", { name: "Keep playing" }).click();
  const endEarly = director.getByRole("region", { name: "This event" }).getByRole("button", { name: "End early" });
  await expect(endEarly).toBeFocused();
  await endEarly.click();
  await expect(confirm.getByText(`End ${NAME} now?`)).toBeFocused();
  await expect(confirm).toContainText("The 4 players still in share first place: Marcus T., Priya S., Dev K. and Jo L.");
  await expect(confirm.locator(".money", { hasText: "Each gets" })).toContainText("$25");
  await confirm.getByLabel("Reason, shown to players (optional)").fill("Bar is closing");
  await expect.poll(() => clearOfTabBar(director, confirm.getByRole("button", { name: "End it now" }))).toBe(true);
  await confirm.getByRole("button", { name: "End it now" }).click();

  await expect(director.getByRole("heading", { name: "Ended early" })).toBeVisible();
  await expect(director.locator(".banner", { hasText: "Play stopped with 4 players still in" })).toBeFocused();
  await expect(director.locator(".money", { hasText: "Each of 4 gets" })).toContainText("$25");
  await expect(director.locator(".money", { hasText: "1st place" })).toHaveCount(0);
  await expect(director.getByRole("region", { name: "This event" }).getByRole("button", { name: "End early" })).toHaveCount(0);
  await expect(director.getByRole("region", { name: "This event" }).getByRole("button", { name: "Cancel the event" })).toHaveCount(0);
  await tabs(director).getByRole("button", { name: "Round" }).click();
  await expect(tables(director)).toHaveCount(0);
  await expect(syncStatus(director)).toHaveText("Live");

  const fan = await device(browser, db);
  await fan.goto(`/live/${id}`);
  await expect(fan.locator(".banner", { hasText: "Ended early" })).toContainText("Bar is closing");
  await expect(fan.locator(".tag", { hasText: "Split" })).toHaveCount(4);
  await expect(fan.locator("header .live-dot")).toHaveText("Finished");
  await fan.goto(`/live/${id}/board`);
  await expect(fan.getByText("Ended early · Prize split")).toBeVisible();

  // A mistaken tap is taken back, and play carries on.
  await director.getByRole("button", { name: "Undo" }).click();
  await expect(director.getByRole("heading", { name: "Round 1" })).toBeVisible();
  await expect(tables(director).first()).toBeVisible();

  await director.context().close();
  await fan.context().close();
});

test("deleting asks for the name, takes every page down, and a device that missed it can't bring it back", async ({ browser }) => {
  const db: Db = new Map();
  let laptopDown = false;
  const phone = await device(browser, db);
  const id = await newLivesEvent(phone);
  await addPlayer(phone, "Marcus T.");
  await tabs(phone).getByRole("button", { name: "Sign-ups" }).click();
  await phone.getByRole("button", { name: "Sign-ups are closed. Tap to open" }).click();
  await expect(syncStatus(phone)).toHaveText("Live");
  const link = await directorLink(phone, id);

  const player = await device(browser, db);
  await signUp(player, id, "Ann Lee", "416-555-0101");

  // A second director device has the event open, then loses its connection and keeps working.
  const laptop = await device(browser, db, { down: () => laptopDown });
  await laptop.goto(link);
  await expect(laptop.locator(".person", { hasText: "Marcus T." })).toBeVisible();
  laptopDown = true;
  await addPlayer(laptop, "Late Larry");

  await tabs(phone).getByRole("button", { name: "Payouts" }).click();
  await phone.getByRole("region", { name: "This event" }).getByRole("button", { name: "Delete the event" }).click();
  const confirm = phone.getByRole("region", { name: "Delete the event" });
  // The button that opened it is gone, so the keyboard lands on the question.
  await expect(confirm.getByText(`Delete ${NAME} for everyone?`)).toBeFocused();
  await expect(confirm).toContainText("It can't be undone.");
  await expect(confirm).toContainText("If you might run it later, cancel it instead.");
  const forever = confirm.getByRole("button", { name: "Delete forever" });
  await expect(forever).toBeDisabled();
  const typed = confirm.getByLabel(/^Type the event name to confirm/);
  await typed.fill("9-Ball");
  await expect(forever).toBeDisabled();
  // Case and spaces at the ends don't matter.
  await typed.fill(` ${NAME.toLowerCase()} `);
  await forever.click();

  await phone.waitForURL(/\/$/);
  await expect(phone.getByRole("status")).toHaveText(`${NAME} was deleted.`);
  await expect(phone.getByRole("link", { name: NAME })).toHaveCount(0);
  expect(db.has(id)).toBe(false);
  expect(deletedIds(db).has(id)).toBe(true);

  // Every public page says it's gone.
  await player.goto(`/live/${id}`);
  await expect(player.getByRole("heading", { name: "This event no longer exists" })).toBeVisible();
  await player.goto(`/join/${id}`);
  await expect(player.getByRole("heading", { name: "This event no longer exists" })).toBeVisible();
  await expect(player.getByLabel("Name", { exact: true })).toHaveCount(0);
  await player.goto(`/live/${id}/board`);
  await expect(player.getByRole("heading", { name: "No longer exists" })).toBeVisible();

  // The director link, opened again, says what happened.
  await phone.goto(link);
  await expect(phone.getByRole("heading", { name: "This event was deleted" })).toBeVisible();

  // The laptop comes back with a change the database never saw. It doesn't bring the event back.
  laptopDown = false;
  await expect(laptop.getByRole("heading", { name: "This event was deleted" })).toBeVisible({ timeout: 15_000 });
  expect(db.has(id)).toBe(false);
  expect(await laptop.evaluate((k) => localStorage.getItem(k), `runout:t:${id}`)).toBeNull();

  await phone.context().close();
  await player.context().close();
  await laptop.context().close();
});

test("removing an event from this phone keeps it online, and the director link brings it back", async ({ browser }) => {
  const db: Db = new Map();
  const phone = await device(browser, db);
  const id = await newLivesEvent(phone);
  await addPlayer(phone, "Marcus T.");
  await expect(syncStatus(phone)).toHaveText("Live");
  const link = await directorLink(phone, id);

  await tabs(phone).getByRole("button", { name: "Payouts" }).click();
  await phone.getByRole("region", { name: "This event" }).getByRole("button", { name: "Remove from this phone" }).click();
  const confirm = phone.getByRole("region", { name: "Remove from this phone" });
  await expect(confirm.getByText(`Remove ${NAME} from this phone?`)).toBeFocused();
  await expect(confirm).toContainText("It stays online");
  await confirm.getByRole("button", { name: "Remove from this phone" }).click();

  await phone.waitForURL(/\/$/);
  await expect(phone.getByRole("status")).toHaveText(`${NAME} was removed from this phone.`);
  await expect(phone.getByRole("status")).toBeFocused();
  await expect(phone.getByRole("link", { name: NAME })).toHaveCount(0);
  expect(db.has(id)).toBe(true);
  expect(await phone.evaluate((k) => localStorage.getItem(k), `runout:t:${id}`)).toBeNull();

  // Players' links keep working.
  await phone.goto(`/live/${id}`);
  await expect(phone.getByText("Marcus T.")).toBeVisible();

  // The director link puts it back on this phone, and it shows on the start page again.
  await phone.goto(link);
  await expect(phone.locator(".person", { hasText: "Marcus T." })).toBeVisible();
  await phone.goto("/");
  await expect(phone.getByRole("link", { name: NAME })).toBeVisible();

  // The start page can remove it too, after a confirm.
  await phone.getByRole("button", { name: `Remove ${NAME} from this phone` }).click();
  const row = phone.getByRole("group", { name: `Remove ${NAME}` });
  await expect(row.getByText(`Remove ${NAME} from this phone?`)).toBeFocused();
  await expect(row).toContainText("It stays online");
  await row.getByRole("button", { name: "Keep it" }).click();
  await expect(phone.getByRole("link", { name: NAME })).toBeVisible();
  await expect(phone.getByRole("button", { name: `Remove ${NAME} from this phone` })).toBeFocused();
  await phone.getByRole("button", { name: `Remove ${NAME} from this phone` }).click();
  await row.getByRole("button", { name: "Remove from this phone" }).click();
  await expect(phone.getByRole("link", { name: NAME })).toHaveCount(0);
  // It was the only event here, so the page's heading takes the focus.
  await expect(phone.getByRole("heading", { name: "New event" })).toBeFocused();
  expect(db.has(id)).toBe(true);

  await phone.context().close();
});

test("an event only on this phone warns before it goes, and deleting needs a connection", async ({ page }) => {
  // No database answers here, so the event never left the phone.
  await newLivesEvent(page);
  await tabs(page).getByRole("button", { name: "Payouts" }).click();
  const section = page.getByRole("region", { name: "This event" });

  await section.getByRole("button", { name: "Remove from this phone" }).click();
  await expect(page.getByRole("region", { name: "Remove from this phone" })).toContainText(
    "This event is only on this phone. Removing it here loses it for good.",
  );
  await page.getByRole("button", { name: "Keep it" }).click();
  // Back to the menu with the keyboard on the button that asked.
  await expect(section.getByRole("button", { name: "Remove from this phone" })).toBeFocused();

  await section.getByRole("button", { name: "Delete the event" }).click();
  await page.getByRole("region", { name: "Delete the event" }).getByRole("button", { name: "Keep it" }).click();
  await expect(section.getByRole("button", { name: "Delete the event" })).toBeFocused();
  await section.getByRole("button", { name: "Delete the event" }).click();
  const confirm = page.getByRole("region", { name: "Delete the event" });
  await confirm.getByLabel(/^Type the event name to confirm/).fill(NAME);
  await confirm.getByRole("button", { name: "Delete forever" }).click();
  await expect(page.locator(".toast")).toHaveText("Couldn't reach the server, so nothing was deleted. Check the connection and try again.");
  // Nothing was lost: the event is still here.
  await expect(confirm.getByRole("button", { name: "Delete forever" })).toBeEnabled();
  await page.goto("/");
  await expect(page.getByRole("link", { name: NAME })).toBeVisible();
});

/** Answers the next POSTs to one database function with `replies`, in turn, then lets the stand-in answer. */
async function answerNext(page: Page, rpc: string, replies: { status: number; body: unknown }[]) {
  await page.context().route(`**/rest/v1/rpc/${rpc}`, async (route) => {
    const reply = route.request().method() === "POST" ? replies.shift() : undefined;
    if (!reply) return route.fallback();
    await route.fulfill({
      status: reply.status,
      headers: { "access-control-allow-origin": "*", "content-type": "application/json" },
      body: JSON.stringify(reply.body),
    });
  });
}

test("a delete the server turns down says what happened, and a busy server is tried once more", async ({ browser }) => {
  const db: Db = new Map();
  const phone = await device(browser, db);
  const id = await newLivesEvent(phone);
  await addPlayer(phone, "Marcus T.");
  await expect(syncStatus(phone)).toHaveText("Live");

  await tabs(phone).getByRole("button", { name: "Payouts" }).click();
  await phone.getByRole("region", { name: "This event" }).getByRole("button", { name: "Delete the event" }).click();
  const confirm = phone.getByRole("region", { name: "Delete the event" });
  await confirm.getByLabel(/^Type the event name to confirm/).fill(NAME);
  const forever = confirm.getByRole("button", { name: "Delete forever" });
  const deadlock = { status: 400, body: { code: "40P01", message: "deadlock detected" } };

  // Busy on the first try and on the automatic second one.
  const replies = [deadlock, deadlock];
  await answerNext(phone, "delete_event", replies);
  await forever.click();
  await expect(phone.locator(".toast")).toHaveText("The server was busy with another change to this event, so nothing was deleted. Try again in a minute.");
  expect(replies).toHaveLength(0);
  expect(db.has(id)).toBe(true);

  // Refused for a reason a retry won't fix.
  replies.push({ status: 409, body: { code: "23503", message: "update or delete on table \"players\" violates foreign key constraint" } });
  await forever.click();
  await expect(phone.locator(".toast")).toHaveText(
    "The server couldn't delete the event, so nothing was deleted. Try again, and if it keeps failing, cancel the event instead.",
  );
  expect(db.has(id)).toBe(true);

  // Busy once: the second try goes through and the director never sees the first.
  replies.push(deadlock);
  await forever.click();
  await phone.waitForURL(/\/$/);
  await expect(phone.getByRole("status")).toHaveText(`${NAME} was deleted.`);
  expect(db.has(id)).toBe(false);

  await phone.context().close();
});

test("a device whose save was answered as saved just as the event was deleted still finds out it was deleted", async ({ browser }) => {
  const db: Db = new Map();
  const phone = await device(browser, db);
  const id = await newLivesEvent(phone);
  await addPlayer(phone, "Marcus T.");
  await expect(syncStatus(phone)).toHaveText("Live");

  // The next save waits on a delete from another device and comes back "saved" with no revision,
  // as a database without 0001's check answers.
  await phone.context().route("**/rest/v1/rpc/save_tournament", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    db.delete(id);
    deletedIds(db).add(id);
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*", "content-type": "application/json" },
      body: JSON.stringify({ status: "saved", rev: null }),
    });
  });
  await addPlayer(phone, "Late Larry");
  await expect(phone.getByRole("heading", { name: "This event was deleted" })).toBeVisible({ timeout: 15_000 });
  expect(await phone.evaluate((k) => localStorage.getItem(k), `runout:t:${id}`)).toBeNull();

  await phone.context().close();
});

test("a team event can be cancelled and reopened, and its sign-up page says so", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Team event" }).click();
  await page.getByLabel("Name").fill("Christmas Cup");
  await page.getByRole("button", { name: "Create and open registration" }).click();
  await page.waitForURL(/\/team\/[a-z0-9]+$/);
  const id = page.url().split("/team/")[1];

  await tabs(page).getByRole("button", { name: "Settings" }).click();
  const section = page.getByRole("region", { name: "This event" });
  await expect(section.getByRole("button", { name: "End early" })).toHaveCount(0);
  await section.getByRole("button", { name: "Cancel the event" }).click();
  await expect(page.getByRole("region", { name: "Cancel the event" }).getByText("Cancel Christmas Cup?")).toBeFocused();
  await page.getByRole("region", { name: "Cancel the event" }).getByRole("button", { name: "Keep it" }).click();
  await expect(section.getByRole("button", { name: "Cancel the event" })).toBeFocused();
  await section.getByRole("button", { name: "Cancel the event" }).click();
  await page.getByRole("region", { name: "Cancel the event" }).getByRole("button", { name: "Yes, cancel it" }).click();
  await expect(page.getByRole("heading", { name: "Cancelled" })).toBeVisible();
  await expect(page.locator(".banner.called-off")).toBeFocused();
  await tabs(page).getByRole("button", { name: /^Teams/ }).click();
  await expect(page.getByRole("button", { name: "Add a team" })).toHaveCount(0);

  // The public page on this device reads the same copy.
  const pub = await page.context().newPage();
  await pub.goto(`/live/${id}`);
  await expect(pub.getByText("This event was cancelled")).toBeVisible();
  await expect(pub.getByText("To register")).toHaveCount(0);
  await expect(pub.locator("header .live-dot")).toHaveText("Cancelled");

  await page.locator(".banner.called-off").getByRole("button", { name: "Reopen the event" }).click();
  await expect(page.getByRole("heading", { name: "Registration" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Registration" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Add a team" })).toBeVisible();
  await pub.reload();
  await expect(pub.getByText("To register")).toBeVisible();
});
