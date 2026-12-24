// DMS8 check-in at the door (contract: apps/mobile/tests/dms8-contract.md, part A). The web's
// check-in (apps/events/components/checkin.tsx and the Start confirm in components/director.tsx,
// PR 264, decision 0017) on the phone: "here" means "in the player list", so a check-in is the
// domain's checkIn / undoCheckIn through DMS1's apply, offline included. Nothing new is stored.
// A row shows the name, rating and lives only: never a phone, email or Fargo ID.
// Plain .ts with no React Native or Expo import, so Node runs it.
// Test-first stubs: the Builder fills these in.

import type { Tournament } from "@runout/domain/engine";
import type { Registration } from "@runout/domain/signup";
import type { SignupServer } from "./signup-server.ts";

const notBuilt = (name: string): never => {
  throw new Error(`DMS8: ${name} is not built yet`);
};

/** The web's words (apps/events/components/checkin.tsx). */
export const CHECK_IN: {
  title: string;
  help: string;
  closed: string;
  walkIn: string;
  latePlayer: string;
  back: string;
  search: string;
  nobodyConfirmed: string;
  waitingNote: string;
  hideWaiting: string;
  noWaitingMatch: string;
} = {
  title: "",
  help: "",
  closed: "",
  walkIn: "",
  latePlayer: "",
  back: "",
  search: "",
  nobodyConfirmed: "",
  waitingNote: "",
  hideWaiting: "",
  noWaitingMatch: "",
};

/** The Sign-ups tab's button that opens check-in, or null when the event is cancelled (the web hides it). */
export type CheckInEntry = { label: string; count: string };

export function checkInEntry(t: Tournament, registrations: Registration[]): CheckInEntry | null {
  void t;
  void registrations;
  return notBuilt("checkInEntry");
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

export function checkInView(t: Tournament, registrations: Registration[], query = "", showWaiting = false): CheckInView {
  void t;
  void registrations;
  void query;
  void showWaiting;
  return notBuilt("checkInView");
}

/** The web's line when a search finds nobody confirmed. */
export function noMatchLine(query: string, locked: boolean): string {
  void query;
  void locked;
  return notBuilt("noMatchLine");
}

/** "Show waiting list (N)". */
export function showWaitingLabel(n: number): string {
  void n;
  return notBuilt("showWaitingLabel");
}

/** Two taps on one row closer than REPEAT_TAP_MS are one tap (isRepeatTap). `now` in ms. */
export function createTapGuard(): { allow(registrationId: string, now: number): boolean } {
  return notBuilt("createTapGuard");
}

/** The step for a tap on a row: checkIn when not here, undoCheckIn when here. Null for a disabled row or one not in the list. */
export function checkInStep(row: CheckInRowView, registrations: Registration[]): ((t: Tournament) => Tournament) | null {
  void row;
  void registrations;
  return notBuilt("checkInStep");
}

/** The Paid / Not paid button's step: setPaid to the other value. The screen applies it with { undoable: false }, as the web. */
export function paidStep(playerId: string, paid: boolean): (t: Tournament) => Tournament {
  void playerId;
  void paid;
  return notBuilt("paidStep");
}

// Start asks about sign-ups not checked in (web: PlayersTab tryStart)

/** The longest Start waits for a fresh sign-up list (the web's START_CHECK_MS). */
export const START_CHECK_MS = 0;

/** The Start button's words while the list is read. */
export const CHECKING = "";

/** Where "Back to check-in" goes: the Sign-ups tab with check-in open. */
export function checkInPath(id: string): string {
  void id;
  return notBuilt("checkInPath");
}

export type StartPrompt = { text: string; start: string; back: string; backTo: "check-in" | null };

/**
 * The Round tab's question before Start. With confirmed sign-ups not checked in: startWithoutMessage,
 * Start, "Back to check-in". Otherwise (or with no list) the phone's own startQuestion and "Back".
 */
export function startPrompt(t: Tournament, registrations: Registration[] | null): StartPrompt {
  void t;
  void registrations;
  return notBuilt("startPrompt");
}

/** One read of the sign-up list for Start, through DMS3's SignupServer. Null when refused or not answered. */
export function readRegistrations(server: Pick<SignupServer, "list">, id: string, key: string): Promise<Registration[] | null> {
  void server;
  void id;
  void key;
  return notBuilt("readRegistrations");
}

/** `read` raced with `waitMs`: the list, or null when it fails or takes longer. */
export function listForStart(read: () => Promise<Registration[] | null>, waitMs: number = START_CHECK_MS): Promise<Registration[] | null> {
  void read;
  void waitMs;
  return notBuilt("listForStart");
}
