import { expect, test, type Page } from "@playwright/test";

const SECTIONS = ["Floor", "Tabs", "Menu", "Revenue", "Admin"];
const ADMIN = ["Tables", "Rates", "Staff", "Settings"];

const nav = (page: Page) => page.getByRole("navigation", { name: "Sections" });
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });

test("the venue app opens on the floor", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/floor$/);
  await expect(heading(page, "Floor")).toBeVisible();
  await expect(page.getByRole("link", { name: "Runout home" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Theme/ })).toBeVisible();
});

test("every section opens from the tab bar on a phone", async ({ page }) => {
  await page.goto("/floor");
  for (const name of SECTIONS) {
    const link = nav(page).getByRole("link", { name, exact: true });
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/${name.toLowerCase()}$`));
    await expect(heading(page, name)).toBeVisible();
    await expect(link).toHaveAttribute("aria-current", "page");
  }
  // On a phone Admin's pages are on the Admin page, not in the tab bar.
  await expect(nav(page).getByRole("link", { name: "Rates" })).toBeHidden();
});

test("every Admin page opens from Admin and links back", async ({ page }) => {
  for (const name of ADMIN) {
    await page.goto("/admin");
    await page.getByRole("navigation", { name: "Admin" }).getByRole("link", { name }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/${name.toLowerCase()}$`));
    await expect(heading(page, name)).toBeVisible();
    await expect(nav(page).getByRole("link", { name: "Admin", exact: true })).toHaveAttribute("aria-current", "page");
    await page.getByRole("link", { name: "‹ Admin" }).click();
    await expect(heading(page, "Admin")).toBeVisible();
  }
});

test("on a tablet the sidebar lists Admin's pages", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto("/floor");
  await nav(page).getByRole("link", { name: "Rates" }).click();
  await expect(heading(page, "Rates")).toBeVisible();
  await expect(nav(page).getByRole("link", { name: "Rates" })).toHaveAttribute("aria-current", "page");
});

test("an unknown address says so", async ({ page }) => {
  const res = await page.goto("/nowhere");
  expect(res?.status()).toBe(404);
  await expect(heading(page, "Nothing here")).toBeVisible();
  await page.getByRole("link", { name: "Go to Floor" }).click();
  await expect(heading(page, "Floor")).toBeVisible();
});

// The venue routes (slice 5) are mounted, and off in a build without the
// server's settings: they answer use-legacy, never a pass, and nothing is cached.
test("the venue routes answer use-legacy when the server is not set up", async ({ request }) => {
  const res = await request.post("/api/v1/venues", { data: { name: "Hall", timezone: "UTC" } });
  expect(res.status()).toBe(503);
  expect(res.headers()["cache-control"]).toBe("no-store");
  expect((await res.json()).error.code).toBe("use-legacy");
});
