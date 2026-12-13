import { expect, test, type Browser, type Page } from "@playwright/test";
import { connect, type Db } from "./fake-db";

// Team sign-up from two devices: the director's phone and a captain's phone,
// both opening the link the director shares. The database is the in-memory
// stand-in in fake-db.ts; packages/db/tests/team-signup.test.ts checks the real
// script on a real Postgres engine.

type Roster = [string, number][];

async function directorWithTeamEvent(browser: Browser, db: Db) {
  const context = await browser.newContext();
  await connect(context, db);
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
    await page.getByLabel(`Player ${i + 1}`).fill(player);
    await page.locator(".player-row").nth(i).getByLabel("SL").fill(String(sl));
  }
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
  await expect(director.getByText("1 declined")).toBeVisible();
  await captain.reload();
  await expect(captain.getByText("Waiting for the host")).toHaveCount(0);
});
