// DMS8 a captain asks for a spot from a team event's shared link (contract:
// apps/mobile/tests/dms8-contract.md, part C): the web's TeamSignup, TeamSignupForm and SentBanner
// (apps/events/components/team-public.tsx, PR 80) on the phone's event screen. The rules are
// @runout/domain/team-signup's (teamSignupProblems, problemField); the server checks again.
// What the captain types is held by the form only: never kept on the phone or logged.
// Plain .ts with no React Native or Expo import, so Node runs it.
// Test-first stubs: the Builder fills these in.

import type { PublicTeamEvent } from "@runout/domain/teams";
import type { TeamSignupInput, TeamSignupProblem } from "@runout/domain/team-signup";
import type { TeamSignupInfo, TeamSignupReply, TeamSignupServer } from "./team-signup-server.ts";

const notBuilt = (name: string): never => {
  throw new Error(`DMS8: ${name} is not built yet`);
};

/** The web's POLL_MS for the public team summary (apps/events/lib/use-team-signup.ts). */
export const TEAM_INFO_POLL_MS = 0;

/**
 * The public team page from an event's stored copy: toPublic's fields only. A director's full copy
 * (with captains, contacts, notes and payments) is made public first. Null when it isn't a team event.
 */
export function readTeamPage(state: unknown): PublicTeamEvent | null {
  void state;
  return notBuilt("readTeamPage");
}

/** The web's words (apps/events/components/team-public.tsx). */
export const JOIN: {
  register: string;
  full: string;
  toRegister: string;
  joinWaiting: string;
  send: string;
  sending: string;
  cancel: string;
  contactNote: string;
  closed: string;
  fullText: string;
  fullClosedText: string;
} = {
  register: "",
  full: "",
  toRegister: "",
  joinWaiting: "",
  send: "",
  sending: "",
  cancel: "",
  contactNote: "",
  closed: "",
  fullText: "",
  fullClosedText: "",
};

/** How to register, above the teams: the cancelled notice, the director's note, or the button. */
export type JoinBanner =
  | { kind: "cancelled" }
  | { kind: "closed"; label: string; text: string }
  | { kind: "open"; label: string; text: string; button: string };

/** `info` undefined until the database answers, null when the event never took sign-ups. */
export function joinBanner(page: PublicTeamEvent, info: TeamSignupInfo | null | undefined): JoinBanner {
  void page;
  void info;
  return notBuilt("joinBanner");
}

/** "Waiting for the host (N)" and the team names asking, or null with none. */
export function waitingForHost(info: TeamSignupInfo | null | undefined): { heading: string; names: string[] } | null {
  void info;
  return notBuilt("waitingForHost");
}

/** What the form holds as typed. */
export type TeamJoinDraft = {
  teamName: string;
  captainName: string;
  captainPhone: string;
  email: string;
  players: { name: string; sl: string }[];
};

/** An empty form with one row per player (the event's team size). */
export function blankJoin(page: PublicTeamEvent): TeamJoinDraft {
  void page;
  return notBuilt("blankJoin");
}

/** The web's toInput: an empty SL is NaN. */
export function joinInput(draft: TeamJoinDraft): TeamSignupInput {
  void draft;
  return notBuilt("joinInput");
}

/** What an SL box keeps of what was typed: digits only, one at most. */
export function slDigit(typed: string): string {
  void typed;
  return notBuilt("slDigit");
}

export type JoinForm = {
  /** JOIN.register, or JOIN.joinWaiting when the field is full. */
  heading: string;
  /** "All N players with their skill level (SL), the captain too if they play. Combined SL can be up to C." */
  playersNote: string;
  /** "7 / 16". */
  total: string;
  overCap: boolean;
  /** JOIN.sending, JOIN.joinWaiting (full) or JOIN.send. */
  submitLabel: string;
  submitDisabled: boolean;
  /** JOIN.closed while sign-ups are closed. */
  closedNote: string | null;
  /** The first problem, "(and N more above)" when there are more; null when the closed note already says it. */
  summary: string | null;
};

export function joinForm(page: PublicTeamEvent, draft: TeamJoinDraft, problems: TeamSignupProblem[], closed: boolean, sending: boolean): JoinForm {
  void page;
  void draft;
  void problems;
  void closed;
  void sending;
  return notBuilt("joinForm");
}

export type JoinResult =
  | { kind: "sent"; reply: TeamSignupReply; team: string }
  | { kind: "problems"; problems: TeamSignupProblem[]; closed: boolean }
  | { kind: "closed" }
  | { kind: "busy" };

/**
 * Sends one team's request: checked first with teamSignupProblems against the board's teams
 * (nothing sent when it finds a problem), one at a time, never while sign-ups are shown closed.
 */
export function createTeamJoin(deps: { id: string; server: Pick<TeamSignupServer, "register"> }): {
  send(page: PublicTeamEvent, draft: TeamJoinDraft, closed: boolean): Promise<JoinResult>;
} {
  void deps;
  return notBuilt("createTeamJoin");
}

/** The web's SentBanner: "Registration sent", "You're on the waiting list" or "Already registered". */
export function sentBanner(page: PublicTeamEvent, sent: { reply: TeamSignupReply; team: string }): { label: string; text: string } {
  void page;
  void sent;
  return notBuilt("sentBanner");
}
