import { expect, test, type Browser, type Page } from "@playwright/test";
import type { Registration } from "@runout/domain/signup";
import { connect, type Db, type Options } from "./fake-db";

// The public live view of a lives event before the start (#86): it says where
// sign-up really stands and, while it takes players, gets them to the form in
// one tap. The database is the in-memory stand-in in fake-db.ts.

async function directorWithEvent(browser: Browser, db: Db, opts: Options = {}) {
  const context = await browser.newContext();
  await connect(context, db, opts);
  const page = await context.newPage();
  await page.goto("/");
  await page.getByRole("button", { name: "Create and add players" }).click();
  await page.waitForURL(/\/t\/[a-z0-9]+$/);
  const id = page.url().split("/t/")[1];
  // The event has to reach the database before anyone can open its live view.
  await expect(page.locator("header .live-dot")).toHaveText("Live");
  return { page, id };
}

/** Where the page asks about sign-ups: the server's summary route when it takes them, signup_info when it doesn't. */
const signupQuestion = (opts: Options) => (opts.server ? /\/api\/v1\/events\/[^/]+\/signup$/ : "**/rest/v1/rpc/signup_info");

async function playerOn(browser: Browser, db: Db, id: string, opts: Options = {}) {
  const context = await browser.newContext();
  await connect(context, db, opts);
  const page = await context.newPage();
  // Before the start the page asks the database about sign-ups; wait for the answer, so what is checked is what it says after.
  const answered = page.waitForResponse(signupQuestion(opts));
  await page.goto(`/live/${id}`);
  await answered;
  return page;
}

const signedUp = (n: number, name: string): Registration => ({
  id: `reg-${n}`,
  playerId: `player-${n}`,
  name,
  phone: `416-555-010${n}`,
  email: null,
  fargoId: null,
  fargoRating: null,
  skill: null,
  status: "confirmed",
  at: n,
});

/** Sets sign-ups in the stand-in database, as the director's Sign-ups tab would. */
function setSignups(db: Db, id: string, open: boolean, cap: number | null, registrations: Registration[] = []) {
  const row = db.get(id);
  if (!row) throw new Error("the event never reached the database");
  row.signup = { open, cap, registrations };
}

const badge = (page: Page) => page.locator("header .live-dot");
const signUpLink = (page: Page) => page.getByRole("link", { name: /^(Sign up|Join the waiting list)$/ });
const neverClaimsOpen = async (page: Page) => {
  await expect(page.getByText(/sign-ups? (is|are) open/i)).toHaveCount(0);
  await expect(signUpLink(page)).toHaveCount(0);
};

async function addPlayer(page: Page, name: string) {
  await page.getByLabel("Name").fill(name);
  const noRating = page.getByRole("button", { name: "Don't have a Fargo rating?" });
  if (await noRating.isVisible()) await noRating.click();
  await page.getByRole("button", { name: "Add player" }).click();
  await expect(page.locator(".person", { hasText: name })).toBeVisible();
}

test("with sign-ups never opened, the live view says nothing about signing up", async ({ browser }) => {
  const db: Db = new Map();
  const { id } = await directorWithEvent(browser, db);
  const player = await playerOn(browser, db, id);

  await expect(player.getByText("Stay on this page to watch the round 1 draw when play starts.")).toBeVisible();
  await expect(badge(player)).toHaveText("Starting soon");
  await expect(player.getByText("Players (0)")).toBeVisible();
  await expect(player.getByText("No players yet.")).toBeVisible();
  await neverClaimsOpen(player);
  await expect(player.getByText("Sign-ups are closed")).toHaveCount(0);
  // The note for the director shows on the director's device only.
  await expect(player.getByText(/Only you see this/)).toHaveCount(0);
});

test("with sign-ups open, a player gets from the live link to the form in one tap", async ({ browser }) => {
  const db: Db = new Map();
  const { id } = await directorWithEvent(browser, db);
  setSignups(db, id, true, 16, [signedUp(1, "Ann Lee"), signedUp(2, "Ben Ortiz")]);
  const player = await playerOn(browser, db, id);

  await expect(badge(player)).toHaveText("Sign-up open");
  // The title is a heading, for screen readers that move by heading. The cap counts online sign-ups only.
  await expect(player.getByRole("heading", { name: "Sign-ups are open" })).toBeVisible();
  await expect(player.getByText("14 of 16 online spots left.")).toBeVisible();
  await player.getByRole("link", { name: "Sign up", exact: true }).click();
  await player.waitForURL(new RegExp(`/join/${id}$`));
  await expect(player.getByLabel("Name", { exact: true })).toBeVisible();
  await expect(player.getByRole("button", { name: "Sign up", exact: true })).toBeVisible();
});

test("with no limit on spots, the live view counts who has signed up", async ({ browser }) => {
  const db: Db = new Map();
  const { id } = await directorWithEvent(browser, db);
  setSignups(db, id, true, null, [signedUp(1, "Ann Lee")]);
  const player = await playerOn(browser, db, id);

  await expect(player.getByText("1 signed up online so far.")).toBeVisible();
  await expect(player.getByRole("link", { name: "Sign up", exact: true })).toHaveAttribute("href", `/join/${id}`);
});

test("with the field full, the live view offers the waiting list", async ({ browser }) => {
  const db: Db = new Map();
  const { id } = await directorWithEvent(browser, db);
  setSignups(db, id, true, 2, [signedUp(1, "Ann Lee"), signedUp(2, "Ben Ortiz")]);
  const player = await playerOn(browser, db, id);

  await expect(badge(player)).toHaveText("Waiting list open");
  await expect(player.getByRole("heading", { name: "Online spots are full" })).toBeVisible();
  await expect(player.getByText("You can still join the waiting list. The host will contact you if a spot opens up.")).toBeVisible();
  await expect(player.getByRole("link", { name: "Sign up", exact: true })).toHaveCount(0);
  await player.getByRole("link", { name: "Join the waiting list" }).click();
  await player.waitForURL(new RegExp(`/join/${id}$`));
  await expect(player.getByRole("button", { name: "Join the waiting list" })).toBeVisible();
});

test("with sign-ups closed, the live view says so and offers no way to sign up", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  setSignups(db, id, false, 16, [signedUp(1, "Ann Lee")]);
  const player = await playerOn(browser, db, id);

  await expect(badge(player)).toHaveText("Sign-up closed");
  await expect(player.getByRole("heading", { name: "Sign-ups are closed" })).toBeVisible();
  await expect(player.getByText("Ask the host if you'd like to play.")).toBeVisible();
  await neverClaimsOpen(player);
  await expect(player.getByText(/Only you see this/)).toHaveCount(0);

  // On the director's own phone the same page says how to let players in.
  await director.goto(`/live/${id}`);
  await expect(director.getByText(/Only you see this: sign-ups aren't open/)).toBeVisible();
  // The link opens the tab it names.
  await director.getByRole("link", { name: "Open them in the Sign-ups tab" }).click();
  await director.waitForURL(new RegExp(`/t/${id}\\?tab=signups$`));
  await expect(director.getByRole("button", { name: "Sign-ups are closed. Tap to open" })).toBeVisible();
});

test("a player already on the live view sees sign-ups open, and close, without reloading", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  const player = await playerOn(browser, db, id);
  await expect(badge(player)).toHaveText("Starting soon");

  await director.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Sign-ups" }).click();
  await director.getByRole("button", { name: "Sign-ups are closed. Tap to open" }).click();
  await expect(director.getByRole("button", { name: "Sign-ups are open" })).toBeVisible();
  await expect(player.getByRole("link", { name: "Sign up", exact: true })).toBeVisible({ timeout: 12_000 });
  await expect(badge(player)).toHaveText("Sign-up open");

  await director.getByRole("button", { name: "Sign-ups are open" }).click();
  await expect(director.getByRole("button", { name: "Sign-ups are closed. Tap to open" })).toBeVisible();
  await expect(player.getByText("Sign-ups are closed")).toBeVisible({ timeout: 12_000 });
  await neverClaimsOpen(player);
});

test("once play starts, the live view drops sign-up even if it was left open", async ({ browser }) => {
  test.slow();
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await addPlayer(director, "Ann");
  await addPlayer(director, "Ben");
  setSignups(db, id, true, 16);
  const player = await playerOn(browser, db, id);
  await expect(player.getByRole("link", { name: "Sign up", exact: true })).toBeVisible();

  await director.getByRole("button", { name: "Start with 2 players" }).click();
  await expect(player.locator("section.card[aria-label='Table 1']")).toBeVisible({ timeout: 30_000 });
  await expect(badge(player)).toHaveText("Live");
  await expect(player.getByText("Standings", { exact: true })).toBeVisible();
  await neverClaimsOpen(player);
  await expect(player.getByText("Sign-ups are closed")).toHaveCount(0);

  // The note's link to the Sign-ups tab only picks the tab before the start: opened now, it shows the round.
  await director.goto(`/t/${id}?tab=signups`);
  await expect(director.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Round" })).toHaveAttribute("aria-current", "page");
});

test("the live view shows the event without waiting for the sign-up answer", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await addPlayer(director, "Ann");
  setSignups(db, id, true, 16);
  await expect.poll(() => JSON.stringify(db.get(id)?.state ?? {})).toContain("Ann");

  const context = await browser.newContext();
  await connect(context, db);
  // The sign-up question never gets an answer.
  await context.route("**/rest/v1/rpc/signup_info", () => {});
  const player = await context.newPage();
  await player.goto(`/live/${id}`);
  await expect(player.getByText("Players (1)")).toBeVisible();
  await expect(player.locator(".list-row", { hasText: "Ann" })).toBeVisible();
  await expect(player.getByText("Stay on this page to watch the round 1 draw when play starts.")).toBeVisible();
  // Until it answers, the page claims nothing either way.
  await expect(badge(player)).toHaveText("Starting soon");
  await neverClaimsOpen(player);
  await expect(player.getByText("Sign-ups are closed")).toHaveCount(0);
});

const HINT = "Sign-ups aren't open, so players can watch but not sign up. Open them in the Sign-ups tab.";
const shareLive = (page: Page) => page.getByRole("button", { name: "Share the live view link" });

/** Presses the header Share and waits until the sign-up check it starts has been answered, plus a moment for any toast. */
async function pressShare(page: Page, opts: Options = {}) {
  const asked = page.waitForResponse(signupQuestion(opts));
  await shareLive(page).click();
  await asked;
  await page.waitForTimeout(300);
}

test("the director is told when the live view they shared can't take sign-ups yet", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await director.context().grantPermissions(["clipboard-read", "clipboard-write"]);

  // One toast: the copy is confirmed, with the hint beside it.
  await pressShare(director);
  await expect(director.getByRole("status")).toHaveText(`Live view link copied. ${HINT}`);
  expect(await director.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`/live/${id}$`));

  // With sign-ups open, the live view is all players need, and the Sign-ups tab says so.
  const tab = director.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Sign-ups" });
  await tab.click();
  await director.getByRole("button", { name: "Sign-ups are closed. Tap to open" }).click();
  await expect(director.getByRole("button", { name: "Sign-ups are open" })).toBeVisible();
  await expect(director.getByText(/The live view is the one link players need/)).toBeVisible();
  await director.getByRole("button", { name: "Share live view", exact: true }).click();
  await expect(director.getByRole("status")).toHaveText("Live view link copied");
  expect(await director.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`/live/${id}$`));
  await director.getByRole("button", { name: "Share sign-up form" }).click();
  await expect(director.getByRole("status")).toHaveText("Sign-up form link copied");
  expect(await director.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`/join/${id}$`));

  await pressShare(director);
  await expect(director.getByRole("status")).toHaveText("Live view link copied");
});

test("when the link can't be copied, the toast that shows it is never replaced", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await director.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: () => Promise.reject(new Error("denied")) });
  });

  await pressShare(director);
  // The link itself, to copy by hand, and no hint over it.
  await expect(director.getByRole("status")).toHaveText(new RegExp(`^https?://[^ ]+/live/${id}$`));
});

test("a dismissed share sheet shows nothing", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director } = await directorWithEvent(browser, db);
  await director.evaluate(() => {
    Object.defineProperty(navigator, "share", { configurable: true, value: () => Promise.reject(new DOMException("Share canceled", "AbortError")) });
  });

  await pressShare(director);
  await expect(director.getByRole("status")).toHaveCount(0);
});

test("after sharing through the share sheet, only the hint shows", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director, id } = await directorWithEvent(browser, db);
  await director.evaluate(() => {
    const w = window as unknown as { shared?: string };
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: (data: ShareData) => {
        w.shared = data.url;
        return Promise.resolve();
      },
    });
  });

  await pressShare(director);
  await expect(director.getByRole("status")).toHaveText(HINT);
  expect(await director.evaluate(() => (window as unknown as { shared?: string }).shared)).toMatch(new RegExp(`/live/${id}$`));
});

test("when the sign-up check is slow, the copy is confirmed at once and the hint never comes late", async ({ browser }) => {
  const db: Db = new Map();
  const { page: director } = await directorWithEvent(browser, db);
  await director.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  // The sign-up check answers after the 3 second cap.
  await director.context().route("**/rest/v1/rpc/signup_info", async (route) => {
    await new Promise((done) => setTimeout(done, 4000));
    await route.fallback();
  });

  await shareLive(director).click();
  await expect(director.getByRole("status")).toHaveText("Live view link copied", { timeout: 1000 });
  // Past the cap and past the late answer, the toast still holds the plain confirmation.
  await director.waitForTimeout(4200);
  await expect(director.getByRole("status")).toHaveText("Live view link copied");
});

// Logic migration slices 3B and 4: with the server on, the live view and the
// header Share ask the server's summary route (GET /api/v1/events/:id/signup)
// and the director opens and closes sign-ups through it; signup_info and
// set_signup are never called. Without it (as the built app answers here),
// every test above runs on the old functions.

test("with the server on, the live view follows sign-ups through /api/v1 and never calls the old functions", async ({ browser }) => {
  const db: Db = new Map();
  const calls: string[] = [];
  const { page: director, id } = await directorWithEvent(browser, db, { server: true, calls });
  await director.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const player = await playerOn(browser, db, id, { server: true, calls });
  await expect(badge(player)).toHaveText("Starting soon");

  // The header Share's hint comes from the server's summary too.
  await pressShare(director, { server: true });
  await expect(director.getByRole("status")).toHaveText(`Live view link copied. ${HINT}`);

  await director.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Sign-ups" }).click();
  await director.getByRole("button", { name: "Sign-ups are closed. Tap to open" }).click();
  await expect(director.getByRole("button", { name: "Sign-ups are open" })).toBeVisible();
  await expect(player.getByRole("link", { name: "Sign up", exact: true })).toBeVisible({ timeout: 12_000 });
  await expect(badge(player)).toHaveText("Sign-up open");

  await director.getByRole("button", { name: "Sign-ups are open" }).click();
  await expect(director.getByRole("button", { name: "Sign-ups are closed. Tap to open" })).toBeVisible();
  await expect(player.getByRole("heading", { name: "Sign-ups are closed" })).toBeVisible({ timeout: 12_000 });
  await neverClaimsOpen(player);

  expect(calls).toContain(`GET /api/v1/events/${id}/signup`);
  expect(calls).toContain(`PUT /api/v1/events/${id}/signup-settings`);
  expect(calls.filter((c) => /rpc\/(signup_info|set_signup)/.test(c))).toEqual([]);
});
