import { expect, test, type Page } from "@playwright/test";
import { connect, type Db } from "./fake-db";
import { addPlayer, directorWithEvent, openSignups, openSignupsTab, playerDevice, type LivesPlayer } from "./flows";

// The sign-up link as a big QR code: on the director's phone (Show QR beside
// Share) and in a corner of the bar's TV board while sign-ups are open.
// Only the public sign-up page is ever encoded, never the director link.

const TV = { width: 1920, height: 1080 };

/** Four players with one life each, as in the QA walk-through. */
const FOUR: LivesPlayer[] = [
  { name: "Marcus T.", rating: "650", lives: 1, paid: true },
  { name: "Priya S.", rating: "600", lives: 1, paid: true },
  { name: "Dev K.", rating: "650", lives: 1, paid: false },
  { name: "Omar H.", rating: "600", lives: 1, paid: true },
];

const qrPanel = (page: Page) => page.getByRole("complementary", { name: "Scan to sign up" });

/** The director key this device holds for the event. */
const directorKey = (page: Page, id: string) =>
  page.evaluate((slot) => JSON.parse(localStorage.getItem(slot) ?? "{}").key as string, `runout:t:${id}`);

test("Show QR opens the sign-up link full screen, black on white in either theme, and closes", async ({ browser, baseURL }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await openSignups(director);
  const key = await directorKey(director, id);
  expect(key).toBeTruthy();

  const show = director.getByRole("button", { name: "Show QR" });
  await show.click();
  const sheet = director.getByRole("dialog");
  await expect(sheet).toBeVisible();
  const host = new URL(baseURL ?? "http://localhost:3210").host;
  const short = `${host}/join/${id}`;

  // The event name, the code with an accessible name, and the link as text under it.
  await expect(sheet.getByRole("heading")).toBeVisible();
  const code = sheet.getByRole("img", { name: `QR code for the sign-up page, ${short}` });
  await expect(code).toBeVisible();
  await expect(sheet.getByText(short, { exact: true })).toBeVisible();

  // Only the public register page is encoded: no director key, no fragment.
  const encoded = await code.getAttribute("data-qr-text");
  expect(encoded).toBe(`${new URL(baseURL ?? "http://localhost:3210").origin}/join/${id}`);
  expect(encoded).not.toContain(key);
  expect(encoded).not.toContain("#");
  const html = await sheet.innerHTML();
  expect(html).not.toContain(key);

  // The link text can be selected and copied.
  const selectable = await sheet.getByText(short, { exact: true }).evaluate((el) => getComputedStyle(el).userSelect);
  expect(selectable).not.toBe("none");

  // Black modules on a white ground with a 4-module quiet zone, in light and in dark.
  for (const scheme of ["light", "dark"] as const) {
    await director.emulateMedia({ colorScheme: scheme });
    const colours = await code.evaluate((svg) => {
      const rect = svg.querySelector("rect");
      const path = svg.querySelector("path");
      const [, , side] = (svg.getAttribute("viewBox") ?? "").split(" ").map(Number);
      const first = /^M(\d+) (\d+)/.exec(path?.getAttribute("d") ?? "");
      return {
        ground: rect ? getComputedStyle(rect).fill : "",
        modules: path ? getComputedStyle(path).fill : "",
        side,
        firstX: Number(first?.[1]),
        firstY: Number(first?.[2]),
      };
    });
    expect(colours.ground, scheme).toBe("rgb(255, 255, 255)");
    expect(colours.modules, scheme).toBe("rgb(0, 0, 0)");
    // The first dark module is the top-left finder's corner, 4 modules in from the edge.
    expect([colours.firstX, colours.firstY]).toEqual([4, 4]);
  }
  await director.emulateMedia({ colorScheme: "light" });

  // A big Close button puts the screen back, and focus returns to Show QR.
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(show).toBeFocused();

  // Escape closes it too.
  await show.click();
  await expect(director.getByRole("dialog")).toBeVisible();
  await director.keyboard.press("Escape");
  await expect(director.getByRole("dialog")).toHaveCount(0);
});

test("a team event's Show QR encodes its public sign-up board", async ({ browser, baseURL }) => {
  const db: Db = new Map();
  const context = await browser.newContext();
  await connect(context, db);
  const page = await context.newPage();
  await page.goto("/");
  await page.getByRole("button", { name: "Team event" }).click();
  await page.getByRole("button", { name: "Create and open registration" }).click();
  await page.waitForURL(/\/team\/[a-z0-9]+$/);
  const id = page.url().split("/team/")[1];
  const key = await directorKey(page, id);
  expect(key).toBeTruthy();

  await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Show QR" }).click();
  const code = page.getByRole("dialog").getByRole("img", { name: /^QR code for the sign-up page/ });
  await expect(code).toBeVisible();
  const encoded = await code.getAttribute("data-qr-text");
  expect(encoded).toBe(`${new URL(baseURL ?? "http://localhost:3210").origin}/live/${id}`);
  expect(encoded).not.toContain(key);
});

test("the TV board shows the sign-up QR only while sign-ups are open and the event has not started", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  const tv = await playerDevice(browser, db, { viewport: TV });
  await tv.goto(`/live/${id}/board`);
  await expect(tv.getByText("Tables and next calls show here when the first round is drawn.")).toBeVisible();

  // Sign-ups not opened yet: no panel.
  await expect(qrPanel(tv)).toHaveCount(0);

  await openSignups(director);
  await expect(qrPanel(tv)).toBeVisible({ timeout: 20_000 });
  await expect(qrPanel(tv).getByText("Scan to sign up")).toBeVisible();
  const code = qrPanel(tv).getByRole("img", { name: /^QR code for the sign-up page, .+\/join\// });
  await expect(code).toBeVisible();
  const key = db.get(id)?.key ?? "";
  expect(key).toBeTruthy();
  expect(await code.getAttribute("data-qr-text")).toMatch(new RegExp(`/join/${id}$`));
  expect(await tv.content()).not.toContain(key);
  // Still one screen with no scrolling.
  expect(await tv.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true);

  // Closed again: the panel goes.
  await openSignupsTab(director);
  await director.getByRole("button", { name: "Sign-ups are open" }).click();
  await expect(director.getByRole("button", { name: "Sign-ups are closed. Tap to open" })).toBeVisible();
  await expect(qrPanel(tv)).toHaveCount(0, { timeout: 20_000 });

  // Open again, then the director starts the tournament: the panel goes for good.
  await director.getByRole("button", { name: "Sign-ups are closed. Tap to open" }).click();
  await expect(qrPanel(tv)).toBeVisible({ timeout: 20_000 });
  await director.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: /^Players/ }).click();
  for (const p of FOUR) await addPlayer(director, p);
  await director.getByRole("button", { name: `Start with ${FOUR.length} players` }).click();
  await expect(director.getByRole("heading", { name: "Round 1" })).toBeVisible();
  await expect(qrPanel(tv)).toHaveCount(0, { timeout: 20_000 });
});
