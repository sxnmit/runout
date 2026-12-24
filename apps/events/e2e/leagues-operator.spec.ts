import { expect, test } from "@playwright/test";
import { DIV, FIX, KEY, LEAGUE, SEASON, fixtures, league, season, standings, stubLeagues } from "./league-stub";

// L7 (docs/specs/leagues.md): the operator's screens on a phone, against a
// stand-in for /api/v1/leagues.

test.use({ viewport: { width: 390, height: 844 } });

test("the home page leads into leagues", async ({ page }) => {
  await stubLeagues(page, () => undefined);
  await page.goto("/");
  await page.getByRole("link", { name: "Leagues" }).click();
  await expect(page.getByRole("heading", { name: "Leagues", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Start a league" })).toBeVisible();
});

test("an operator starts a league, keeps the key, and opens a season for teams", async ({ page }) => {
  let status = "draft";
  const calls = await stubLeagues(page, (method, path, body) => {
    if (method === "POST" && path === "") return { status: 201, data: { league: { ...league(status), seasons: [] }, operatorKey: KEY } };
    if (method === "GET" && path === `/${LEAGUE}`) return { data: { league: league(status) } };
    if (method === "POST" && path === `/${LEAGUE}/seasons/${SEASON}/status`) {
      status = (body as { status: string }).status;
      return { data: { season: season(status) } };
    }
    return undefined;
  });
  await page.goto("/leagues/new");
  await page.getByLabel("League name").fill("Tuesday 8-ball");
  await page.getByRole("button", { name: "Make the league" }).click();
  await expect(page.getByLabel("Operator key")).toHaveText(KEY);
  await page.getByRole("link", { name: "Set up a season" }).click();
  await expect(page).toHaveURL(new RegExp(`/leagues/${LEAGUE}/manage$`));
  await expect(page.getByText("Being set up")).toBeVisible();
  await page.getByRole("button", { name: "Open for teams" }).click();
  await expect(page.getByText("Taking teams").first()).toBeVisible();
  const open = calls.find((c) => c.path.endsWith("/status"));
  expect(open?.auth).toBe(`Bearer ${KEY}`);
  expect(open?.body).toEqual({ status: "open" });
});

test("an operator confirms a result entered by a captain", async ({ page }) => {
  let result: null | { homeGames: number; awayGames: number; state: string } = { homeGames: 5, awayGames: 4, state: "entered" };
  await page.addInitScript(([id, key]) => localStorage.setItem("runout:leagues", JSON.stringify({ leagues: [{ id, name: "Tuesday 8-ball", key }], teams: [] })), [LEAGUE, KEY]);
  await stubLeagues(page, (method, path) => {
    const s = `/${LEAGUE}/seasons/${SEASON}`;
    if (method === "GET" && path === `/${LEAGUE}`) return { data: { league: league("running") } };
    if (method === "GET" && path === `${s}/schedule`) return { data: { season: season("running"), divisions: [{ id: DIV, seasonId: SEASON, name: "Division A", sort: 0, teams: 2 }], fixtures: fixtures(result) } };
    if (method === "GET" && path === `${s}/standings`) return { data: standings() };
    if (method === "GET" && path === `${s}/playoffs`) return { data: { season: season("running"), divisions: [] } };
    if (method === "POST" && path === `${s}/fixtures/${FIX}/result/confirm`) {
      result = { homeGames: 5, awayGames: 4, state: "confirmed" };
      return { data: { result: { ...result, enteredBy: "home", rev: 2 }, history: [] } };
    }
    return undefined;
  });
  await page.goto(`/leagues/${LEAGUE}/manage`);
  await expect(page.getByText("Waiting for the other captain")).toBeVisible();
  await page.getByRole("button", { name: "Confirm result" }).click();
  await expect(page.getByText("Result confirmed.")).toBeVisible();
  await expect(page.getByText("Confirmed", { exact: true })).toBeVisible();
});
