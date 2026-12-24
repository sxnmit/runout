// DMS8 the team event's Sign-ups tab (contract: apps/mobile/tests/dms8-contract.md, part B): the
// web's TeamSignupsTab and useTeamRequests (apps/events/components/team-signups.tsx, PR 80) on the
// phone. Open or close team sign-ups, and add, decline or restore the teams that ask. Adding puts
// the team on the event with the domain's addTeam (requestToTeam) through DMS1's apply, then marks
// the request added. The request list (captains' phones and emails) is held in memory only.
// Plain .ts with no React Native or Expo import, so Node runs it.
// Test-first stubs: the Builder fills these in.

import type { TeamEvent } from "@runout/domain/teams";
import type { TeamSignupAdmin, TeamSignupServer } from "../team-signup-server.ts";

const notBuilt = (name: string): never => {
  throw new Error(`DMS8: ${name} is not built yet`);
};

/** The web's POLL_MS for team requests. */
export const TEAM_SIGNUPS_POLL_MS = 0;

/** The web's words (apps/events/components/team-signups.tsx and team-director.tsx). */
export const TEAM_SIGNUP_WORDS: {
  label: string;
  open: string;
  closed: string;
  share: string;
  openHelp: string;
  closedHelp: string;
  privateNote: string;
  cancelled: string;
  none: string;
  declinedNote: string;
  add: string;
  decline: string;
  yesDecline: string;
  keep: string;
  restore: string;
  waitlist: string;
  loading: string;
  sharedWhileClosed: string;
} = {
  label: "",
  open: "",
  closed: "",
  share: "",
  openHelp: "",
  closedHelp: "",
  privateNote: "",
  cancelled: "",
  none: "",
  declinedNote: "",
  add: "",
  decline: "",
  yesDecline: "",
  keep: "",
  restore: "",
  waitlist: "",
  loading: "",
  sharedWhileClosed: "",
};

/** "Sign-ups", or "Sign-ups (N)" with N teams asking. */
export function signupsTabLabel(asking: number): string {
  void asking;
  return notBuilt("signupsTabLabel");
}

/** "Decline <team>? The captain can ask again, and you can restore it from the declined list." */
export function declineQuestion(teamName: string): string {
  void teamName;
  return notBuilt("declineQuestion");
}

/** New requests in the list; 0 before it loads. */
export function askingCount(admin: TeamSignupAdmin | null): number {
  void admin;
  return notBuilt("askingCount");
}

/** What the web says after the sign-up page is shared while sign-ups are closed; null when open or not loaded. */
export function afterShareNote(admin: TeamSignupAdmin | null): string | null {
  void admin;
  return notBuilt("afterShareNote");
}

export type RequestCard = {
  id: string;
  teamName: string;
  waitlist: boolean;
  roster: { name: string; sl: number }[];
  slTotal: number;
  /** "Captain: X · phone · email" (email left out when none). Director only. */
  contactLine: string;
  /** "Over your SL cap of N" when the team's SL is over the event's cap. */
  overCap: string | null;
  /** False while the event is cancelled: a request can still be declined, never added. */
  canAdd: boolean;
};

export type DeclinedRow = {
  id: string;
  teamName: string;
  /** "Ann (5), Bo (4), Cy (6) · SL 15". */
  rosterLine: string;
  contactLine: string;
  /** False while the event is cancelled. */
  canRestore: boolean;
};

export type TeamSignupsView = {
  open: boolean;
  /** TEAM_SIGNUP_WORDS.open or .closed. */
  toggleLabel: string;
  /** openHelp or closedHelp, then privateNote, joined by a space. */
  help: string;
  cancelledNote: string | null;
  /** "Asking to join (N)". */
  askingHeading: string;
  /** New requests, oldest first (the server's order). */
  asking: RequestCard[];
  /** TEAM_SIGNUP_WORDS.none when nobody is asking. */
  empty: string | null;
  /** "N added to your teams", null with none. */
  addedLine: string | null;
  /** "Declined (N)", null with none. */
  declinedHeading: string | null;
  declined: DeclinedRow[];
};

export function teamSignupsView(e: TeamEvent, admin: TeamSignupAdmin): TeamSignupsView {
  void e;
  void admin;
  return notBuilt("teamSignupsView");
}

/** DMS1's apply for the open team event. */
export type TeamApply = (fn: (e: TeamEvent) => TeamEvent) => Promise<{ ok: true } | { ok: false; message: string }>;

export type TeamChange =
  | { ok: true }
  | { ok: false; reason: "busy" | "cancelled" | "not-director" | "loading" | "refused" | "no-answer" | "not-added"; message: string };

export type TeamSignupsState = {
  /** Null until the first list (and after the key is refused). */
  admin: TeamSignupAdmin | null;
  problem: string | null;
  notDirector: boolean;
  /** The request whose change is on its way. */
  busy: string | null;
};

export type TeamSignupsController = {
  state(): TeamSignupsState;
  subscribe(listener: (s: TeamSignupsState) => void): () => void;
  refresh(): Promise<"shown" | "skipped" | "offline" | "refused">;
  /** Opens closed sign-ups or closes open ones, then reads the list again. */
  toggle(): Promise<TeamChange>;
  /** Adds the request's team to `e` through `apply` (unless it is already on the list), then marks it added. */
  add(e: TeamEvent, requestId: string, apply: TeamApply): Promise<TeamChange>;
  decline(requestId: string): Promise<TeamChange>;
  restore(e: TeamEvent, requestId: string): Promise<TeamChange>;
};

export function createTeamSignupsController(deps: { id: string; key: string; server: TeamSignupServer }): TeamSignupsController {
  void deps;
  return notBuilt("createTeamSignupsController");
}
