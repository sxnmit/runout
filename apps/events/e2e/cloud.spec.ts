import { expect, test, type Page } from "@playwright/test";
import { addPlayer as withPlayer, createTournament, type Tournament } from "@runout/domain/engine";
import { createTeamEvent } from "@runout/domain/teams";
import { connect, type Db } from "./fake-db";
import { seeded } from "./flows";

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

// A save the server refuses for good (#206).

const puts = (calls: string[], id: string) => calls.filter((c) => c === `PUT /api/v1/events/${id}`).length;
const notice = (page: Page) => page.locator(".save-notice");

test("a save the server refuses says Not saved and what to do, is not sent again, and the next change saves", async ({ browser }) => {
  const db: Db = new Map();
  const calls: string[] = [];
  let refuse: ((players: string[]) => { status: number; code: string; message: string } | null) | null = null;
  const device = await browser.newContext();
  await connect(device, db, {
    server: true,
    calls,
    saveAnswer: (event) => refuse?.(((event as Tournament).players ?? []).map((p) => p.name)) ?? null,
  });
  const page = await device.newPage();
  const id = await newLivesEvent(page);
  await addPlayer(page, "Ann");
  await expect(syncStatus(page)).toHaveText("Live");
  await expect(notice(page)).toHaveCount(0);

  // 403: this phone's key is not the event's.
  refuse = () => ({ status: 403, code: "wrong-key", message: "That is not the director key for this event." });
  const before = puts(calls, id);
  await addPlayer(page, "Ben");
  await expect(syncStatus(page)).toHaveText("Not saved");
  await expect(notice(page)).toHaveText(
    "That is not the director key for this event. Your changes are kept on this phone. Run this event from the phone that created it.",
  );
  expect(puts(calls, id)).toBe(before + 1);
  // Two follow ticks later it has not been sent again, and the change is still on the phone.
  await page.waitForTimeout(11_000);
  expect(puts(calls, id)).toBe(before + 1);
  await expect(syncStatus(page)).toHaveText("Not saved");
  await expect(page.locator(".person", { hasText: "Ben" })).toBeVisible();
  expect(playersInDb(db, id)).toEqual(["Ann"]);

  // The next change is sent, and saves once the server takes it.
  refuse = null;
  await addPlayer(page, "Cy");
  await expect(syncStatus(page)).toHaveText("Live");
  await expect(notice(page)).toHaveCount(0);
  expect(playersInDb(db, id)).toEqual(["Ann", "Ben", "Cy"]);

  // 413: too big. Undo takes it back to a copy the server takes, as the line says.
  refuse = (players) => (players.includes("Di") ? { status: 413, code: "too-large", message: "That event is too big to save. Nothing was saved." } : null);
  await addPlayer(page, "Di");
  await expect(syncStatus(page)).toHaveText("Not saved");
  await expect(notice(page)).toHaveText(
    "That event is too big to save. Nothing was saved. Your changes are kept on this phone. Undo your last change and it will save again.",
  );
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(syncStatus(page)).toHaveText("Live");
  expect(playersInDb(db, id)).toEqual(["Ann", "Ben", "Cy"]);

  // 422: a save id sent again with other contents. The next change saves again.
  refuse = (players) =>
    players.includes("Eve")
      ? { status: 422, code: "save-id-reused", message: "This change was already sent once with different contents. Nothing was saved. Your next change will save again." }
      : null;
  await addPlayer(page, "Eve");
  await expect(syncStatus(page)).toHaveText("Not saved");
  await expect(notice(page)).toContainText("Your next change will save again.");

  await device.close();
});

test("while the server cannot reach its database (503), a save says Saved offline and is tried again with the same save id", async ({ browser }) => {
  const db: Db = new Map();
  const calls: string[] = [];
  const saveIds: string[] = [];
  let unavailable = false;
  const device = await browser.newContext();
  await connect(device, db, {
    server: true,
    calls,
    saveIds,
    saveAnswer: () => (unavailable ? { status: 503, code: "unavailable", message: "Could not reach the database. Nothing was saved. Try again in a moment." } : null),
  });
  const page = await device.newPage();
  const id = await newLivesEvent(page);
  await addPlayer(page, "Ann");
  await expect(syncStatus(page)).toHaveText("Live");

  unavailable = true;
  const first = saveIds.length;
  await addPlayer(page, "Ben");
  await expect(syncStatus(page)).toHaveText("Saved offline");
  await expect(notice(page)).toHaveCount(0);
  await expect.poll(() => saveIds.length - first, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  expect(new Set(saveIds.slice(first)).size).toBe(1);

  unavailable = false;
  await expect(syncStatus(page)).toHaveText("Live", { timeout: 15_000 });
  expect(playersInDb(db, id)).toEqual(["Ann", "Ben"]);
  expect(puts(calls, id)).toBeGreaterThanOrEqual(3);

  await device.close();
});

// Events that are only on this phone are sent when any page opens (#198).

const DEVICE_KEY = "launch-flush-director-key";
const rng = seeded(198);
const livesEvent = (name: string, players: string[] = ["Ann"]) => players.reduce((t, p) => withPlayer(t, { name: p, rating: 500 }, rng), createTournament({ name }, rng));

/** Puts copies on this phone as the app stores them, then opens `path` as a fresh load (null: stays put). */
async function holdThenOpen(page: Page, copies: { t: { id: string; name: string; date: string; updatedAt: number; kind?: string }; rev: number; unsent: boolean }[], path: string | null = "/") {
  await page.goto("/");
  await page.evaluate(
    ([items, index]) => {
      for (const [k, v] of items) localStorage.setItem(k, v);
      localStorage.setItem("runout:index", index);
    },
    [
      copies.map((c) => [`runout:t:${c.t.id}`, JSON.stringify({ t: c.t, key: DEVICE_KEY, undo: [], rev: c.rev, unsent: c.unsent })] as [string, string]),
      JSON.stringify(copies.map(({ t }) => ({ id: t.id, name: t.name, date: t.date, updatedAt: t.updatedAt, kind: t.kind }))),
    ] as const,
  );
  if (path) await page.goto(path);
}

const unsentHere = (page: Page, id: string) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)!).unsent as boolean, `runout:t:${id}`);

test("events only on this phone are sent once each when the home page opens", async ({ browser }) => {
  const db: Db = new Map();
  const calls: string[] = [];
  const device = await browser.newContext();
  await connect(device, db, { server: true, calls });
  const events = [livesEvent("Monday"), { ...createTeamEvent({ name: "Triple Threat" }, rng), updatedAt: Date.now() + 1 }, livesEvent("Wednesday", ["Ann", "Ben"])];
  const page = await device.newPage();
  await holdThenOpen(page, events.map((t) => ({ t, rev: 0, unsent: true })));

  await expect.poll(() => events.map((t) => db.get(t.id)?.rev)).toEqual([1, 1, 1]);
  for (const t of events) {
    expect(puts(calls, t.id)).toBe(1);
    expect(db.get(t.id)!.key).toBe(DEVICE_KEY);
    await expect.poll(() => unsentHere(page, t.id)).toBe(false);
  }
  await expect(page.getByText("Not sent")).toHaveCount(0);

  // Opening another page later sends nothing more.
  await page.goto("/");
  await page.waitForTimeout(1_000);
  for (const t of events) expect(puts(calls, t.id)).toBe(1);

  await device.close();
});

test("the launch flush leaves an event that is newer in the database unsent here and unchanged there, and marks it", async ({ browser }) => {
  const db: Db = new Map();
  const calls: string[] = [];
  const device = await browser.newContext();
  await connect(device, db, { server: true, calls });
  const mine = livesEvent("Thursday", ["Ann", "Ben"]);
  // The laptop added a player and saved twice since this phone's copy (revision 3).
  const theirs = withPlayer(mine, { name: "Laptop player", rating: 400 }, rng);
  db.set(mine.id, { key: DEVICE_KEY, state: theirs, priv: theirs, rev: 5 });
  const page = await device.newPage();
  await holdThenOpen(page, [{ t: mine, rev: 3, unsent: true }]);

  await expect(page.getByText("1 event could not be sent. Open the ones marked Not sent to see why.")).toBeVisible();
  await expect(page.locator(".list-row", { hasText: "Thursday" }).getByText("Not sent")).toBeVisible();
  expect(puts(calls, mine.id)).toBe(1);
  expect(db.get(mine.id)!.rev).toBe(5);
  expect(db.get(mine.id)!.priv).toEqual(theirs);
  expect(await unsentHere(page, mine.id)).toBe(true);

  await device.close();
});

test("offline at launch: nothing is lost, and the events are sent when the connection returns", async ({ browser }) => {
  const db: Db = new Map();
  let down = true;
  const device = await browser.newContext();
  await connect(device, db, { server: true, down: () => down });
  const events = [livesEvent("One"), livesEvent("Two")];
  const page = await device.newPage();
  await holdThenOpen(page, events.map((t) => ({ t, rev: 0, unsent: true })));

  await expect(page.getByText("2 events are only on this phone. They will be sent when the connection is back.")).toBeVisible();
  for (const t of events) expect(await unsentHere(page, t.id)).toBe(true);
  expect(db.size).toBe(0);

  down = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(() => events.map((t) => db.get(t.id)?.rev)).toEqual([1, 1]);
  await expect(page.getByText("only on this phone")).toHaveCount(0);

  await device.close();
});

test("two tabs opening at once send each event once", async ({ browser }) => {
  const db: Db = new Map();
  const calls: string[] = [];
  const device = await browser.newContext();
  await connect(device, db, { server: true, calls, saveDelayMs: 300 });
  const events = [livesEvent("One"), livesEvent("Two"), livesEvent("Three")];
  const first = await device.newPage();
  // Stored after this page's own launch flush ran, so nothing is sent until both tabs open.
  await holdThenOpen(first, events.map((t) => ({ t, rev: 0, unsent: true })), null);
  const second = await device.newPage();
  await Promise.all([first.goto("/"), second.goto("/")]);

  await expect.poll(() => events.map((t) => db.get(t.id)?.rev), { timeout: 15_000 }).toEqual([1, 1, 1]);
  await first.waitForTimeout(1_000);
  for (const t of events) expect(puts(calls, t.id)).toBe(1);

  await device.close();
});

test("a director screen opened during the launch flush does not send that event again", async ({ browser }) => {
  const db: Db = new Map();
  const calls: string[] = [];
  const device = await browser.newContext();
  await connect(device, db, { server: true, calls, saveDelayMs: 1_500 });
  const t = livesEvent("Opened mid-flush", ["Ann", "Ben"]);
  const home = await device.newPage();
  await holdThenOpen(home, [{ t, rev: 0, unsent: true }]);
  // The flush's save is on its way; the director opens the event in another tab.
  await expect.poll(() => puts(calls, t.id)).toBe(1);
  const director = await device.newPage();
  await director.goto(`/t/${t.id}`);
  await expect(syncStatus(director)).toHaveText("Live", { timeout: 15_000 });
  await director.waitForTimeout(6_000);
  expect(puts(calls, t.id)).toBe(1);
  expect(db.get(t.id)!.rev).toBe(1);

  await device.close();
});
