import { expect, test } from "@playwright/test";
import { addPlayer, createLivesTournament, skipDraw, tables, type LivesPlayer } from "./flows";

// Six players on two tables: two matches playing, one waiting for a table.
const PLAYERS: LivesPlayer[] = [
  { name: "Marcus T.", rating: "650", lives: 1, paid: true },
  { name: "Priya S.", rating: "560", lives: 2, paid: true },
  { name: "Dev K.", rating: "500", lives: 3, paid: true },
  { name: "Jo L.", rating: "420", lives: 4, paid: true },
  { name: "Sam R.", rating: "380", lives: 5, paid: true },
  { name: "Nina P.", rating: "530", lives: 2, paid: true },
];
const START = new Date("2026-12-17T01:00:00Z");

test("the director sees how long each match has been on its table, and long ones are flagged (#255)", async ({ page, browser }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // A fake clock that runs on its own, which the test moves forward.
  await page.clock.install({ time: START });

  const id = await createLivesTournament(page);
  for (const p of PLAYERS) await addPlayer(page, p);
  await page.getByRole("button", { name: `Start with ${PLAYERS.length} players` }).click();
  await skipDraw(page);
  await expect(tables(page)).toHaveCount(2);
  const clock = (n: number) => tables(page).nth(n).locator(".match-clock");
  const longLine = page.locator(".long-matches");

  // This phone saw both matches go on, so the times are exact.
  await expect(clock(0)).toHaveText("Under 1 min");
  await expect(clock(1)).toHaveText("Under 1 min");
  await page.clock.fastForward("12:00");
  await expect(clock(0)).toHaveText("12 min");
  await expect(longLine).toBeEmpty();
  const cardTop = async () => (await tables(page).first().boundingBox())!.y;
  const topBefore = await cardTop();

  // Past the 20 minute default the words change as well as the colour.
  await page.clock.fastForward("09:00");
  await expect(clock(0)).toHaveText("On for 21 min");
  await expect(clock(1)).toHaveText("On for 21 min");
  await expect(clock(0)).toHaveClass(/\blong\b/);
  await expect(longLine).toHaveText("2 matches running long: tables 1 and 2");
  await expect(longLine).toHaveAttribute("role", "status");
  // The line's room was kept, so the cards didn't move down under a finger when it appeared.
  expect(await cardTop()).toBe(topBefore);

  // A reload keeps the times.
  await page.reload();
  await expect(clock(0)).toHaveText("On for 21 min");

  // A result clears that table's time: the waiting match goes on and starts from zero.
  await tables(page).first().locator("button.player").first().click();
  await page.getByRole("button", { name: /^Confirm .* wins$/ }).click();
  await skipDraw(page);
  await expect(clock(0)).toHaveText("Under 1 min");
  await expect(clock(1)).toHaveText("On for 21 min");
  await expect(longLine).toHaveText("1 match running long: table 2");
  // Undoing the result gives the first match its time back.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(clock(0)).toHaveText("On for 21 min");

  // A higher limit takes effect at once and stays on this device.
  const savedEvent = () => page.evaluate((key) => JSON.stringify(JSON.parse(localStorage.getItem(key) ?? "{}").t), `runout:t:${id}`);
  const eventBefore = await savedEvent();
  await page.getByRole("button", { name: "Payouts" }).click();
  const limit = page.getByLabel("Flag a match after (min)");
  await expect(limit).toHaveValue("20");
  await limit.fill("2");
  await limit.blur();
  await expect(page.locator("p[role=alert]")).toHaveText("Pick between 5 and 240 minutes.");
  // The error is tied to the field, so a screen reader reads it with the field.
  await expect(limit).toHaveAttribute("aria-invalid", "true");
  await expect(limit).toHaveAccessibleDescription("Pick between 5 and 240 minutes.");
  await expect(limit).toHaveValue("20");
  await limit.fill("30");
  await limit.blur();
  await expect(page.locator("p[role=alert]")).toHaveCount(0);
  await expect(limit).not.toHaveAttribute("aria-invalid", /.*/);
  await page.getByRole("button", { name: "Round", exact: true }).click();
  await expect(clock(0)).toHaveText("21 min");
  await expect(clock(0)).not.toHaveClass(/\blong\b/);
  await expect(longLine).toBeEmpty();
  // The limit is a setting of this phone: the event itself didn't change.
  expect(await page.evaluate(() => localStorage.getItem("runout:long-match-min"))).toBe("30");
  expect(await savedEvent()).toBe(eventBefore);

  // The public live view shows no times: they belong to the director's phone.
  const live = await page.context().newPage();
  await live.goto(`/live/${id}`);
  await expect(tables(live)).toHaveCount(2);
  await expect(live.locator(".match-clock")).toHaveCount(0);
  await live.close();

  // A second director device starts counting when it first sees the matches, and says "about".
  const [slot, index, now] = await page.evaluate((key) => [localStorage.getItem(key)!, localStorage.getItem("runout:index")!, Date.now()], `runout:t:${id}`);
  const other = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await other.clock.install({ time: now });
  const second = await other.newPage();
  await second.goto("/");
  await second.evaluate(
    ([k, s, i]) => {
      localStorage.setItem(k, s);
      localStorage.setItem("runout:index", i);
    },
    [`runout:t:${id}`, slot, index],
  );
  await second.goto(`/t/${id}`);
  const secondClock = tables(second).first().locator(".match-clock");
  await expect(secondClock).toHaveText("Seen just now");
  await second.clock.fastForward("12:00");
  await expect(secondClock).toHaveText("About 12 min");
  await other.close();

  expect(errors).toEqual([]);
});
