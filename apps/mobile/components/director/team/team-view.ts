// DMS7 team events on the phone, without React: what the Teams, Money and Settings tabs show for
// a team event and the step each tap applies. Pure and plain .ts so Node tests load it. The rules
// are the domain's (@runout/domain/teams: addTeam, updateTeam, recordPayment, setWithdrawn,
// removeTeam, updateEvent, validateTeam, teamSl, teamStatus, money; @runout/domain/money
// parseWhole); the words are the web's (apps/events/components/team-director.tsx).
// Contract: apps/mobile/tests/dms7-contract.md, "components/director/team/team-view.ts".
// STUB: test-first commit. Every function throws until the Builder fills it in.

import type { Stored } from "@runout/domain/director/save-state";
import type { Rng } from "@runout/domain/engine";
import type { WholeRule } from "@runout/domain/money";
import type { Team, TeamEvent, TeamInput, TeamStatus } from "@runout/domain/teams";
import type { FileSharer } from "../export/export-view.ts";

const notBuilt = (what: string): never => {
  throw new Error(`DMS7: ${what} is not built yet`);
};

/** A step the screen hands to the open event's apply. */
export type TeamStep = (e: TeamEvent) => TeamEvent;

/** True for a team event's copy (kind "team"), false for a lives tournament. */
export function isTeamEvent(t: Stored): t is TeamEvent & Stored {
  void t;
  return notBuilt("isTeamEvent");
}

// The shell

/** One tab of the team shell, in the web's order. */
export type TeamTab = { name: "teams" | "money" | "settings"; label: string };

/** "Teams (N)" (teams not withdrawn), "Money", "Settings". */
export function teamTabs(e: TeamEvent): TeamTab[] {
  void e;
  return notBuilt("teamTabs");
}

/** The web's round-head: "Registration" or "Cancelled", "<secured> of <max> spots", "$<collected> in". */
export type TeamHeader = { heading: "Registration" | "Cancelled"; spotsLine: string; collectedLine: string };

export function teamHeader(e: TeamEvent): TeamHeader {
  void e;
  return notBuilt("teamHeader");
}

// Teams tab

/** The web's STATUS labels; `tone` is its tag class (ok, win, warn, none). */
export const TEAM_STATUS: Record<TeamStatus, { label: string; tone: "ok" | "win" | "warn" | "none" }> = {} as Record<
  TeamStatus,
  { label: string; tone: "ok" | "win" | "warn" | "none" }
>;

/** One button on a team's card, in the web's order. `step` is null for Edit (it opens the form). */
export type TeamAction = {
  id: "deposit" | "balance" | "edit" | "withdraw" | "reinstate" | "delete";
  label: string;
  danger: boolean;
  step: TeamStep | null;
};

export type TeamCard = {
  id: string;
  name: string;
  status: TeamStatus;
  statusLabel: string;
  tone: "ok" | "win" | "warn" | "none";
  withdrawn: boolean;
  roster: { name: string; sl: number }[];
  /** teamSl. */
  slTotal: number;
  /** "Captain: X · contact · notes", or null when all three are empty. Director only. */
  privateLine: string | null;
  /** "Paid $X of $Y". */
  paidLine: string;
  /** "owes $N", only when owing and not withdrawn. */
  owesLine: string | null;
  actions: TeamAction[];
};

export type TeamsTab = {
  /** Add a team is hidden while the event is cancelled. */
  canAdd: boolean;
  addLabel: string;
  /** What the web says when Add a team is tapped with no spot left (the form still opens). */
  fullNote: string | null;
  /** "<left> of <max> spots left" plus " · <n> waiting on a deposit". */
  spotsLine: string;
  /** The web's empty line, only with no teams. */
  emptyLine: string | null;
  /** Pending, then deposit, then paid, then withdrawn; oldest first inside each. */
  cards: TeamCard[];
};

export function teamsTab(e: TeamEvent): TeamsTab {
  void e;
  return notBuilt("teamsTab");
}

// The team form

export type TeamDraft = { name: string; captain: string; contact: string; notes: string; players: { name: string; sl: string }[] };

/** An empty form with `size` player rows. */
export function blankDraft(size: number): TeamDraft {
  void size;
  return notBuilt("blankDraft");
}

/** The form filled from a team, for Edit. */
export function draftFrom(t: Team): TeamDraft {
  void t;
  return notBuilt("draftFrom");
}

/** The web's toInput: an empty SL is NaN, so validateTeam names it. */
export function draftInput(d: TeamDraft): TeamInput {
  void d;
  return notBuilt("draftInput");
}

/** What an SL box keeps of what was typed: digits only, one at most (the web's onChange). */
export function slText(typed: string): string {
  void typed;
  return notBuilt("slText");
}

/** The web's form labels. */
export const FORM_LABELS: {
  name: string;
  player: (i: number) => string;
  sl: string;
  total: string;
  captain: string;
  contact: string;
  notes: string;
  paid: string;
  cancel: string;
} = {} as never;

export type PayOption = { value: number; label: string };

export type TeamForm = {
  heading: "New team" | "Edit team";
  total: number;
  cap: number;
  over: boolean;
  /** "<total> / <cap>" */
  totalLine: string;
  /** validateTeam's list for this draft. */
  errors: string[];
  /** The first error, once the director tried to save; null before. */
  shownError: string | null;
  submit: "Add team" | "Save team";
  /** Nothing / Deposit $D / Full $F for a new team; null when editing. */
  payOptions: PayOption[] | null;
};

export function teamForm(e: TeamEvent, d: TeamDraft, editing: Team | null, tried: boolean): TeamForm {
  void e;
  void d;
  void editing;
  void tried;
  return notBuilt("teamForm");
}

/**
 * Saving the form: refused with validateTeam's first error (nothing applied), else the step:
 * updateTeam when editing, addTeam with `pay` (and `rng` for the team id) when new.
 */
export function formStep(e: TeamEvent, d: TeamDraft, editing: Team | null, pay: number, rng?: Rng): { ok: true; step: TeamStep } | { ok: false; error: string } {
  void e;
  void d;
  void editing;
  void pay;
  void rng;
  return notBuilt("formStep");
}

// Money tab

export type TeamMoneyLine = { label: string; amount: string; tone: "plain" | "ok" | "warn" };

export type TeamMoneyView = {
  /** Collected so far, Still owed by teams with a spot. */
  top: TeamMoneyLine[];
  standLabel: string;
  /** "<n> teams × $<fee>", Prizes, Other costs, Left over today. */
  lines: TeamMoneyLine[];
  breakEvenLine: string;
  costsLabel: string;
  owingLabel: string;
  /** money().owing, contact shown to the director only. */
  owing: { id: string; name: string; contact: string | null; owes: string }[];
  /** Money held from teams that withdrew, or null. */
  heldLine: string | null;
};

export function teamMoneyView(e: TeamEvent): TeamMoneyView {
  void e;
  return notBuilt("teamMoneyView");
}

/** "1st prize ($)", "2nd prize ($)", "3rd prize ($)", "4th prize ($)". */
export function prizeLabel(i: number): string {
  void i;
  return notBuilt("prizeLabel");
}

/** As DMS5's settingChange: "none" for empty or the same value, "error" with parseWhole's words, "save" with the updateEvent step. */
export type FieldChange = { kind: "none" } | { kind: "error"; error: string } | { kind: "save"; step: TeamStep };

/** Leaving prize `i`'s field with `text` (money, at most MAX_DOLLARS, as the web). */
export function prizeChange(e: TeamEvent, i: number, text: string): FieldChange {
  void e;
  void i;
  void text;
  return notBuilt("prizeChange");
}

// Settings tab

export type TeamNumberField = "teamFee" | "deposit" | "maxTeams" | "slCap" | "otherCosts";

/** Each number field's label and the web's parseWhole rule. */
export const TEAM_NUMBER_FIELDS: Record<TeamNumberField, { label: string; rule: WholeRule }> = {} as Record<TeamNumberField, { label: string; rule: WholeRule }>;

export function numberChange(e: TeamEvent, field: TeamNumberField, text: string): FieldChange {
  void e;
  void field;
  void text;
  return notBuilt("numberChange");
}

export type TeamTextField = "name" | "date" | "startTime" | "venue" | "format" | "registerInfo";

/** Each text field's label, as the web. */
export const TEAM_TEXT_FIELDS: Record<TeamTextField, string> = {} as Record<TeamTextField, string>;

/** The web's TextField: the same text is no change; anything else is updateEvent with it. */
export function textChange(e: TeamEvent, field: TeamTextField, text: string): FieldChange {
  void e;
  void field;
  void text;
  return notBuilt("textChange");
}

/** The Links section's words. */
export const LINKS: { label: string; shareSignup: string; shareDirector: string; privacyNote: string; directorNote: string } = {} as never;

/** The sign-up page (/live/<id>) and the team director link (/team/<id> with the key after the hash), on LINK_HOST. */
export function teamLinks(id: string, key: string): { signup: string; director: string } {
  void id;
  void key;
  return notBuilt("teamLinks");
}

/** Hands a link to the share sheet as text. Null when it opened or was dismissed; export-view's SHARE_FAILED when it couldn't open. */
export async function shareTeamLink(sharer: Pick<FileSharer, "shareText">, link: string): Promise<string | null> {
  void sharer;
  void link;
  return notBuilt("shareTeamLink");
}
