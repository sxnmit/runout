import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import type { Db } from "./fake-db";
import { addPlayer, directorWithEvent, openSignups, openSignupsTab, playerDevice, signUp, skipDraw } from "./flows";

// The director's results export (issue #257): a games list and the standings as
// CSV files, and a summary to copy. Files are made in the browser from the
// director's copy; the Fargo ID comes from the sign-up list.

const nav = (page: Page, name: string | RegExp) => page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name });
const results = (page: Page) => page.getByRole("region", { name: "Results" });

/** Clicks a download button and returns the file's name and text. */
async function downloadFrom(page: Page, button: string) {
  const [file] = await Promise.all([page.waitForEvent("download"), results(page).getByRole("button", { name: button }).click()]);
  const path = await file.path();
  return { name: file.suggestedFilename(), text: await readFile(path, "utf8") };
}

// A name a spreadsheet would run as a formula, with a comma, quotes and an accent.
const TRICKY = '=SUM(1+1), "Ace" Zoë';

test("the director downloads the games list and standings and copies a summary", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await director.context().grantPermissions(["clipboard-read", "clipboard-write"]);

  // One player signs up with a Fargo ID, phone and email; one is added by hand.
  await openSignups(director);
  const player = await playerDevice(browser, db);
  await signUp(player, id, "Ann Lee", "(416) 555-0199", { email: "ann@example.com", rating: "640", fargoId: "12410" });
  await expect(player.getByRole("status")).toContainText("You're in");
  await openSignupsTab(director);
  const row = director.locator(".person", { hasText: "Ann Lee" });
  await expect(row).toBeVisible({ timeout: 12_000 });
  await row.getByRole("button", { name: "Add to players" }).click();
  await expect(row).toContainText("In the player list");
  await nav(director, /^Players/).click();
  await addPlayer(director, { name: TRICKY, rating: "380", lives: 5, paid: true });

  // Before the start there is nothing to export.
  await nav(director, "Payouts").click();
  await expect(director.getByText("Your cut", { exact: true })).toBeVisible();
  await expect(results(director)).toHaveCount(0);

  await nav(director, /^Players/).click();
  await director.getByRole("button", { name: "Start with 2 players" }).click();
  await skipDraw(director);

  // While running, the Payouts tab has the panel with no games yet.
  await nav(director, "Payouts").click();
  await expect(results(director)).toContainText("0 games so far");
  await expect(results(director)).toContainText("round 1 under way, 2 of 2 players still in.");

  // Ann has one life: the one match ends the event.
  await nav(director, "Round").click();
  await director.locator("section.card[aria-label='Table 1'] button.player", { hasText: "Ace" }).click();
  await director.getByRole("button", { name: /^Confirm .* wins$/ }).click();
  await expect(director.locator(".banner")).toBeVisible();

  // The finished Round tab shows the panel too.
  await expect(results(director)).toBeVisible();
  await expect(results(director).getByRole("button", { name: "Download games list (CSV)" })).toBeEnabled();
  const games = await downloadFrom(director, "Download games list (CSV)");
  expect(games.name).toMatch(/^9-ball-lives-\d{4}-\d{2}-\d{2}-games\.csv$/);
  const lines = games.text.replace(/^﻿/, "").trimEnd().split("\r\n");
  expect(lines[0]).toBe("Date,Round,Table,Player A,Player B,Winner,Player A Fargo ID,Player B Fargo ID");
  // Exactly one game. The tricky name is quoted and starts with a quote mark, so it stays text.
  expect(lines).toHaveLength(2);
  const quoted = '"\'=SUM(1+1), ""Ace"" Zoë"';
  expect(lines[1]).toMatch(/^\d{4}-\d{2}-\d{2},1,1,/);
  expect(lines[1]).toContain(`,${quoted},`);
  expect(lines[1].split(",").filter((cell) => cell === "12410")).toHaveLength(1);
  // The winner column names the player who won.
  expect(lines[1]).toMatch(new RegExp(`,${quoted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")},(12410,|,12410)$`));

  // The standings, from the Payouts tab.
  await nav(director, "Payouts").click();
  const table = await downloadFrom(director, "Download standings (CSV)");
  expect(table.name).toMatch(/^9-ball-lives-\d{4}-\d{2}-\d{2}-standings\.csv$/);
  expect(table.text.replace(/^﻿/, "")).toBe(`Place,Name,Lives left,Rating\r\n1,${quoted},5,380\r\n2,Ann Lee,0,640\r\n`);

  // No phone, email or payment in either file.
  for (const text of [games.text, table.text]) {
    for (const secret of ["555", "0199", "ann@example.com", "$", "aid"]) expect(text).not.toContain(secret);
  }

  // The summary, copied for a group chat.
  await results(director).getByRole("button", { name: "Copy summary" }).click();
  await expect(director.getByRole("status").filter({ hasText: "Summary copied" })).toHaveText("Summary copied");
  const summary = await director.evaluate(() => navigator.clipboard.readText());
  expect(summary).toMatch(/^9-Ball Lives, [A-Z][a-z]{2} \d{1,2}: 1st =SUM\(1\+1\), "Ace" Zoë, 2nd Ann Lee, 2 players\.$/);
  await expect(results(director)).toContainText(summary);
});
