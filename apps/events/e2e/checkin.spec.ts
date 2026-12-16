import { expect, test, type Page, type Route } from "@playwright/test";
import type { Db } from "./fake-db";
import { directorWithEvent, openSignups, playerDevice, signUp, skipDraw } from "./flows";

// Check-in at the door (#252): the director taps a confirmed sign-up when the player walks in,
// and they join the player list. Start warns about anyone signed up but not checked in.

const sections = (page: Page) => page.getByRole("navigation", { name: "Sections" });
const row = (page: Page, name: string) => page.locator(".checkin-row", { hasText: name });
const tapRow = (page: Page, name: string) => row(page, name).locator(".checkin-tap");
const count = (page: Page) => page.locator(".checkin-count");

async function eventWithSignups(browser: Parameters<typeof directorWithEvent>[0]) {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  // Three spots, four sign-ups: the fourth waits.
  await openSignups(director, 3);
  // Each on their own phone, so no device remembers someone else's details.
  const people: [string, string, Parameters<typeof signUp>[4]][] = [
    ["José Álvarez", "416-555-0101", { email: "jose@example.com", rating: "640", fargoId: "12410" }],
    ["Ann Lee", "416-555-0102", { rating: "480" }],
    ["Ben Ortiz", "416-555-0103", {}],
    ["Dee Park", "416-555-0104", {}],
  ];
  for (const [name, phone, extra] of people) {
    const player = await playerDevice(browser, db);
    await signUp(player, id, name, phone, extra);
    await expect(player.getByRole("status")).toContainText(/You're in|waiting list/);
    await player.context().close();
  }
  await expect(director.getByText("Waiting list (1)")).toBeVisible({ timeout: 12_000 });
  return { db, director, id };
}

test("the director checks players in at the door, and Start asks about anyone not checked in", async ({ browser }) => {
  const { db, director, id } = await eventWithSignups(browser);

  await director.getByRole("button", { name: /^Check in at the door/ }).click();
  await expect(count(director)).toHaveText("0 of 3 here");
  // Opening check-in puts the focus on the count; Back to sign-ups returns it to the button.
  await expect(count(director)).toBeFocused();
  await director.getByRole("button", { name: "Back to sign-ups" }).click();
  await expect(director.getByRole("button", { name: /^Check in at the door/ })).toBeFocused();
  await director.getByRole("button", { name: /^Check in at the door/ }).click();
  await expect(count(director)).toBeFocused();
  // Sorted by name; the waiting list stays hidden until asked for.
  await expect(director.locator(".checkin-row .checkin-name")).toHaveText(["Ann Lee", "Ben Ortiz", "José Álvarez"]);

  // A busy door: no phone, email or Fargo ID anywhere on this view.
  const view = await director.locator(".checkin").innerText();
  for (const secret of ["555-0101", "jose@example.com", "12410"]) expect(view).not.toContain(secret);

  // Two letters, no accent, finds José. One tap and he is on the player list.
  await director.getByRole("searchbox", { name: "Search sign-ups by name" }).fill("jo");
  await expect(director.locator(".checkin-row")).toHaveCount(1);
  await tapRow(director, "José Álvarez").click();
  await expect(count(director)).toHaveText("1 of 3 here");
  await expect(tapRow(director, "José Álvarez")).toHaveAttribute("aria-pressed", "true");
  await expect(row(director, "José Álvarez")).toContainText("Here");

  // Paid on the same row is the existing paid flag.
  await row(director, "José Álvarez").getByRole("button", { name: "Not paid" }).click();
  await expect(row(director, "José Álvarez").getByRole("button", { name: "Paid", exact: true })).toBeVisible();

  // A double tap on Ann checks her in once: it neither adds her twice nor takes her straight off.
  await director.getByRole("searchbox", { name: "Search sign-ups by name" }).fill("");
  await tapRow(director, "Ann Lee").dblclick();
  await expect(count(director)).toHaveText("2 of 3 here");
  await expect(tapRow(director, "Ann Lee")).toHaveAttribute("aria-pressed", "true");

  // The player list holds them once each, with the sign-up's rating.
  await sections(director).getByRole("button", { name: "Players (2)" }).click();
  await expect(director.locator(".person", { hasText: "José Álvarez" })).toContainText("640");
  await expect(director.locator(".person", { hasText: "José Álvarez" }).getByRole("button", { name: "Paid", exact: true })).toBeVisible();
  await expect(director.locator(".person", { hasText: "Ann Lee" })).toHaveCount(1);
  const saved = () => (db.get(id)?.state as { players?: { name: string; registrationId?: string }[] } | undefined)?.players ?? [];
  await expect.poll(() => saved().map((p) => p.name).sort()).toEqual(["Ann Lee", "José Álvarez"]);

  // Start with Ben still not checked in asks first. Back goes to check-in.
  await director.getByRole("button", { name: "Start with 2 players" }).click();
  const confirm = director.getByRole("alertdialog");
  await expect(confirm).toContainText("1 signed up but not checked in. Start without them?");
  // The confirm takes the focus, on its safe choice.
  await expect(confirm.getByRole("button", { name: "Back to check-in" })).toBeFocused();
  await confirm.getByRole("button", { name: "Back to check-in" }).click();
  await expect(count(director)).toHaveText("2 of 3 here");
  await expect(count(director)).toBeFocused();

  // A tap on a checked-in row before the start takes them off again.
  await tapRow(director, "Ann Lee").click();
  await expect(count(director)).toHaveText("1 of 3 here");
  await expect(tapRow(director, "Ann Lee")).toHaveAttribute("aria-pressed", "false");
  // A deliberate second tap, not a double tap, checks her back in.
  await director.waitForTimeout(800);
  await tapRow(director, "Ann Lee").click();
  await tapRow(director, "Ben Ortiz").click();
  await expect(count(director)).toHaveText("3 of 3 here");

  // The waiting list shows on request, and can't be checked in until moved up.
  await director.getByRole("button", { name: "Show waiting list (1)" }).click();
  await expect(tapRow(director, "Dee Park")).toBeDisabled();
  await expect(row(director, "Dee Park")).toContainText("Waiting list");

  // Everyone confirmed is here: Start goes straight in.
  await sections(director).getByRole("button", { name: "Players (3)" }).click();
  await director.getByRole("button", { name: "Start with 3 players" }).click();
  await expect(director.getByRole("alertdialog")).toHaveCount(0);
  await skipDraw(director);

  // After the start the rows are locked and point to the late-player path.
  await sections(director).getByRole("button", { name: "Sign-ups" }).click();
  await expect(count(director)).toHaveText("3 of 3 here");
  await expect(tapRow(director, "Ann Lee")).toBeDisabled();
  await expect(director.getByText("check-in is closed")).toBeVisible();
  await director.getByRole("button", { name: "Add a late player" }).click();
  await expect(director.getByText("Add a late player")).toBeVisible();
  await expect(director.getByLabel("Name", { exact: true })).toBeFocused();
});

test("Start with confirmed sign-ups not checked in: Start in the confirm starts without them", async ({ browser }) => {
  const { director } = await eventWithSignups(browser);
  await director.getByRole("button", { name: /^Check in at the door/ }).click();
  await tapRow(director, "Ann Lee").click();
  await tapRow(director, "Ben Ortiz").click();
  await expect(count(director)).toHaveText("2 of 3 here");

  await sections(director).getByRole("button", { name: "Players (2)" }).click();
  await director.getByRole("button", { name: "Start with 2 players" }).click();
  const confirm = director.getByRole("alertdialog");
  await expect(confirm).toContainText("1 signed up but not checked in. Start without them?");
  // Escape closes the confirm and leaves the focus on Start, still on the Players tab.
  await director.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(director.getByRole("button", { name: "Start with 2 players" })).toBeFocused();
  await director.keyboard.press("Enter");
  await expect(confirm.getByRole("button", { name: "Back to check-in" })).toBeFocused();
  await confirm.getByRole("button", { name: "Start", exact: true }).click();
  await expect(director.getByRole("region", { name: "Round 1 draw" })).toBeVisible();
});

test("a walk-in is added from check-in with the usual add form, and the count stays on sign-ups", async ({ browser }) => {
  const { director } = await eventWithSignups(browser);
  await director.getByRole("button", { name: /^Check in at the door/ }).click();
  await director.getByRole("searchbox", { name: "Search sign-ups by name" }).fill("zed");
  await expect(director.getByText("Nobody signed up matches “zed”. Add them as a walk-in.")).toBeVisible();

  await director.getByRole("button", { name: "Add a walk-in" }).click();
  await expect(director.getByLabel("Name", { exact: true })).toBeFocused();
  await director.getByLabel("Name", { exact: true }).fill("Zed Walker");
  await director.getByLabel("Fargo rating").fill("520");
  await director.getByRole("button", { name: "Add player" }).click();
  await expect(director.locator(".person", { hasText: "Zed Walker" })).toBeVisible();

  // Back on Sign-ups, the check-in view is still open and a walk-in isn't a sign-up.
  await sections(director).getByRole("button", { name: "Sign-ups" }).click();
  await expect(count(director)).toHaveText("0 of 3 here");
});

test("check-ins keep working offline once the sign-up list has loaded", async ({ browser }) => {
  const { db, director, id } = await eventWithSignups(browser);
  await director.getByRole("button", { name: /^Check in at the door/ }).click();
  await expect(count(director)).toHaveText("0 of 3 here");

  // The connection drops: every call to the database or the server fails from here.
  const drop = (route: Route) => route.abort("internetdisconnected");
  await director.context().route("**/rest/v1/**", drop);
  await director.context().route("**/api/v1/**", drop);
  await tapRow(director, "Ben Ortiz").click();
  await expect(count(director)).toHaveText("1 of 3 here");
  // The list read before the drop stays on screen through the failed reads.
  await director.waitForTimeout(7_000);
  await expect(director.locator(".checkin-row")).toHaveCount(3);
  await expect(count(director)).toHaveText("1 of 3 here");

  // Saved the normal way once the connection is back.
  await director.context().unroute("**/rest/v1/**", drop);
  await director.context().unroute("**/api/v1/**", drop);
  await expect
    .poll(() => ((db.get(id)?.state as { players?: { name: string }[] } | undefined)?.players ?? []).map((p) => p.name), { timeout: 20_000 })
    .toEqual(["Ben Ortiz"]);
});

for (const size of [
  { name: "phone", width: 375, height: 760 },
  { name: "desktop", width: 1280, height: 900 },
]) {
  test(`check-in rows are at least 44 px high and names show in full, on ${size.name}`, async ({ browser }) => {
    const { director } = await eventWithSignups(browser);
    await director.setViewportSize({ width: size.width, height: size.height });
    await director.getByRole("button", { name: /^Check in at the door/ }).click();
    for (const tap of await director.locator(".checkin-tap").all()) {
      const box = await tap.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    for (const name of await director.locator(".checkin-name").all()) {
      // Never cut short: the text fits its box.
      expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    }
  });
}
