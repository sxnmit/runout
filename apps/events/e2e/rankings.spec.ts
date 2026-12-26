import { expect, test, type Page } from "@playwright/test";

// The rankings screens (/rankings, /rankings/players/:id) against a stand-in
// for /api/v1/rankings (page.route), so they run without a database. The
// routes themselves are tested in packages/api/tests/rankings-*.test.ts.

const ANN = "10000000-0000-4000-8000-00000000000a";
const BOB = "10000000-0000-4000-8000-00000000000b";
const NEW = "10000000-0000-4000-8000-0000000000ee";
const AT = Date.parse("2026-12-10T01:00:00Z");

const rows = [
  { rank: 1, playerId: ANN, name: "Ann Lee", rating: 612, games: 101, provisional: false },
  { rank: 2, playerId: BOB, name: "Bob Ray", rating: 488, games: 80, provisional: false },
];

async function stub(page: Page) {
  await page.route("**/api/v1/rankings/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/leaderboard")) {
      const all = url.searchParams.get("includeProvisional") === "true";
      const list = all ? [...rows, { rank: 3, playerId: NEW, name: "New Kid", rating: 520, games: 3, provisional: true }] : rows;
      return route.fulfill({ json: { data: { rows: list, scope: { venueId: null, gameType: url.searchParams.get("gameType") }, venueName: null } } });
    }
    if (url.pathname.endsWith(`/players/${ANN}`)) {
      return route.fulfill({
        json: {
          data: {
            player: { id: ANN, name: "Ann Lee" },
            public: true,
            mine: false,
            rating: 612,
            provisional: false,
            games: 101,
            stats: { played: 2, won: 1, lost: 1, winRate: 0.5, bestRating: 615, streak: { kind: "W", length: 1 }, recent: ["W", "L"], byGameType: { "9-ball": { played: 2, won: 1, lost: 1 } } },
            history: [
              { matchId: "m2", at: AT, opponent: { id: BOB, name: "Bob Ray" }, won: true, before: 605, after: 612, corrected: true, gameType: "9-ball", appealUntil: AT + 14 * 86_400_000 },
              { matchId: "m1", at: AT - 86_400_000, opponent: { id: null, name: "Hidden player" }, won: false, before: 615, after: 605, corrected: false, gameType: "9-ball", appealUntil: AT + 13 * 86_400_000 },
            ],
          },
        },
      });
    }
    return route.fulfill({ status: 404, json: { error: { code: "not-found", message: "There is no such player.", requestId: "r", fields: [] } } });
  });
}

test("a spectator reads the leaderboard, shows provisional players, and opens a player's page", async ({ page }) => {
  await stub(page);
  await page.goto("/rankings");
  await expect(page.getByRole("heading", { name: "All players" })).toBeVisible();
  const board = page.getByRole("list", { name: "Leaderboard" });
  await expect(board.getByRole("listitem")).toHaveCount(2);
  await expect(board.getByRole("listitem").first()).toContainText("Ann Lee");
  await expect(board.getByRole("listitem").first()).toContainText("612");
  await page.getByLabel("Show provisional players").check();
  await expect(page).toHaveURL(/provisional=1/);
  await expect(board.getByRole("listitem")).toHaveCount(3);
  await expect(board.getByRole("listitem").nth(2)).toContainText("Provisional");
  await page.getByRole("link", { name: "Ann Lee" }).click();
  await expect(page.getByRole("heading", { name: "Ann Lee" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Rating", exact: true })).toContainText("612");
  await expect(page.getByText("Corrected by the venue")).toBeVisible();
  await expect(page.getByText("Hidden player")).toBeVisible();
  await expect(page.getByRole("link", { name: "Hidden player" })).toHaveCount(0);
});

test("a player who isn't public, or doesn't exist, reads as no rankings", async ({ page }) => {
  await stub(page);
  await page.goto(`/rankings/players/${NEW}`);
  await expect(page.getByRole("heading", { name: "No rankings here" })).toBeVisible();
});

test("the rankings desk asks a manager to sign in first", async ({ page }) => {
  await stub(page);
  await page.goto("/rankings/manage/20000000-0000-4000-8000-000000000001");
  await expect(page.getByRole("heading", { name: "Sign in to manage rankings" })).toBeVisible();
});
