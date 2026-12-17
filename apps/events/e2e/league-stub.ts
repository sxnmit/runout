import type { Page, Route } from "@playwright/test";

// A small stand-in for /api/v1/leagues (page.route), so the league screens run
// without a database. The routes themselves are tested in
// packages/api/tests/league-*.test.ts.

export const LEAGUE = "10000000-0000-4000-8000-0000000000aa";
export const SEASON = "10000000-0000-4000-8000-0000000000bb";
export const DIV = "10000000-0000-4000-8000-0000000000cc";
export const ACES = "10000000-0000-4000-8000-0000000000d1";
export const BANK = "10000000-0000-4000-8000-0000000000d2";
export const FIX = "10000000-0000-4000-8000-0000000000e1";
export const KEY = "10000000-0000-4000-8000-0000000000ff";
export const CAPTAIN = "10000000-0000-4000-8000-0000000000fe";

export type Calls = { method: string; path: string; auth: string | null; body: unknown }[];

export function season(status: string) {
  return {
    id: SEASON,
    leagueId: LEAGUE,
    status,
    rev: 1,
    name: "Winter 2027",
    gameType: "8-ball",
    format: "team-round-robin",
    startsOn: "2027-01-12",
    weekday: 2,
    rounds: 1,
    gamesPerMatch: 9,
    pointsWin: 2,
    pointsTie: 1,
    pointsLoss: 0,
    rosterMin: 1,
    rosterMax: 8,
    playoffTeams: 0,
    skipDates: [],
  };
}

export function league(status: string) {
  return {
    id: LEAGUE,
    name: "Tuesday 8-ball",
    archived: false,
    createdAt: "2027-01-01T00:00:00.000Z",
    seasons: [
      {
        ...season(status),
        divisions: [{ id: DIV, seasonId: SEASON, name: "Division A", sort: 0, teams: 2 }],
        teams: [
          { id: ACES, seasonId: SEASON, divisionId: DIV, name: "Aces", withdrawn: false, players: 3 },
          { id: BANK, seasonId: SEASON, divisionId: DIV, name: "Bankers", withdrawn: false, players: 2 },
        ],
      },
    ],
  };
}

export function fixtures(result: null | { homeGames: number; awayGames: number; state: string; enteredBy?: string }) {
  return [
    {
      id: FIX,
      divisionId: DIV,
      stage: "regular",
      week: 1,
      playDate: "2027-01-12",
      home: { id: ACES, name: "Aces" },
      away: { id: BANK, name: "Bankers" },
      status: result ? "played" : "scheduled",
      playoffSlot: null,
      result: result && { enteredBy: "home", ...result, enteredAt: "2027-01-13T03:00:00.000Z" },
    },
  ];
}

export function standings() {
  const row = (teamId: string, name: string, rank: number, won: number) => ({
    teamId,
    name,
    withdrawn: false,
    played: 1,
    won,
    tied: 0,
    lost: 1 - won,
    gamesWon: won ? 5 : 4,
    gamesLost: won ? 4 : 5,
    points: won * 2,
    rank,
  });
  return { season: season("running"), divisions: [{ id: DIV, name: "Division A", rows: [row(ACES, "Aces", 1, 1), row(BANK, "Bankers", 2, 0)] }], pending: [] };
}

/** Answers league calls from `answer`; anything it returns undefined for is a 404. Records every call. */
export async function stubLeagues(page: Page, answer: (method: string, path: string, body: unknown) => { status?: number; data: unknown } | undefined): Promise<Calls> {
  const calls: Calls = [];
  await page.route("**/api/v1/leagues**", async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/leagues/, "");
    const body = req.postData() ? JSON.parse(req.postData() as string) : undefined;
    calls.push({ method: req.method(), path, auth: req.headers().authorization ?? null, body });
    const out = answer(req.method(), path, body);
    if (!out) return route.fulfill({ status: 404, json: { error: { code: "not-found", message: "No such league, season or division.", requestId: "r", fields: [] } } });
    return route.fulfill({ status: out.status ?? 200, json: { data: out.data } });
  });
  return calls;
}
