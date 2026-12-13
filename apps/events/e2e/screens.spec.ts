import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { addPlayer, createTournament, reportWinner, start, updateSettings, type Tournament } from "@runout/domain/engine";
import type { Registration } from "@runout/domain/signup";
import type { TeamRequest } from "@runout/domain/team-signup";
import { addTeam, createTeamEvent, type TeamEvent } from "@runout/domain/teams";
import { connect, type Db } from "./fake-db";

// Screenshots of the main screens on made-up data, for pull request descriptions.
// The "screens" job in .github/workflows/screenshots.yml runs this file
// (`npm run screens` in apps/events) and puts the pictures in the pull request.
//
// To add a screen, add one entry to SCREENS at the bottom: a name (the file is
// <name>.<device>.png), a title for the table, and `open`, which returns the page
// to photograph once it has settled. Everything runs at a fixed time on fixed
// data, so a picture only changes when the screen does.

const OUT = path.resolve(process.env.SCREENS_DIR ?? "screenshots");
const SIZES = {
  phone: { width: 390, height: 844 },
  desktop: { width: 1440, height: 900 },
  tv: { width: 1920, height: 1080 },
} as const;
type Device = keyof typeof SIZES;

/** Thursday Dec 10, 2026, 8:15 PM in Toronto. Every device reads this time. */
const NOW = Date.parse("2026-12-10T20:15:00-05:00");
const DIRECTOR_KEY = "screens-director-key";
const NAMES = ["Marcus T.", "Priya S.", "Dev K.", "Jo L.", "Sam R.", "Alex W.", "Nina P.", "Chris D.", "Omar H."];

function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Builds data as if it was made ten minutes before NOW, so no draw is fresh enough to play. */
function madeEarlier<T>(make: () => T): T {
  const realNow = Date.now;
  Date.now = () => NOW - 10 * 60_000;
  try {
    return make();
  } finally {
    Date.now = realNow;
  }
}

function setupEvent(): Tournament {
  return madeEarlier(() => {
    const rng = seeded(42);
    let t = createTournament({ name: "Thursday 9-Ball Lives", date: "2026-12-10", entryFee: 30, tables: 2 }, rng);
    NAMES.forEach((name, i) => {
      t = addPlayer(t, { name, rating: i === 5 ? null : 380 + i * 35, paid: i !== 3 }, rng);
    });
    return t;
  });
}

/** Round 1 under way, with one result in. */
function runningEvent(): Tournament {
  return madeEarlier(() => {
    const rng = seeded(7);
    const t = start(setupEvent(), rng);
    const first = t.matches.find((m) => m.table != null && !m.winner);
    return first ? reportWinner(t, first.id, first.a, rng) : t;
  });
}

const registration = (n: number, name: string, extra: Partial<Registration> = {}): Registration => ({
  id: `reg-${n}`,
  playerId: `player-${n}`,
  name,
  phone: `416-555-010${n}`,
  email: null,
  fargoId: null,
  fargoRating: null,
  skill: null,
  status: "confirmed",
  at: NOW - (60 - n * 5) * 60_000,
  ...extra,
});
const REGISTRATIONS = [
  registration(1, "Ann Lee", { email: "ann@example.com", fargoRating: 640 }),
  registration(2, "Ben Ortiz", { fargoRating: 520 }),
  registration(3, "Cara Diaz"),
  registration(4, "Dan Wu", { email: "dan@example.com", fargoRating: 455, status: "waitlisted" }),
];

/** Triple Threat with two teams in, one waiting on its deposit, and three spots left. */
function teamEvent(): TeamEvent {
  return madeEarlier(() => {
    const rng = seeded(11);
    let e = createTeamEvent(
      {
        name: "Triple Threat Toledo",
        date: "2026-12-19",
        startTime: "1 PM",
        venue: "Corner Pocket Hall",
        format: "Toledo, 3-player teams",
        teamFee: 180,
        deposit: 100,
        maxTeams: 5,
        slCap: 16,
        teamSize: 3,
        registerInfo: "Questions? Ask at the bar.",
      },
      rng,
    );
    e = addTeam(e, { name: "Rail Birds", players: [{ name: "Marcus T.", sl: 3 }, { name: "Priya S.", sl: 5 }, { name: "Dev K.", sl: 7 }] }, 180, rng);
    e = addTeam(e, { name: "Hill Hill", players: [{ name: "Jo L.", sl: 4 }, { name: "Sam R.", sl: 5 }, { name: "Alex W.", sl: 7 }] }, 100, rng);
    e = addTeam(e, { name: "Dead Stroke", players: [{ name: "Nina P.", sl: 2 }, { name: "Chris D.", sl: 6 }, { name: "Omar H.", sl: 7 }] }, 0, rng);
    return e;
  });
}

const teamRequest = (n: number, teamName: string, players: [string, number][], extra: Partial<TeamRequest> = {}): TeamRequest => ({
  id: `team-request-${n}`,
  teamName,
  captainName: players[0][0],
  phone: `416-555-01${40 + n}`,
  email: null,
  players: players.map(([name, sl]) => ({ name, sl })),
  waitlist: false,
  status: "new",
  at: NOW - (90 - n * 10) * 60_000,
  ...extra,
});
const TEAM_REQUESTS = [
  teamRequest(1, "Cue Crew", [["Ann Lee", 4], ["Ben Ortiz", 5], ["Cara Diaz", 6]], { email: "ann@example.com" }),
  teamRequest(2, "Break Even", [["Dan Wu", 3], ["Eve Park", 5], ["Finn Roy", 5]]),
];

/** Fills the team sign-up form the way a captain would, with made-up details. */
async function fillTeamSignup(page: Page) {
  await page.getByRole("button", { name: "Register your team" }).click();
  await page.getByLabel("Team name").fill("Kitchen Table");
  await page.getByLabel("Captain's name").fill("Gus Hale");
  await page.getByLabel("Captain's phone").fill("416-555-0177");
  await page.getByLabel("Email (optional)").fill("gus@example.com");
  for (const [i, [name, sl]] of ([["Gus Hale", 4], ["Ivy Moss", 5], ["Kai Ford", 6]] as const).entries()) {
    await page.getByLabel(`Player ${i + 1}`, { exact: true }).fill(name);
    await page.getByLabel(`Player ${i + 1} skill level`).fill(String(sl));
  }
}

/** Devices sharing one stand-in database, all reading the same fixed time. */
function devices(browser: Browser, device: Device) {
  const db: Db = new Map();
  const contexts: BrowserContext[] = [];

  async function open() {
    const context = await browser.newContext({ viewport: SIZES[device] });
    contexts.push(context);
    await context.clock.setFixedTime(NOW);
    await connect(context, db);
    return context.newPage();
  }

  /** The director's phone with the event on it, once the event has reached the database. */
  async function director(t: Tournament) {
    const page = await open();
    await page.goto("/");
    await page.evaluate(
      ([slot, saved, index]) => {
        localStorage.setItem(slot, saved);
        localStorage.setItem("runout:index", index);
      },
      [
        `runout:t:${t.id}`,
        JSON.stringify({ t, key: DIRECTOR_KEY, undo: [], rev: 0, unsent: true }),
        JSON.stringify([{ id: t.id, name: t.name, date: t.date, updatedAt: t.updatedAt }]),
      ],
    );
    await page.goto(`/t/${t.id}`);
    await expect(page.locator("header .live-dot")).toHaveText("Live");
    return page;
  }

  /** The director's phone with a team event on it, once the event has reached the database. */
  async function teamDirector(e: TeamEvent) {
    const page = await open();
    await page.goto("/");
    await page.evaluate(
      ([slot, saved, index]) => {
        localStorage.setItem(slot, saved);
        localStorage.setItem("runout:index", index);
      },
      [
        `runout:t:${e.id}`,
        JSON.stringify({ t: e, key: DIRECTOR_KEY, undo: [], rev: 0, unsent: true }),
        JSON.stringify([{ id: e.id, name: e.name, date: e.date, updatedAt: e.updatedAt, kind: "team" }]),
      ],
    );
    await page.goto(`/team/${e.id}`);
    await expect(page.locator("header .live-dot")).toHaveText("Live");
    return page;
  }

  /** Team sign-ups set on a team event already in the database, with two teams asking unless other requests are given. */
  function setTeamSignups(id: string, open: boolean, requests: TeamRequest[] = TEAM_REQUESTS) {
    const row = db.get(id);
    if (!row) throw new Error("the event never reached the database");
    row.teamSignup = { open, requests: structuredClone(requests) };
  }

  /** A captain's phone on the team event's shared page, once it has asked the database about sign-ups. */
  async function teamPage(e: TeamEvent, signupsOpen: boolean) {
    await teamDirector(e);
    setTeamSignups(e.id, signupsOpen);
    const page = await open();
    await page.goto(`/live/${e.id}`);
    await expect(page.locator("header .live-dot")).toHaveText(signupsOpen ? "Sign-up open" : "Sign-up closed");
    return page;
  }

  /** Sign-ups open on an event already in the database. */
  function openSignups(id: string, cap: number) {
    const row = db.get(id);
    if (!row) throw new Error("the event never reached the database");
    row.signup = { open: true, cap, registrations: structuredClone(REGISTRATIONS) };
  }

  return { open, director, openSignups, teamDirector, setTeamSignups, teamPage, close: () => Promise.all(contexts.map((c) => c.close())) };
}

type Devices = ReturnType<typeof devices>;
type Screen = {
  name: string;
  title: string;
  /** Phone and desktop unless set. */
  devices?: Device[];
  open: (d: Devices) => Promise<Page>;
};

const tabs = (page: Page) => page.getByRole("navigation", { name: "Sections" });

/** The Payouts tab of an event before the start, with the deposit note set as given. */
async function payouts(d: Devices, deposit: boolean) {
  const t = madeEarlier(() => updateSettings(setupEvent(), { depositToHold: deposit }));
  const page = await d.director(t);
  await tabs(page).getByRole("button", { name: "Payouts" }).click();
  const toggle = page.getByRole("button", { name: "Deposit needed to hold a spot", exact: true });
  await expect(toggle).toHaveAttribute("aria-pressed", String(deposit));
  return page;
}

const SCREENS: Screen[] = [
  {
    name: "home",
    title: "Home: new event",
    open: async (d) => {
      const page = await d.open();
      await page.goto("/");
      await expect(page.getByRole("button", { name: "Create and add players" })).toBeVisible();
      return page;
    },
  },
  {
    name: "director-setup",
    title: "Director: players before the start",
    open: async (d) => {
      const page = await d.director(setupEvent());
      await expect(page.locator(".person", { hasText: NAMES[0] })).toBeVisible();
      return page;
    },
  },
  {
    name: "director-running",
    title: "Director: round in play",
    open: async (d) => {
      const page = await d.director(runningEvent());
      await expect(page.locator("section.card[aria-label^='Table']").first()).toBeVisible();
      return page;
    },
  },
  {
    name: "director-signups",
    title: "Director: Sign-ups tab",
    open: async (d) => {
      const t = setupEvent();
      const page = await d.director(t);
      d.openSignups(t.id, 3);
      await tabs(page).getByRole("button", { name: "Sign-ups" }).click();
      await expect(page.locator(".person", { hasText: REGISTRATIONS[0].name })).toBeVisible();
      return page;
    },
  },
  {
    name: "director-signups-not-set-up",
    title: "Director: Sign-ups tab before the migrations are run",
    open: async (d) => {
      const page = await d.director(setupEvent());
      // A database where the sign-up script has not been run has none of its functions.
      await page.context().route("**/rest/v1/rpc/load_registrations", (route) =>
        route.fulfill({
          status: 404,
          headers: { "access-control-allow-origin": "*", "content-type": "application/json" },
          body: JSON.stringify({ code: "PGRST202", message: "Could not find the function" }),
        }),
      );
      await tabs(page).getByRole("button", { name: "Sign-ups" }).click();
      await expect(page.getByText("Sign-ups are not set up on the database yet.")).toBeVisible();
      return page;
    },
  },
  {
    name: "director-payouts-deposit-off",
    title: "Director: Payouts tab, deposit note off",
    open: (d) => payouts(d, false),
  },
  {
    name: "director-payouts-deposit-on",
    title: "Director: Payouts tab, deposit note on",
    open: (d) => payouts(d, true),
  },
  {
    name: "join",
    title: "Player sign-up page",
    open: async (d) => {
      const t = setupEvent();
      await d.director(t);
      d.openSignups(t.id, 16);
      const page = await d.open();
      await page.goto(`/join/${t.id}`);
      await expect(page.getByLabel("Name", { exact: true })).toBeVisible();
      return page;
    },
  },
  {
    name: "join-unreachable",
    title: "Player sign-up page when the server can't be reached",
    open: async (d) => {
      const page = await d.open();
      await page.context().route("**/rest/v1/rpc/signup_info", (route) => route.abort("internetdisconnected"));
      await page.goto(`/join/${setupEvent().id}`);
      await expect(page.getByText("Could not reach the server. Check your connection and try again.")).toBeVisible();
      return page;
    },
  },
  {
    name: "live",
    title: "Live view (public)",
    open: async (d) => {
      const t = runningEvent();
      await d.director(t);
      const page = await d.open();
      await page.goto(`/live/${t.id}`);
      await expect(page.getByText(t.name).first()).toBeVisible();
      await expect(page.locator("section.card[aria-label^='Table']").first()).toBeVisible();
      return page;
    },
  },
  {
    name: "team-public-closed",
    title: "Team event page (public), sign-ups closed",
    open: async (d) => {
      const page = await d.teamPage(teamEvent(), false);
      await expect(page.getByText("To register")).toBeVisible();
      return page;
    },
  },
  {
    name: "team-public-signup-open",
    title: "Team event page (public), sign-ups open",
    open: async (d) => {
      const page = await d.teamPage(teamEvent(), true);
      await expect(page.getByRole("button", { name: "Register your team" })).toBeVisible();
      await expect(page.getByText("Waiting for the host (2)")).toBeVisible();
      return page;
    },
  },
  {
    name: "team-public-signup-form",
    title: "Team event page (public): the filled sign-up form",
    open: async (d) => {
      const page = await d.teamPage(teamEvent(), true);
      await fillTeamSignup(page);
      await expect(page.locator(".money", { hasText: "Combined skill level" })).toContainText("15 / 16");
      return page;
    },
  },
  {
    name: "team-public-signup-sent",
    title: "Team event page (public): registration sent",
    open: async (d) => {
      const page = await d.teamPage(teamEvent(), true);
      await fillTeamSignup(page);
      await page.getByRole("button", { name: "Send registration" }).click();
      await expect(page.getByRole("status")).toContainText("Registration sent");
      await expect(page.getByText("Waiting for the host (3)")).toBeVisible();
      return page;
    },
  },
  {
    name: "team-director-signups",
    title: "Team director: Sign-ups tab with teams asking to join",
    open: async (d) => {
      const e = teamEvent();
      const page = await d.teamDirector(e);
      d.setTeamSignups(e.id, true);
      await tabs(page).getByRole("button", { name: /^Sign-ups/ }).click();
      await expect(page.getByRole("region", { name: TEAM_REQUESTS[0].teamName })).toBeVisible();
      return page;
    },
  },
  {
    name: "team-public-signup-errors",
    title: "Team event page (public): the sign-up form with problems marked",
    open: async (d) => {
      const page = await d.teamPage(teamEvent(), true);
      await fillTeamSignup(page);
      // Nina P. already plays for Dead Stroke, and the levels go over the cap.
      await page.getByLabel("Player 2", { exact: true }).fill("Nina P.");
      await page.getByLabel("Player 3 skill level").fill("9");
      await page.getByRole("button", { name: "Send registration" }).click();
      await expect(page.getByLabel("Player 2", { exact: true })).toBeFocused();
      await expect(page.locator("form [role=alert]")).toContainText("Nina P. is already on Dead Stroke");
      return page;
    },
  },
  {
    name: "team-public-signup-closed-midform",
    title: "Team event page (public): sign-ups closed while the form was being filled",
    open: async (d) => {
      const e = teamEvent();
      const page = await d.teamPage(e, true);
      await fillTeamSignup(page);
      d.setTeamSignups(e.id, false);
      await page.getByRole("button", { name: "Send registration" }).click();
      await expect(page.getByRole("status").filter({ hasText: "Sign-ups have closed" })).toBeVisible();
      await expect(page.getByLabel("Team name")).toHaveValue("Kitchen Table");
      return page;
    },
  },
  {
    name: "team-director-decline-confirm",
    title: "Team director: confirming a decline",
    open: async (d) => {
      const e = teamEvent();
      const page = await d.teamDirector(e);
      d.setTeamSignups(e.id, true);
      await tabs(page).getByRole("button", { name: /^Sign-ups/ }).click();
      const card = page.getByRole("region", { name: TEAM_REQUESTS[1].teamName });
      await card.getByRole("button", { name: "Decline" }).click();
      await expect(card.getByRole("button", { name: "Yes, decline" })).toBeVisible();
      return page;
    },
  },
  {
    name: "team-director-signups-declined",
    title: "Team director: declined teams, ready to restore",
    open: async (d) => {
      const e = teamEvent();
      const page = await d.teamDirector(e);
      d.setTeamSignups(e.id, true, [TEAM_REQUESTS[0], { ...TEAM_REQUESTS[1], status: "declined" }]);
      await tabs(page).getByRole("button", { name: /^Sign-ups/ }).click();
      await page.getByText("Declined (1)").click();
      await expect(page.getByRole("region", { name: `${TEAM_REQUESTS[1].teamName} (declined)` }).getByRole("button", { name: "Restore" })).toBeVisible();
      return page;
    },
  },
  {
    name: "board",
    title: "Big-screen board",
    devices: ["tv"],
    open: async (d) => {
      const t = runningEvent();
      await d.director(t);
      const page = await d.open();
      await page.goto(`/live/${t.id}/board`);
      await expect(page.getByRole("region", { name: /^Table \d+$/ }).first()).toBeVisible();
      return page;
    },
  },
];

for (const screen of SCREENS) {
  for (const device of screen.devices ?? (["phone", "desktop"] as const)) {
    test(`${screen.name} on ${device}`, async ({ browser }) => {
      const d = devices(browser, device);
      try {
        const page = await screen.open(d);
        await page.evaluate(() => document.fonts.ready);
        // A window as tall as the page, rather than a full-page shot, so bars fixed to the bottom stay at the bottom.
        const height = await page.evaluate(() => document.documentElement.scrollHeight);
        await page.setViewportSize({ width: SIZES[device].width, height: Math.min(Math.max(height, SIZES[device].height), 4000) });
        await page.screenshot({ path: path.join(OUT, `${screen.name}.${device}.png`), animations: "disabled", caret: "hide" });
      } finally {
        await d.close();
      }
    });
  }
}

/** The titles, for the table in the pull request. Read by .github/scripts/screenshots.mjs. */
test.afterAll(async () => {
  await mkdir(OUT, { recursive: true });
  const titles = Object.fromEntries(SCREENS.map((s) => [s.name, s.title]));
  await writeFile(path.join(OUT, "screens.json"), JSON.stringify(titles, null, 2));
});
