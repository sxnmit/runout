import { expect, test, type Page } from "@playwright/test";

type Roster = [string, number][];

async function fillTeam(page: Page, name: string, roster: Roster) {
  await page.getByLabel("Team name").fill(name);
  for (const [i, [player, sl]] of roster.entries()) {
    await page.getByLabel(`Player ${i + 1}`).fill(player);
    await page.locator(".player-row").nth(i).getByLabel("SL").fill(String(sl));
  }
}

async function addTeam(page: Page, name: string, roster: Roster, pay?: RegExp) {
  await page.getByRole("button", { name: "Add a team" }).click();
  await fillTeam(page, name, roster);
  if (pay) await page.getByRole("button", { name: pay }).click();
  await page.getByRole("button", { name: "Add team" }).click();
  await expect(page.getByRole("region", { name })).toBeVisible();
}

test("team registration tracks rosters, deposits and money, and keeps private data private", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto("/");
  await page.getByRole("button", { name: "Team event" }).click();
  await page.getByLabel("Name").fill("Triple Threat Christmas Cup");
  await page.getByRole("button", { name: "Create and open registration" }).click();
  await page.waitForURL(/\/team\/[a-z0-9]+$/);
  const id = page.url().split("/team/")[1];

  // Over the skill level cap: refused with the reason, nothing saved.
  await page.getByRole("button", { name: "Add a team" }).click();
  await fillTeam(page, "Too Strong", [["A", 6], ["B", 6], ["C", 7]]);
  await page.getByRole("button", { name: "Add team" }).click();
  await expect(page.locator("form [role=alert]")).toHaveText("Combined skill level is 19. The cap is 16");
  await page.getByRole("button", { name: "Cancel" }).click();

  await addTeam(page, "Rail Birds", [["Marcus T.", 3], ["Priya S.", 5], ["Dev K.", 7]], /^Deposit \$100$/);
  await addTeam(page, "Hill Hill", [["Jo L.", 4], ["Sam R.", 5], ["Alex W.", 7]], /^Full \$180$/);
  await addTeam(page, "Dead Stroke", [["Nina P.", 2], ["Chris D.", 6], ["Omar H.", 7]]);

  // The same player cannot be on two teams.
  await page.getByRole("button", { name: "Add a team" }).click();
  await fillTeam(page, "Copycats", [["marcus t.", 3], ["X", 4], ["Y", 4]]);
  await page.getByRole("button", { name: "Add team" }).click();
  await expect(page.locator("form [role=alert]")).toHaveText("marcus t. is already on Rail Birds");
  await page.getByRole("button", { name: "Cancel" }).click();

  const railBirds = page.getByRole("region", { name: "Rail Birds" });
  await expect(railBirds).toContainText("Deposit paid");
  await railBirds.getByRole("button", { name: "Take balance $80" }).click();
  await expect(railBirds).toContainText("Paid in full");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(railBirds).toContainText("Deposit paid");

  // Private details on a team.
  await railBirds.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Captain (private)").fill("Secret Captain");
  await page.getByLabel("Phone or email (private)").fill("555-0100");
  await page.getByRole("button", { name: "Save team" }).click();
  await expect(railBirds).toContainText("555-0100");

  await page.getByRole("button", { name: "Money" }).click();
  await expect(page.locator(".money", { hasText: "Collected so far" })).toContainText("$280");
  await expect(page.locator(".money", { hasText: "Still owed by teams with a spot" })).toContainText("$80");
  await expect(page.getByText("You break even at 14 teams.")).toBeVisible();

  // The public page lists teams but never contacts, captains or payments.
  const pub = await context.newPage();
  await pub.goto(`/live/${id}`);
  await expect(pub.getByRole("heading", { name: "Triple Threat Christmas Cup" })).toBeVisible();
  await expect(pub.getByText("22 of 24 spots left")).toBeVisible();
  await expect(pub.getByText("Teams in (2)")).toBeVisible();
  await expect(pub.getByText("Waiting on a deposit (1)")).toBeVisible();
  const text = await pub.locator("body").innerText();
  for (const secret of ["Secret Captain", "555-0100", "owes", "Paid $", "break even"]) {
    expect(text).not.toContain(secret);
  }

  expect(errors).toEqual([]);
});
