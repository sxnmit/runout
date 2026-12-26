import { expect, test, type Browser, type Page } from "@playwright/test";
import { connect, type Db, type Options } from "./fake-db";

// A player cancels their own sign-up (#81): on the phone they signed up with,
// on another phone with their private link, and what the director sees.
// The database is the stand-in in fake-db.ts; packages/db/tests/signup-codes.test.ts
// checks the real script.

async function directorWithEvent(browser: Browser, db: Db, options: Options = {}) {
  const context = await browser.newContext();
  await connect(context, db, options);
  const page = await context.newPage();
  await page.goto("/");
  await page.getByRole("button", { name: "Create and add players" }).click();
  await page.waitForURL(/\/t\/[a-z0-9]+$/);
  const id = page.url().split("/t/")[1];
  await expect(page.locator("header .live-dot")).toHaveText("Live");
  return { page, id };
}

async function phone(browser: Browser, db: Db) {
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  await connect(context, db);
  return context.newPage();
}

const sections = (page: Page) => page.getByRole("navigation", { name: "Sections" });

async function openSignups(page: Page, spots: number) {
  await sections(page).getByRole("button", { name: "Sign-ups" }).click();
  await page.getByRole("button", { name: "Sign-ups are closed. Tap to open" }).click();
  await expect(page.getByRole("button", { name: "Sign-ups are open" })).toBeVisible();
  await page.getByLabel("Spots (0 for no limit)").fill(String(spots));
  await page.getByLabel("Spots (0 for no limit)").blur();
  await expect(page.getByLabel("Spots (0 for no limit)")).toHaveValue(String(spots));
}

async function signUp(page: Page, id: string, name: string, phoneNumber: string) {
  await page.goto(`/join/${id}`);
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Phone", { exact: true }).fill(phoneNumber);
  await page.getByRole("button", { name: /^(Sign up|Join the waiting list)$/ }).click();
}

async function cancelSpot(page: Page) {
  await page.getByRole("button", { name: "Can't make it? Cancel my spot" }).click();
  await page.getByRole("group", { name: "Cancel your spot" }).getByRole("button", { name: "Yes, cancel my spot" }).click();
}

/** The private code this phone keeps for event `id`, or null. */
const held = (page: Page, id: string) => page.evaluate((key) => localStorage.getItem(key), `runout:signup:${id}`);

/** The names on the public list of the sign-up page. */
const publicList = (page: Page) => page.locator(".list-row");

test("a player cancels from the phone they signed up with, and the next person in line gets the spot", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director, 1);

  const ann = await phone(browser, db);
  await signUp(ann, id, "Ann Lee", "416-555-0101");
  await expect(ann.getByRole("status")).toContainText("You're in");
  await expect(ann.getByRole("status")).toContainText("Signed up as Ann Lee.");

  const ben = await phone(browser, db);
  await signUp(ben, id, "Ben Ortiz", "416-555-0102");
  await expect(ben.getByRole("status")).toContainText("You're on the waiting list");

  // Ann's page reads the list every few seconds; the confirm says what happens
  // to her spot once it knows Ben is waiting.
  await expect(ann.getByText("1 on the waiting list")).toBeVisible({ timeout: 12_000 });

  // Changing her mind at the confirm keeps everything as it was. Focus follows
  // the question and comes back, so a screen reader reads what changed.
  await ann.getByRole("button", { name: "Can't make it? Cancel my spot" }).click();
  const confirm = ann.getByRole("group", { name: "Cancel your spot" });
  await expect(confirm).toContainText("Your spot goes to the next person on the waiting list.");
  // The whole question takes focus (the bold words alone are a <strong> inside it).
  await expect(confirm.getByText(/^Cancel your spot\? Your spot goes to the next person/)).toBeFocused();
  await confirm.getByRole("button", { name: "Keep my spot" }).click();
  await expect(ann.getByRole("button", { name: "Can't make it? Cancel my spot" })).toBeFocused();
  await expect(ann.getByRole("status")).toContainText("You're in");
  expect(db.get(id)?.signup?.registrations.map((r) => [r.name, r.status])).toEqual([
    ["Ann Lee", "confirmed"],
    ["Ben Ortiz", "waitlisted"],
  ]);

  // Two taps and a confirm.
  await cancelSpot(ann);
  await expect(ann.getByRole("status")).toContainText("You cancelled your spot");
  await expect(ann.getByRole("status")).toBeFocused();
  await expect(publicList(ann)).toHaveText(["1. Ben Ortiz"]);
  // Reloading shows the same: the phone remembers the sign-up, not just the moment.
  await ann.reload();
  await expect(ann.getByRole("status")).toContainText("You cancelled your spot");

  // Ben's phone shows he moved up, without him doing anything.
  await expect(ben.getByRole("status")).toContainText("You're in", { timeout: 12_000 });

  // The director sees who cancelled and when, apart from people the director removed.
  await expect(director.getByText("Cancelled by the player (1)")).toBeVisible({ timeout: 12_000 });
  const row = director.locator(".person", { hasText: "Ann Lee" });
  await expect(row).toContainText("Cancelled");
  await expect(row).toContainText("416-555-0101");
  await expect(director.getByText("Confirmed (1)")).toBeVisible();
  await expect(director.getByText(/\d+ removed/)).toHaveCount(0);
});

test("a player cancels from another phone with their private link, and the link leaves the address bar", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director, 4);

  const first = await phone(browser, db);
  await signUp(first, id, "Ann Lee", "416-555-0101");
  await expect(first.getByRole("status")).toContainText("You're in");
  await expect(first.getByText("Anyone with it can cancel your spot")).toBeVisible();
  await first.getByRole("button", { name: "Copy my private link" }).click();
  await expect(first.getByRole("button", { name: "Link copied" })).toBeVisible();
  const link = await first.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(new RegExp(`/join/${id}#c=[0-9a-f]{32}$`));
  // The page never shows the code, and the address bar of the phone that signed up has none.
  expect(await first.content()).not.toContain(link.split("#c=")[1]);

  const second = await phone(browser, db);
  await second.goto(link);
  await expect(second.getByRole("status")).toContainText("You're in");
  await expect(second.getByRole("status")).toContainText("Signed up as Ann Lee.");
  await expect.poll(() => second.url()).toBe(link.split("#")[0]);
  // Still there after a reload: this phone kept it.
  await second.reload();
  await expect(second.getByRole("status")).toContainText("Signed up as Ann Lee.");

  await cancelSpot(second);
  await expect(second.getByRole("status")).toContainText("You cancelled your spot");
  await expect(second.getByText("Nobody yet. Be the first.")).toBeVisible();

  // The first phone sees it too.
  await first.reload();
  await expect(first.getByRole("status")).toContainText("You cancelled your spot");
  // Cancelling again from the first phone is not offered.
  await expect(first.getByRole("button", { name: "Can't make it? Cancel my spot" })).toHaveCount(0);
});

test("a wrong link changes nothing and says so in plain words", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director, 4);
  const ann = await phone(browser, db);
  await signUp(ann, id, "Ann Lee", "416-555-0101");
  await expect(ann.getByRole("status")).toContainText("You're in");

  const stranger = await phone(browser, db);
  for (const fragment of [`#c=${"0".repeat(32)}`, "#c=not-a-code"]) {
    // A fresh load each time: going to the same page with another fragment would not reload it.
    await stranger.goto("about:blank");
    await stranger.goto(`/join/${id}${fragment}`);
    await expect(stranger.getByText("That sign-up link doesn't work any more.", { exact: false })).toBeVisible();
    // Nothing about anyone's sign-up, and the sign-up form as for anyone.
    await expect(stranger.getByRole("button", { name: "Can't make it? Cancel my spot" })).toHaveCount(0);
    await expect(stranger.getByLabel("Name", { exact: true })).toBeVisible();
    await expect(stranger.locator(".live-grid")).not.toContainText("416-555-0101");
  }
  expect(db.get(id)?.signup?.registrations.map((r) => r.status)).toEqual(["confirmed"]);
});

test("signing up again after cancelling works, at the back of the line, and the old link stops working", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director, 1);

  const ann = await phone(browser, db);
  await signUp(ann, id, "Ann Lee", "416-555-0101");
  await expect(ann.getByRole("status")).toContainText("You're in");
  await ann.getByRole("button", { name: "Copy my private link" }).click();
  const oldLink = await ann.evaluate(() => navigator.clipboard.readText());
  const ben = await phone(browser, db);
  await signUp(ben, id, "Ben Ortiz", "416-555-0102");
  await expect(ben.getByRole("status")).toContainText("You're on the waiting list");

  await cancelSpot(ann);
  await expect(ann.getByRole("status")).toContainText("Changed your mind? Sign up again below.");
  // The form still has her details, so coming back is one tap.
  await expect(ann.getByLabel("Name", { exact: true })).toHaveValue("Ann Lee");
  await ann.getByRole("button", { name: "Join the waiting list" }).click();
  await expect(ann.getByRole("status")).toContainText("You're on the waiting list");
  await expect(publicList(ann)).toHaveText(["1. Ben Ortiz"]);

  const other = await phone(browser, db);
  await other.goto(oldLink);
  await expect(other.getByText("That sign-up link doesn't work any more.", { exact: false })).toBeVisible();
});

test("a cancel after the director added the player is flagged, and only the director takes them off the list", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director, 4);

  const ann = await phone(browser, db);
  await signUp(ann, id, "Ann Lee", "416-555-0101");
  await expect(ann.getByRole("status")).toContainText("You're in");
  const row = director.locator(".person", { hasText: "Ann Lee" });
  await row.getByRole("button", { name: "Add to players" }).click({ timeout: 12_000 });
  await expect(row).toContainText("In the player list");

  await sections(director).getByRole("button", { name: "Players (1)" }).click();
  await cancelSpot(ann);
  await expect(ann.getByRole("status")).toContainText("You cancelled your spot");

  // Flagged on the Players tab within one poll, and still in the list until the director acts.
  const player = director.locator(".person", { hasText: "Ann Lee" });
  await expect(player).toContainText("Cancelled their sign-up", { timeout: 12_000 });
  await expect.poll(() => JSON.stringify(db.get(id)?.state ?? {})).toContain("Ann Lee");

  // The Sign-ups tab says the same, with a one-tap remove.
  await sections(director).getByRole("button", { name: "Sign-ups" }).click();
  const cancelled = director.locator(".person", { hasText: "Ann Lee" });
  await expect(cancelled).toContainText("Still in the player list", { timeout: 12_000 });
  await cancelled.getByRole("button", { name: "Remove from players" }).click();
  await expect(sections(director).getByRole("button", { name: "Players (0)" })).toBeVisible();
  await expect(cancelled).not.toContainText("Still in the player list");
  await expect.poll(() => JSON.stringify(db.get(id)?.state ?? {})).not.toContain("Ann Lee");
});

test("after the start a player can't cancel, and is told to ask the host", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director, 4);
  const ann = await phone(browser, db);
  await signUp(ann, id, "Ann Lee", "416-555-0101");
  await expect(ann.getByRole("status")).toContainText("You're in");

  // The page was open before the start: the cancel still asks the database, which refuses.
  await ann.getByRole("button", { name: "Can't make it? Cancel my spot" }).click();
  await ann.route("**/rest/v1/rpc/signup_info", (route) => route.abort("internetdisconnected"));
  const event = db.get(id);
  if (!event) throw new Error("the event never reached the database");
  event.state.status = "running";
  await ann.getByRole("button", { name: "Yes, cancel my spot" }).click();
  await expect(ann.locator("p[role=alert]")).toHaveText("The tournament has started. Ask the host.");
  expect(db.get(id)?.signup?.registrations.map((r) => r.status)).toEqual(["confirmed"]);

  // Opened after the start, the page offers no cancel at all.
  await ann.unroute("**/rest/v1/rpc/signup_info");
  await ann.reload();
  await expect(ann.getByRole("status")).toContainText("You're in");
  await expect(ann.getByText("The tournament has started. Ask the host if you can't play.")).toBeVisible();
  await expect(ann.getByRole("button", { name: "Can't make it? Cancel my spot" })).toHaveCount(0);
});

test("on a shared phone, someone else can sign up, and the first sign-up is one tap away", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director, 4);
  const shared = await phone(browser, db);
  await signUp(shared, id, "Ann Lee", "416-555-0101");
  await expect(shared.getByRole("status")).toContainText("Signed up as Ann Lee.");

  await shared.getByRole("button", { name: "Sign up someone else on this phone" }).click();
  await expect(shared.getByLabel("Name", { exact: true })).toBeVisible();
  await shared.getByRole("button", { name: "Back to Ann Lee's sign-up" }).click();
  await expect(shared.getByRole("status")).toContainText("Signed up as Ann Lee.");

  await shared.getByRole("button", { name: "Sign up someone else on this phone" }).click();
  // Signing someone up here replaces Ann's code on this phone, so the form says so.
  await expect(shared.getByText("Go back to Ann Lee's sign-up to copy its private link first: signing someone up here replaces it on this phone.")).toBeVisible();
  // Clearing the details would forget Ann's sign-up on this phone too (#146), so it asks first.
  await shared.getByRole("button", { name: "Not Ann Lee? Clear these details" }).click();
  const clear = shared.getByRole("group", { name: "Clear these details" });
  await expect(clear).toContainText("This phone also forgets Ann Lee's sign-up.");
  await expect(clear.getByText(/^Clear these details\? This phone also forgets/)).toBeFocused();
  await clear.getByRole("button", { name: "Keep it here" }).click();
  await expect(shared.getByRole("button", { name: "Not Ann Lee? Clear these details" })).toBeFocused();
  await expect(shared.getByRole("button", { name: "Back to Ann Lee's sign-up" })).toBeVisible();
  expect(await held(shared, id)).toMatch(/^[0-9a-f]{32}$/);

  await shared.getByRole("button", { name: "Not Ann Lee? Clear these details" }).click();
  await clear.getByRole("button", { name: "Clear and forget it" }).click();
  await expect(shared.getByRole("button", { name: "Back to Ann Lee's sign-up" })).toHaveCount(0);
  await expect(shared.getByText("signing someone up here replaces it", { exact: false })).toHaveCount(0);
  expect(await held(shared, id)).toBeNull();
  await expect(shared.getByLabel("Name", { exact: true })).toBeFocused();
  await shared.getByLabel("Name", { exact: true }).fill("Ben Ortiz");
  await shared.getByLabel("Phone", { exact: true }).fill("416-555-0102");
  await shared.getByRole("button", { name: "Sign up", exact: true }).click();
  await expect(shared.getByRole("status")).toContainText("Signed up as Ben Ortiz.");
  await expect(publicList(shared)).toHaveText(["1. Ann Lee", "2. Ben Ortiz"]);
});

test("the next person on a shared phone can forget the sign-up it holds", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director, 4);
  const shared = await phone(browser, db);
  await signUp(shared, id, "Ann Lee", "416-555-0101");
  await expect(shared.getByRole("status")).toContainText("Signed up as Ann Lee.");
  await expect.poll(() => held(shared, id)).toMatch(/^[0-9a-f]{32}$/);

  // Changing their mind at the confirm keeps it.
  await shared.getByRole("button", { name: "Forget this sign-up on this phone" }).click();
  const confirm = shared.getByRole("group", { name: "Forget this sign-up on this phone" });
  await expect(confirm.getByText(/^Forget this sign-up on this phone\? Your spot stays/)).toBeFocused();
  await confirm.getByRole("button", { name: "Keep it here" }).click();
  await expect(shared.getByRole("button", { name: "Forget this sign-up on this phone" })).toBeFocused();

  await shared.getByRole("button", { name: "Forget this sign-up on this phone" }).click();
  await confirm.getByRole("button", { name: "Forget it on this phone" }).click();
  await expect(shared.getByRole("status")).toHaveText("This phone has forgotten that sign-up. Its private link still opens it.");
  await expect(shared.getByRole("status")).toBeFocused();
  await expect(shared.getByRole("button", { name: "Can't make it? Cancel my spot" })).toHaveCount(0);
  expect(await held(shared, id)).toBeNull();
  // Gone after a reload too, and Ann's spot is untouched.
  await shared.reload();
  await expect(shared.getByLabel("Name", { exact: true })).toBeVisible();
  await expect(shared.getByText("Signed up as Ann Lee.")).toHaveCount(0);
  expect(db.get(id)?.signup?.registrations.map((r) => r.status)).toEqual(["confirmed"]);
});

test("a check still on its way when the sign-up is forgotten does not bring it back", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director, 4);
  const shared = await phone(browser, db);
  await signUp(shared, id, "Ann Lee", "416-555-0101");
  await expect(shared.getByRole("status")).toContainText("Signed up as Ann Lee.");

  // Hold the next status check until after the forget.
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  let asked = () => {};
  const sent = new Promise<void>((resolve) => (asked = resolve));
  await shared.route("**/rest/v1/rpc/my_signup", async (route) => {
    asked();
    await released;
    await route.fallback();
  });
  // Coming back to the tab checks straight away, as the poll does.
  await shared.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await sent;

  await shared.getByRole("button", { name: "Forget this sign-up on this phone" }).click();
  await shared.getByRole("group", { name: "Forget this sign-up on this phone" }).getByRole("button", { name: "Forget it on this phone" }).click();
  await expect(shared.getByRole("status")).toHaveText("This phone has forgotten that sign-up. Its private link still opens it.");

  // The late answer still says Ann is in, for the code this phone no longer holds.
  const answered = shared.waitForResponse("**/rest/v1/rpc/my_signup");
  release();
  expect(await (await answered).json()).toMatchObject({ name: "Ann Lee", status: "confirmed" });
  await shared.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
  await expect(shared.getByRole("status")).toHaveText("This phone has forgotten that sign-up. Its private link still opens it.");
  await expect(shared.getByRole("button", { name: "Can't make it? Cancel my spot" })).toHaveCount(0);
  expect(await held(shared, id)).toBeNull();
});

test("Clear these details forgets the held sign-up, and it stays forgotten after a reload", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director, 4);
  const shared = await phone(browser, db);
  await signUp(shared, id, "Ann Lee", "416-555-0101");
  await expect(shared.getByRole("status")).toContainText("Signed up as Ann Lee.");
  await cancelSpot(shared);
  await expect(shared.getByRole("status")).toContainText("You cancelled your spot");

  await shared.getByRole("button", { name: "Not Ann Lee? Clear these details" }).click();
  await expect(shared.getByRole("status")).toHaveText("");
  await expect(shared.getByLabel("Name", { exact: true })).toHaveValue("");
  expect(await held(shared, id)).toBeNull();
  await shared.reload();
  await expect(shared.getByLabel("Name", { exact: true })).toHaveValue("");
  await expect(shared.getByRole("status")).toHaveText("");
});

test("a private link leaves the address bar even when the page cannot load, and is kept for later", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director, 4);
  const first = await phone(browser, db);
  await signUp(first, id, "Ann Lee", "416-555-0101");
  await first.getByRole("button", { name: "Copy my private link" }).click();
  const link = await first.evaluate(() => navigator.clipboard.readText());

  const second = await phone(browser, db);
  await second.route("**/rest/v1/rpc/signup_info", (route) => route.abort("internetdisconnected"));
  await second.goto(link);
  await expect(second.getByText("Could not reach the server.", { exact: false })).toBeVisible();
  await expect.poll(() => second.evaluate(() => window.location.hash)).toBe("");
  expect(second.url()).toBe(link.split("#")[0]);

  await second.unroute("**/rest/v1/rpc/signup_info");
  await second.reload();
  await expect(second.getByRole("status")).toContainText("Signed up as Ann Lee.");
});

test("when the held sign-up can't load, the form offers its private link before signing someone else up", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director, 4);
  const shared = await phone(browser, db);
  await signUp(shared, id, "Ann Lee", "416-555-0101");
  await expect(shared.getByRole("status")).toContainText("Signed up as Ann Lee.");
  const code = await held(shared, id);

  // The check of Ann's sign-up fails, so the page can't show her card, only the form.
  await shared.route("**/rest/v1/rpc/my_signup", (route) => route.fulfill({ status: 500, body: "{}" }));
  await shared.reload();
  const note = "This phone holds a sign-up that didn't load just now. Signing someone up here replaces it on this phone, so copy its private link first.";
  await expect(shared.getByText(note)).toBeVisible();
  await shared.getByRole("button", { name: "Copy my private link" }).click();
  expect(await shared.evaluate(() => navigator.clipboard.readText())).toBe(`${new URL(shared.url()).origin}/join/${id}#c=${code}`);
  // Someone who tabs straight to the button hears the warning too.
  await expect(shared.getByRole("button", { name: "Sign up", exact: true })).toHaveAccessibleDescription(note);
});

test("with the server's routes on, a sign-up through the route gets a working private link, and the director still sees who cancelled", async ({ browser }) => {
  const db: Db = new Map();
  // The director's phone talks to the server's routes from the start (save, load, the Sign-ups tab).
  const { page: director, id } = await directorWithEvent(browser, db, { server: true });
  await openSignups(director, 1);
  // Ann signed up earlier through the old path and holds her code.
  const ann = await phone(browser, db);
  await signUp(ann, id, "Ann Lee", "416-555-0101");
  await expect(ann.getByRole("status")).toContainText("Signed up as Ann Lee.");

  // From here the server's routes answer: Ben's sign-up goes through the route, which hands back his private code too.
  const benContext = await browser.newContext();
  await connect(benContext, db, { server: true });
  const ben = await benContext.newPage();
  await signUp(ben, id, "Ben Ortiz", "416-555-0102");
  await expect(ben.getByRole("status")).toContainText("You're on the waiting list");
  await expect(ben.getByText("Your private link")).toBeVisible();
  await expect(ben.getByRole("button", { name: /Cancel my spot/ })).toBeVisible();
  expect(await held(ben, id)).toMatch(/^[0-9a-f]{32}$/);

  // Ann cancels with her code (old path: the cancel has no route until slice 8). Ben moves up.
  await cancelSpot(ann);
  await expect(ann.getByRole("status")).toContainText("You cancelled your spot");

  // The director's list comes through the route and still shows Ann as cancelled by her, with no Restore.
  const cancelled = director.locator(".person", { hasText: "Ann Lee" });
  await expect(director.getByText("Cancelled by the player (1)")).toBeVisible({ timeout: 12_000 });
  await expect(cancelled.getByRole("button", { name: "Restore" })).toHaveCount(0);
  await expect(director.locator(".person", { hasText: "Ben Ortiz" }).getByRole("button", { name: "Add to players" })).toBeVisible();

  // Ben's code from the route cancels his spot, the same as a code from the old path.
  await cancelSpot(ben);
  await expect(ben.getByRole("status")).toContainText("You cancelled your spot");
  await expect(director.getByText("Cancelled by the player (2)")).toBeVisible({ timeout: 12_000 });
});
