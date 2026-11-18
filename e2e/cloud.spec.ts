import { expect, test, type BrowserContext, type Page } from "@playwright/test";

// The suite is built against a database address nothing listens on (see the
// test:e2e script). Here the database is replaced by an in-memory stand-in that
// follows the same rules as supabase/migrations: key check, newest state wins,
// private data only with the key. Each browser context is a separate device.

type Row = { key: string; state: { id: string; updatedAt: number }; priv: unknown };
type Db = Map<string, Row>;

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };

async function connect(context: BrowserContext, db: Db, opts: { down?: () => boolean } = {}) {
  await context.route("**/rest/v1/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    if (opts.down?.()) return route.abort("connectionfailed");
    const url = new URL(request.url());
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify(body) });

    if (url.pathname.endsWith("/rpc/save_tournament")) {
      const { p_id, p_key, p_state, p_private } = request.postDataJSON();
      const row = db.get(p_id);
      if (row && row.key !== p_key) return json(400, { message: "wrong key" });
      if (!row || p_state.updatedAt >= row.state.updatedAt) db.set(p_id, { key: p_key, state: p_state, priv: p_private });
      return json(200, null);
    }
    if (url.pathname.endsWith("/rpc/load_private")) {
      const { p_id, p_key } = request.postDataJSON();
      const row = db.get(p_id);
      return row && row.key === p_key ? json(200, row.priv) : json(400, { message: "wrong key" });
    }
    if (url.pathname.endsWith("/tournaments")) {
      const id = (url.searchParams.get("id") ?? "").replace("eq.", "");
      const row = db.get(id);
      const wantsObject = (request.headers()["accept"] ?? "").includes("vnd.pgrst.object");
      if (wantsObject) return row ? json(200, { state: row.state }) : json(406, { message: "no rows" });
      return json(200, row ? [{ state: row.state }] : []);
    }
    return json(404, { message: "not mocked" });
  });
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

  await a.getByRole("button", { name: "Start with 4 players" }).click();
  await a.getByRole("button", { name: "Skip" }).click();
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
