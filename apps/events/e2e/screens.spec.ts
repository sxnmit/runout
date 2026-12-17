import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { addPlayer, cancelTournament, createTournament, endEarly, finishWith, matchesWaiting, reportWinner, start, toPublic, updateSettings, type Tournament } from "@runout/domain/engine";
import { cancelEvent } from "@runout/domain/lifecycle";
import { addRegistrations, type Registration } from "@runout/domain/signup";
import { runAgain } from "@runout/domain/repeat";
import { addTeam, createTeamEvent, type TeamEvent } from "@runout/domain/teams";
import { connect, deletedIds, type Db, type Options } from "./fake-db";
import { seeded } from "./flows";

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
  tv720: { width: 1280, height: 720 },
} as const;
type Device = keyof typeof SIZES;

/** Thursday Dec 10, 2026, 8:15 PM in Toronto. Every device reads this time. */
const NOW = Date.parse("2026-12-10T20:15:00-05:00");
const DIRECTOR_KEY = "screens-director-key";
const NAMES = ["Marcus T.", "Priya S.", "Dev K.", "Jo L.", "Sam R.", "Alex W.", "Nina P.", "Chris D.", "Omar H."];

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

/** Called off before the start, with a reason. */
const cancelledEvent = (): Tournament => madeEarlier(() => cancelTournament(setupEvent(), "Venue lost power. Back next Thursday."));

/** Stopped during round 1 with everyone still in. */
const endedEvent = (): Tournament => madeEarlier(() => endEarly(runningEvent(), "Bar closing early"));

/** Finished by the director with the result named at the hall (#197): Priya S. won, Marcus T. was runner-up. */
const finishedEvent = (): Tournament =>
  madeEarlier(() => {
    const t = runningEvent();
    const id = (name: string) => t.players.find((p) => p.name === name)!.id;
    return finishWith(t, id("Priya S."), id("Marcus T."), "Final played at the bar");
  });

/** Round 1 under way with no change for 13 hours: left running (#197). */
function leftRunningEvent(): Tournament {
  const realNow = Date.now;
  Date.now = () => NOW - 13 * 60 * 60_000;
  try {
    const rng = seeded(7);
    const t = start(setupEvent(), rng);
    const first = t.matches.find((m) => m.table != null && !m.winner);
    const played = first ? reportWinner(t, first.id, first.a, rng) : t;
    return { ...played, updatedAt: NOW - 13 * 60 * 60_000 };
  } finally {
    Date.now = realNow;
  }
}

/** A team event with two teams in, called off. */
function cancelledTeamEvent(): TeamEvent {
  return madeEarlier(() => {
    const rng = seeded(3);
    let e = createTeamEvent({ name: "Christmas Cup", date: "2026-12-19", startTime: "7 PM", venue: "Corner Pocket" }, rng);
    e = addTeam(e, { name: "Rail Birds", players: [{ name: NAMES[0], sl: 3 }, { name: NAMES[1], sl: 5 }, { name: NAMES[2], sl: 7 }] }, e.deposit, rng);
    e = addTeam(e, { name: "Hill Hill", players: [{ name: NAMES[3], sl: 4 }, { name: NAMES[4], sl: 5 }, { name: NAMES[5], sl: 7 }] }, e.teamFee, rng);
    return cancelEvent(e, "Hall double-booked. Deposits are being returned.");
  });
}

/** Played to the end, every result going to the first player of the match on table 1. Named playedOutEvent since #197's finishedEvent (finished by the director) came first. */
function playedOutEvent(): Tournament {
  return madeEarlier(() => {
    const rng = seeded(7);
    let t = start(setupEvent(), rng);
    while (t.status === "running") {
      const next = t.matches.find((m) => m.round === t.round && m.table != null && !m.winner);
      if (!next) break;
      t = reportWinner(t, next.id, next.a, rng);
    }
    return t;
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
  registration(5, "Eve Park", { status: "withdrawn", cancelledAt: NOW - 25 * 60_000 }),
];
/** Ann Lee's private sign-up code, as her phone keeps it. Made up, like everything here. */
const ANN_CODE = "0123456789abcdef0123456789abcdef";

/** Devices sharing one stand-in database, all reading the same fixed time. */
function devices(browser: Browser, device: Device) {
  const db: Db = new Map();
  const contexts: BrowserContext[] = [];

  /** A new device. `options` as connect's, for example the server's routes on (Options.server). */
  async function open(options: Options = {}) {
    const context = await browser.newContext({ viewport: SIZES[device] });
    contexts.push(context);
    await context.clock.setFixedTime(NOW);
    await connect(context, db, options);
    return context.newPage();
  }

  /** The director's phone with the event on it, once the event has reached the database. */
  async function director(t: Tournament | TeamEvent) {
    const route = "kind" in t && t.kind === "team" ? "team" : "t";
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
        JSON.stringify([{ id: t.id, name: t.name, date: t.date, updatedAt: t.updatedAt, kind: route === "team" ? "team" : undefined }]),
      ],
    );
    await page.goto(`/${route}/${t.id}`);
    await expect(page.locator("header .live-dot")).toHaveText("Live");
    return page;
  }

  /** A phone holding `t`, not yet sent to the database, on the home page. `options` as connect's. */
  async function holding(t: Tournament, options: Options = {}) {
    const page = await open(options);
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
    return page;
  }

  /** Sign-ups open on an event already in the database, with Ann Lee's private code. */
  function openSignups(id: string, cap: number, registrations: Registration[] = REGISTRATIONS) {
    const row = db.get(id);
    if (!row) throw new Error("the event never reached the database");
    row.signup = { open: true, cap, registrations: structuredClone(registrations), codes: { [ANN_CODE]: "reg-1" } };
  }

  /** An event deleted from the database: only its tombstone is left. */
  function deleted(id: string) {
    db.delete(id);
    deletedIds(db).add(id);
  }

  return { db, open, director, holding, openSignups, deleted, close: () => Promise.all(contexts.map((c) => c.close())) };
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

/** Ann Lee's phone on the sign-up page, holding her sign-up. */
async function joinedAsAnn(d: Devices) {
  const t = setupEvent();
  await d.director(t);
  d.openSignups(t.id, 3);
  const page = await d.open();
  await page.goto(`/join/${t.id}#c=${ANN_CODE}`);
  await expect(page.getByRole("status")).toContainText("Signed up as Ann Lee.");
  return page;
}

/** The Payouts tab of an event before the start, with the deposit note set as given. */
async function payouts(d: Devices, deposit: boolean) {
  const t = madeEarlier(() => updateSettings(setupEvent(), { depositToHold: deposit }));
  const page = await d.director(t);
  await tabs(page).getByRole("button", { name: "Payouts" }).click();
  const toggle = page.getByRole("button", { name: "Deposit needed to hold a spot", exact: true });
  await expect(toggle).toHaveAttribute("aria-pressed", String(deposit));
  return page;
}

<<<<<<< HEAD
/** The "This event" section at the foot of the Payouts tab of a round in play. */
async function eventActions(d: Devices) {
  const page = await d.director(runningEvent());
  await tabs(page).getByRole("button", { name: "Payouts" }).click();
  await expect(page.getByRole("region", { name: "This event" })).toBeVisible();
  return page;
}

/** A public page of an event, opened on a player's phone once the director has published it. */
async function publicPage(d: Devices, t: Tournament | TeamEvent, path: string) {
  await d.director(t);
  const page = await d.open();
  await page.goto(path.replace(":id", t.id));
  return page;
}

/** The Payouts tab of the given event. */
async function payoutsOf(d: Devices, t: Tournament) {
  const page = await d.director(t);
  await tabs(page).getByRole("button", { name: "Payouts" }).click();
  await expect(page.getByLabel("Entry ($)")).toBeVisible();
  return page;
}

/** An event published straight into the stand-in database, with sign-ups as given. */
function published(d: Devices, t: Tournament, registrations: Registration[], cap: number | null) {
  d.db.set(t.id, { key: DIRECTOR_KEY, state: toPublic(t), priv: t, rev: 1, signup: { open: true, cap, registrations: structuredClone(registrations) } });
}

/**
 * A player's device that signed up for four events: in, waiting, finished, and
 * one the host deleted. `offline`: the database can't be reached, and the list
 * shows what the device saw two hours ago.
 */
async function mySignups(d: Devices, offline: boolean) {
  const lives = (name: string, date: string, seed: number) => madeEarlier(() => createTournament({ name, date, entryFee: 30, tables: 2 }, seeded(seed)));
  const thursday = setupEvent();
  const saturday = lives("Saturday 9-Ball Lives", "2026-12-12", 3);
  const lastWeek = madeEarlier(() => ({ ...runningEvent(), id: "lastweek1", name: "Thursday 9-Ball Lives", date: "2026-12-03", status: "done" as const }));
  published(d, thursday, REGISTRATIONS, 16);
  published(d, saturday, [registration(1, "Ben Ortiz"), registration(2, "Cara Diaz"), registration(3, "Ann Lee", { status: "waitlisted" }), registration(4, "Eli Park", { status: "waitlisted" })], 2);
  published(d, lastWeek, [registration(1, "Ann Lee")], 16);
  const entry = (t: { id: string; name: string; date: string }, hoursAgo: number, reply: string, seen: Record<string, unknown>) => ({
    eventId: t.id,
    eventName: t.name,
    eventDate: t.date,
    name: "Ann Lee",
    signedUpAt: NOW - hoursAgo * 3_600_000,
    reply,
    ...(offline ? { last: { state: seen, checkedAt: NOW - 2 * 3_600_000 } } : {}),
  });
  const entries = [
    entry(thursday, 30, "confirmed", { kind: "in", phase: "open" }),
    entry(saturday, 20, "waitlisted", { kind: "waiting", phase: "open", waiting: 3 }),
    entry(lastWeek, 170, "confirmed", { kind: "finished" }),
    entry({ id: "gone1234", name: "Sunday 8-Ball", date: "2026-12-06" }, 100, "confirmed", { kind: "in", phase: "closed" }),
  ];
  const page = await d.open(offline ? { down: () => true } : {});
  await page.goto("/");
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), ["runout:me:signups", JSON.stringify({ v: 1, entries })]);
  await page.goto("/me");
  if (offline) await expect(page.getByRole("status")).toContainText("This shows what this device saw last.");
  await expect(page.locator(".my-row .pill")).toHaveText(
    offline ? ["You're in", "Waiting list", "You're in", "Finished"] : ["You're in", "Waiting list", "Event deleted", "Finished"],
  );
=======
/** The board just after the director reports table 1: the next match in line is called in the banner. */
async function boardCalling(d: Devices, dark: boolean) {
  const t = runningEvent();
  const director = await d.director(t);
  const page = await d.open();
  if (dark) await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(`/live/${t.id}/board`);
  await expect(page.getByRole("region", { name: "Table 1", exact: true })).toBeVisible();
  await director.locator("section.card[aria-label='Table 1'] button.player").first().click();
  await director.getByRole("button", { name: /^Confirm .+ wins$/ }).click();
  await expect(page.getByRole("status").getByText("Now calling")).toBeVisible({ timeout: 15_000 });
>>>>>>> 74a4e92cf55c7bd1076a4300e7c0bc80e81030cb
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
    name: "home-entry-fee-typo",
    title: "Home: an entry fee with a typo is refused",
    open: async (d) => {
      const page = await d.open();
      await page.goto("/");
      await page.getByLabel("Entry fee ($)").fill("2O");
      await page.getByRole("button", { name: "Create and add players" }).click();
      await expect(page.getByText("Enter a whole dollar amount, like 20")).toBeVisible();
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
    name: "director-not-saved",
    title: "Director: a change the server refused (Not saved, server path)",
    open: async (d) => {
      const t = setupEvent();
      const page = await d.holding(t, {
        server: true,
        saveAnswer: () => ({ status: 413, code: "too-large", message: "That event is too big to save. Nothing was saved." }),
      });
      await page.goto(`/t/${t.id}`);
      await expect(page.locator("header .live-dot")).toHaveText("Not saved");
      await expect(page.locator(".save-notice")).toHaveText(
        "That event is too big to save. Nothing was saved. Your changes are kept on this phone. Undo your last change and it will save again.",
      );
      return page;
    },
  },
  {
    name: "home-not-sent",
    title: "Home: an event only on this phone, while offline",
    open: async (d) => {
      const page = await d.holding(setupEvent(), { down: () => true });
      await page.reload();
      await expect(page.getByText("1 event is only on this phone. It will be sent when the connection is back.")).toBeVisible();
      await expect(page.locator(".list-row").getByText("Not sent")).toBeVisible();
      return page;
    },
  },
  {
    name: "director-running-long",
    title: "Director: round in play, one match on its table past the limit (#255)",
    open: async (d) => {
      const t = runningEvent();
      const page = await d.director(t);
      // What this phone saw: one match on for 24 minutes, the other for 6.
      const [long, short] = t.matches.filter((m) => m.round === t.round && m.table != null && !m.winner).sort((a, b) => (a.table ?? 0) - (b.table ?? 0));
      const seen = (m: typeof long, minutes: number) => ({ table: m.table, since: NOW - minutes * 60_000, exact: true });
      const watch = { v: 1, checkedAt: NOW - 10_000, trustedAt: NOW - 10_000, on: { [long.id]: seen(long, 24), [short.id]: seen(short, 6) }, left: {} };
      // Written before the app's own code runs on the reload, so the open screen can't write over it first.
      await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [`runout:tables-seen:${t.id}`, JSON.stringify(watch)]);
      await page.reload();
      await expect(page.locator(".long-matches")).toHaveText(`1 match running long: table ${long.table}`);
      return page;
    },
  },
  {
    name: "director-signups",
    title: "Director: Sign-ups tab, with a player who cancelled",
    open: async (d) => {
      const t = setupEvent();
      const page = await d.director(t);
      d.openSignups(t.id, 3);
      await tabs(page).getByRole("button", { name: "Sign-ups" }).click();
      await expect(page.locator(".person", { hasText: REGISTRATIONS[0].name })).toBeVisible();
      await expect(page.getByText("Cancelled by the player (1)")).toBeVisible();
      return page;
    },
  },
  {
    name: "director-checkin",
    title: "Director: check in at the door, one here and paid",
    open: async (d) => {
      const t = setupEvent();
      const page = await d.director(t);
      d.openSignups(t.id, 3);
      await tabs(page).getByRole("button", { name: "Sign-ups" }).click();
      await page.getByRole("button", { name: /^Check in at the door/ }).click();
      await expect(page.locator(".checkin-count")).toHaveText("0 of 3 here");
      await page.locator(".checkin-row", { hasText: "Ann Lee" }).locator(".checkin-tap").click();
      await page.locator(".checkin-row", { hasText: "Ann Lee" }).getByRole("button", { name: "Not paid" }).click();
      await page.getByRole("button", { name: "Show waiting list (1)" }).click();
      await expect(page.locator(".checkin-count")).toHaveText("1 of 3 here");
      return page;
    },
  },
  {
    name: "director-start-confirm",
    title: "Director: Start asks about sign-ups not checked in",
    open: async (d) => {
      const t = setupEvent();
      const page = await d.director(t);
      d.openSignups(t.id, 3);
      await page.getByRole("button", { name: /^Start with \d+ players$/ }).click();
      await expect(page.getByRole("alertdialog")).toContainText("3 signed up but not checked in. Start without them?");
      return page;
    },
  },
  {
    name: "director-signups-removed",
    title: "Director: Sign-ups tab with a removed player to restore",
    open: async (d) => {
      const t = setupEvent();
      const page = await d.director(t);
      d.openSignups(t.id, 3, [...REGISTRATIONS, registration(6, "Eli Park", { fargoRating: 580, status: "withdrawn" })]);
      await tabs(page).getByRole("button", { name: "Sign-ups" }).click();
      await expect(page.getByText("Removed (1)")).toBeVisible();
      await expect(page.locator(".person", { hasText: "Eli Park" }).getByRole("button", { name: "Restore" })).toBeVisible();
      return page;
    },
  },
  {
    name: "director-signups-only-removed",
    title: "Director: Sign-ups tab when the only sign-up was removed",
    open: async (d) => {
      const t = setupEvent();
      const page = await d.director(t);
      d.openSignups(t.id, 3, [registration(6, "Eli Park", { fargoRating: 580, status: "withdrawn" })]);
      await tabs(page).getByRole("button", { name: "Sign-ups" }).click();
      await expect(page.getByText("Removed (1)")).toBeVisible();
      await expect(page.getByText("Nobody is confirmed yet.")).toBeVisible();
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
    name: "director-payouts-entry-typo",
    title: "Director: Payouts tab, an entry with a typo is refused",
    open: async (d) => {
      const page = await payoutsOf(d, setupEvent());
      await page.getByLabel("Entry ($)").fill("2O");
      await page.getByLabel("Entry ($)").press("Enter");
      await expect(page.getByText("Enter a whole dollar amount, like 20")).toBeVisible();
      return page;
    },
  },
  {
    name: "director-payouts-entry-changed",
    title: "Director: Payouts tab after the entry changed, collected stays as paid",
    open: (d) => payoutsOf(d, madeEarlier(() => updateSettings(setupEvent(), { entryFee: 40 }))),
  },
  {
    name: "director-payouts-finished",
    title: "Director: Payouts tab of a finished event, money settings locked",
    open: async (d) => {
      const page = await payoutsOf(d, playedOutEvent());
      await expect(page.getByLabel("Entry ($)")).toBeDisabled();
      return page;
    },
  },
  {
    name: "director-signups-spots-typo",
    title: "Director: Sign-ups tab, spots with a typo are refused",
    open: async (d) => {
      const page = await d.director(setupEvent());
      await tabs(page).getByRole("button", { name: "Sign-ups" }).click();
      await page.getByLabel("Spots (0 for no limit)").fill("2O");
      await page.getByLabel("Spots (0 for no limit)").press("Enter");
      await expect(page.getByText("Enter a whole number, like 2")).toBeVisible();
      return page;
    },
  },
  {
    name: "director-setup-last-time",
    title: "Director: Players tab of an event made with Run again, last time's players to add",
    open: async (d) => {
      const old = runningEvent();
      const t = madeEarlier(() => runAgain(old, "2026-12-10", seeded(5)));
      const page = await d.director(t);
      // Last week's event is on this phone too, and the new one remembers it came from there.
      await page.evaluate(
        ([slot, saved, link, oldId]) => {
          localStorage.setItem(slot, saved);
          localStorage.setItem(link, oldId);
        },
        [`runout:t:${old.id}`, JSON.stringify({ t: old, key: "screens-old-key", undo: [], rev: 0 }), `runout:again:${t.id}`, old.id],
      );
      await page.reload();
      await expect(page.getByRole("region", { name: "Last time" }).getByRole("button", { name: `Add ${NAMES[0]}` })).toBeVisible();
      return page;
    },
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
    name: "join-signed-up",
    title: "Player sign-up page: your sign-up, with the private link and cancel",
    open: async (d) => {
      const page = await joinedAsAnn(d);
      await expect(page.getByRole("button", { name: "Can't make it? Cancel my spot" })).toBeVisible();
      return page;
    },
  },
  {
    name: "join-cancel-confirm",
    title: "Player sign-up page: confirm cancelling your spot",
    open: async (d) => {
      const page = await joinedAsAnn(d);
      await page.getByRole("button", { name: "Can't make it? Cancel my spot" }).click();
      await expect(page.getByRole("button", { name: "Yes, cancel my spot" })).toBeVisible();
      return page;
    },
  },
  {
    name: "join-forget-confirm",
    title: "Player sign-up page: confirm forgetting the sign-up on this phone",
    open: async (d) => {
      const page = await joinedAsAnn(d);
      await page.getByRole("button", { name: "Forget this sign-up on this phone" }).click();
      await expect(page.getByRole("button", { name: "Forget it on this phone" })).toBeVisible();
      return page;
    },
  },
  {
    name: "join-someone-else-clear-confirm",
    title: "Player sign-up page: signing up someone else, with the note and the confirm before clearing",
    open: async (d) => {
      const page = await joinedAsAnn(d);
      await page.getByRole("button", { name: "Sign up someone else on this phone" }).click();
      await page.getByRole("button", { name: "Not Ann Lee? Clear these details" }).click();
      await expect(page.getByRole("button", { name: "Clear and forget it" })).toBeVisible();
      return page;
    },
  },
  {
    name: "join-cancelled",
    title: "Player sign-up page: after cancelling",
    open: async (d) => {
      const page = await joinedAsAnn(d);
      await page.getByRole("button", { name: "Can't make it? Cancel my spot" }).click();
      await page.getByRole("button", { name: "Yes, cancel my spot" }).click();
      await expect(page.getByRole("status")).toContainText("You cancelled your spot");
      await expect(page.locator(".list-row", { hasText: "Dan Wu" })).toBeVisible();
      return page;
    },
  },
  {
    name: "join-started-signed-up",
    title: "Player sign-up page: your sign-up after the start (no cancel)",
    open: async (d) => {
      const t = runningEvent();
      await d.director(t);
      d.openSignups(t.id, 16);
      const page = await d.open();
      await page.goto(`/join/${t.id}#c=${ANN_CODE}`);
      await expect(page.getByText("The tournament has started. Ask the host if you can't play.")).toBeVisible();
      return page;
    },
  },
  {
    name: "join-link-dead",
    title: "Player sign-up page: a private link that doesn't work",
    open: async (d) => {
      const t = setupEvent();
      await d.director(t);
      d.openSignups(t.id, 16);
      const page = await d.open();
      await page.goto(`/join/${t.id}#c=${"f".repeat(32)}`);
      await expect(page.getByText("That sign-up link doesn't work any more.", { exact: false })).toBeVisible();
      return page;
    },
  },
  {
    name: "director-players-cancelled",
    title: "Director: Players tab, a player who cancelled after being added",
    open: async (d) => {
      const fay = registration(6, "Fay Grant", { fargoRating: 580 });
      const t = madeEarlier(() => addRegistrations(setupEvent(), [fay]));
      const page = await d.director(t);
      d.openSignups(t.id, 16, [...REGISTRATIONS, { ...fay, status: "withdrawn", cancelledAt: NOW - 5 * 60_000 }]);
      await expect(page.locator(".person", { hasText: "Fay Grant" })).toContainText("Cancelled their sign-up", { timeout: 12_000 });
      return page;
    },
  },
  {
    name: "join-hidden-character",
    title: "Player sign-up page: a name with a hidden character",
    open: async (d) => {
      const t = setupEvent();
      await d.director(t);
      d.openSignups(t.id, 16);
      const page = await d.open();
      await page.goto(`/join/${t.id}`);
      // A zero-width space, as when a name is pasted from somewhere else.
      await page.getByLabel("Name", { exact: true }).fill("Ann\u200bLee");
      await page.getByLabel("Phone", { exact: true }).fill("416-555-0199");
      await page.getByRole("button", { name: "Sign up", exact: true }).click();
      await expect(page.locator("form [role=alert]")).toHaveText("That name has a hidden character. Try typing it instead of pasting it.");
      return page;
    },
  },
  {
    name: "join-rate-limited",
    title: "Player sign-up page: too many sign-ups from one network (server path)",
    open: async (d) => {
      const t = setupEvent();
      await d.director(t);
      d.openSignups(t.id, 16);
      // The server's routes on, answering this device's first sign-up with the request limit's 429.
      const page = await d.open({ server: true, signupsBeforeLimit: 0 });
      await page.goto(`/join/${t.id}`);
      await page.getByLabel("Name", { exact: true }).fill("Eve Park");
      await page.getByLabel("Phone", { exact: true }).fill("416-555-0199");
      await page.getByRole("button", { name: "Sign up", exact: true }).click();
      await expect(page.locator("form [role=alert]")).toHaveText(
        "Lots of sign-ups just came from this network, so it's paused for a few minutes. Nobody was signed up. Try again in 7 minutes.",
      );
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
    name: "my-signups",
    title: "Player: My sign-ups (in, waiting, deleted, finished)",
    open: (d) => mySignups(d, false),
  },
  {
    name: "my-signups-offline",
    title: "Player: My sign-ups offline, with when it last checked",
    open: (d) => mySignups(d, true),
  },
  {
    name: "my-signups-empty",
    title: "Player: My sign-ups with nothing signed up",
    open: async (d) => {
      const page = await d.open();
      await page.goto("/me");
      await expect(page.getByRole("heading", { name: "No sign-ups on this device yet" })).toBeVisible();
      return page;
    },
  },
  {
    name: "join-signed-up",
    title: "Player sign-up page: signed up, with the way to My sign-ups",
    open: async (d) => {
      const t = setupEvent();
      await d.director(t);
      d.openSignups(t.id, 16);
      const page = await d.open();
      await page.goto(`/join/${t.id}`);
      await page.getByLabel("Name", { exact: true }).fill("Eve Park");
      await page.getByLabel("Phone", { exact: true }).fill("416-555-0199");
      await page.getByRole("button", { name: "Sign up", exact: true }).click();
      await expect(page.getByRole("link", { name: "See all my sign-ups" })).toBeVisible();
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
    name: "director-event-actions",
    title: "Director: This event (finish, end early, cancel, remove, delete)",
    open: eventActions,
  },
  {
    name: "director-end-early",
    title: "Director: end early, with the prize split",
    open: async (d) => {
      const page = await eventActions(d);
      await page.getByRole("region", { name: "This event" }).getByRole("button", { name: "End early" }).click();
      await expect(page.getByRole("region", { name: "End the tournament early" })).toBeVisible();
      return page;
    },
  },
  {
    name: "director-finish-confirm",
    title: "Director: finish the tournament, winner and runner-up picked",
    open: async (d) => {
      const page = await eventActions(d);
      await page.getByRole("region", { name: "This event" }).getByRole("button", { name: "Finish the tournament" }).click();
      const card = page.getByRole("region", { name: "Finish the tournament" });
      await card.getByLabel(/^Winner/).selectOption({ label: "Priya S." });
      await card.getByLabel(/^Runner-up/).selectOption({ label: "Marcus T." });
      await card.getByLabel("Note, shown to players (optional)").fill("Final played at the bar");
      await expect(card.getByRole("button", { name: "Finish it" })).toBeEnabled();
      return page;
    },
  },
  {
    name: "director-finish-refused",
    title: "Director: finish card refusing the same player twice",
    open: async (d) => {
      const page = await eventActions(d);
      await page.getByRole("region", { name: "This event" }).getByRole("button", { name: "Finish the tournament" }).click();
      const card = page.getByRole("region", { name: "Finish the tournament" });
      await card.getByLabel(/^Winner/).selectOption({ label: "Priya S." });
      await card.getByLabel(/^Runner-up/).selectOption({ label: "Priya S." });
      await expect(card.getByRole("alert")).toHaveText("The runner-up has to be someone other than the winner.");
      return page;
    },
  },
  {
    name: "director-finished",
    title: "Director: Payouts after a finish with a named winner",
    open: async (d) => {
      const page = await d.director(finishedEvent());
      await tabs(page).getByRole("button", { name: "Payouts" }).click();
      await expect(page.getByRole("status", { name: "Result" })).toContainText("Priya S.");
      return page;
    },
  },
  {
    name: "director-left-running",
    title: "Director: \"Did this tournament finish?\" after 12 quiet hours",
    open: async (d) => {
      const page = await d.director(leftRunningEvent());
      await expect(page.getByRole("status", { name: "Did this tournament finish?" })).toBeVisible();
      return page;
    },
  },
  {
    name: "director-cancel-confirm",
    title: "Director: cancel, with a reason for players",
    open: async (d) => {
      const page = await eventActions(d);
      await page.getByRole("region", { name: "This event" }).getByRole("button", { name: "Cancel the event" }).click();
      await page.getByLabel("Reason, shown to players (optional)").fill("Venue lost power. Back next Thursday.");
      return page;
    },
  },
  {
    name: "director-delete-confirm",
    title: "Director: delete, typing the name to confirm",
    open: async (d) => {
      const page = await eventActions(d);
      await page.getByRole("region", { name: "This event" }).getByRole("button", { name: "Delete the event" }).click();
      await page.getByLabel(/^Type the event name to confirm/).fill("Thursday 9-Ball");
      await expect(page.getByRole("button", { name: "Delete forever" })).toBeDisabled();
      return page;
    },
  },
  {
    name: "director-delete-failed",
    title: "Director: a delete the server turned down",
    open: async (d) => {
      const page = await eventActions(d);
      await page.context().route("**/rest/v1/rpc/delete_event", (route) =>
        route.request().method() === "POST"
          ? route.fulfill({
              status: 409,
              headers: { "access-control-allow-origin": "*", "content-type": "application/json" },
              body: JSON.stringify({ code: "23503", message: "refused" }),
            })
          : route.fallback(),
      );
      await page.getByRole("region", { name: "This event" }).getByRole("button", { name: "Delete the event" }).click();
      await page.getByLabel(/^Type the event name to confirm/).fill("Thursday 9-Ball Lives");
      await page.getByRole("button", { name: "Delete forever" }).click();
      await expect(page.locator(".toast")).toContainText("The server couldn't delete the event");
      return page;
    },
  },
  {
    name: "director-cancelled",
    title: "Director: a cancelled event",
    open: async (d) => {
      const page = await d.director(cancelledEvent());
      await expect(page.locator(".banner.called-off")).toBeVisible();
      return page;
    },
  },
  {
    name: "director-ended-early",
    title: "Director: Payouts after ending early",
    open: async (d) => {
      const page = await d.director(endedEvent());
      await tabs(page).getByRole("button", { name: "Payouts" }).click();
      await expect(page.locator(".money", { hasText: /^Each of/ })).toBeVisible();
      return page;
    },
  },
  {
    name: "director-deleted",
    title: "Director link of a deleted event",
    open: async (d) => {
      const id = setupEvent().id;
      d.deleted(id);
      const page = await d.open();
      await page.goto(`/t/${id}#k=${DIRECTOR_KEY}`);
      await expect(page.getByRole("heading", { name: "This event was deleted" })).toBeVisible();
      return page;
    },
  },
  {
    name: "home-remove",
    title: "Home: removing an event from this phone",
    open: async (d) => {
      const t = setupEvent();
      const page = await d.director(t);
      await page.goto("/");
      await page.getByRole("button", { name: `Remove ${t.name} from this phone` }).click();
      await expect(page.getByRole("group", { name: `Remove ${t.name}` })).toBeVisible();
      return page;
    },
  },
  {
    name: "live-cancelled",
    title: "Live view of a cancelled event (public)",
    open: async (d) => {
      const page = await publicPage(d, cancelledEvent(), "/live/:id");
      await expect(page.getByText("This event was cancelled")).toBeVisible();
      return page;
    },
  },
  {
    name: "live-ended-early",
    title: "Live view of an event ended early (public)",
    open: async (d) => {
      const page = await publicPage(d, endedEvent(), "/live/:id");
      await expect(page.locator(".banner", { hasText: "Ended early" })).toBeVisible();
      return page;
    },
  },
  {
    name: "live-finished",
    title: "Live view after the director finished it with a winner (public)",
    open: async (d) => {
      const page = await publicPage(d, finishedEvent(), "/live/:id");
      await expect(page.getByRole("status", { name: "Result" })).toContainText("Priya S.");
      await expect(page.locator("header .live-dot")).toHaveText("Finished");
      return page;
    },
  },
  {
    name: "live-left-running",
    title: "Live view of an event left running: \"Last updated\" instead of Live (public)",
    open: async (d) => {
      const page = await publicPage(d, leftRunningEvent(), "/live/:id");
      await expect(page.locator("header .live-dot")).toContainText("Last updated");
      return page;
    },
  },
  {
    name: "join-finished",
    title: "Player sign-up page of a finished event",
    open: async (d) => {
      const t = finishedEvent();
      await d.director(t);
      d.openSignups(t.id, 16);
      const page = await d.open();
      await page.goto(`/join/${t.id}`);
      await expect(page.getByText("This event is over")).toBeVisible();
      return page;
    },
  },
  {
    name: "live-deleted",
    title: "Live view of a deleted event (public)",
    open: async (d) => {
      const id = setupEvent().id;
      d.deleted(id);
      const page = await d.open();
      await page.goto(`/live/${id}`);
      await expect(page.getByRole("heading", { name: "This event no longer exists" })).toBeVisible();
      return page;
    },
  },
  {
    name: "join-cancelled",
    title: "Player sign-up page of a cancelled event",
    open: async (d) => {
      const t = cancelledEvent();
      await d.director(t);
      d.openSignups(t.id, 16);
      const page = await d.open();
      await page.goto(`/join/${t.id}`);
      await expect(page.getByText("This event was cancelled")).toBeVisible();
      return page;
    },
  },
  {
    name: "team-cancelled",
    title: "Team event sign-up page, cancelled (public)",
    open: async (d) => {
      const page = await publicPage(d, cancelledTeamEvent(), "/live/:id");
      await expect(page.getByText("This event was cancelled")).toBeVisible();
      return page;
    },
  },
  {
    name: "board-cancelled",
    title: "Big-screen board of a cancelled event",
    devices: ["tv"],
    open: async (d) => {
      const page = await publicPage(d, cancelledEvent(), "/live/:id/board");
      await expect(page.getByText("This event was cancelled")).toBeVisible();
      return page;
    },
  },
  {
    name: "board-team-cancelled",
    title: "Big-screen board of a cancelled team event",
    devices: ["tv"],
    open: async (d) => {
      const page = await publicPage(d, cancelledTeamEvent(), "/live/:id/board");
      await expect(page.getByText("This event was cancelled")).toBeVisible();
      return page;
    },
  },
  {
    name: "board-ended-early",
    title: "Big-screen board of an event ended early",
    devices: ["tv"],
    open: async (d) => {
      const page = await publicPage(d, endedEvent(), "/live/:id/board");
      await expect(page.getByText("Ended early · Prize split")).toBeVisible();
      return page;
    },
  },
  {
    name: "board-finished",
    title: "Big-screen board after a finish with a named winner",
    devices: ["tv"],
    open: async (d) => {
      const page = await publicPage(d, finishedEvent(), "/live/:id/board");
      await expect(page.locator(".board-winner-name")).toHaveText("Priya S.");
      return page;
    },
  },
  {
    name: "live-follow",
    title: "Live view, following a player",
    open: async (d) => {
      const t = runningEvent();
      await d.director(t);
      const page = await d.open();
      await page.goto("/");
      const followed = matchesWaiting(t)[0]?.a ?? t.players[0].id;
      await page.evaluate(([k, v]) => localStorage.setItem(k, v), [`runout:follow:${t.id}`, followed]);
      await page.goto(`/live/${t.id}`);
      await expect(page.locator("section.follow-card .follow-text")).toBeVisible();
      return page;
    },
  },
  {
    name: "live-follow-picker",
    title: "Live view, picking a player to follow",
    open: async (d) => {
      const t = runningEvent();
      await d.director(t);
      const page = await d.open();
      await page.goto(`/live/${t.id}`);
      await page.getByRole("button", { name: "Follow a player" }).click();
      await expect(page.getByRole("region", { name: "Follow a player" }).locator(".follow-choice").first()).toBeVisible();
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
  {
    name: "board-calling",
    title: "Big-screen board: a match called to a table",
    devices: ["tv", "tv720"],
    open: (d) => boardCalling(d, false),
  },
  {
    name: "board-calling-dark",
    title: "Big-screen board: a match called to a table, dark",
    devices: ["tv", "tv720"],
    open: (d) => boardCalling(d, true),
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
