import { expect, test, type Browser, type Page } from "@playwright/test";
import { connect, type Db } from "./fake-db";

// Player sign-up from two devices: the director's phone and a player's phone.
// The database is the in-memory stand-in in fake-db.ts; packages/db/tests/db.test.ts checks
// the real script on a real Postgres engine.

async function directorWithEvent(browser: Browser, db: Db) {
  const context = await browser.newContext();
  await connect(context, db);
  const page = await context.newPage();
  await page.goto("/");
  await page.getByRole("button", { name: "Create and add players" }).click();
  await page.waitForURL(/\/t\/[a-z0-9]+$/);
  const id = page.url().split("/t/")[1];
  // The event has to reach the database before anyone can sign up for it.
  await expect(page.locator("header .live-dot")).toHaveText("Live");
  return { page, id };
}

async function playerDevice(browser: Browser, db: Db) {
  const context = await browser.newContext();
  await connect(context, db);
  return context.newPage();
}

const openSignupsTab = (page: Page) => page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Sign-ups" }).click();

async function openSignups(page: Page, spots?: number) {
  await openSignupsTab(page);
  await page.getByRole("button", { name: "Sign-ups are closed. Tap to open" }).click();
  await expect(page.getByRole("button", { name: "Sign-ups are open" })).toBeVisible();
  if (spots != null) {
    await page.getByLabel("Spots (0 for no limit)").fill(String(spots));
    await page.getByLabel("Spots (0 for no limit)").blur();
    await expect(page.getByLabel("Spots (0 for no limit)")).toHaveValue(String(spots));
  }
}

async function signUp(page: Page, id: string, name: string, phone: string, extra: { email?: string; rating?: string } = {}) {
  await page.goto(`/join/${id}`);
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Phone", { exact: true }).fill(phone);
  if (extra.email || extra.rating) {
    await page.getByRole("button", { name: "Add email or rating (optional)" }).click();
    if (extra.email) await page.getByLabel("Email", { exact: true }).fill(extra.email);
    if (extra.rating) await page.getByLabel("Fargo rating").fill(extra.rating);
  }
  // When the spots are full the same button says it is the waiting list.
  await page.getByRole("button", { name: /^(Sign up|Join the waiting list)$/ }).click();
}

test("a player signs up from the link and the director brings them into the game", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director);

  const player = await playerDevice(browser, db);
  await signUp(player, id, "Ann Lee", "(416) 555-0199", { email: "ann@example.com", rating: "640" });
  await expect(player.getByRole("status")).toContainText("You're in");
  await expect(player.getByRole("status")).toContainText("Entry is $30");
  // The page shows the name, never the phone or email.
  await expect(player.locator(".list-row", { hasText: "Ann Lee" })).toBeVisible();
  await expect(player.locator(".live-grid")).not.toContainText("555-0199");

  // The director sees the phone, email and rating, and can add them to the player list.
  const row = director.locator(".person", { hasText: "Ann Lee" });
  await expect(row).toBeVisible({ timeout: 12_000 });
  await expect(row).toContainText("(416) 555-0199");
  await expect(row).toContainText("ann@example.com");
  await expect(row).toContainText("Fargo 640");
  await row.getByRole("button", { name: "Add to players" }).click();
  await expect(row).toContainText("In the player list");
  await expect(row.getByRole("button", { name: "Remove" })).toHaveCount(0);

  await director.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Players (1)" }).click();
  const added = director.locator(".person", { hasText: "Ann Lee" });
  await expect(added).toContainText("640");
  await expect(added.getByRole("button", { name: "Not paid" })).toBeVisible();

  // Neither the published copy, the sign-up page nor the live view holds the phone or email.
  const published = () => JSON.stringify(db.get(id)?.state ?? {});
  await expect.poll(published).toContain("Ann Lee");
  for (const secret of ["0199", "ann@example.com"]) expect(published()).not.toContain(secret);
  const stranger = await playerDevice(browser, db);
  for (const path of [`/join/${id}`, `/live/${id}`]) {
    await stranger.goto(path);
    await expect(stranger.getByText("Ann Lee").first()).toBeVisible();
    const html = await stranger.content();
    for (const secret of ["555-0199", "5550199", "ann@example.com"]) expect(html, `${path} shows ${secret}`).not.toContain(secret);
  }
});

test("when the spots are full, the next player waits, and moves up when a spot opens", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director, 1);

  const ann = await playerDevice(browser, db);
  await signUp(ann, id, "Ann", "416-555-0101");
  await expect(ann.getByRole("status")).toContainText("You're in");

  const ben = await playerDevice(browser, db);
  await signUp(ben, id, "Ben", "416-555-0102");
  await expect(ben.getByRole("status")).toContainText("You're on the waiting list");

  await expect(director.getByText("Waiting list (1)")).toBeVisible({ timeout: 12_000 });
  await director.locator(".person", { hasText: "Ann" }).getByRole("button", { name: "Remove" }).click();
  await expect(director.getByText("Confirmed (1)")).toBeVisible();
  await expect(director.locator(".person", { hasText: "Ben" }).getByRole("button", { name: "Add to players" })).toBeVisible();
  await expect(director.getByText("Waiting list")).toHaveCount(0);
  await expect(director.getByText("1 removed")).toBeVisible();

  // Signing up again with the same number, typed another way, is recognised, not counted twice.
  await signUp(ben, id, "Ben", "+1 (416) 555 0102");
  await expect(ben.getByRole("status")).toContainText("You're already signed up");
});

test("the form says what is wrong and sends nothing until it is right", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director);

  const player = await playerDevice(browser, db);
  await player.goto(`/join/${id}`);
  const submit = player.getByRole("button", { name: "Sign up", exact: true });
  await submit.click();
  await expect(player.locator("form [role=alert]")).toHaveText("Enter your name");

  await player.getByLabel("Name", { exact: true }).fill("Cat");
  await submit.click();
  await expect(player.locator("form [role=alert]")).toHaveText("Enter your phone number so the host can reach you");

  // An email does not stand in for the phone.
  await player.getByLabel("Phone", { exact: true }).fill("cat@example.com");
  await submit.click();
  await expect(player.locator("form [role=alert]")).toHaveText("That does not look like a phone number");

  await player.getByLabel("Phone", { exact: true }).fill("416-555-0103");
  await player.getByRole("button", { name: "Add email or rating (optional)" }).click();
  await player.getByLabel("Email", { exact: true }).fill("cat at example");
  await submit.click();
  await expect(player.locator("form [role=alert]")).toHaveText("That does not look like an email address");

  await player.getByLabel("Email", { exact: true }).fill("");
  await player.getByLabel("League skill level (1 to 9)").fill("0");
  await submit.click();
  await expect(player.locator("form [role=alert]")).toContainText("1 to 9");
  expect(db.get(id)?.signup?.registrations ?? []).toHaveLength(0);

  await player.getByLabel("League skill level (1 to 9)").fill("4");
  await submit.click();
  await expect(player.getByRole("status")).toContainText("You're in");
  expect(db.get(id)?.signup?.registrations.map((e) => [e.name, e.skill])).toEqual([["Cat", 4]]);
});

test("the register page explains when sign-ups are not open", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  const player = await playerDevice(browser, db);

  // The director has not turned sign-ups on yet.
  await player.goto(`/join/${id}`);
  await expect(player.getByText("Sign-ups are not open for this event.")).toBeVisible();

  await openSignups(director);
  await player.reload();
  await expect(player.getByLabel("Name", { exact: true })).toBeVisible();

  // Closed again.
  await director.getByRole("button", { name: "Sign-ups are open" }).click();
  await expect(director.getByRole("button", { name: "Sign-ups are closed. Tap to open" })).toBeVisible();
  await player.reload();
  await expect(player.getByText("Sign-ups are closed for now.")).toBeVisible();
  await expect(player.getByLabel("Name", { exact: true })).toHaveCount(0);

  // Open, but the tournament has started.
  await director.getByRole("button", { name: "Sign-ups are closed. Tap to open" }).click();
  await expect(director.getByRole("button", { name: "Sign-ups are open" })).toBeVisible();
  const row = db.get(id);
  if (!row) throw new Error("the event never reached the database");
  row.state.status = "running";
  await player.reload();
  await expect(player.getByText("This tournament has already started.")).toBeVisible();
});

test("a phone remembers the player, so signing up again is quick", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director);

  const player = await playerDevice(browser, db);
  await signUp(player, id, "Ann Lee", "416-555-0101", { email: "ann@example.com" });
  await expect(player.getByRole("status")).toContainText("You're in");

  await player.reload();
  await expect(player.getByLabel("Name", { exact: true })).toHaveValue("Ann Lee");
  await expect(player.getByLabel("Phone", { exact: true })).toHaveValue("416-555-0101");
  // A remembered email is shown, not sent unseen.
  await expect(player.getByLabel("Email", { exact: true })).toHaveValue("ann@example.com");
});

test("sign-ups need the database script, and the director is told what to run", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director } = await directorWithEvent(browser, db);
  // A database where 0002_signups.sql has not been run has none of these functions.
  await director.context().route("**/rest/v1/rpc/load_registrations", (route) =>
    route.fulfill({
      status: 404,
      headers: { "access-control-allow-origin": "*", "content-type": "application/json" },
      body: JSON.stringify({ code: "PGRST202", message: "Could not find the function" }),
    }),
  );
  await openSignupsTab(director);
  await expect(director.getByText("Sign-ups are not set up on the database yet.")).toBeVisible();
  await expect(director.getByText("0002_signups.sql")).toBeVisible();
});
