// DMS7 team events on the phone, without React: what the Teams, Money and Settings tabs show for
// a team event and the step each tap applies. Pure and plain .ts so Node tests load it. The rules
// are the domain's (@runout/domain/teams: addTeam, updateTeam, recordPayment, setWithdrawn,
// removeTeam, updateEvent, validateTeam, teamSl, teamStatus, money; @runout/domain/money
// parseWhole); the words are the web's (apps/events/components/team-director.tsx).
// Contract: apps/mobile/tests/dms7-contract.md, "components/director/team/team-view.ts".

import type { Stored } from "@runout/domain/director/save-state";
import type { Rng } from "@runout/domain/engine";
import { MAX_DOLLARS, parseWhole, type WholeRule } from "@runout/domain/money";
import {
  addTeam,
  money,
  recordPayment,
  removeTeam,
  setWithdrawn,
  teamDateProblem,
  teamSl,
  teamStatus,
  updateEvent,
  updateTeam,
  validateTeam,
  type Team,
  type TeamEvent,
  type TeamInput,
  type TeamStatus,
} from "@runout/domain/teams";
import { signupsTabLabel } from "../../../lib/director/team-signups.ts";
import { LINK_HOST } from "../../../lib/links.ts";
import { SHARE_FAILED, type FileSharer, type ShareAnswer } from "../export/export-view.ts";

/** A step the screen hands to the open event's apply. */
export type TeamStep = (e: TeamEvent) => TeamEvent;

/** The web's minus sign in the Money tab. */
const MINUS = "\u2212";

/** True for a team event's copy (kind "team"), false for a lives tournament. */
export function isTeamEvent(t: Stored): t is TeamEvent & Stored {
  return t.kind === "team";
}

// The shell

/** One tab of the team shell, in the web's order. */
export type TeamTab = { name: "teams" | "signups" | "money" | "settings"; label: string };

/**
 * "Teams (N)" (teams not withdrawn), "Sign-ups" or "Sign-ups (N)" with N team requests waiting
 * (DMS8, as the web's team director since PR 80), "Money", "Settings".
 */
export function teamTabs(e: TeamEvent, asking = 0): TeamTab[] {
  return [
    { name: "teams", label: `Teams (${e.teams.filter((t) => !t.withdrawn).length})` },
    { name: "signups", label: signupsTabLabel(asking) },
    { name: "money", label: "Money" },
    { name: "settings", label: "Settings" },
  ];
}

/** The web's round-head: "Registration" or "Cancelled", "<secured> of <max> spots", "$<collected> in". */
export type TeamHeader = { heading: "Registration" | "Cancelled"; spotsLine: string; collectedLine: string };

export function teamHeader(e: TeamEvent): TeamHeader {
  const m = money(e);
  return {
    heading: e.cancelled ? "Cancelled" : "Registration",
    spotsLine: `${m.secured} of ${e.maxTeams} spots`,
    collectedLine: `$${m.collected} in`,
  };
}

// Teams tab

/** The web's STATUS labels; `tone` is its tag class (ok, win, warn, none). */
export const TEAM_STATUS: Record<TeamStatus, { label: string; tone: "ok" | "win" | "warn" | "none" }> = {
  paid: { label: "Paid in full", tone: "ok" },
  deposit: { label: "Deposit paid", tone: "win" },
  pending: { label: "No deposit yet", tone: "warn" },
  withdrawn: { label: "Withdrawn", tone: "none" },
};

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

const ORDER: TeamStatus[] = ["pending", "deposit", "paid", "withdrawn"];

/** The web's TeamCard, as data. The amounts on the buttons are the ones shown, as the web's. */
function teamCard(e: TeamEvent, t: Team): TeamCard {
  const status = teamStatus(e, t);
  const owes = e.teamFee - t.paid;
  const toDeposit = e.deposit - t.paid;
  const actions: TeamAction[] = [];
  if (!t.withdrawn && toDeposit > 0) {
    actions.push({ id: "deposit", label: `Take deposit $${toDeposit}`, danger: false, step: (x) => recordPayment(x, t.id, toDeposit) });
  }
  if (!t.withdrawn && owes > 0 && toDeposit <= 0) {
    actions.push({ id: "balance", label: `Take balance $${owes}`, danger: false, step: (x) => recordPayment(x, t.id, owes) });
  }
  actions.push({ id: "edit", label: "Edit", danger: false, step: null });
  actions.push(
    t.withdrawn
      ? { id: "reinstate", label: "Reinstate", danger: true, step: (x) => setWithdrawn(x, t.id, false) }
      : { id: "withdraw", label: "Withdraw", danger: true, step: (x) => setWithdrawn(x, t.id, true) },
  );
  if (t.paid === 0) actions.push({ id: "delete", label: "Delete", danger: true, step: (x) => removeTeam(x, t.id) });
  const privateParts = [t.captain && `Captain: ${t.captain}`, t.contact, t.notes].filter(Boolean);
  return {
    id: t.id,
    name: t.name,
    status,
    statusLabel: TEAM_STATUS[status].label,
    tone: TEAM_STATUS[status].tone,
    withdrawn: t.withdrawn,
    roster: t.players.map((p) => ({ name: p.name, sl: p.sl })),
    slTotal: teamSl(t),
    privateLine: privateParts.length > 0 ? privateParts.join(" · ") : null,
    paidLine: `Paid $${t.paid} of $${e.teamFee}`,
    owesLine: owes > 0 && !t.withdrawn ? `owes $${owes}` : null,
    actions,
  };
}

export function teamsTab(e: TeamEvent): TeamsTab {
  const m = money(e);
  const teams = [...e.teams].sort((a, b) => ORDER.indexOf(teamStatus(e, a)) - ORDER.indexOf(teamStatus(e, b)) || a.createdAt - b.createdAt);
  return {
    canAdd: !e.cancelled,
    addLabel: "Add a team",
    fullNote: m.spotsLeft === 0 ? `All ${e.maxTeams} spots are taken. New teams join the waiting list` : null,
    spotsLine: `${m.spotsLeft} of ${e.maxTeams} spots left${m.pending > 0 ? ` · ${m.pending} waiting on a deposit` : ""}`,
    emptyLine: teams.length === 0 ? `No teams yet. A team holds a spot once its $${e.deposit} deposit is in.` : null,
    cards: teams.map((t) => teamCard(e, t)),
  };
}

// The team form

export type TeamDraft = { name: string; captain: string; contact: string; notes: string; players: { name: string; sl: string }[] };

/** An empty form with `size` player rows. */
export function blankDraft(size: number): TeamDraft {
  return { name: "", captain: "", contact: "", notes: "", players: Array.from({ length: size }, () => ({ name: "", sl: "" })) };
}

/** The form filled from a team, for Edit. */
export function draftFrom(t: Team): TeamDraft {
  return {
    name: t.name,
    captain: t.captain,
    contact: t.contact,
    notes: t.notes,
    players: t.players.map((p) => ({ name: p.name, sl: String(p.sl) })),
  };
}

/** The web's toInput: an empty SL is NaN, so validateTeam names it. */
export function draftInput(d: TeamDraft): TeamInput {
  return {
    name: d.name,
    captain: d.captain,
    contact: d.contact,
    notes: d.notes,
    players: d.players.map((p) => ({ name: p.name, sl: p.sl === "" ? NaN : Number(p.sl) })),
  };
}

/** What an SL box keeps of what was typed: digits only, one at most (the web's onChange). */
export function slText(typed: string): string {
  return typed.replace(/[^0-9]/g, "").slice(0, 1);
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
} = {
  name: "Team name",
  player: (i) => `Player ${i + 1}`,
  sl: "SL",
  total: "Combined skill level",
  captain: "Captain (private)",
  contact: "Phone or email (private)",
  notes: "Notes (private)",
  paid: "Paid today",
  cancel: "Cancel",
};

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
  const input = draftInput(d);
  // teamSl counts an empty SL as 0, as the web's "{total || 0}".
  const total = teamSl(input) || 0;
  const errors = validateTeam(e, input, editing?.id);
  return {
    heading: editing ? "Edit team" : "New team",
    total,
    cap: e.slCap,
    over: total > e.slCap,
    totalLine: `${total} / ${e.slCap}`,
    errors,
    shownError: tried && errors.length > 0 ? errors[0] : null,
    submit: editing ? "Save team" : "Add team",
    payOptions: editing
      ? null
      : [
          { value: 0, label: "Nothing" },
          { value: e.deposit, label: `Deposit $${e.deposit}` },
          { value: e.teamFee, label: `Full $${e.teamFee}` },
        ],
  };
}

/**
 * Saving the form: refused with validateTeam's first error (nothing applied), else the step:
 * updateTeam when editing, addTeam with `pay` (and `rng` for the team id) when new.
 */
export function formStep(e: TeamEvent, d: TeamDraft, editing: Team | null, pay: number, rng?: Rng): { ok: true; step: TeamStep } | { ok: false; error: string } {
  const input = draftInput(d);
  const errors = validateTeam(e, input, editing?.id);
  if (errors.length > 0) return { ok: false, error: errors[0] };
  if (editing) {
    const id = editing.id;
    return { ok: true, step: (x) => updateTeam(x, id, input) };
  }
  return { ok: true, step: (x) => addTeam(x, input, pay, rng) };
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
  const m = money(e);
  const full = e.maxTeams * e.teamFee;
  return {
    top: [
      { label: "Collected so far", amount: `$${m.collected}`, tone: "plain" },
      { label: "Still owed by teams with a spot", amount: `$${m.outstanding}`, tone: "plain" },
    ],
    standLabel: "Where you stand",
    lines: [
      { label: `${m.secured} ${m.secured === 1 ? "team" : "teams"} \u00d7 $${e.teamFee}`, amount: `$${m.committed}`, tone: "plain" },
      { label: "Prizes", amount: `${MINUS}$${m.prizeTotal}`, tone: "plain" },
      { label: "Other costs", amount: `${MINUS}$${e.otherCosts}`, tone: "plain" },
      { label: "Left over today", amount: `${m.margin < 0 ? MINUS : ""}$${Math.abs(m.margin)}`, tone: m.margin < 0 ? "warn" : "ok" },
    ],
    breakEvenLine: `You break even at ${m.breakEvenTeams} teams. A full field of ${e.maxTeams} brings in $${full}, leaving $${full - m.costs}.`,
    costsLabel: "Costs",
    owingLabel: "Who owes what",
    owing: m.owing.map(({ team, owes }) => ({ id: team.id, name: team.name, contact: team.contact || null, owes: `$${owes}` })),
    heldLine: m.heldFromWithdrawn > 0 ? `You are holding $${m.heldFromWithdrawn} from teams that withdrew. It is not counted above.` : null,
  };
}

/** "1st prize ($)", "2nd prize ($)", "3rd prize ($)", "4th prize ($)". */
export function prizeLabel(i: number): string {
  return `${i + 1}${["st", "nd", "rd"][i] ?? "th"} prize ($)`;
}

/** As DMS5's settingChange: "none" for empty or the same value, "error" with parseWhole's words, "save" with the updateEvent step. */
export type FieldChange = { kind: "none" } | { kind: "error"; error: string } | { kind: "save"; step: TeamStep };

const MONEY_RULE: WholeRule = { money: true, max: MAX_DOLLARS };

/** The web's NumberField on leaving it: an emptied field puts the saved value back, a typo says why, the same value is no change. */
function wholeChange(text: string, rule: WholeRule, now: number | undefined, step: (n: number) => TeamStep): FieldChange {
  if (text.trim() === "") return { kind: "none" };
  const typed = parseWhole(text, rule);
  if (!typed.ok) return { kind: "error", error: typed.error };
  if (typed.value === now) return { kind: "none" };
  return { kind: "save", step: step(typed.value) };
}

/** Leaving prize `i`'s field with `text` (money, at most MAX_DOLLARS, as the web). */
export function prizeChange(e: TeamEvent, i: number, text: string): FieldChange {
  return wholeChange(text, MONEY_RULE, e.prizes[i], (n) => (x) => updateEvent(x, { prizes: x.prizes.map((v, j) => (j === i ? n : v)) }));
}

// Settings tab

export type TeamNumberField = "teamFee" | "deposit" | "maxTeams" | "slCap" | "otherCosts";

/** Each number field's label and the web's parseWhole rule. */
export const TEAM_NUMBER_FIELDS: Record<TeamNumberField, { label: string; rule: WholeRule }> = {
  teamFee: { label: "Team fee ($)", rule: MONEY_RULE },
  deposit: { label: "Deposit ($)", rule: MONEY_RULE },
  maxTeams: { label: "Team cap", rule: { min: 2, max: 999 } },
  slCap: { label: "Max combined SL", rule: { min: 1, max: 99 } },
  otherCosts: { label: "Other costs: table time, door prizes, raffles ($)", rule: MONEY_RULE },
};

/**
 * Why a typed deposit can't be saved, or null. updateEvent keeps a deposit at most the team fee,
 * so a bigger one was quietly saved as the fee (QA F16); the field now says so instead.
 */
export function depositProblem(e: Pick<TeamEvent, "teamFee">, deposit: number): string | null {
  return deposit > e.teamFee ? `A deposit can't be more than the team fee ($${e.teamFee})` : null;
}

export function numberChange(e: TeamEvent, field: TeamNumberField, text: string): FieldChange {
  if (field === "deposit") {
    const typed = text.trim() === "" ? null : parseWhole(text, TEAM_NUMBER_FIELDS.deposit.rule);
    const problem = typed?.ok ? depositProblem(e, typed.value) : null;
    if (problem) return { kind: "error", error: problem };
  }
  return wholeChange(text, TEAM_NUMBER_FIELDS[field].rule, e[field], (n) => (x) => updateEvent(x, { [field]: n }));
}

export type TeamTextField = "name" | "date" | "startTime" | "venue" | "format" | "registerInfo";

/** Each text field's label, as the web. */
export const TEAM_TEXT_FIELDS: Record<TeamTextField, string> = {
  name: "Event name",
  date: "Date",
  startTime: "Start time",
  venue: "Venue",
  format: "Format, shown on the sign-up page",
  registerInfo: "How to register, shown on the sign-up page",
};

/**
 * The web's TextField: the same text is no change; anything else is updateEvent with it. The date
 * is checked first, as the lives create form checks it: YYYY-MM-DD and a real day, or empty.
 */
export function textChange(e: TeamEvent, field: TeamTextField, text: string): FieldChange {
  if (field === "date") {
    const date = text.trim();
    if (date === e.date) return { kind: "none" };
    const problem = teamDateProblem(date);
    if (problem) return { kind: "error", error: problem };
    return { kind: "save", step: (x) => updateEvent(x, { date }) };
  }
  if (text === e[field]) return { kind: "none" };
  return { kind: "save", step: (x) => updateEvent(x, { [field]: text }) };
}

/**
 * What is wrong with a field's saved text, or null. Only the date has a rule: a team event saved
 * before the date check (QA F11) can hold "2026-02-30" or "Jan 8". It still opens and shows as
 * stored, with this note under the field, so the director can fix it; the server refuses its
 * saves (event.date) until then.
 */
export function savedTextProblem(e: TeamEvent, field: TeamTextField): string | null {
  if (field !== "date") return null;
  const problem = teamDateProblem(e.date);
  return problem ? `${problem} Fix the date to save changes to this event.` : null;
}

/** The Links section's words. */
export const LINKS: { label: string; shareSignup: string; shareDirector: string; privacyNote: string; directorNote: string } = {
  label: "Links",
  shareSignup: "Share sign-up page",
  shareDirector: "Share director link",
  privacyNote: "The sign-up page shows team names, players and skill levels. Captains, contacts, notes, payments and your budget stay private.",
  directorNote: "Anyone with the director link can run this event, so send it only to people you trust to run it.",
};

/**
 * The sign-up page (/live/<id>) and the team director link (/team/<id> with the key after the hash),
 * on LINK_HOST. Hook for DMS2: once components/director/share/links.ts (PR 351) is on this base,
 * build these two on it so the phone keeps one link builder.
 */
export function teamLinks(id: string, key: string): { signup: string; director: string } {
  const director = new URL(`https://${LINK_HOST}/team/${encodeURIComponent(id)}`);
  // The key goes after the hash mark only, so it never reaches a server or a route.
  director.hash = `k=${key}`;
  return { signup: `https://${LINK_HOST}/live/${encodeURIComponent(id)}`, director: director.toString() };
}

/** What the screen says when there was no share sheet, so the link went to the clipboard instead. */
export const LINK_COPIED = "Link copied.";

/** A share note's tone: a copied link is done, anything else (the share sheet failed) is a warning. */
export function shareTone(note: string | null): "ok" | "warn" {
  return note === LINK_COPIED ? "ok" : "warn";
}

/**
 * Hands a link to the share sheet as text. Null when it opened or was dismissed; export-view's
 * SHARE_FAILED when it couldn't open; LINK_COPIED when there was no share sheet (a browser without
 * one) and the link went to the clipboard, so the tap never ends with nothing on screen.
 */
export async function shareTeamLink(sharer: Pick<FileSharer, "shareText">, link: string): Promise<string | null> {
  let answer: ShareAnswer;
  try {
    answer = await sharer.shareText(link);
  } catch {
    answer = "failed";
  }
  if (answer === "failed") return SHARE_FAILED;
  if (answer === "copied") return LINK_COPIED;
  return null;
}
