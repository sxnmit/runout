import { expect, test, type Locator } from "@playwright/test";
import { addPlayer, createLivesTournament, seeded, skipDraw, tables, type LivesPlayer } from "./flows";

// Ratings chosen to hit every row of the lives chart, plus one unrated player.
const PLAYERS: LivesPlayer[] = [
  { name: "Marcus T.", rating: "650", lives: 1, paid: true },
  { name: "Priya S.", rating: "560", lives: 2, paid: true },
  { name: "Dev K.", rating: "500", lives: 3, paid: true },
  { name: "Jo L.", rating: "420", lives: 4, paid: false },
  { name: "Sam R.", rating: "380", lives: 5, paid: true },
  { name: "Alex W.", rating: "", lives: 3, paid: true },
  { name: "Nina P.", rating: "530", lives: 2, paid: true },
  { name: "Chris D.", rating: "459", lives: 4, paid: true },
  { name: "Omar H.", rating: "600", lives: 1, paid: true },
];

test("a lives tournament runs from sign-up to payouts", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  const id = await createLivesTournament(page);

  // A rating is expected unless the director says the player has none.
  await page.getByLabel("Name").fill("No Rating Yet");
  await page.getByRole("button", { name: "Add player" }).click();
  await expect(page.locator("form [role=alert]")).toContainText("Enter a Fargo rating");
  // The counter works by tapping or by typing, and never goes below 1.
  await page.getByRole("button", { name: "Don't have a Fargo rating?" }).click();
  const lives = page.getByLabel("Lives", { exact: true });
  await expect(lives).toHaveValue("3");
  await page.getByRole("button", { name: "One more life" }).click();
  await page.getByRole("button", { name: "One more life" }).click();
  await expect(lives).toHaveValue("5");
  for (let i = 0; i < 6; i++) await page.getByRole("button", { name: "One less life" }).click();
  await expect(lives).toHaveValue("1");
  await lives.fill("");
  await page.getByRole("button", { name: "Add player" }).click();
  await expect(page.locator("form [role=alert]")).toHaveText("Lives must be at least 1");
  await lives.fill("7");
  await page.getByRole("button", { name: "Add player" }).click();
  const typed = page.locator(".person", { hasText: "No Rating Yet" });
  await expect(typed.locator(".balls")).toHaveAttribute("aria-label", "7 lives");
  await typed.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(typed).toHaveCount(0);

  for (const p of PLAYERS) await addPlayer(page, p);
  const totalLives = PLAYERS.reduce((s, p) => s + p.lives, 0);

  await page.getByRole("button", { name: `Start with ${PLAYERS.length} players` }).click();
  await expect(page.getByRole("heading", { name: "Round 1" })).toBeVisible();
  // The draw plays first: every name is shown in the deck before anything is shuffled.
  const draw = page.getByRole("region", { name: "Round 1 draw" });
  await expect(draw.getByText("9 players in the deck. Check your name is here.")).toBeVisible();
  for (const p of PLAYERS) await expect(draw.getByText(p.name, { exact: true })).toBeVisible();
  await skipDraw(page);
  // Two tables in play, and with nine players exactly one bye.
  await expect(tables(page)).toHaveCount(2);
  await expect(page.getByText(/^Bye this round: /)).toBeVisible();

  // A tap alone changes nothing until it is confirmed.
  await tables(page).first().locator("button.player").first().click();
  await expect(page.getByRole("button", { name: /^Confirm .* wins$/ })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: /^Confirm/ })).toHaveCount(0);

  const rng = seeded(11);
  let games = 0;
  let undone = false;
  while (true) {
    await skipDraw(page);
    if ((await tables(page).count()) === 0) break;
    const card = tables(page).nth(Math.floor(rng() * (await tables(page).count())));
    const before = await page.locator(".content").innerText();
    await card.locator("button.player").nth(Math.floor(rng() * 2)).click();
    await page.getByRole("button", { name: /^Confirm .* wins$/ }).click();
    games++;
    if (games === 6 && !undone) {
      // Undo puts the round back exactly as it was.
      await page.getByRole("button", { name: "Undo" }).click();
      await expect(page.locator(".content")).toHaveText(before, { useInnerText: true });
      undone = true;
      games--;
    }
    expect(games).toBeLessThan(200);
  }

  await expect(page.getByRole("heading", { name: "Final" })).toBeVisible();
  const winner = await page.locator(".banner .title").innerText();
  expect(PLAYERS.map((p) => p.name)).toContain(winner);
  // One life is lost per game and the winner keeps at least one.
  expect(games).toBeLessThan(totalLives);
  expect(games).toBeGreaterThanOrEqual(totalLives - 5);

  await page.getByRole("button", { name: "Payouts" }).click();
  // The cut starts at $5 a player without being set.
  await expect(page.getByLabel("Your cut each ($)")).toHaveValue("5");
  // 9 x $30 = $270, minus 9 x $5 = $225 prize pool, split 70/30 by default (rounded).
  await expect(page.locator(".money", { hasText: "1st place" })).toContainText("$158");
  await expect(page.locator(".money", { hasText: "2nd place" })).toContainText("$67");
  await expect(page.getByText("Still owing: Jo L.")).toBeVisible();

  // The public live view shows the same result.
  const live = await context.newPage();
  await live.goto(`/live/${id}`);
  await expect(live.locator(".banner .title")).toHaveText(winner);
  await expect(live.getByRole("button", { name: /Confirm|Undo|Add player/ })).toHaveCount(0);

  // Anyone who missed a draw can look it up afterwards, and watch it again.
  await expect(live.getByText("How each round was drawn")).toBeVisible();
  const roundOne = live.locator("details", { hasText: "Round 1 draw" }).last();
  await roundOne.locator("summary").click();
  await expect(roundOne.getByText("9 players shuffled by the app")).toBeVisible();
  await expect(roundOne.getByText("Match 4", { exact: true })).toBeVisible();
  await expect(roundOne.getByText("Bye", { exact: true })).toBeVisible();
  await roundOne.getByRole("button", { name: "Watch it again" }).click();
  const replay = live.getByRole("region", { name: "Round 1 draw" });
  await expect(replay.getByText("Match 4", { exact: true })).toBeVisible({ timeout: 10_000 });
  await replay.getByRole("button", { name: "Skip" }).click();
  await expect(live.locator(".banner .title")).toHaveText(winner);

  expect(errors).toEqual([]);
});

test("a late player can be added after the start, and the wrong link is handled", async ({ page }) => {
  const id = await createLivesTournament(page);
  for (const p of PLAYERS.slice(0, 4)) await addPlayer(page, p);
  await page.getByRole("button", { name: "Start with 4 players" }).click();
  await expect(page.getByRole("heading", { name: "Round 1" })).toBeVisible();

  // Let the whole draw play: deck, face down, shuffle, then two matches dealt card by card.
  const draw = page.getByRole("region", { name: "Round 1 draw" });
  await expect(draw.getByText("4 players in the deck. Check your name is here.")).toBeVisible();
  await expect(draw.getByText("Cards turned face down.")).toBeVisible();
  await expect(draw.getByText("Shuffling.")).toBeVisible();
  await expect(draw.getByText("Match 2", { exact: true })).toBeVisible();
  await expect(draw.locator(".slot-row .pcard:not(.empty)")).toHaveCount(4, { timeout: 10_000 });
  const firstMatch = await draw.locator(".slot-row").first().locator(".pcard-face").allInnerTexts();
  // It gives way to the tables on its own, and the first two cards dealt are on table 1.
  await expect(tables(page)).toHaveCount(2, { timeout: 15_000 });
  await expect(draw).toHaveCount(0);
  for (const name of firstMatch) await expect(tables(page).first()).toContainText(name);
  // The director can look the draw up afterwards too.
  await expect(page.getByText("How each round was drawn")).toBeVisible();

  // After the first draw nobody can be removed, but someone who arrives late can be added.
  await page.getByRole("button", { name: /^Players/ }).click();
  await expect(page.locator(".person")).toHaveCount(4);
  await expect(page.getByRole("button", { name: "Remove", exact: true })).toHaveCount(0);
  await expect(page.getByText("Add a late player")).toBeVisible();
  await expect(page.getByText("They sit out round 1 and are in the next draw.")).toBeVisible();
  await addPlayer(page, PLAYERS[4]);
  await expect(page.locator(".person")).toHaveCount(5);
  // The round in play is untouched: still two matches, and the late player is in neither.
  await page.getByRole("button", { name: /^Round/ }).click();
  await expect(tables(page)).toHaveCount(2);
  for (const table of await tables(page).all()) await expect(table).not.toContainText(PLAYERS[4].name);
  await page.getByRole("button", { name: /^Players/ }).click();

  // A player in a live match cannot be knocked out by hand.
  await page.getByRole("button", { name: "Remove a life from Marcus T." }).click();
  await expect(page.getByRole("status")).toHaveText("Finish this player's current match first");

  // A lives tournament opened through the team route explains itself.
  await page.goto(`/team/${id}`);
  await expect(page.getByText("This link opens a different kind of event.")).toBeVisible();
  await page.getByRole("link", { name: "Open it the right way" }).click();
  await expect(page.getByRole("heading", { name: "Round 1" })).toBeVisible();
});

test("unknown links fail politely", async ({ page }) => {
  await page.goto("/t/doesnotexist");
  await expect(page.getByText("This event isn't saved on this device.")).toBeVisible();
  const response = await page.goto("/no/such/page");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Nothing here" })).toBeVisible();
});

test("a change the phone cannot store is called out, not hidden", async ({ page }) => {
  await createLivesTournament(page);
  await addPlayer(page, PLAYERS[0]);
  await expect(page.locator("header .live-dot")).not.toHaveText("Not saved");

  // From here the browser refuses every write, as it does when storage is full.
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    };
  });
  await addPlayer(page, PLAYERS[1]);
  await expect(page.getByRole("status")).toHaveText("This phone could not save that change. Keep the app open and free up storage.");
  await expect(page.locator("header .live-dot")).toHaveText("Not saved");
  // The change is still on screen, so the night can go on while the director sorts it out.
  await expect(page.locator(".person")).toHaveCount(2);

  // A new event is refused outright, since it would vanish on the next screen.
  await page.goto("/");
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    };
  });
  await page.getByRole("button", { name: "Create and add players" }).click();
  await expect(page.locator("form [role=alert]")).toContainText("This phone could not save the event.");
  await expect(page).toHaveURL(/\/$/);
});

<<<<<<< HEAD
test("run it again next week: same settings, a new event, and last time's players in one tap", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready);

  // Last week's event, with settings changed from the defaults.
  await page.getByLabel("Name").fill("Friday 9-Ball Lives");
  await page.getByLabel("Date").fill("2030-01-03");
  await page.getByLabel("Entry fee ($)").fill("25");
  await page.getByLabel("Tables").fill("3");
  await page.getByRole("button", { name: "Create and add players" }).click();
  await page.waitForURL(/\/t\/[a-z0-9]+$/);
  const oldId = page.url().split("/t/")[1];
  await addPlayer(page, PLAYERS[0]);
  await addPlayer(page, PLAYERS[1]);
  await addPlayer(page, PLAYERS[2]);
  await addPlayer(page, { ...PLAYERS[5], lives: 5 });
  // No "Last time" list on an event made from scratch.
  await expect(page.getByRole("region", { name: "Last time" })).toHaveCount(0);
  await page.getByRole("button", { name: "Payouts" }).click();
  await page.getByLabel("Your cut each ($)").fill("4");
  await page.getByLabel("1st gets (%)").fill("65");
  await page.getByLabel("1st gets (%)").blur();
  await page.getByRole("button", { name: "Deposit needed to hold a spot", exact: true }).click();
  await page.getByRole("button", { name: /^Players/ }).click();
  await page.getByRole("button", { name: "Start with 4 players" }).click();
  await skipDraw(page);
  const oldBefore = await page.evaluate((id) => localStorage.getItem(`runout:t:${id}`), oldId);

  // From the home screen's list.
  await page.goto("/");
  await page.getByRole("button", { name: "Run again: Friday 9-Ball Lives" }).click();
  await page.waitForURL(/\/t\/[a-z0-9]+$/);
  const newId = page.url().split("/t/")[1];
  expect(newId).not.toBe(oldId);

  const stored = await page.evaluate(
    ([a, b]) => [localStorage.getItem(`runout:t:${a}`), localStorage.getItem(`runout:t:${b}`)],
    [oldId, newId],
  );
  const [oldNow, fresh] = stored.map((s) => JSON.parse(s ?? "null"));
  // The old event itself is exactly as it was (its sync fields may have moved on).
  expect(oldNow.t).toEqual(JSON.parse(oldBefore ?? "null").t);
  expect(fresh.key).not.toBe(oldNow.key);
  expect(fresh.t.seed).not.toBe(oldNow.t.seed);
  expect([fresh.t.name, fresh.t.date, fresh.t.entryFee, fresh.t.houseFee, fresh.t.firstPct, fresh.t.tables, fresh.t.depositToHold]).toEqual([
    "Friday 9-Ball Lives",
    "2030-01-10",
    25,
    4,
    65,
    3,
    true,
  ]);
  expect([fresh.t.status, fresh.t.players, fresh.t.matches, fresh.t.draws]).toEqual(["setup", [], [], []]);

  // The new event opens on its Players tab, with last time's players by name and rating only.
  const last = page.getByRole("region", { name: "Last time" });
  await expect(last).toBeVisible();
  await expect(last.locator(".list-row")).toHaveCount(4);
  await expect(last.locator(".list-row", { hasText: "Marcus T." })).toContainText("650");
  await expect(last.locator(".list-row", { hasText: "Alex W." })).toContainText("No rating");
  await expect(page.locator(".person")).toHaveCount(0);

  // It keeps working with no connection.
  await expect
    .poll(() => page.evaluate(async () => Boolean(await caches.match(window.location.pathname))))
    .toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(last).toBeVisible();

  // One tap adds one player, with lives from the chart, not paid.
  await last.getByRole("button", { name: "Add Marcus T." }).click();
  const marcus = page.locator(".person", { hasText: "Marcus T." });
  await expect(marcus.locator(".ball")).toHaveCount(1);
  await expect(marcus.getByRole("button", { name: "Not paid" })).toBeVisible();
  await expect(last.locator(".list-row", { hasText: "Marcus T." })).toContainText("Added");

  // A name already in the list is never added twice: typed by hand, then Add all.
  await page.getByLabel("Name").fill("priya s.");
  await page.getByLabel("Fargo rating").fill("560");
  await page.getByRole("button", { name: "Add player" }).click();
  await expect(page.locator(".person")).toHaveCount(2);
  await last.getByRole("button", { name: "Add all 2" }).click();
  await expect(page.locator(".person")).toHaveCount(4);
  await expect(page.locator(".person", { hasText: /priya/i })).toHaveCount(1);
  // Unrated: the chart's 3, not the 5 Alex had last time.
  await expect(page.locator(".person", { hasText: "Alex W." }).locator(".ball")).toHaveCount(3);
  await expect(page.locator(".person", { hasText: "Dev K." }).locator(".ball")).toHaveCount(3);
  await expect(last).toContainText("Everyone from last time is in the player list.");
  await expect(last.getByRole("button", { name: /^Add/ })).toHaveCount(0);

  // Only during setup.
  await page.getByRole("button", { name: "Start with 4 players" }).click();
  await skipDraw(page);
  await page.getByRole("button", { name: /^Players/ }).click();
  await expect(last).toHaveCount(0);

  // The Payouts tab offers it too.
  await page.getByRole("button", { name: "Payouts" }).click();
  await expect(page.getByRole("button", { name: "Run again", exact: true })).toBeVisible();

  expect(errors).toEqual([]);
});
=======
// #271: a name too long for its card was cut off at both ends on the draw. It now wraps to a
// second line and, only if it is longer than that, ends in an ellipsis. Its start always shows
// and every card keeps the same height. A first name that fits the card never breaks inside the
// word (UI QA on #273 saw "Bartholome / w" in the live view at 1440 px).
const LONG_NAME = "Zoë Charlie-Testname Longerthanusual";
const FIRST_NAME_FITS = "Bartholomew Fitzgerald-Montgomery Abernathy";
for (const width of [500, 1280]) {
  test(`a long name on the draw's cards shows from its start, at ${width} px`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 900 });
    const id = await createLivesTournament(page);
    const entrants = [{ name: LONG_NAME, rating: "", lives: 3, paid: true }, { name: FIRST_NAME_FITS, rating: "", lives: 3, paid: true }, PLAYERS[0]];
    for (const p of entrants) await addPlayer(page, p);
    await page.getByRole("button", { name: "Start with 3 players" }).click();

    const check = async (draw: Locator) => {
      // Measure once the cards have stopped moving: a card mid-deal or mid-turn has a skewed box.
      await draw.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => undefined))));
      for (const text of [LONG_NAME, FIRST_NAME_FITS]) {
        const name = draw.locator(".pcard-name", { hasText: text }).first();
        await expect(name).toBeVisible();
        const fit = await name.evaluate((el) => {
          const face = el.parentElement!.getBoundingClientRect();
          const box = el.getBoundingClientRect();
          const lineHeight = parseFloat(getComputedStyle(el).lineHeight);
          return {
            inside: box.left >= face.left - 0.5 && box.right <= face.right + 0.5 && box.top >= face.top && box.bottom <= face.bottom,
            noSideways: el.scrollWidth <= el.clientWidth,
            lines: Math.round(box.height / lineHeight),
          };
        });
        expect(fit, text).toEqual({ inside: true, noSideways: true, lines: 2 });
      }
      // The first word of this name fits the card, so it sits on one line, unbroken.
      const firstWordLines = await draw
        .locator(".pcard-name", { hasText: FIRST_NAME_FITS })
        .first()
        .evaluate((el) => {
          const range = document.createRange();
          range.setStart(el.firstChild!, 0);
          range.setEnd(el.firstChild!, (el.textContent ?? "").indexOf(" "));
          return range.getClientRects().length;
        });
      expect(firstWordLines).toBe(1);
      const heights = await draw.locator(".pcard:not(.empty)").evaluateAll((cards) => [...new Set(cards.map((c) => c.getBoundingClientRect().height))]);
      expect(heights).toHaveLength(1);
    };

    // While everyone checks their name, then again once it is dealt into its slot.
    const draw = page.getByRole("region", { name: "Round 1 draw" });
    await expect(draw.getByText("3 players in the deck. Check your name is here.")).toBeVisible();
    await check(draw);
    await expect(draw.locator(".slot-row .pcard:not(.empty)")).toHaveCount(3, { timeout: 10_000 });
    await check(draw);

    // The public live view is wider on a laptop (its deck spans the page), and plays the fresh draw too.
    const live = await context.newPage();
    await live.setViewportSize({ width, height: 900 });
    await live.goto(`/live/${id}`);
    const liveDraw = live.getByRole("region", { name: "Round 1 draw" });
    await expect(liveDraw.getByText("3 players in the deck. Check your name is here.")).toBeVisible({ timeout: 10_000 });
    await check(liveDraw);
  });
}
>>>>>>> 8594d1a71eb2195e9eb755fe44cf97423b1636e3
