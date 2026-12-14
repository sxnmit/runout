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

const openPayoutsTab = (page: Page) => page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Payouts" }).click();

const depositButton = (page: Page) => page.getByRole("button", { name: "Deposit needed to hold a spot", exact: true });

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

async function signUp(page: Page, id: string, name: string, phone: string, extra: { email?: string; rating?: string; fargoId?: string } = {}) {
  await page.goto(`/join/${id}`);
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Phone", { exact: true }).fill(phone);
  if (extra.email || extra.rating || extra.fargoId) {
    await page.getByRole("button", { name: "Add email or rating (optional)" }).click();
    if (extra.email) await page.getByLabel("Email", { exact: true }).fill(extra.email);
    if (extra.rating) await page.getByLabel("Fargo rating").fill(extra.rating);
    if (extra.fargoId) await page.getByLabel("Fargo ID").fill(extra.fargoId);
  }
  // When the spots are full the same button says it is the waiting list.
  await page.getByRole("button", { name: /^(Sign up|Join the waiting list)$/ }).click();
}

test("a player signs up from the link and the director brings them into the game", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director);

  const player = await playerDevice(browser, db);
  await signUp(player, id, "Ann Lee", "(416) 555-0199", { email: "ann@example.com", rating: "640", fargoId: "12410" });
  await expect(player.getByRole("status")).toContainText("You're in");
  await expect(player.getByRole("status")).toContainText("Entry is $30");
  // The page shows the name, never the phone or email.
  await expect(player.locator(".list-row", { hasText: "Ann Lee" })).toBeVisible();
  await expect(player.locator(".live-grid")).not.toContainText("555-0199");

  // The director sees the phone, email, rating and Fargo ID, and can add them to the player list.
  const row = director.locator(".person", { hasText: "Ann Lee" });
  await expect(row).toBeVisible({ timeout: 12_000 });
  await expect(row).toContainText("(416) 555-0199");
  await expect(row).toContainText("ann@example.com");
  await expect(row).toContainText("Fargo 640");
  await expect(row).toContainText("ID 12410");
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
  // The answer says the number is on the list but not whether it has a spot, since anyone can type a number.
  await signUp(ben, id, "Ben", "+1 (416) 555 0102");
  await expect(ben.getByRole("status")).toContainText("You're on the list");
  await expect(ben.getByRole("status")).not.toContainText("Entry is");
  await expect(ben.getByRole("status")).not.toContainText("waiting list");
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

  // On a shared tablet at the door, the next person clears them.
  await player.getByRole("button", { name: "Not Ann Lee? Clear these details" }).click();
  await expect(player.getByLabel("Name", { exact: true })).toHaveValue("");
  await expect(player.getByLabel("Phone", { exact: true })).toHaveValue("");
  await expect(player.getByLabel("Email", { exact: true })).toHaveCount(0);
  await player.reload();
  await expect(player.getByLabel("Name", { exact: true })).toHaveValue("");
  await expect(player.getByLabel("Phone", { exact: true })).toHaveValue("");
  await expect(player.getByRole("button", { name: /Clear these details/ })).toHaveCount(0);
});

test("the director's sign-up controls wait for the saved settings, so an early tap changes nothing", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director, 5);
  await expect.poll(() => db.get(id)?.signup?.cap).toBe(5);

  // The next time the tab opens, the database is slow to answer.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await director.route("**/rest/v1/rpc/load_registrations", async (route) => {
    await held;
    await route.fallback();
  });
  const sent: unknown[] = [];
  director.on("request", (r) => {
    if (r.url().endsWith("/rpc/set_signup")) sent.push(r.postDataJSON());
  });
  await director.reload();
  await openSignupsTab(director);
  await expect(director.getByText("Loading sign-ups")).toBeVisible();
  // Nothing to tap that could send a closed list with no limit.
  await expect(director.getByRole("button", { name: /^Sign-ups are/ })).toHaveCount(0);
  await expect(director.getByLabel("Spots (0 for no limit)")).toHaveCount(0);

  release();
  await expect(director.getByRole("button", { name: "Sign-ups are open" })).toBeVisible();
  await expect(director.getByLabel("Spots (0 for no limit)")).toHaveValue("5");
  expect(sent).toEqual([]);

  // Closing keeps the 5 spots it loaded.
  await director.getByRole("button", { name: "Sign-ups are open" }).click();
  await expect(director.getByRole("button", { name: "Sign-ups are closed. Tap to open" })).toBeVisible();
  expect(sent).toEqual([{ p_id: id, p_key: expect.any(String), p_open: false, p_cap: 5 }]);
  expect(db.get(id)?.signup).toMatchObject({ open: false, cap: 5 });
});

test("the director can say a deposit holds a spot; it is only stored, and players never see it", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director);

  // It sits with the money settings, off by default, with the note pointing at it.
  await openPayoutsTab(director);
  const deposit = depositButton(director);
  await expect(deposit).toHaveAttribute("aria-pressed", "false");
  await expect(deposit).toContainText("Off");
  await expect(deposit).toHaveAccessibleDescription(/won't ask players for a deposit or track who paid/);
  await deposit.click();
  await expect(deposit).toHaveAttribute("aria-pressed", "true");
  await expect(deposit).toContainText("On");

  // It is saved with the director's private copy, never the published one.
  await expect.poll(() => (db.get(id)?.priv as { depositToHold?: boolean } | undefined)?.depositToHold).toBe(true);
  expect(JSON.stringify(db.get(id)?.state)).not.toContain("deposit");

  // It survives a reload.
  await director.reload();
  await openPayoutsTab(director);
  await expect(depositButton(director)).toHaveAttribute("aria-pressed", "true");

  // A player signs up as usual: nothing is asked for or charged, and the page does not mention a deposit.
  const player = await playerDevice(browser, db);
  await player.goto(`/join/${id}`);
  await expect(player.getByLabel("Name", { exact: true })).toBeVisible();
  expect((await player.content()).toLowerCase()).not.toContain("deposit");
  await signUp(player, id, "Ann Lee", "416-555-0101");
  await expect(player.getByRole("status")).toContainText("You're in");
  expect((await player.content()).toLowerCase()).not.toContain("deposit");

  // The director can turn it off again.
  await depositButton(director).click();
  await expect(depositButton(director)).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => (db.get(id)?.priv as { depositToHold?: boolean } | undefined)?.depositToHold).toBe(false);

  // Once the tournament has started it can no longer be changed, like opening or closing sign-ups.
  await director.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: /^Players/ }).click();
  for (const name of ["Ben", "Cal"]) {
    await director.getByLabel("Name", { exact: true }).fill(name);
    const noRating = director.getByRole("button", { name: "Don't have a Fargo rating?" });
    if (await noRating.isVisible()) await noRating.click();
    await director.getByRole("button", { name: "Add player" }).click();
    await expect(director.locator(".person", { hasText: name })).toBeVisible();
  }
  await director.getByRole("button", { name: "Start with 2 players" }).click();
  await director.getByRole("button", { name: "Skip" }).click();
  await openPayoutsTab(director);
  await expect(depositButton(director)).toBeDisabled();
});

test("sign-ups need the database script, and the director is told what to run", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director } = await directorWithEvent(browser, db);
  // A database where 0002_signups.sql has not been run has none of these functions.
  // The director is told to run every migration in order, not only that one.
  await director.context().route("**/rest/v1/rpc/load_registrations", (route) =>
    route.fulfill({
      status: 404,
      headers: { "access-control-allow-origin": "*", "content-type": "application/json" },
      body: JSON.stringify({ code: "PGRST202", message: "Could not find the function" }),
    }),
  );
  await openSignupsTab(director);
  await expect(director.getByText("Sign-ups are not set up on the database yet.")).toBeVisible();
  await expect(director.getByText("packages/db/supabase/migrations", { exact: true })).toBeVisible();
  await expect(director.getByText(/run every file in .* in number order/)).toBeVisible();
});

test("the register page says when it cannot reach the server, or sign-up is not set up", async ({ browser }) => {
  const player = await playerDevice(browser, new Map());
  await player.context().route("**/rest/v1/rpc/signup_info", (route) => route.abort("internetdisconnected"));
  await player.goto("/join/event001");
  await expect(player.getByText("Could not reach the server. Check your connection and try again.")).toBeVisible();

  const other = await playerDevice(browser, new Map());
  await other.context().route("**/rest/v1/rpc/signup_info", (route) =>
    route.fulfill({
      status: 404,
      headers: { "access-control-allow-origin": "*", "content-type": "application/json" },
      body: JSON.stringify({ code: "PGRST202", message: "Could not find the function" }),
    }),
  );
  await other.goto("/join/event001");
  await expect(other.getByText("Sign-up is not available yet.")).toBeVisible();
});

test("a sign-up that cannot reach the server says so in plain words, and works once it can", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director);

  const player = await playerDevice(browser, db);
  await player.context().route("**/rest/v1/rpc/register_player", (route) => route.abort("internetdisconnected"));
  await signUp(player, id, "Ann Lee", "(416) 555-0199");
  await expect(player.locator("p[role=alert]")).toHaveText("Could not reach the server. Check your connection and try again.");
  await expect(player.getByRole("status")).toHaveCount(0);
  expect(db.get(id)?.signup?.registrations ?? []).toEqual([]);

  await player.context().unroute("**/rest/v1/rpc/register_player");
  await player.getByRole("button", { name: "Sign up" }).click();
  await expect(player.getByRole("status")).toContainText("You're in");
});

// #161: the most common way to set up sign-ups is to type the spots and tap open.
test("spots typed and open tapped straight away keep the limit, and the next player waits", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignupsTab(director);
  const spots = director.getByLabel("Spots (0 for no limit)");
  await spots.fill("2");
  // The tap on open is what takes the focus out of the field.
  await director.getByRole("button", { name: "Sign-ups are closed. Tap to open" }).click();
  await expect(director.getByRole("button", { name: "Sign-ups are open" })).toBeVisible();
  await expect.poll(() => db.get(id)?.signup && { open: db.get(id)?.signup?.open, cap: db.get(id)?.signup?.cap }).toEqual({ open: true, cap: 2 });
  await expect(spots).toHaveValue("2");

  await director.reload();
  await openSignupsTab(director);
  await expect(director.getByLabel("Spots (0 for no limit)")).toHaveValue("2");

  for (const [name, phone, answer] of [
    ["Ann", "416-555-0111", "You're in"],
    ["Ben", "416-555-0112", "You're in"],
    ["Cy", "416-555-0113", "You're on the waiting list"],
  ]) {
    const player = await playerDevice(browser, db);
    await signUp(player, id, name, phone);
    await expect(player.getByRole("status")).toContainText(answer);
  }
});

test("a tap that lands before the spots field is left still sends the typed spots", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director, 5);
  await expect.poll(() => db.get(id)?.signup?.cap).toBe(5);

  // Some phones do not take the focus off a field when a button is tapped.
  // A click sent straight to the button stands in for that: the field never loses focus.
  const spots = director.getByLabel("Spots (0 for no limit)");
  await spots.fill("3");
  await director.getByRole("button", { name: "Sign-ups are open" }).dispatchEvent("click");
  await expect(director.getByRole("button", { name: "Sign-ups are closed. Tap to open" })).toBeVisible();
  await expect.poll(() => db.get(id)?.signup && { open: db.get(id)?.signup?.open, cap: db.get(id)?.signup?.cap }).toEqual({ open: false, cap: 3 });

  // And typed again, then opened the same way.
  await spots.fill("0");
  await director.getByRole("button", { name: "Sign-ups are closed. Tap to open" }).dispatchEvent("click");
  await expect(director.getByRole("button", { name: "Sign-ups are open" })).toBeVisible();
  await expect.poll(() => db.get(id)?.signup && { open: db.get(id)?.signup?.open, cap: db.get(id)?.signup?.cap }).toEqual({ open: true, cap: null });
  await spots.blur();
  await expect(spots).toHaveValue("0");
});

test("spots with a typo are refused, and sign-ups do not open without them", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  const sent: unknown[] = [];
  director.on("request", (r) => {
    if (r.url().endsWith("/rpc/set_signup")) sent.push(r.postDataJSON());
  });
  await openSignupsTab(director);
  const spots = director.getByLabel("Spots (0 for no limit)");
  await spots.fill("2O");
  await director.getByRole("button", { name: "Sign-ups are closed. Tap to open" }).click();
  await expect(director.locator(".card [role=alert]")).toHaveText("Enter a whole number, like 2");
  await expect(director.locator(".toast")).toHaveText("Spots: Enter a whole number, like 2");
  await expect(spots).toHaveValue("2O");
  // Back to the field, so the director can fix it.
  await expect(spots).toBeFocused();
  await expect(director.getByRole("button", { name: "Sign-ups are closed. Tap to open" })).toBeVisible();
  expect(sent).toEqual([]);
  expect(db.get(id)?.signup).toBeUndefined();

  await spots.fill("12");
  await director.getByRole("button", { name: "Sign-ups are closed. Tap to open" }).click();
  await expect(director.getByRole("button", { name: "Sign-ups are open" })).toBeVisible();
  await expect.poll(() => db.get(id)?.signup?.cap).toBe(12);
});

test("spots with a typo and a tap that never leaves the field: the field shows why and takes the focus", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignupsTab(director);
  const spots = director.getByLabel("Spots (0 for no limit)");
  await spots.fill("2O");
  // Some phones do not take the focus off a field when a button is tapped.
  await director.getByRole("button", { name: "Sign-ups are closed. Tap to open" }).dispatchEvent("click");
  await expect(director.locator(".toast")).toHaveText("Spots: Enter a whole number, like 2");
  await expect(director.locator(".card [role=alert]")).toHaveText("Enter a whole number, like 2");
  await expect(spots).toHaveAttribute("aria-invalid", "true");
  await expect(spots).toBeFocused();
  expect(db.get(id)?.signup).toBeUndefined();
});

// A double tap on slow venue wifi: the second tap lands while the first save is on its way.
test("a double tap on open leaves sign-ups open", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignupsTab(director);
  await expect(director.getByLabel("Spots (0 for no limit)")).toHaveValue("0");

  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await director.route("**/rest/v1/rpc/set_signup", async (route) => {
    await held;
    await route.fallback();
  });
  const sent: unknown[] = [];
  director.on("request", (r) => {
    if (r.url().endsWith("/rpc/set_signup")) sent.push(r.postDataJSON());
  });

  const button = director.getByRole("button", { name: "Sign-ups are closed. Tap to open" });
  await button.click();
  // While the save is on its way the button says it is busy, and a second tap does nothing.
  await expect(button).toHaveAttribute("aria-busy", "true");
  await expect(button).toBeDisabled();
  await button.dispatchEvent("click");
  release();

  await expect(director.getByRole("button", { name: "Sign-ups are open" })).toBeVisible();
  await expect(director.getByRole("button", { name: "Sign-ups are open" })).not.toHaveAttribute("aria-busy", "true");
  await expect.poll(() => db.get(id)?.signup?.open).toBe(true);
  expect(sent).toEqual([{ p_id: id, p_key: expect.any(String), p_open: true, p_cap: null }]);

  // The next tap closes them, as it should.
  await director.getByRole("button", { name: "Sign-ups are open" }).click();
  await expect(director.getByRole("button", { name: "Sign-ups are closed. Tap to open" })).toBeVisible();
  await expect.poll(() => db.get(id)?.signup?.open).toBe(false);
});
