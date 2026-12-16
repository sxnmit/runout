import { expect, test, type Page } from "@playwright/test";
import { connect, type Db } from "./fake-db";
import { directorWithEvent, openSignups, playerDevice, signUp } from "./flows";

// A player's "My sign-ups" page (/me): every event this device signed up for,
// with the player's state in each, kept only on the device. The database is the
// in-memory stand-in in fake-db.ts.

const row = (page: Page, name: string) => page.locator(".my-row", { hasText: name });
const KEY = "runout:me:signups";

test("a player finds every event they signed up for on this device, with their state, and opens the live view and sign-up page", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director, 1);

  const ann = await playerDevice(browser, db);
  await signUp(ann, id, "Ann Lee", "416-555-0101");
  await expect(ann.getByRole("status")).toContainText("You're in");
  await ann.getByRole("link", { name: "See all my sign-ups" }).click();
  await expect(ann).toHaveURL(/\/me$/);
  await expect(ann.getByRole("heading", { name: "My sign-ups" })).toBeVisible();
  await expect(row(ann, "9-Ball Lives")).toContainText("Signed up as Ann Lee");
  await expect(row(ann, "9-Ball Lives").locator(".pill")).toHaveText("You're in");
  await expect(ann.getByText("This list lives only on this device.")).toBeVisible();

  // Only what the player already had is stored: no phone, no other player.
  const stored = await ann.evaluate((k) => localStorage.getItem(k) ?? "", KEY);
  expect(stored).toContain(id);
  expect(stored).not.toContain("555");

  const ben = await playerDevice(browser, db);
  await signUp(ben, id, "Ben Ortiz", "416-555-0102");
  await expect(ben.getByRole("status")).toContainText("You're on the waiting list");
  await ben.goto("/me");
  await expect(row(ben, "9-Ball Lives").locator(".pill")).toHaveText("Waiting list");
  await expect(row(ben, "9-Ball Lives")).toContainText("1 waiting");
  // Ben's device knows nothing of Ann's sign-up.
  await expect(ben.locator(".my-row")).toHaveCount(1);
  expect(await ben.evaluate((k) => localStorage.getItem(k) ?? "", KEY)).not.toContain("Ann");

  // The host takes Ann off: Ben moves up, and Ann's list says the spot isn't confirmed.
  // Ben was told "waiting list", so his name on the confirmed list is shown as a name match, not a certainty.
  await expect(director.getByText("Waiting list (1)")).toBeVisible({ timeout: 12_000 });
  await director.locator(".person", { hasText: "Ann Lee" }).getByRole("button", { name: "Remove" }).click();
  await expect(director.getByText("Confirmed (1)")).toBeVisible();
  await ben.reload();
  await expect(row(ben, "9-Ball Lives").locator(".pill")).toHaveText("Name confirmed");
  await expect(row(ben, "9-Ball Lives")).toContainText("A player named Ben Ortiz is on the confirmed list. If that's you, your spot is held.");
  await ann.reload();
  await expect(row(ann, "9-Ball Lives").locator(".pill")).toHaveText("Not confirmed");

  // From the list, the live view and the player's own sign-up page.
  await row(ben, "9-Ball Lives").getByRole("link", { name: "Live view" }).click();
  await expect(ben).toHaveURL(new RegExp(`/live/${id}$`));
  await ben.goBack();
  await row(ben, "9-Ball Lives").getByRole("link", { name: "Sign-up page" }).click();
  await expect(ben).toHaveURL(new RegExp(`/join/${id}$`));
  await expect(ben.getByRole("heading", { name: "9-Ball Lives" })).toBeVisible();
});

test("two players with the same name don't see each other's 'You're in'", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director, 1);

  const first = await playerDevice(browser, db);
  await signUp(first, id, "Ann Lee", "416-555-0101");
  await expect(first.getByRole("status")).toContainText("You're in");
  const second = await playerDevice(browser, db);
  await signUp(second, id, "Ann Lee", "416-555-0102");
  await expect(second.getByRole("status")).toContainText("You're on the waiting list");

  // The confirmed list says "Ann Lee" once. Only the device that was told "confirmed" says "You're in".
  await first.goto("/me");
  await expect(row(first, "9-Ball Lives").locator(".pill")).toHaveText("You're in");
  await second.goto("/me");
  await expect(row(second, "9-Ball Lives").locator(".pill")).toHaveText("Name confirmed");
  await expect(row(second, "9-Ball Lives")).toContainText("A player named Ann Lee is on the confirmed list. If that's you, your spot is held. Ask the host if you're not sure.");
  await expect(second.getByText("Spots are matched by the name you signed up with")).toBeVisible();
});

test("with nothing signed up, the page says how to sign up, and the header links to it", async ({ browser }) => {
  const page = await playerDevice(browser, new Map());
  await page.goto("/");
  await page.getByRole("link", { name: "My sign-ups" }).click();
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.getByRole("heading", { name: "No sign-ups on this device yet" })).toBeVisible();
  await expect(page.getByText("Open the sign-up link your host shared and sign up.")).toBeVisible();
  await expect(page.getByText("This list lives only on this device.")).toBeVisible();
});

test("removing an event from this device asks first and doesn't cancel the sign-up", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director);
  const ann = await playerDevice(browser, db);
  await signUp(ann, id, "Ann Lee", "416-555-0101");
  await expect(ann.getByRole("status")).toContainText("You're in");
  await ann.goto("/me");

  await row(ann, "9-Ball Lives").getByRole("button", { name: "Remove 9-Ball Lives from this device" }).click();
  await expect(ann.getByText("Remove 9-Ball Lives from this device? You stay signed up.")).toBeFocused();
  await ann.getByRole("button", { name: "Keep" }).click();
  await expect(row(ann, "9-Ball Lives")).toBeVisible();
  // Focus goes back to the button that asked.
  await expect(row(ann, "9-Ball Lives").getByRole("button", { name: "Remove 9-Ball Lives from this device" })).toBeFocused();

  await row(ann, "9-Ball Lives").getByRole("button", { name: "Remove 9-Ball Lives from this device" }).click();
  await ann.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(ann.getByRole("heading", { name: "No sign-ups on this device yet" })).toBeVisible();
  // The row is gone, so focus moves to the page heading.
  await expect(ann.getByRole("heading", { name: "My sign-ups" })).toBeFocused();
  expect(await ann.evaluate((k) => localStorage.getItem(k), KEY)).toBeNull();
  // Still signed up with the host.
  expect(db.get(id)?.signup?.registrations.map((r) => [r.name, r.status])).toEqual([["Ann Lee", "confirmed"]]);
});

test("a finished event and a deleted event say so plainly, and a deleted one offers removal", async ({ browser }) => {
  const db: Db = new Map();
  const first = await directorWithEvent(browser, db);
  await openSignups(first.page);
  const second = await directorWithEvent(browser, db);
  await openSignups(second.page);

  const ann = await playerDevice(browser, db);
  await signUp(ann, first.id, "Ann Lee", "416-555-0101");
  await expect(ann.getByRole("status")).toContainText("You're in");
  await signUp(ann, second.id, "Ann Lee", "416-555-0101");
  await expect(ann.getByRole("status")).toContainText("You're in");
  await ann.goto("/me");
  await expect(ann.locator(".my-row .pill")).toHaveText(["You're in", "You're in"]);

  // The directors' phones are closed, so neither puts its event back while the test changes the database.
  await Promise.all([first.page.context().close(), second.page.context().close()]);
  const finished = db.get(first.id);
  if (!finished) throw new Error("the first event never reached the database");
  finished.state = { ...finished.state, status: "done" };
  db.delete(second.id);
  await ann.reload();

  // Newest sign-up first: the deleted event, then the finished one.
  const [deleted, done] = [ann.locator(".my-row").nth(0), ann.locator(".my-row").nth(1)];
  await expect(deleted.locator(".pill")).toHaveText("Event deleted");
  await expect(deleted).toContainText("isn't on Runout any more");
  await expect(deleted.getByRole("link")).toHaveCount(0);
  await expect(done.locator(".pill")).toHaveText("Finished");
  await expect(done.getByRole("link", { name: "Live view" })).toBeVisible();

  await deleted.getByRole("button", { name: "Remove from this device" }).click();
  await ann.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(ann.locator(".my-row")).toHaveCount(1);
  await expect(ann.locator(".my-row .pill")).toHaveText("Finished");
});

test("an entry for an event the database has never heard of is shown as deleted, with removal", async ({ browser }) => {
  const page = await playerDevice(browser, new Map());
  await page.goto("/");
  await page.evaluate(
    ([k, v]) => localStorage.setItem(k, v),
    [KEY, JSON.stringify({ v: 1, entries: [{ eventId: "zzzz9999", eventName: "Old Friday 8-Ball", eventDate: "2026-11-06", name: "Ann Lee", signedUpAt: 1, reply: "confirmed" }] })],
  );
  await page.goto("/me");
  await expect(row(page, "Old Friday 8-Ball").locator(".pill")).toHaveText("Event deleted");
  await expect(row(page, "Old Friday 8-Ball").getByRole("button", { name: "Remove from this device" })).toBeVisible();
});

test("offline, the page shows the last state it saw and when it last checked", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director);

  let down = false;
  const context = await browser.newContext();
  await connect(context, db, { down: () => down });
  const ann = await context.newPage();
  await signUp(ann, id, "Ann Lee", "416-555-0101");
  await expect(ann.getByRole("status")).toContainText("You're in");
  await ann.goto("/me");
  await expect(row(ann, "9-Ball Lives").locator(".pill")).toHaveText("You're in");
  await expect(row(ann, "9-Ball Lives")).not.toContainText("Last checked");

  down = true;
  await ann.reload();
  await expect(ann.getByRole("status")).toContainText("This shows what this device saw last.");
  await expect(row(ann, "9-Ball Lives").locator(".pill")).toHaveText("You're in");
  await expect(row(ann, "9-Ball Lives")).toContainText(/Last checked \d{1,2}:\d{2}/);

  down = false;
  await ann.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(ann.getByRole("status")).toHaveCount(0);
  await expect(row(ann, "9-Ball Lives")).not.toContainText("Last checked");
});
