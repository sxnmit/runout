import { expect, test, type Browser, type Page } from "@playwright/test";
import { connect, type Db, type Options } from "./fake-db";

// Team sign-up from two devices: the director's phone and a captain's phone,
// both opening the link the director shares. The database is the in-memory
// stand-in in fake-db.ts; packages/db/tests/team-signup.test.ts checks the real
// script on a real Postgres engine.

type Roster = [string, number][];

async function directorWithTeamEvent(browser: Browser, db: Db, opts: Options = {}) {
  const context = await browser.newContext();
  await connect(context, db, opts);
  const page = await context.newPage();
  await page.goto("/");
  await page.getByRole("button", { name: "Team event" }).click();
  await page.getByLabel("Name").fill("Triple Threat Toledo");
  await page.getByRole("button", { name: "Create and open registration" }).click();
  await page.waitForURL(/\/team\/[a-z0-9]+$/);
  const id = page.url().split("/team/")[1];
  // The event has to reach the database before anyone can sign up for it.
  await expect(page.locator("header .live-dot")).toHaveText("Live");
  return { page, id };
}

async function captainDevice(browser: Browser, db: Db) {
  const context = await browser.newContext();
  await connect(context, db);
  return context.newPage();
}

const tab = (page: Page, name: RegExp) => page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name });

async function openTeamSignups(page: Page) {
  await tab(page, /^Sign-ups/).click();
  await page.getByRole("button", { name: "Sign-ups are closed. Tap to open" }).click();
  await expect(page.getByRole("button", { name: "Sign-ups are open" })).toBeVisible();
}

async function fillRegistration(page: Page, team: string, captain: string, phone: string, roster: Roster) {
  await page.getByLabel("Team name").fill(team);
  await page.getByLabel("Captain's name").fill(captain);
  await page.getByLabel("Captain's phone").fill(phone);
  for (const [i, [player, sl]] of roster.entries()) {
    await page.getByLabel(`Player ${i + 1}`, { exact: true }).fill(player);
    await page.getByLabel(`Player ${i + 1} skill level`).fill(String(sl));
  }
}

/** Opens the form on the shared page and sends a team. */
async function register(page: Page, team: string, captain: string, phone: string, roster: Roster) {
  await page.getByRole("button", { name: "Register your team" }).click();
  await fillRegistration(page, team, captain, phone, roster);
  await page.getByRole("button", { name: "Send registration" }).click();
}

const RAIL_BIRDS: Roster = [
  ["Marcus T.", 3],
  ["Priya S.", 5],
  ["Dev K.", 7],
];

test("a captain registers a team from the shared page and the director adds it", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithTeamEvent(browser, db);
  const captain = await captainDevice(browser, db);
  const errors: string[] = [];
  captain.on("pageerror", (e) => errors.push(e.message));

  // Before the director opens sign-ups the shared page has the note and no form.
  await captain.goto(`/live/${id}`);
  await expect(captain.locator("header .live-dot")).toHaveText("Sign-up closed");
  await expect(captain.getByText("To register")).toBeVisible();
  await expect(captain.getByRole("button", { name: "Register your team" })).toHaveCount(0);
  await expect(captain.getByText(/Only you see this/)).toHaveCount(0);
  // The director's own device says why.
  const directorView = await director.context().newPage();
  await directorView.goto(`/live/${id}`);
  await expect(directorView.getByText(/Only you see this: sign-ups are closed/)).toBeVisible();

  await openTeamSignups(director);
  await captain.reload();
  await expect(captain.locator("header .live-dot")).toHaveText("Sign-up open");
  await captain.getByRole("button", { name: "Register your team" }).click();

  // Over the cap: refused on the page, nothing sent.
  await fillRegistration(captain, "Rail Birds", "Marcus T.", "(416) 555-0142", [
    ["Marcus T.", 6],
    ["Priya S.", 6],
    ["Dev K.", 7],
  ]);
  await captain.getByRole("button", { name: "Send registration" }).click();
  await expect(captain.locator("form [role=alert]")).toHaveText("Combined skill level is 19. The cap is 16");

  await fillRegistration(captain, "Rail Birds", "Marcus T.", "(416) 555-0142", RAIL_BIRDS);
  await captain.getByLabel("Email (optional)").fill("marcus@example.com");
  await captain.getByRole("button", { name: "Send registration" }).click();
  const sent = captain.getByRole("status");
  await expect(sent).toContainText("Registration sent");
  await expect(sent).toContainText("Rail Birds is pending until the host confirms it and the $100 deposit is paid");
  await expect(captain.getByText("Waiting for the host (1)")).toBeVisible();
  for (const secret of ["555-0142", "marcus@example.com"]) {
    await expect(captain.locator("body")).not.toContainText(secret);
  }

  // The same phone again is told it has already registered, and makes no second request.
  await captain.reload();
  await captain.getByRole("button", { name: "Register your team" }).click();
  await fillRegistration(captain, "Rail Birds B", "Marcus T.", "416 555 0142", [
    ["A. One", 3],
    ["B. Two", 3],
    ["C. Three", 3],
  ]);
  await captain.getByRole("button", { name: "Send registration" }).click();
  await expect(captain.getByRole("status")).toContainText("Already registered");

  // The director sees the request with the captain's phone and adds it as a team waiting on its deposit.
  await expect(tab(director, /^Sign-ups \(1\)$/)).toBeVisible({ timeout: 12_000 });
  const request = director.getByRole("region", { name: "Rail Birds" });
  await expect(request).toContainText("Captain: Marcus T. · (416) 555-0142 · marcus@example.com");
  await expect(request).toContainText("SL 15");
  await request.getByRole("button", { name: "Add team" }).click();
  await expect(director.getByText("Asking to join (0)")).toBeVisible();
  await expect(director.getByText("1 added to your teams")).toBeVisible();
  await tab(director, /^Teams/).click();
  const team = director.getByRole("region", { name: "Rail Birds" });
  await expect(team).toContainText("No deposit yet");
  await expect(team).toContainText("(416) 555-0142");

  // On the shared page it now waits on its deposit, with no contact details.
  await expect(director.locator("header .live-dot")).toHaveText("Live");
  await captain.reload();
  await expect(captain.getByText("Waiting on a deposit (1)")).toBeVisible();
  await expect(captain.getByText("Waiting for the host (1)")).toHaveCount(0);
  await expect(captain.locator("body")).not.toContainText("555-0142");
  expect(errors).toEqual([]);
});

test("a full field takes waiting-list requests, and a declined team leaves the page", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithTeamEvent(browser, db);

  // Two spots, both held by a deposit.
  await tab(director, /^Settings$/).click();
  await director.getByLabel("Team cap").fill("2");
  await director.getByLabel("Team cap").blur();
  await tab(director, /^Teams/).click();
  for (const [name, roster] of [
    ["Hill Hill", [["Jo L.", 4], ["Sam R.", 5], ["Alex W.", 7]]],
    ["Dead Stroke", [["Nina P.", 2], ["Chris D.", 6], ["Omar H.", 7]]],
  ] as [string, Roster][]) {
    await director.getByRole("button", { name: "Add a team" }).click();
    await director.getByLabel("Team name").fill(name);
    for (const [i, [player, sl]] of roster.entries()) {
      await director.getByLabel(`Player ${i + 1}`).fill(player);
      await director.locator(".player-row").nth(i).getByLabel("SL").fill(String(sl));
    }
    await director.getByRole("button", { name: /^Deposit \$100$/ }).click();
    await director.getByRole("button", { name: "Add team" }).click();
    await expect(director.getByRole("region", { name })).toBeVisible();
  }
  await openTeamSignups(director);
  await expect(director.locator("header .live-dot")).toHaveText("Live");

  const captain = await captainDevice(browser, db);
  await captain.goto(`/live/${id}`);
  await expect(captain.getByText("0 of 2 spots left")).toBeVisible();
  await expect(captain.getByText("Field is full")).toBeVisible();
  await captain.getByRole("button", { name: "Join the waiting list" }).click();
  await fillRegistration(captain, "Rail Birds", "Marcus T.", "416-555-0142", RAIL_BIRDS);
  await captain.getByRole("form", { name: "Team registration" }).getByRole("button", { name: "Join the waiting list" }).click();
  await expect(captain.getByRole("status")).toContainText("You're on the waiting list");

  const request = director.getByRole("region", { name: "Rail Birds" });
  await expect(request).toContainText("Waiting list", { timeout: 12_000 });
  await request.getByRole("button", { name: "Decline" }).click();
  await request.getByRole("button", { name: "Yes, decline" }).click();
  await expect(director.getByText("Declined (1)")).toBeVisible();
  await captain.reload();
  await expect(captain.getByText("Waiting for the host")).toHaveCount(0);
});

const CUE_CREW: Roster = [
  ["Ann Lee", 4],
  ["Ben Ortiz", 5],
  ["Cara Diaz", 6],
];

test("a decline asks first, can be restored, and a declined captain can ask again", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithTeamEvent(browser, db);
  await openTeamSignups(director);
  const captain = await captainDevice(browser, db);
  await captain.goto(`/live/${id}`);
  await register(captain, "Rail Birds", "Marcus T.", "416-555-0142", RAIL_BIRDS);
  await expect(captain.getByRole("status")).toContainText("Registration sent");

  const request = director.getByRole("region", { name: "Rail Birds", exact: true });
  await expect(request).toBeVisible({ timeout: 12_000 });
  // Decline asks first, and "Keep it" leaves the request as it was.
  await request.getByRole("button", { name: "Decline" }).click();
  await expect(request).toContainText("Decline Rail Birds? The captain can ask again");
  await request.getByRole("button", { name: "Keep it" }).click();
  await expect(request.getByRole("button", { name: "Add team" })).toBeEnabled();

  await request.getByRole("button", { name: "Decline" }).click();
  await request.getByRole("button", { name: "Yes, decline" }).click();
  await expect(director.getByText("Asking to join (0)")).toBeVisible();
  await director.getByText("Declined (1)").click();
  const declined = director.getByRole("region", { name: "Rail Birds (declined)" });
  await expect(declined).toContainText("Captain: Marcus T. · 416-555-0142");

  // Restore puts it back in the list, and the director can add it.
  await declined.getByRole("button", { name: "Restore" }).click();
  await expect(director.getByText("Asking to join (1)")).toBeVisible();
  await expect(director.getByText(/^Declined \(/)).toHaveCount(0);
  await expect(request.getByRole("button", { name: "Add team" })).toBeVisible();

  // Declined again, the captain fixes the roster and asks again with the same phone.
  await request.getByRole("button", { name: "Decline" }).click();
  await request.getByRole("button", { name: "Yes, decline" }).click();
  await expect(director.getByText("Declined (1)")).toBeVisible();
  await captain.reload();
  await register(captain, "Rail Birds", "Marcus T.", "(416) 555-0142", [
    ["Marcus T.", 3],
    ["Priya S.", 5],
    ["Dev K.", 6],
  ]);
  await expect(captain.getByRole("status")).toContainText("Registration sent");
  await expect(request).toContainText("SL 14", { timeout: 12_000 });
  await expect(director.getByText(/^Declined \(/)).toHaveCount(0);
});

test("a player already on a team is refused, with the field marked and focused", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithTeamEvent(browser, db);
  await openTeamSignups(director);
  const first = await captainDevice(browser, db);
  await first.goto(`/live/${id}`);
  await register(first, "Cue Crew", "Ann Lee", "416-555-0101", CUE_CREW);
  await expect(first.getByRole("status")).toContainText("Registration sent");

  // A second captain lists a player who is in Cue Crew's request. The page can't
  // see that roster, so the server says it, and the form points at the player.
  const second = await captainDevice(browser, db);
  await second.goto(`/live/${id}`);
  await register(second, "Rail Birds", "Marcus T.", "416-555-0142", [
    ["Marcus T.", 3],
    ["ann   lee", 4],
    ["Dev K.", 7],
  ]);
  const form = second.getByRole("form", { name: "Team registration" });
  // The server's answer starts as a sentence does, with a capital.
  await expect(form.getByRole("alert")).toHaveText("Ann lee is already on Cue Crew.");
  const player2 = second.getByLabel("Player 2", { exact: true });
  await expect(player2).toHaveAttribute("aria-invalid", "true");
  await expect(player2).toHaveAccessibleDescription("Ann lee is already on Cue Crew.");
  await expect(player2).toBeFocused();
  // Every skill level box is read out with its player's number.
  await expect(second.getByRole("textbox", { name: "Player 3 skill level" })).toHaveValue("7");

  // Once Cue Crew is on the board, the page knows its players and its name and refuses before sending.
  await expect(director.getByRole("region", { name: "Cue Crew" })).toBeVisible({ timeout: 12_000 });
  await director.getByRole("region", { name: "Cue Crew" }).getByRole("button", { name: "Add team" }).click();
  await expect(director.getByText("1 added to your teams")).toBeVisible();
  await expect(director.locator("header .live-dot")).toHaveText("Live");
  await second.reload();
  await expect(second.getByText("Waiting on a deposit (1)")).toBeVisible();
  await second.getByRole("button", { name: "Register your team" }).click();
  await fillRegistration(second, " cue  CREW ", "Marcus T.", "416-555-0142", [
    ["Marcus T.", 3],
    ["Cara Diaz", 4],
    ["Dev K.", 7],
  ]);
  await second.getByRole("button", { name: "Send registration" }).click();
  await expect(second.getByLabel("Team name")).toBeFocused();
  await expect(second.getByLabel("Team name")).toHaveAccessibleDescription("Another team already has that name");
  await expect(second.getByLabel("Player 2", { exact: true })).toHaveAccessibleDescription("Cara Diaz is already on Cue Crew");
  await expect(second.locator("form [role=alert]")).toHaveText("Another team already has that name (and 1 more above)");
  // Nothing reached the host.
  await expect(director.getByText("Asking to join (0)")).toBeVisible();
});

test("sign-ups closing mid-form keep what the captain typed", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithTeamEvent(browser, db);
  await openTeamSignups(director);
  const captain = await captainDevice(browser, db);
  await captain.goto(`/live/${id}`);
  await captain.getByRole("button", { name: "Register your team" }).click();
  await fillRegistration(captain, "Rail Birds", "Marcus T.", "416-555-0142", RAIL_BIRDS);

  await director.getByRole("button", { name: "Sign-ups are open" }).click();
  await expect(director.getByRole("button", { name: "Sign-ups are closed. Tap to open" })).toBeVisible();
  const closed = captain.getByRole("status").filter({ hasText: "Sign-ups have closed" });
  await expect(closed).toBeVisible({ timeout: 12_000 });
  await expect(captain.getByLabel("Team name")).toHaveValue("Rail Birds");
  await expect(captain.getByLabel("Player 3 skill level")).toHaveValue("7");
  await expect(captain.getByRole("button", { name: "Send registration" })).toBeDisabled();

  // Opened again, the same typing goes through.
  await director.getByRole("button", { name: "Sign-ups are closed. Tap to open" }).click();
  await expect(closed).toHaveCount(0, { timeout: 12_000 });
  await captain.getByRole("button", { name: "Send registration" }).click();
  await expect(captain.getByRole("status")).toContainText("Registration sent");
});

test("a request's buttons are off while its change is on its way", async ({ browser }) => {
  const db: Db = new Map();
  let release = () => {};
  let holding = false;
  const hold = (fn: string) =>
    holding && fn === "set_team_request_status"
      ? new Promise<void>((resolve) => {
          release = resolve;
        })
      : undefined;
  const { page: director, id } = await directorWithTeamEvent(browser, db, { hold });
  await openTeamSignups(director);
  const captain = await captainDevice(browser, db);
  await captain.goto(`/live/${id}`);
  await register(captain, "Rail Birds", "Marcus T.", "416-555-0142", RAIL_BIRDS);

  const request = director.getByRole("region", { name: "Rail Birds" });
  await expect(request).toBeVisible({ timeout: 12_000 });
  holding = true;
  await request.getByRole("button", { name: "Add team" }).click();
  await expect(request.getByRole("button", { name: "Add team" })).toBeDisabled();
  await expect(request.getByRole("button", { name: "Decline" })).toBeDisabled();
  holding = false;
  release();
  await expect(director.getByText("1 added to your teams")).toBeVisible();
  await expect(director.getByText("Another team already has that name")).toHaveCount(0);
  await tab(director, /^Teams/).click();
  await expect(director.getByRole("region", { name: "Rail Birds" })).toHaveCount(1);
});
