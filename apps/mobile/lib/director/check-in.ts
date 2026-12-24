// DMS8 check-in at the door (contract: apps/mobile/tests/dms8-contract.md, part A). The web's
// check-in (apps/events/components/checkin.tsx and the Start confirm in components/director.tsx,
// PR 264, decision 0017) on the phone: "here" means "in the player list", so a check-in is the
// domain's checkIn / undoCheckIn through DMS1's apply, offline included. Nothing new is stored.
// A row shows the name, rating and lives only: never a phone, email or Fargo ID.
// Plain .ts with no React Native or Expo import, so Node runs it.

import { setPaid, type Tournament } from "@runout/domain/engine";
import {
  checkIn,
  checkInCount,
  checkInRows,
  hereLabel,
  isRepeatTap,
  registrationsToAdd,
  startWithoutMessage,
  undoCheckIn,
  type CheckInRow,
  type Registration,
} from "@runout/domain/signup";
import { startQuestion } from "../../components/director/round/round-view.ts";
import type { SignupServer } from "./signup-server.ts";

/** The web's words (apps/events/components/checkin.tsx). */
export const CHECK_IN = {
  title: "Check in at the door",
  help: "Tap a name when they arrive and they join the player list. Tap again to take them off before you start.",
  closed: "The tournament has started, so check-in is closed. Anyone who arrives now joins as a late player.",
  walkIn: "Add a walk-in",
  latePlayer: "Add a late player",
  back: "Back to sign-ups",
  search: "Search sign-ups by name",
  nobodyConfirmed: "Nobody is confirmed yet.",
  waitingNote: "People on the waiting list can be checked in once you confirm them on the Sign-ups tab.",
  hideWaiting: "Hide waiting list",
  noWaitingMatch: "Nobody on the waiting list matches.",
} as const;

/** The Sign-ups tab's button that opens check-in, or null when the event is cancelled (the web hides it). */
export type CheckInEntry = { label: string; count: string };

export function checkInEntry(t: Tournament, registrations: Registration[]): CheckInEntry | null {
  if (t.cancelled != null) return null;
  return { label: CHECK_IN.title, count: hereLabel(checkInCount(t, registrations)) };
}

/** One row of the check-in list. No phone, email or Fargo ID. */
export type CheckInRowView = {
  registrationId: string;
  name: string;
  /** "Fargo 640 · 3 lives", "No rating · 1 life". */
  line: string;
  state: "Here" | "Tap when here" | "Not here" | "Waiting list";
  here: boolean;
  /** aria-pressed: null for a waiting-list row. */
  pressed: boolean | null;
  disabled: boolean;
  /** The Paid / Not paid button, only for a row that is here. */
  paid: { playerId: string; label: "Paid" | "Not paid"; paid: boolean } | null;
};

export type CheckInView = {
  /** hereLabel: "6 of 14 here". */
  count: string;
  /** Closed once the tournament starts or is cancelled. */
  locked: boolean;
  /** CHECK_IN.help, or CHECK_IN.closed when locked. */
  help: string;
  /** CHECK_IN.walkIn, or CHECK_IN.latePlayer when locked. */
  walkInLabel: string;
  confirmed: CheckInRowView[];
  /** Null when confirmed has rows; else CHECK_IN.nobodyConfirmed or noMatchLine. */
  empty: string | null;
  waitingCount: number;
  /** Null with nobody waiting; else showWaitingLabel(n) or CHECK_IN.hideWaiting. */
  waitingToggle: string | null;
  /** Null while the waiting list is hidden. */
  waiting: CheckInRowView[] | null;
  /** CHECK_IN.noWaitingMatch when shown and nothing matches, else null. */
  waitingEmpty: string | null;
};

/** The web's line under a name: the rating (or "No rating") and the lives. */
const ratingLine = (row: CheckInRow) =>
  [row.fargoRating != null ? `Fargo ${row.fargoRating}` : "No rating", `${row.lives} ${row.lives === 1 ? "life" : "lives"}`].join(" · ");

function rowView(row: CheckInRow, locked: boolean): CheckInRowView {
  const waiting = row.status !== "confirmed";
  return {
    registrationId: row.registrationId,
    name: row.name,
    line: ratingLine(row),
    state: waiting ? "Waiting list" : row.here ? "Here" : locked ? "Not here" : "Tap when here",
    here: row.here,
    pressed: waiting ? null : row.here,
    disabled: locked || waiting,
    paid: row.here && row.playerId ? { playerId: row.playerId, label: row.paid ? "Paid" : "Not paid", paid: row.paid } : null,
  };
}

/** Whether check-in is closed: once the tournament starts or is called off, the list shows as it stands. */
const isLocked = (t: Tournament) => t.status !== "setup" || t.cancelled != null;

export function checkInView(t: Tournament, registrations: Registration[], query = "", showWaiting = false): CheckInView {
  const locked = isLocked(t);
  const count = checkInCount(t, registrations);
  const rows = checkInRows(t, registrations, query);
  const waitingCount = registrations.filter((r) => r.status === "waitlisted").length;
  const confirmed = rows.confirmed.map((r) => rowView(r, locked));
  const waiting = showWaiting ? rows.waiting.map((r) => rowView(r, locked)) : null;
  return {
    count: hereLabel(count),
    locked,
    help: locked ? CHECK_IN.closed : CHECK_IN.help,
    walkInLabel: locked ? CHECK_IN.latePlayer : CHECK_IN.walkIn,
    confirmed,
    empty: confirmed.length > 0 ? null : count.of === 0 ? CHECK_IN.nobodyConfirmed : noMatchLine(query, locked),
    waitingCount,
    waitingToggle: waitingCount === 0 ? null : showWaiting ? CHECK_IN.hideWaiting : showWaitingLabel(waitingCount),
    waiting,
    waitingEmpty: waiting && waiting.length === 0 ? CHECK_IN.noWaitingMatch : null,
  };
}

/** The web's line when a search finds nobody confirmed. */
export function noMatchLine(query: string, locked: boolean): string {
  return `Nobody signed up matches \u201c${query.trim()}\u201d. ${locked ? "Add them as a late player." : "Add them as a walk-in."}`;
}

/** "Show waiting list (N)". */
export function showWaitingLabel(n: number): string {
  return `Show waiting list (${n})`;
}

/** Two taps on one row closer than REPEAT_TAP_MS are one tap (isRepeatTap). `now` in ms. */
export function createTapGuard(): { allow(registrationId: string, now: number): boolean } {
  // When each row was last tapped, so a double tap counts once instead of checking in and straight out.
  const lastTap = new Map<string, number>();
  return {
    allow(registrationId, now) {
      if (isRepeatTap(lastTap.get(registrationId), now)) return false;
      lastTap.set(registrationId, now);
      return true;
    },
  };
}

/** The step for a tap on a row: checkIn when not here, undoCheckIn when here. Null for a disabled row or one not in the list. */
export function checkInStep(row: CheckInRowView, registrations: Registration[]): ((t: Tournament) => Tournament) | null {
  if (row.disabled) return null;
  const registration = registrations.find((r) => r.id === row.registrationId);
  if (!registration) return null;
  return (t) => (row.here ? undoCheckIn(t, registration.id) : checkIn(t, registration));
}

/**
 * The Paid / Not paid button's tone, in the design kit's words: "ok" (the success colour) once paid,
 * "neutral" before. Not paid isn't a problem at the door, so it never takes the danger colour, and
 * both looks are the same size so the row doesn't move when it flips (DMS8 QA minor 1).
 */
export const paidTone = (paid: boolean): "ok" | "neutral" => (paid ? "ok" : "neutral");

/** The Paid / Not paid button's step: setPaid to the other value. The screen applies it with { undoable: false }, as the web. */
export function paidStep(playerId: string, paid: boolean): (t: Tournament) => Tournament {
  return (t) => setPaid(t, playerId, !paid);
}

// Start asks about sign-ups not checked in (web: PlayersTab tryStart)

/** The longest Start waits for a fresh sign-up list (the web's START_CHECK_MS). */
export const START_CHECK_MS = 4000;

/** The Start button's words while the list is read. */
export const CHECKING = "Checking sign-ups";

/** What "Add a walk-in" (or "Add a late player") adds to the Players tab's address, so its Name box takes the focus. */
export const WALK_IN_QUERY = "add=walk-in";

/** Whether the Players tab was opened from check-in's walk-in button, so Name takes the focus. */
export const opensForWalkIn = (add: string | string[] | undefined) => (Array.isArray(add) ? add.includes("walk-in") : add === "walk-in");

/** Where "Back to check-in" goes: the Sign-ups tab with check-in open. */
export function checkInPath(id: string): string {
  return `/director/${encodeURIComponent(id)}/signups?view=check-in`;
}

export type StartPrompt = { text: string; start: string; back: string; backTo: "check-in" | null };

/**
 * The Round tab's question before Start. With confirmed sign-ups not checked in: startWithoutMessage,
 * Start, "Back to check-in". Otherwise (or with no list) the phone's own startQuestion and "Back".
 */
export function startPrompt(t: Tournament, registrations: Registration[] | null): StartPrompt {
  const notHere = registrations ? registrationsToAdd(t, registrations).length : 0;
  if (notHere > 0) return { text: startWithoutMessage(notHere), start: "Start", back: "Back to check-in", backTo: "check-in" };
  return { text: startQuestion(t), start: "Start", back: "Back", backTo: null };
}

/** One read of the sign-up list for Start, through DMS3's SignupServer. Null when refused or not answered. */
export async function readRegistrations(server: Pick<SignupServer, "list">, id: string, key: string): Promise<Registration[] | null> {
  const answer = await server.list({ id, key });
  return answer.status === "list" ? answer.list.registrations : null;
}

/** `read` raced with `waitMs`: the list, or null when it fails or takes longer. */
export async function listForStart(read: () => Promise<Registration[] | null>, waitMs: number = START_CHECK_MS): Promise<Registration[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((done) => {
    timer = setTimeout(() => done(null), waitMs);
  });
  try {
    // A refused or failed read starts with the phone's own question, as a slow one does.
    return await Promise.race([read().catch(() => null), late]);
  } finally {
    clearTimeout(timer);
  }
}
