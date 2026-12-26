import { expect, test, type Browser, type Page } from "@playwright/test";
import { connect, type Db } from "./fake-db";
import { directorWithEvent, openSignups, openSignupsTab, playerDevice, signUp } from "./flows";

// Player sign-up from two devices: the director's phone and a player's phone.
// The database is the in-memory stand-in in fake-db.ts; packages/db/tests/db.test.ts checks
// the real script on a real Postgres engine.

const openPayoutsTab = (page: Page) => page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Payouts" }).click();

const depositButton = (page: Page) => page.getByRole("button", { name: "Deposit needed to hold a spot", exact: true });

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
  await expect(director.getByText(/^Waiting list/)).toHaveCount(0);
  await expect(director.getByText("Removed (1)")).toBeVisible();

  // Ben's phone holds his sign-up, so it shows him he moved up.
  await expect(ben.getByRole("status")).toContainText("You're in", { timeout: 12_000 });

  // Signing up again with the same number, typed another way on another phone, is recognised, not counted twice.
  // The answer says the number is on the list but not whether it has a spot, since anyone can type a number.
  const other = await playerDevice(browser, db);
  await signUp(other, id, "Ben", "+1 (416) 555 0102");
  await expect(other.getByRole("status")).toContainText("You're on the list");
  await expect(other.getByRole("status")).not.toContainText("Entry is");
  await expect(other.getByRole("status")).not.toContainText("waiting list");
  // Sign-ups here get private links (sign_up answered), so the player is pointed to the one from that sign-up.
  await expect(other.getByRole("status")).toContainText("Signed up on another phone? Open the private link from that sign-up to see or cancel it.");
  // No private link comes with it: that would hand Ben's sign-up to whoever typed his number.
  await expect(other.getByRole("button", { name: /Cancel my spot/ })).toHaveCount(0);
  await expect(other.getByText("Your private link")).toHaveCount(0);

  // Restoring Ann puts her back in line where she first signed up. Ben holds the only spot, so she waits.
  await director.locator(".person", { hasText: "Ann" }).getByRole("button", { name: "Restore" }).click();
  await expect(director.getByText("Waiting list (1)")).toBeVisible();
  await expect(director.locator(".person", { hasText: "Ann" }).getByRole("button", { name: "Confirm" })).toBeVisible();
  await expect(director.getByText(/^Removed/)).toHaveCount(0);
});

test("restoring a removed player when a spot is free confirms them, and they keep their place in line", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director, 2);
  // Two phones: a phone that signed up shows its sign-up, not the form.
  await signUp(await playerDevice(browser, db), id, "Ann", "416-555-0101");
  await signUp(await playerDevice(browser, db), id, "Ben", "416-555-0102");
  await expect(director.getByText("Confirmed (2)")).toBeVisible({ timeout: 12_000 });
  await director.locator(".person", { hasText: "Ann" }).getByRole("button", { name: "Remove" }).click();
  await expect(director.getByText("Confirmed (1)")).toBeVisible();
  await director.locator(".person", { hasText: "Ann" }).getByRole("button", { name: "Restore" }).click();
  await expect(director.getByText("Confirmed (2)")).toBeVisible();
  await expect(director.locator(".person").first()).toContainText("Ann");
  expect(db.get(id)?.signup?.registrations.map((r) => `${r.name}:${r.status}`)).toEqual(["Ann:confirmed", "Ben:confirmed"]);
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

  // A name pasted with a zero-width space in it.
  await player.getByLabel("Name", { exact: true }).fill("Cat\u200bLee");
  await submit.click();
  await expect(player.locator("form [role=alert]")).toHaveText("That name has a hidden character. Try typing it instead of pasting it.");
  await player.getByLabel("Name", { exact: true }).fill("Cat");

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

  // Next week's event: the form is filled in already.
  const { page: nextWeek, id: next } = await directorWithEvent(browser, db);
  await openSignups(nextWeek);
  await player.goto(`/join/${next}`);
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
  // Ann signed up but was never checked in, so Start asks first (#252).
  await director.getByRole("alertdialog").getByRole("button", { name: "Start", exact: true }).click();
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
  await player.context().route("**/rest/v1/rpc/sign_up", (route) => route.abort("internetdisconnected"));
  await signUp(player, id, "Ann Lee", "(416) 555-0199");
  await expect(player.locator("p[role=alert]")).toHaveText("Could not reach the server. Check your connection and try again.");
  await expect(player.getByRole("status")).toHaveText("");
  expect(db.get(id)?.signup?.registrations ?? []).toEqual([]);

  await player.context().unroute("**/rest/v1/rpc/sign_up");
  await player.getByRole("button", { name: "Sign up" }).click();
  await expect(player.getByRole("status")).toContainText("You're in");
});

test("a database without the private codes still signs players up, and says the host takes a spot off", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director);

  // As a database that has had 0002 but not 0011_signup_codes.sql answers:
  // no sign_up, so the app signs up with register_player, which gives no code.
  const player = await playerDevice(browser, db);
  await player.context().route("**/rest/v1/rpc/sign_up", (route) =>
    route.fulfill({
      status: 404,
      headers: { "access-control-allow-origin": "*", "content-type": "application/json" },
      body: JSON.stringify({ code: "PGRST202", message: "Could not find the function" }),
    }),
  );
  await signUp(player, id, "Ann Lee", "(416) 555-0199");
  await expect(player.getByRole("status")).toContainText("You're in");
  await expect(player.getByText("Can't make it? Ask the host to take you off the list.")).toBeVisible();
  await expect(player.getByRole("button", { name: "Copy my private link" })).toHaveCount(0);
  expect((db.get(id)?.signup?.registrations ?? []).map((r) => r.name)).toEqual(["Ann Lee"]);

  // The same phone again: on the list, and no private link to send anyone looking for, since none was ever given.
  await signUp(player, id, "Ann Lee", "+1 416 555 0199");
  await expect(player.getByRole("status")).toContainText("You're on the list");
  await expect(player.getByRole("status")).toContainText("Can't make it? Ask the host to take you off the list.");
  await expect(player.getByRole("status")).not.toContainText("private link");
  expect((db.get(id)?.signup?.registrations ?? []).map((r) => r.name)).toEqual(["Ann Lee"]);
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

// Slice 3B: the sign-up page reads the summary and signs up through
// /api/v1/events/:id/signup(s) when the server takes them, and falls back to
// signup_info and sign_up when it answers use-legacy (as the built app does
// here: it has no database behind it; register_player is only for a database
// without sign_up). The rules are tested on the real handlers in
// packages/api/tests/signup.test.ts.

test("with the server on, the sign-up page reads and signs up through /api/v1 and never calls the old functions", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director, 1);

  const calls: string[] = [];
  const context = await browser.newContext();
  await connect(context, db, { server: true, calls });
  const ann = await context.newPage();
  await signUp(ann, id, "Ann Lee", "(416) 555-0199");
  await expect(ann.getByRole("status")).toContainText("You're in");
  await expect(ann.locator(".list-row", { hasText: "Ann Lee" })).toBeVisible();

  // The phone now shows Ann's sign-up; the next person at it taps "Sign up someone else".
  await signUp(ann, id, "Ben", "416-555-0102", { someoneElse: true });
  await expect(ann.getByRole("status")).toContainText("You're on the waiting list");
  await signUp(ann, id, "Ben", "+1 416 555 0102", { someoneElse: true });
  await expect(ann.getByRole("status")).toContainText("You're on the list");
  await expect(ann.getByRole("status")).toContainText("Open the private link from that sign-up");

  expect(calls).toContain(`GET /api/v1/events/${id}/signup`);
  expect(calls).toContain(`POST /api/v1/events/${id}/signups`);
  expect(calls.filter((c) => /rpc\/(signup_info|register_player)/.test(c))).toEqual([]);
  await context.close();
});

test("with the server on, a sign-up past the request limit shows the server's message and signs nobody up", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director);

  const context = await browser.newContext();
  await connect(context, db, { server: true, signupsBeforeLimit: 1 });
  const page = await context.newPage();
  await signUp(page, id, "Ann", "416-555-0101");
  await expect(page.getByRole("status")).toContainText("You're in");
  await signUp(page, id, "Ben", "416-555-0102", { someoneElse: true });
  // The form's own alert: Next's route announcer is also role="alert".
  await expect(page.locator("form [role=alert]")).toHaveText("Lots of sign-ups just came from this network, so it's paused for a few minutes. Nobody was signed up. Try again in 7 minutes.");
  expect(db.get(id)?.signup?.registrations.map((r) => r.name)).toEqual(["Ann"]);
  await context.close();
});

test("without the server, the sign-up page falls back to signup_info and sign_up", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director);

  const calls: string[] = [];
  const context = await browser.newContext();
  await connect(context, db, { calls });
  const page = await context.newPage();
  await signUp(page, id, "Ann", "416-555-0101");
  await expect(page.getByRole("status")).toContainText("You're in");
  // sign_up (0011) hands back the private code; register_player is only for a database without it.
  expect(calls).toContain("POST /rest/v1/rpc/sign_up");
  expect(calls).toContain("POST /rest/v1/rpc/signup_info");
  expect(calls).not.toContain("POST /rest/v1/rpc/register_player");
  await expect(page.getByRole("status")).toContainText("Signed up as Ann.");
  await context.close();
});

// Slice 4: the director's Sign-ups tab lists, opens, caps and changes
// statuses through /api/v1/events/:id/signups and /signup-settings when the
// server takes them, and falls back to load_registrations, set_signup and
// set_registration_status when it answers use-legacy (as the built app does
// here). The rules are tested on the real handlers in
// packages/api/tests/signup-admin.test.ts.

/** A director's device, connected as `opts` says, with a new event that has reached the database. */
async function directorDevice(browser: Browser, db: Db, opts: Parameters<typeof connect>[2]) {
  const context = await browser.newContext();
  await connect(context, db, opts);
  const page = await context.newPage();
  await page.goto("/");
  await page.getByRole("button", { name: "Create and add players" }).click();
  await page.waitForURL(/\/t\/[a-z0-9]+$/);
  await expect(page.locator("header .live-dot")).toHaveText("Live");
  return { page, id: page.url().split("/t/")[1], context };
}

test("with the server on, the director's Sign-ups tab works through /api/v1 and never calls the old functions", async ({ browser }) => {
  const db: Db = new Map();
  const calls: string[] = [];
  const { page: director, id, context } = await directorDevice(browser, db, { server: true, calls });
  await openSignups(director, 1);

  const player = await playerDevice(browser, db);
  await signUp(player, id, "Ann Lee", "(416) 555-0199", { email: "ann@example.com" });
  await expect(player.getByRole("status")).toContainText("You're in");
  // Ben signs up on his own phone: Ann's phone now shows her sign-up, not the form.
  const benPhone = await playerDevice(browser, db);
  await signUp(benPhone, id, "Ben", "416-555-0102");
  await expect(benPhone.getByRole("status")).toContainText("You're on the waiting list");
  const ann = director.locator(".person", { hasText: "Ann Lee" });
  await expect(ann).toContainText("(416) 555-0199", { timeout: 12_000 });
  await expect(ann).toContainText("ann@example.com");
  await expect(director.getByText("Waiting list (1)")).toBeVisible();

  // Removing Ann brings Ben in; restoring her puts her on the waiting list; confirming her is the director's call.
  await ann.getByRole("button", { name: "Remove" }).click();
  await expect(director.locator(".person", { hasText: "Ben" }).getByRole("button", { name: "Add to players" })).toBeVisible();
  await ann.getByRole("button", { name: "Restore" }).click();
  await expect(director.getByText("Waiting list (1)")).toBeVisible();
  await ann.getByRole("button", { name: "Confirm" }).click();
  await expect(director.getByText("Confirmed (2)")).toBeVisible();
  await director.getByRole("button", { name: "Sign-ups are open" }).click();
  await expect(director.getByRole("button", { name: "Sign-ups are closed. Tap to open" })).toBeVisible();

  expect(calls).toContain(`GET /api/v1/events/${id}/signups`);
  expect(calls).toContain(`PUT /api/v1/events/${id}/signup-settings`);
  expect(calls.filter((c) => c.startsWith(`PATCH /api/v1/events/${id}/signups/`)).length).toBe(3);
  expect(calls.filter((c) => /rpc\/(load_registrations|set_signup|set_registration_status)/.test(c))).toEqual([]);
  expect(db.get(id)?.signup).toMatchObject({ open: false, cap: 1 });
  await context.close();
});

test("without the server, the director's Sign-ups tab falls back to load_registrations, set_signup and set_registration_status", async ({ browser }) => {
  const db: Db = new Map();
  const calls: string[] = [];
  const { page: director, id, context } = await directorDevice(browser, db, { calls });
  await openSignups(director, 1);
  const player = await playerDevice(browser, db);
  await signUp(player, id, "Ann", "416-555-0101");
  await director.locator(".person", { hasText: "Ann" }).getByRole("button", { name: "Remove" }).click({ timeout: 12_000 });
  await expect(director.getByText("Removed (1)")).toBeVisible();
  // Someone signed up, so the empty Confirmed list does not say nobody has.
  await expect(director.getByText("Nobody is confirmed yet.")).toBeVisible();
  await expect(director.getByText("Nobody has signed up yet.")).toHaveCount(0);
  expect(calls).toContain("POST /rest/v1/rpc/load_registrations");
  expect(calls).toContain("POST /rest/v1/rpc/set_signup");
  expect(calls).toContain("POST /rest/v1/rpc/set_registration_status");
  await context.close();
});

/**
 * A second device that holds its own copy of the event under another key, so
 * the director view opens from that copy (the event load refuses its key, but
 * the copy is already on the device) and the Sign-ups tab asks with the wrong key.
 */
async function wrongDevice(browser: Browser, db: Db, id: string, opts: Parameters<typeof connect>[2]) {
  const row = db.get(id);
  if (!row) throw new Error("the event never reached the database");
  const context = await browser.newContext();
  await connect(context, db, opts);
  const t = row.priv ?? row.state;
  await context.addInitScript(
    ([slot, saved, index]) => {
      localStorage.setItem(slot, saved);
      localStorage.setItem("runout:index", index);
    },
    [
      `runout:t:${id}`,
      JSON.stringify({ t, key: "x".repeat(24), undo: [], rev: row.rev, unsent: false }),
      JSON.stringify([{ id, name: row.state.name ?? "", date: row.state.date ?? "", updatedAt: row.state.updatedAt }]),
    ],
  );
  const page = await context.newPage();
  await page.goto(`/t/${id}`);
  await openSignupsTab(page);
  return { page, context };
}

for (const [what, blocked] of [
  ["a wrong key", false],
  ["a wrong key the server has started to block", true],
] as const) {
  test(`with the server on, a device with ${what} is told it is not the director, and the tab stops asking`, async ({ browser }) => {
    const db: Db = new Map();
    const { page: director, id, context: directorContext } = await directorDevice(browser, db, { server: true });
    await openSignups(director, 1);
    const calls: string[] = [];
    const { page, context } = await wrongDevice(browser, db, id, { server: true, calls, wrongKeyBlocked: blocked });
    await expect(page.getByText("This device is not the director of this event.")).toBeVisible({ timeout: 12_000 });
    await expect(page.getByText(/Too many wrong director keys/)).toHaveCount(0);
    // The tab asks every 6 seconds while it has a list to show. After "not the director" it stops, so this
    // device does not count one more wrong key every 6 seconds and trip the server's limit.
    await page.waitForTimeout(13_000);
    expect(calls.filter((c) => c === `GET /api/v1/events/${id}/signups`)).toHaveLength(1);
    await expect(page.getByText("This device is not the director of this event.")).toBeVisible();
    await context.close();
    await directorContext.close();
  });
}

// #161 on the server path (slice 4): the same saves go through PUT
// /api/v1/events/:id/signup-settings, in order, one at a time.
test("with the server on, typed spots survive the open tap, a double tap leaves sign-ups open, and the next player waits", async ({ browser }) => {
  const db: Db = new Map();
  const calls: string[] = [];
  const { page: director, id, context } = await directorDevice(browser, db, { server: true, calls });
  const sent: unknown[] = [];
  director.on("request", (r) => {
    if (r.method() === "PUT" && r.url().endsWith("/signup-settings")) sent.push(r.postDataJSON());
  });
  await openSignupsTab(director);
  const spots = director.getByLabel("Spots (0 for no limit)");
  await expect(spots).toHaveValue("0");

  // A slow first save, and a second tap while it is on its way.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await director.route(/\/api\/v1\/events\/[^/]+\/signup-settings$/, async (route) => {
    await held;
    await route.fallback();
  });
  await spots.fill("2");
  const button = director.getByRole("button", { name: "Sign-ups are closed. Tap to open" });
  await button.click();
  await expect(button).toHaveAttribute("aria-busy", "true");
  await button.dispatchEvent("click");
  release();

  await expect(director.getByRole("button", { name: "Sign-ups are open" })).toBeVisible();
  await expect.poll(() => db.get(id)?.signup && { open: db.get(id)?.signup?.open, cap: db.get(id)?.signup?.cap }).toEqual({ open: true, cap: 2 });
  await expect(spots).toHaveValue("2");
  // The field's save and the tap's save both carry the typed 2; nothing closes them again.
  expect(sent.length).toBeGreaterThan(0);
  for (const body of sent) expect(body).toEqual({ open: expect.any(Boolean), cap: 2 });
  expect((sent.at(-1) as { open: boolean }).open).toBe(true);

  for (const [name, phone, answer] of [
    ["Ann", "416-555-0111", "You're in"],
    ["Ben", "416-555-0112", "You're in"],
    ["Cy", "416-555-0113", "You're on the waiting list"],
  ]) {
    const player = await playerDevice(browser, db);
    await signUp(player, id, name, phone);
    await expect(player.getByRole("status")).toContainText(answer);
  }
  expect(calls.filter((c) => /rpc\/set_signup/.test(c))).toEqual([]);
  await context.close();
});

test("a save that can't reach the server says so and leaves the focus where it was", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id, context } = await directorDevice(browser, db, { server: true });
  await openSignupsTab(director);
  await director.route(/\/api\/v1\/events\/[^/]+\/signup-settings$/, (route) => route.abort("connectionfailed"));
  const spots = director.getByLabel("Spots (0 for no limit)");
  await spots.fill("3");
  const button = director.getByRole("button", { name: "Sign-ups are closed. Tap to open" });
  await button.click();
  await expect(director.locator(".toast")).toHaveText("Could not reach the server. Check your connection and try again.");
  // Not the spots' fault, so the keyboard is not pulled back up into the field.
  await expect(spots).not.toBeFocused();
  expect(db.get(id)?.signup).toBeUndefined();
  await context.close();
});
