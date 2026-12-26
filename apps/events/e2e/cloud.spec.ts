import { expect, test, type Page } from "@playwright/test";
import { connect, type Db } from "./fake-db";

const playersInDb = (db: Db, id: string) => (db.get(id)!.state as unknown as { players: { name: string }[] }).players.map((p) => p.name);

async function newLivesEvent(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Create and add players" }).click();
  await page.waitForURL(/\/t\/[a-z0-9]+$/);
  return page.url().split("/t/")[1];
}

const syncStatus = (page: Page) => page.locator("header .live-dot");

async function directorLink(page: Page, route: "t" | "team", id: string) {
  const key = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)!).key as string, `runout:t:${id}`);
  return `/${route}/${id}#k=${key}`;
}

async function addPlayer(page: Page, name: string) {
  await page.getByLabel("Name").fill(name);
  const noRating = page.getByRole("button", { name: "Don't have a Fargo rating?" });
  if (await noRating.isVisible()) await noRating.click();
  await page.getByRole("button", { name: "Add player" }).click();
  await expect(page.locator(".person", { hasText: name })).toBeVisible();
}

test("the live view follows the director from another device", async ({ browser }) => {
  const db: Db = new Map();
  const directorDevice = await browser.newContext();
  const fanDevice = await browser.newContext();
  await connect(directorDevice, db);
  await connect(fanDevice, db);

  const director = await directorDevice.newPage();
  await director.goto("/");
  await director.getByRole("button", { name: "Create and add players" }).click();
  await director.waitForURL(/\/t\/[a-z0-9]+$/);
  const id = director.url().split("/t/")[1];
  await addPlayer(director, "Ann");
  await addPlayer(director, "Ben");
  await expect(syncStatus(director)).toHaveText("Live");

  const fan = await fanDevice.newPage();
  await fan.goto(`/live/${id}`);
  await expect(fan.getByText("Ann")).toBeVisible();
  await expect(fan.getByText("Starting soon")).toBeVisible();

  // The fan is already on the page, so the round 1 draw plays for them as it happens.
  await director.getByRole("button", { name: "Start with 2 players" }).click();
  const draw = fan.getByRole("region", { name: "Round 1 draw" });
  await expect(draw).toBeVisible({ timeout: 10_000 });
  await expect(draw.getByText("2 players in the deck. Check your name is here.")).toBeVisible();
  await expect(draw.getByText("Match 1", { exact: true })).toBeVisible({ timeout: 10_000 });
  // When the draw has played out, the tables appear on their own.
  await expect(fan.locator("section.card[aria-label='Table 1']")).toBeVisible({ timeout: 20_000 });
  await expect(draw).toHaveCount(0);
  await expect(fan.getByText("How each round was drawn")).toBeVisible();

  await directorDevice.close();
  await fanDevice.close();
});

test("the draw seed stays private, and a second director device can still run the night", async ({ browser }) => {
  const db: Db = new Map();
  const phone = await browser.newContext();
  const laptop = await browser.newContext();
  await connect(phone, db);
  await connect(laptop, db);

  const a = await phone.newPage();
  await a.goto("/");
  await a.getByRole("button", { name: "Create and add players" }).click();
  await a.waitForURL(/\/t\/[a-z0-9]+$/);
  const id = a.url().split("/t/")[1];
  for (const name of ["Ann", "Ben", "Cy", "Di"]) await addPlayer(a, name);
  await expect(syncStatus(a)).toHaveText("Live");

  // The published copy has no seed in it, so nobody can work out future draws.
  const seed = await a.evaluate((k) => JSON.parse(localStorage.getItem(k)!).t.seed as string, `runout:t:${id}`);
  expect(seed.length).toBeGreaterThanOrEqual(16);
  const published = JSON.stringify(db.get(id)!.state);
  expect(published).not.toContain(seed);
  // Nor who has paid, ratings, or the director's cut.
  for (const secret of ["paid", "houseFee", "firstPct", "rating"]) expect(published).not.toContain(secret);
  expect(published).toContain("Ann");

  // The director link carries the seed, so the laptop deals the very same round 1.
  const b = await laptop.newPage();
  await b.goto(await directorLink(a, "t", id));
  await b.getByRole("button", { name: "Start with 4 players" }).click();
  await b.getByRole("button", { name: "Skip" }).click();
  const onLaptop = await b.locator("section.card[aria-label^='Table'] .name").allInnerTexts();
  await expect(syncStatus(b)).toHaveText("Live");

  // The phone is still open on the sign-up list. It follows the laptop on its own.
  await expect(a.locator("section.card[aria-label^='Table'] .name").first()).toBeVisible({ timeout: 15_000 });
  expect(await a.locator("section.card[aria-label^='Table'] .name").allInnerTexts()).toEqual(onLaptop);

  await phone.close();
  await laptop.close();
});

test("changes made offline are published once the connection returns", async ({ browser }) => {
  const db: Db = new Map();
  let down = false;
  const device = await browser.newContext();
  await connect(device, db, { down: () => down });

  const page = await device.newPage();
  await page.goto("/");
  await page.getByRole("button", { name: "Create and add players" }).click();
  await page.waitForURL(/\/t\/[a-z0-9]+$/);
  const id = page.url().split("/t/")[1];
  await addPlayer(page, "Ann");
  await expect(syncStatus(page)).toHaveText("Live");

  down = true;
  await addPlayer(page, "Ben");
  await addPlayer(page, "Cy");
  await expect(syncStatus(page)).toHaveText("Saved offline");
  expect((db.get(id)!.state as unknown as { players: unknown[] }).players).toHaveLength(1);

  down = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(syncStatus(page)).toHaveText("Live");
  expect((db.get(id)!.state as unknown as { players: unknown[] }).players).toHaveLength(3);

  await device.close();
});

test("a lost database reply, a second player and a reload keep both players", async ({ page, context }) => {
  const db: Db = new Map();
  let down = false;
  await connect(context, db, {
    down: () => down,
    loseSaveReply: (rev) => {
      if (rev !== 2) return false;
      down = true;
      return true;
    },
  });
  const id = await newLivesEvent(page);
  await expect(syncStatus(page)).toHaveText("Live");
  await addPlayer(page, "Ann");
  await expect(syncStatus(page)).toHaveText("Saved offline");
  expect(playersInDb(db, id)).toEqual(["Ann"]);
  await addPlayer(page, "Ben");
  await page.reload();
  await expect(syncStatus(page)).toHaveText("Saved offline");
  down = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(syncStatus(page)).toHaveText("Live");
  await expect(page.getByText(/Another device changed/)).toHaveCount(0);
  expect(playersInDb(db, id)).toEqual(["Ann", "Ben"]);
  expect(db.get(id)?.rev).toBe(3);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => playersInDb(db, id)).toEqual(["Ann"]);
});

test("a second director device picks up the event, and the first sees its changes", async ({ browser }) => {
  const db: Db = new Map();
  const phone = await browser.newContext();
  const laptop = await browser.newContext();
  const stranger = await browser.newContext();
  for (const c of [phone, laptop, stranger]) await connect(c, db);

  const a = await phone.newPage();
  await a.goto("/");
  await a.getByRole("button", { name: "Team event" }).click();
  await a.getByRole("button", { name: "Create and open registration" }).click();
  await a.waitForURL(/\/team\/[a-z0-9]+$/);
  const id = a.url().split("/team/")[1];

  await a.getByRole("button", { name: "Add a team" }).click();
  await a.getByLabel("Team name").fill("Rail Birds");
  for (const [i, [name, sl]] of [["Marcus", "3"], ["Priya", "5"], ["Dev", "7"]].entries()) {
    await a.getByLabel(`Player ${i + 1}`).fill(name);
    await a.locator(".player-row").nth(i).getByLabel("SL").fill(sl);
  }
  await a.getByLabel("Phone or email (private)").fill("555-0100");
  await a.getByRole("button", { name: /^Deposit \$100$/ }).click();
  await a.getByRole("button", { name: "Add team" }).click();
  await expect(syncStatus(a)).toHaveText("Live");

  // What the database holds publicly has no private fields in it.
  expect(JSON.stringify(db.get(id)!.state)).not.toContain("555-0100");

  // The director link carries everything to a second device.
  const b = await laptop.newPage();
  await b.goto(await directorLink(a, "team", id));
  const onLaptop = b.getByRole("region", { name: "Rail Birds" });
  await expect(onLaptop).toContainText("555-0100");
  await onLaptop.getByRole("button", { name: "Take balance $80" }).click();
  await expect(onLaptop).toContainText("Paid in full");
  await expect(syncStatus(b)).toHaveText("Live");

  // Back on the phone, a reload shows the laptop's change instead of overwriting it.
  await a.reload();
  await expect(a.getByRole("region", { name: "Rail Birds" })).toContainText("Paid in full");

  // Without the key, the director screen stays closed and the public page stays clean.
  const c = await stranger.newPage();
  await c.goto(`/team/${id}#k=${"x".repeat(36)}`);
  await expect(c.getByText("This event isn't saved on this device.")).toBeVisible();
  await c.goto(`/live/${id}`);
  await expect(c.getByText("Rail Birds")).toBeVisible();
  expect(await c.locator("body").innerText()).not.toContain("555-0100");

  for (const ctx of [phone, laptop, stranger]) await ctx.close();
});

test("with the server's routes on, a second director device opens and follows the event through them, never the old functions", async ({ browser }) => {
  const db: Db = new Map();
  const calls: string[] = [];
  const strangerCalls: string[] = [];
  const phone = await browser.newContext();
  const laptop = await browser.newContext();
  const stranger = await browser.newContext();
  await connect(phone, db, { server: true });
  await connect(laptop, db, { server: true, calls });
  await connect(stranger, db, { server: true, calls: strangerCalls });

  const a = await phone.newPage();
  const id = await newLivesEvent(a);
  await addPlayer(a, "Ann");
  await expect(syncStatus(a)).toHaveText("Live");

  // The second device opens from the director link: a load through the server.
  const b = await laptop.newPage();
  await b.goto(await directorLink(a, "t", id));
  await expect(b.locator(".person", { hasText: "Ann" })).toBeVisible();
  await expect(syncStatus(b)).toHaveText("Live");

  // A change on the phone reaches the laptop through the revision route and a load.
  await addPlayer(a, "Ben");
  await expect(syncStatus(a)).toHaveText("Live");
  await expect(b.locator(".person", { hasText: "Ben" })).toBeVisible({ timeout: 15_000 });
  await expect(b.getByText("Updated from another device")).toBeVisible();

  expect(calls).toContain(`GET /api/v1/events/${id}`);
  expect(calls).toContain(`GET /api/v1/events/${id}/rev`);
  const oldPath = calls.filter((c) => /rpc\/load_event|rpc\/load_private|select=rev|rpc\/save_tournament/.test(c));
  expect(oldPath).toEqual([]);

  // A wrong key gets nothing from the server, and the screen says so as before.
  const c = await stranger.newPage();
  await c.goto(`/t/${id}#k=${"x".repeat(36)}`);
  await expect(c.getByText("This event isn't saved on this device.")).toBeVisible();
  // The 403 is final: the old function would refuse the same key, so it is never asked.
  expect(strangerCalls).toContain(`GET /api/v1/events/${id}`);
  expect(strangerCalls.filter((call) => /rpc\/load_event|rpc\/load_private/.test(call))).toEqual([]);

  for (const ctx of [phone, laptop, stranger]) await ctx.close();
});

test("when the server cannot reach the database for a load, a second director device opens the event through load_event", async ({ browser }) => {
  const db: Db = new Map();
  const calls: string[] = [];
  const phone = await browser.newContext();
  const laptop = await browser.newContext();
  await connect(phone, db, { server: true });
  await connect(laptop, db, { server: true, loadUnavailable: true, calls });

  const a = await phone.newPage();
  const id = await newLivesEvent(a);
  await addPlayer(a, "Ann");
  await expect(syncStatus(a)).toHaveText("Live");

  // The load route answers 503 unavailable, so the laptop asks load_event and opens as usual.
  const b = await laptop.newPage();
  await b.goto(await directorLink(a, "t", id));
  await expect(b.locator(".person", { hasText: "Ann" })).toBeVisible();
  await expect(syncStatus(b)).toHaveText("Live");
  expect(calls).toContain(`GET /api/v1/events/${id}`);
  expect(calls).toContain("POST /rest/v1/rpc/load_event");

  // The screen works: a change made on the laptop is saved.
  await addPlayer(b, "Cy");
  await expect(syncStatus(b)).toHaveText("Live");
  expect(playersInDb(db, id)).toEqual(["Ann", "Cy"]);

  for (const ctx of [phone, laptop]) await ctx.close();
});

test("two director devices open at once both keep their changes", async ({ browser }) => {
  const db: Db = new Map();
  const phone = await browser.newContext();
  const laptop = await browser.newContext();
  await connect(phone, db);
  await connect(laptop, db);

  const a = await phone.newPage();
  const id = await newLivesEvent(a);
  await addPlayer(a, "Ann");
  await expect(syncStatus(a)).toHaveText("Live");

  const b = await laptop.newPage();
  await b.goto(await directorLink(a, "t", id));
  await expect(b.locator(".person", { hasText: "Ann" })).toBeVisible();

  // Neither device reloads from here on.
  await addPlayer(a, "Ben");
  await expect(b.locator(".person", { hasText: "Ben" })).toBeVisible({ timeout: 15_000 });
  await expect(b.getByText("Updated from another device")).toBeVisible();

  await addPlayer(b, "Cy");
  await expect(a.locator(".person", { hasText: "Cy" })).toBeVisible({ timeout: 15_000 });

  await addPlayer(a, "Di");
  await expect(syncStatus(a)).toHaveText("Live");
  await expect(b.locator(".person", { hasText: "Di" })).toBeVisible({ timeout: 15_000 });
  expect(playersInDb(db, id)).toEqual(["Ann", "Ben", "Cy", "Di"]);

  await phone.close();
  await laptop.close();
});

test("a device that fell behind is told its change did not go through, and nothing is overwritten", async ({ browser }) => {
  const db: Db = new Map();
  let laptopDown = false;
  const phone = await browser.newContext();
  const laptop = await browser.newContext();
  await connect(phone, db);
  await connect(laptop, db, { down: () => laptopDown });

  const a = await phone.newPage();
  const id = await newLivesEvent(a);
  await addPlayer(a, "Ann");
  await expect(syncStatus(a)).toHaveText("Live");
  const b = await laptop.newPage();
  await b.goto(await directorLink(a, "t", id));
  await expect(b.locator(".person", { hasText: "Ann" })).toBeVisible();
  await expect(syncStatus(b)).toHaveText("Live");

  // The laptop loses its connection. Both devices then change the event.
  laptopDown = true;
  await addPlayer(a, "Ben");
  await expect(syncStatus(a)).toHaveText("Live");
  await addPlayer(b, "Cy");
  await expect(syncStatus(b)).toHaveText("Saved offline");

  // Back online, the laptop's save is refused. It shows the phone's version and says so.
  laptopDown = false;
  await b.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(b.getByText("Another device changed this event first.")).toBeVisible({ timeout: 15_000 });
  await expect(b.locator(".person", { hasText: "Ben" })).toBeVisible();
  await expect(b.locator(".person", { hasText: "Cy" })).toHaveCount(0);
  await expect(syncStatus(b)).toHaveText("Live");
  expect(playersInDb(db, id)).toEqual(["Ann", "Ben"]);

  // Redoing the change now works, and reaches the phone.
  await addPlayer(b, "Cy");
  await expect(a.locator(".person", { hasText: "Cy" })).toBeVisible({ timeout: 15_000 });
  expect(playersInDb(db, id)).toEqual(["Ann", "Ben", "Cy"]);

  await phone.close();
  await laptop.close();
});

test("an event saved by the app before revisions carries on after the update", async ({ browser }) => {
  const db: Db = new Map();
  const device = await browser.newContext();
  await connect(device, db);
  const page = await device.newPage();
  const id = await newLivesEvent(page);
  await addPlayer(page, "Ann");
  await expect(syncStatus(page)).toHaveText("Live");

  // Put the saved copy back into the shape the older app left it in.
  await page.evaluate((k) => {
    const { t, key, undo } = JSON.parse(localStorage.getItem(k)!);
    localStorage.setItem(k, JSON.stringify({ t, key, undo }));
  }, `runout:t:${id}`);
  await page.reload();
  await expect(page.locator(".person", { hasText: "Ann" })).toBeVisible();
  await addPlayer(page, "Ben");
  await expect(syncStatus(page)).toHaveText("Live");
  expect(playersInDb(db, id)).toEqual(["Ann", "Ben"]);

  await device.close();
});

test("the app still saves to a database where the script has not been re-run", async ({ browser }) => {
  const db: Db = new Map();
  const device = await browser.newContext();
  await connect(device, db, { beforeRevisions: true });
  const page = await device.newPage();
  const id = await newLivesEvent(page);
  await addPlayer(page, "Ann");
  await addPlayer(page, "Ben");
  await expect(syncStatus(page)).toHaveText("Live");
  expect(playersInDb(db, id)).toEqual(["Ann", "Ben"]);

  // A second device can still open it from the director link.
  const other = await browser.newContext();
  await connect(other, db, { beforeRevisions: true });
  const b = await other.newPage();
  await b.goto(await directorLink(page, "t", id));
  await expect(b.locator(".person", { hasText: "Ben" })).toBeVisible();

  await device.close();
  await other.close();
});

test("undo takes back the last change, whichever device made it", async ({ browser }) => {
  const db: Db = new Map();
  const phone = await browser.newContext();
  const laptop = await browser.newContext();
  await connect(phone, db);
  await connect(laptop, db);

  const a = await phone.newPage();
  const id = await newLivesEvent(a);
  await addPlayer(a, "Ann");
  await addPlayer(a, "Ben");
  await expect(syncStatus(a)).toHaveText("Live");
  const b = await laptop.newPage();
  await b.goto(await directorLink(a, "t", id));
  await expect(b.locator(".person", { hasText: "Ben" })).toBeVisible();

  // The laptop adds Cy. The phone can take that back.
  await addPlayer(b, "Cy");
  await expect(a.getByText("Updated from another device. Undo takes it back.")).toBeVisible({ timeout: 15_000 });
  await a.getByRole("button", { name: "Undo" }).click();
  await expect(a.locator(".person", { hasText: "Cy" })).toHaveCount(0);
  await expect(b.locator(".person", { hasText: "Cy" })).toHaveCount(0, { timeout: 15_000 });
  // The laptop stepped back with it, so its Undo does not bring Cy back. It has nothing older to undo.
  await expect(b.getByRole("button", { name: "Undo" })).toBeDisabled();

  // The phone still has its own earlier steps.
  await a.getByRole("button", { name: "Undo" }).click();
  await expect(a.locator(".person", { hasText: "Ben" })).toHaveCount(0);
  await expect(b.locator(".person", { hasText: "Ben" })).toHaveCount(0, { timeout: 15_000 });
  await expect(syncStatus(a)).toHaveText("Live");
  expect(playersInDb(db, id)).toEqual(["Ann"]);

  await phone.close();
  await laptop.close();
});
