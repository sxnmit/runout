import { expect, test } from "@playwright/test";
import { sameNameMessage, sameNameSignupMessage } from "@runout/domain/names";
import { connect, type Db } from "./fake-db";
import { addPlayer, createLivesTournament, directorWithEvent, openSignups, signUp } from "./flows";

// Same-name players (#166), for screen readers: the warning on the Players tab
// is announced as it appears, and the public sign-up's refusal sits under the
// Name field it is about. UI QA's review of 6a0394d.

test("on the Players tab a same name is announced as it appears, and both fields point at the reason", async ({ page }) => {
  await createLivesTournament(page);
  await addPlayer(page, { name: "Alex Smith", rating: "", lives: 3, paid: true });

  // The live region is in the page, empty, before anything clashes: a region that appears already filled is not read out.
  const live = page.locator("form .name-same-live");
  await expect(live).toHaveCount(1);
  await expect(live).toHaveAttribute("aria-live", "polite");
  await expect(live).toHaveText("");

  const name = page.getByLabel("Name", { exact: true });
  await name.fill("alex  smith");
  await expect(live).toHaveText(sameNameMessage("Alex Smith"));
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(name).toHaveAttribute("aria-describedby", "name-same");
  await expect(page.locator("#name-same")).toHaveText(sameNameMessage("Alex Smith"));

  // Add player moves focus to the note, which is described by the same reason.
  await page.getByRole("button", { name: "Add player" }).click();
  const note = page.getByLabel("Note to tell them apart");
  await expect(note).toBeFocused();
  await expect(note).toHaveAttribute("aria-describedby", "name-same");

  await note.fill("blue shirt");
  await expect(live).toHaveText("");
  await expect(name).not.toHaveAttribute("aria-invalid", "true");
  await expect(note).not.toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#name-same")).toHaveText("Listed as alex smith (blue shirt).");
});

test("the public sign-up shows a same-name refusal under the Name field, marks it, and moves focus there", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director);

  const context = await browser.newContext();
  await connect(context, db, { server: true });
  const page = await context.newPage();
  // The fake server's sign-up takes any name, as register_player does, so the
  // real route's same-name answer (packages/api/tests/same-name.test.ts) is stood in for here.
  const message = sameNameSignupMessage("Alex Smith");
  await page.route("**/api/v1/events/*/signups", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: "invalid", message, fields: [{ path: "", message }] } }) })
      : route.fallback(),
  );
  await signUp(page, id, "alex smith", "416-555-0102");

  const name = page.getByLabel("Name", { exact: true });
  const problem = page.locator("#name-problem");
  await expect(problem).toHaveText(message);
  await expect(problem).toHaveAttribute("role", "alert");
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(name).toHaveAttribute("aria-describedby", "name-problem");
  await expect(name).toBeFocused();
  // Under the Name field and above Phone, not in the form's own slot by the Sign up button.
  const [nameBox, problemBox, phoneBox] = await Promise.all([name.boundingBox(), problem.boundingBox(), page.getByLabel("Phone", { exact: true }).boundingBox()]);
  expect(problemBox!.y).toBeGreaterThan(nameBox!.y);
  expect(problemBox!.y).toBeLessThan(phoneBox!.y);
  await expect(page.locator("form [role=alert]")).toHaveCount(1);

  // Editing the name takes the refusal away.
  await name.fill("Alex Smith R");
  await expect(problem).toHaveCount(0);
  await expect(name).not.toHaveAttribute("aria-invalid", "true");
  expect(db.get(id)?.signup?.registrations ?? []).toEqual([]);
  await context.close();
});
