// "Run this again" (audit gap 2, docs/decisions/0045-run-this-again.md). A hall's weekly
// tournament is the same event every week, so a director can make next week's from a finished
// or past one: same settings, a date they pick, nothing else. The web (apps/events) and the
// phone (apps/mobile) share this file, as they share signup-settings.ts.
//
// What is copied: the event's own settings (lives: entry, cut, split, tables, deposit note;
// team: format words, start time, where, team size, fees, caps, prizes, how to register, other
// costs), whether it took sign-ups and its spots, and the hall it was at. What is never copied:
// players, teams, matches, draws, results, payments, sign-ups, the draw seed or the director key.
// The new event gets a new id, a new seed and a new key from the same sources a new event does,
// so last week's link never opens it and nobody on last week's list hears about it.
//
// Reads of the old event go only through the public reads anyone may make (its sign-up summary
// and its hall), never with its key, so a device key (decision 0041) on the old copy changes
// nothing here. No rule of any format changes: the copy is made by createTournament and
// createTeamEvent, as a new event is.
//
// Pure: every read and write is passed in, so Node tests run it.

import { createTournament, updateSettings, type Rng, type Tournament } from "../engine.ts";
import { createTeamEvent, teamDateProblem, type TeamEvent } from "../teams.ts";
import { formatStartTime, startTimeProblem } from "../start-time.ts";

export type AgainEvent = Tournament | TeamEvent;

export const isTeamEvent = (e: AgainEvent): e is TeamEvent => "kind" in e && e.kind === "team";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Days since 1970 for a real YYYY-MM-DD day, or null. */
function dayNumber(date: unknown): number | null {
  if (typeof date !== "string" || date === "" || teamDateProblem(date) !== null) return null;
  const [y, m, d] = date.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

function dayText(n: number): string {
  const d = new Date(n * DAY_MS);
  const pad = (x: number) => String(x).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/**
 * Whether "Run this again" shows: a lives tournament that is finished, or any event whose date
 * has passed. `today` is the device's own day (YYYY-MM-DD). An event with no date shows it only
 * once finished.
 */
export function canRunAgain(e: AgainEvent, today: string): boolean {
  if (!isTeamEvent(e) && e.status === "done") return true;
  const day = dayNumber(e.date);
  const now = dayNumber(today);
  return day !== null && now !== null && day < now;
}

/**
 * The date the review screen starts on: a week after the old event, moved on a whole week at a
 * time until it is today or later, so it stays on the same weekday. Today when the old event had
 * no date. The director can pick any other day.
 */
export function suggestedDate(oldDate: string, today: string): string {
  const now = dayNumber(today);
  if (now === null) return "";
  const old = dayNumber(oldDate);
  if (old === null) return today;
  let next = old + 7;
  if (next < now) next += Math.ceil((now - next) / 7) * 7;
  return dayText(next);
}

/** The longest name the server keeps (packages/api/src/events.ts createEvent). */
export const NAME_MAX = 60;
export const NAME_MISSING = "Enter a name for the event.";
export const NAME_TOO_LONG = "An event name is at most 60 characters.";
export const PICK_DATE = "Pick the date of the new event.";
export const DATE_GONE = "That date has passed. Pick today or a later date.";
export const NOT_AGAIN = "Only a finished or past event can be run again.";
export const NO_ROOM_HERE = "This device couldn't keep the new event. Free up some space and try again.";
export const NO_NEW_ID = "Couldn't pick a new event id. Try again.";

/** What the director typed on the review screen. */
export type AgainPick = { name: string; date: string; openSignups: boolean };

export type PickField = "name" | "date";
export type PickProblems = Partial<Record<PickField, string>>;

/** Every reason the review screen's fields can't be used, or an empty object. */
export function pickProblems(pick: Pick<AgainPick, "name" | "date">, today: string): PickProblems {
  const out: PickProblems = {};
  const name = pick.name.trim();
  if (name === "") out.name = NAME_MISSING;
  else if (name.length > NAME_MAX) out.name = NAME_TOO_LONG;
  const date = pick.date.trim();
  const shape = date === "" ? PICK_DATE : teamDateProblem(date);
  if (shape) out.date = shape.endsWith(".") ? shape : `${shape}.`;
  else if (dayNumber(today) !== null && date < today) out.date = DATE_GONE;
  return out;
}

const money = (n: number) => `$${n.toLocaleString("en-US")}`;
const orNotSet = (s: string) => (s.trim() === "" ? "Not set" : s.trim());

/** One line of the review screen's "Copied" list. */
export type CopiedLine = { label: string; value: string };

/** The settings that come across, as the review screen lists them. Read from the old event. */
export function copiedSettings(e: AgainEvent): CopiedLine[] {
  if (isTeamEvent(e)) {
    return [
      { label: "Format", value: e.format.trim() === "" ? "Team event" : `Team event, ${e.format.trim()}` },
      { label: "Start time", value: orNotSet(e.startTime) },
      { label: "Where", value: orNotSet(e.venue) },
      { label: "Team size", value: `${e.teamSize} players` },
      { label: "Team fee", value: money(e.teamFee) },
      { label: "Deposit to hold a spot", value: money(e.deposit) },
      { label: "Teams", value: `Up to ${e.maxTeams}` },
      { label: "Skill level cap", value: String(e.slCap) },
      { label: "Prizes", value: e.prizes.length === 0 ? "None" : e.prizes.map(money).join(", ") },
      { label: "How to register", value: orNotSet(e.registerInfo) },
      { label: "Other costs", value: money(e.otherCosts) },
    ];
  }
  return [
    { label: "Format", value: "Lives tournament" },
    { label: "Start time", value: formatStartTime(e.startTime) || "Not set" },
    { label: "Entry", value: e.entryFee === 0 ? "Free" : money(e.entryFee) },
    { label: "Your cut", value: `${money(e.houseFee)} a player` },
    { label: "First place", value: `${e.firstPct}% of the prize pool` },
    { label: "Tables", value: String(e.tables) },
    { label: "Deposit to hold a spot", value: e.depositToHold === true ? "Yes" : "No" },
  ];
}

/** What the review screen says stays behind. */
export const LEFT_BEHIND = "Players, teams, results, payments and sign-ups stay with the old event. None of them are copied, and nobody on the old list is told.";
/** What the review screen says about co-directors. */
export const CO_DIRECTORS = "The new event has its own director link. Send it to your co-directors once it's made: last week's link only opens last week's event.";

/**
 * The new event: the old one's settings with the picked name and date, a new id and a new seed
 * (from `rng`, the secure random source), and nothing else. Throws only when the old event's
 * money settings can't be kept (createTournament's own check), which a saved event never has.
 */
export function againCopy(e: AgainEvent, pick: Pick<AgainPick, "name" | "date">, rng: Rng): AgainEvent {
  const name = pick.name.trim();
  const date = pick.date.trim();
  if (isTeamEvent(e)) {
    return createTeamEvent(
      {
        name,
        date,
        startTime: e.startTime,
        venue: e.venue,
        format: e.format,
        teamFee: e.teamFee,
        deposit: e.deposit,
        maxTeams: e.maxTeams,
        slCap: e.slCap,
        teamSize: e.teamSize,
        prizes: [...e.prizes],
        registerInfo: e.registerInfo,
        otherCosts: e.otherCosts,
      },
      rng,
    );
  }
  // A start time that can't be shown (only a hand-edited save has one) isn't copied, so the copy still makes.
  const startTime = startTimeProblem(e.startTime) === null ? e.startTime : undefined;
  const made = createTournament({ name, date, startTime, entryFee: e.entryFee, houseFee: e.houseFee, firstPct: e.firstPct, tables: e.tables }, rng);
  return e.depositToHold === true ? updateSettings(made, { depositToHold: true }) : made;
}

/** The hall an event is at (event_venues, read through the public price route). */
export type Hall = { venueId: string; venueName: string };

/** The old event's sign-up setup and hall, as read from its public reads. */
export type Carried = {
  /** null: the old event never took sign-ups through Runout, so the new one doesn't either. */
  signups: { cap: number | null } | null;
  hall: Hall | null;
};

/** The public reads of the old event. None of them takes a key. */
export type ReadIo = {
  /** Lives: GET /api/v1/events/:id/signup. null when it takes no sign-ups. */
  signups(id: string): Promise<{ open: boolean; cap: number | null } | null | "error">;
  /** Team: team_signup_info. null when it takes no sign-ups. */
  teamSignups(id: string): Promise<{ open: boolean } | null | "error">;
  /** GET /api/v1/memberships/events/:id/price, with no sign-in: the hall, or null. */
  hall(id: string, entryCents: number): Promise<Hall | null | "error">;
};

export const UNREAD_SIGNUPS = "Couldn't check the old event's sign-ups, so the new one starts with sign-ups closed.";
export const UNREAD_HALL = "Couldn't check which hall the old event was at, so the new one isn't at a hall yet.";

export type Found = { carried: Carried; unread: string[] };

/** Reads what the old event's settings don't hold. A read that fails is said, never guessed. */
export async function readCarried(io: ReadIo, e: AgainEvent): Promise<Found> {
  const unread: string[] = [];
  let signups: Carried["signups"] = null;
  if (isTeamEvent(e)) {
    const s = await io.teamSignups(e.id).catch(() => "error" as const);
    if (s === "error") unread.push(UNREAD_SIGNUPS);
    else if (s) signups = { cap: null };
  } else {
    const s = await io.signups(e.id).catch(() => "error" as const);
    if (s === "error") unread.push(UNREAD_SIGNUPS);
    else if (s) signups = { cap: s.cap };
  }
  const fee = isTeamEvent(e) ? e.teamFee : e.entryFee;
  const cents = Number.isInteger(fee) && fee >= 0 ? fee * 100 : 0;
  const h = await io.hall(e.id, cents).catch(() => "error" as const);
  if (h === "error") unread.push(UNREAD_HALL);
  return { carried: { signups, hall: h === "error" ? null : h }, unread };
}

export type Step = { ok: true } | { ok: false; message: string };
/** waiting: a request now waits for the hall's owner or a manager to say yes. */
export type HallStep = { ok: true; waiting?: boolean } | { ok: false; message: string };

/** Where a director puts an event at a hall themselves (decision 0050). */
export const HALL_CARD_HINT = "Ask the hall from the Hall card on the Sign-ups tab.";

/** The writes for the new event, each with the new event's own key. */
export type FollowIo = {
  setSignups(id: string, key: string, settings: { open: boolean; cap: number | null }): Promise<Step>;
  setTeamSignups(id: string, key: string, open: boolean): Promise<Step>;
  /**
   * Asks the hall to take it (POST .../hall-request, decision 0050), signed in: the hall's owner
   * or a manager puts it there at once; anyone else leaves a request the hall answers in the
   * app (waiting). The director key never goes to the hall's people.
   */
  setHall(id: string, key: string, venueId: string): Promise<HallStep>;
};

/** One line of the done screen: what happened to a carried setting. */
export type DoneLine = { ok: boolean; text: string };

const sentence = (s: string) => {
  const t = s.trim();
  return t === "" ? "" : /[.!?]$/.test(t) ? `${t} ` : `${t}. `;
};

function signupLine(open: boolean, cap: number | null): string {
  if (!open) return "Sign-ups are closed. Open them on the Sign-ups tab when you're ready.";
  return cap == null ? "Sign-ups are open, with no limit." : `Sign-ups are open, with ${cap} spots.`;
}

/** Sets up sign-ups and the hall on the new event, once the server has it. Never throws. */
export async function carryOver(io: FollowIo, made: AgainEvent, key: string, carried: Carried, openSignups: boolean): Promise<DoneLine[]> {
  const lines: DoneLine[] = [];
  const run = <S extends Step | HallStep>(step: () => Promise<S>) => step().catch((): Step => ({ ok: false, message: "Couldn't reach Runout." }));
  if (carried.signups) {
    const cap = isTeamEvent(made) ? null : carried.signups.cap;
    // Closed with no limit is how a new event starts, so there is nothing to send.
    if (!openSignups && cap == null) lines.push({ ok: true, text: signupLine(false, null) });
    else {
      const r = await run(() => (isTeamEvent(made) ? io.setTeamSignups(made.id, key, openSignups) : io.setSignups(made.id, key, { open: openSignups, cap })));
      lines.push(r.ok ? { ok: true, text: signupLine(openSignups, cap) } : { ok: false, text: `Sign-ups weren't set up. ${sentence(r.message)}Set them on the Sign-ups tab.` });
    }
  }
  if (carried.hall) {
    const { venueId, venueName } = carried.hall;
    const r: HallStep = await run(() => io.setHall(made.id, key, venueId));
    lines.push(
      !r.ok
        ? { ok: false, text: `It isn't at ${venueName} yet. ${sentence(r.message)}${HALL_CARD_HINT}` }
        : r.waiting
          ? { ok: true, text: `Asked ${venueName} to take it, like last time. Its owner or a manager says yes or no in the app; the Hall card on the Sign-ups tab shows the answer.` }
          : { ok: true, text: `It's at ${venueName}, like last time.` },
    );
  }
  return lines;
}

/** What creating the new event needs from the app. */
export type RunAgainIo = {
  /** The secure random source: it picks the id and the seed. */
  rng: Rng;
  /** @runout/domain/random newKey. */
  newKey: () => string;
  /** Whether this device already holds an event with this id (it would be overwritten). */
  heldHere(id: string): Promise<boolean>;
  /** Keeps the new event on this device, unsent, and notes it was made here. False: no room. */
  keep(e: AgainEvent, key: string): Promise<boolean>;
  /** Sends its first save and waits for the answer. "later": not online yet, it goes when it can. */
  publish(id: string): Promise<"saved" | "later" | { refused: string }>;
  follow: FollowIo;
};

export type RunAgainResult =
  | { ok: true; id: string; key: string; kind: "lives" | "team"; published: boolean; lines: DoneLine[] }
  | { ok: false; problems: PickProblems; message: string | null };

const NOT_ONLINE_YET = "It's kept on this device and goes online as soon as there's a connection.";

/**
 * Makes the new event after the director's review: checks the fields, keeps the copy on this
 * device, waits for its first save, then sets up sign-ups and the hall. Nothing reaches the
 * server before the director taps create, and nothing is sent for the old event.
 */
export async function runAgain(io: RunAgainIo, source: AgainEvent, pick: AgainPick, carried: Carried, today: string): Promise<RunAgainResult> {
  if (!canRunAgain(source, today)) return { ok: false, problems: {}, message: NOT_AGAIN };
  const problems = pickProblems(pick, today);
  if (Object.keys(problems).length > 0) return { ok: false, problems, message: null };
  let made: AgainEvent;
  try {
    made = againCopy(source, pick, io.rng);
    for (let tries = 0; (await io.heldHere(made.id)) || made.id === source.id; tries++) {
      if (tries >= 3) return { ok: false, problems: {}, message: NO_NEW_ID };
      made = againCopy(source, pick, io.rng);
    }
  } catch (e) {
    return { ok: false, problems: {}, message: e instanceof Error ? sentence(e.message).trim() : NO_NEW_ID };
  }
  const key = io.newKey();
  const kind = isTeamEvent(made) ? "team" : "lives";
  if (!(await io.keep(made, key))) return { ok: false, problems: {}, message: NO_ROOM_HERE };
  const sent = await io.publish(made.id).catch(() => "later" as const);
  if (sent !== "saved") {
    const why = sent === "later" ? NOT_ONLINE_YET : `The server didn't take it yet: ${sentence(sent.refused)}It's kept on this device.`;
    const owed = carried.signups || carried.hall ? " Set up sign-ups and the hall once it's online." : "";
    return { ok: true, id: made.id, key, kind, published: false, lines: [{ ok: false, text: `${why}${owed}` }] };
  }
  return { ok: true, id: made.id, key, kind, published: true, lines: await carryOver(io.follow, made, key, carried, pick.openSignups) };
}

/** The review screen's starting switch: open sign-ups when the old event took them. */
export const startOpen = (carried: Carried) => carried.signups !== null;
