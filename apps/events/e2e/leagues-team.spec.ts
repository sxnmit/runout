import { expect, test } from "@playwright/test";
import { ACES, BANK, CAPTAIN, DIV, FIX, LEAGUE, SEASON, fixtures, league, season, standings, stubLeagues } from "./league-stub";

// L8 (docs/specs/leagues.md): captain, player and public screens on a phone,
// against a stand-in for /api/v1/leagues.

test.use({ viewport: { width: 390, height: 844 } });

const S = `/${LEAGUE}/seasons/${SEASON}`;

test("the public league page shows standings and the schedule, never a phone", async ({ page }) => {
  await stubLeagues(page, (method, path) => {
    if (method === "GET" && path === `/${LEAGUE}`) return { data: { league: league("running") } };
    if (method === "GET" && path === `${S}/standings`) return { data: standings() };
    if (method === "GET" && path === `${S}/schedule`) return { data: { season: season("running"), divisions: [], fixtures: fixtures({ homeGames: 5, awayGames: 4, state: "confirmed" }) } };
    if (method === "GET" && path === `${S}/playoffs`) return { data: { season: season("running"), divisions: [] } };
    return undefined;
  });
  await page.goto(`/leagues/${LEAGUE}`);
  await expect(page.getByRole("heading", { name: "Tuesday 8-ball" })).toBeVisible();
  const table = page.getByRole("region", { name: "Standings, Division A" });
  await expect(table.getByRole("row")).toHaveCount(3);
  await page.getByRole("button", { name: "Schedule" }).click();
  await expect(page.getByText("5 to 4")).toBeVisible();
  await expect(page.locator("body")).not.toContainText(/555|@/);
});

test("a player joins with the captain's link and leaves before the start", async ({ page }) => {
  const calls = await stubLeagues(page, (method, path) => {
    if (method === "POST" && path === "/join") return { status: 201, data: { team: { id: ACES, name: "Aces", seasonId: SEASON, leagueId: LEAGUE }, rosterId: FIX, leaveCode: CAPTAIN } };
    if (method === "GET" && path === `/${LEAGUE}`) return { data: { league: league("open") } };
    if (method === "DELETE" && path === `${S}/teams/${ACES}/players/${FIX}`) return { data: { left: true } };
    return undefined;
  });
  await page.goto("/leagues/team/join#Ab_9-xYz12Qr");
  await page.getByLabel("Your name").fill("Cam Diaz");
  await page.getByLabel("Your phone").fill("905 555 0100");
  await page.getByRole("button", { name: "Join the team" }).click();
  await expect(page.getByRole("heading", { name: "Aces" })).toBeVisible();
  expect(calls.find((c) => c.path === "/join")?.body).toMatchObject({ code: "Ab_9-xYz12Qr", name: "Cam Diaz" });
  await page.getByRole("button", { name: "Leave the team" }).click();
  await page.getByRole("group", { name: "Leave the team?" }).getByRole("button", { name: "Leave the team" }).click();
  await expect(page.getByText("You left Aces.")).toBeVisible();
  expect(calls.find((c) => c.method === "DELETE")?.auth).toBe(`Bearer ${CAPTAIN}`);
});

test("a captain confirms the other side's result", async ({ page }) => {
  let state = "entered";
  await page.addInitScript(
    ([l, s, t, c]) => localStorage.setItem("runout:leagues", JSON.stringify({ leagues: [], teams: [{ leagueId: l, seasonId: s, teamId: t, name: "Bankers", captainCode: c, joinCode: "Ab_9-xYz12Qr" }] })),
    [LEAGUE, SEASON, BANK, CAPTAIN],
  );
  await stubLeagues(page, (method, path) => {
    if (method === "GET" && path === `/${LEAGUE}`) return { data: { league: league("running") } };
    if (method === "GET" && path === `${S}/teams/${BANK}`)
      return { data: { team: { id: BANK, seasonId: SEASON, divisionId: DIV, name: "Bankers", withdrawn: false, roster: [{ id: FIX, name: "Bo Kim", role: "captain" }] }, as: "captain" } };
    if (method === "GET" && path === `${S}/schedule`) return { data: { season: season("running"), divisions: [], fixtures: fixtures({ homeGames: 5, awayGames: 4, state }) } };
    if (method === "GET" && path === `${S}/standings`) return { data: standings() };
    if (method === "GET" && path === `${S}/playoffs`) return { data: { season: season("running"), divisions: [] } };
    if (method === "POST" && path === `${S}/fixtures/${FIX}/result/confirm`) {
      state = "confirmed";
      return { data: { result: { homeGames: 5, awayGames: 4, state, enteredBy: "home", rev: 2 }, history: [] } };
    }
    return undefined;
  });
  await page.goto(`/leagues/team/${LEAGUE}/${SEASON}/${BANK}`);
  await expect(page.getByText("Bo Kim")).toBeVisible();
  await expect(page.getByText("/leagues/team/join#Ab_9-xYz12Qr")).toBeVisible();
  await page.getByRole("button", { name: "Confirm 5 to 4" }).click();
  await expect(page.getByRole("region", { name: "Your matches" }).getByText("Confirmed")).toBeVisible();
});
