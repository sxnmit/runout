// Team sign-up rules: a captain asks for a spot from the event's public page.
// Pure functions, no I/O. The database checks the same things again
// (packages/db/supabase/migrations/0226_team_signups.sql); these let the form
// say what is wrong before anything is sent.

import { cleanName, hasHiddenCharacters, isEmail, isPhone, trimPhone } from "./signup.ts";
import { teamSl, type TeamEvent, type TeamInput } from "./teams.ts";

type TeamPlayer = { name: string; sl: number };

/** What a captain types on the public page. */
export type TeamSignupInput = {
  teamName: string;
  captainName: string;
  /** Required. Private: only the director sees it. One open request per phone per event. */
  captainPhone: string;
  /** Optional, "" when not given. Private like the phone. */
  email: string;
  players: TeamPlayer[];
};

export type TeamRequestStatus = "new" | "added" | "declined";

/** One team's request, as the director sees it. */
export type TeamRequest = {
  id: string;
  teamName: string;
  captainName: string;
  phone: string;
  email: string | null;
  players: TeamPlayer[];
  /**
   * True for a new request with no spot for it right now: the spots left (the
   * team cap minus the teams whose deposit is in) are fewer than the new
   * requests up to and including this one, oldest first. Worked out each time
   * the list is read, so it follows deposits as they come in.
   */
  waitlist: boolean;
  status: TeamRequestStatus;
  /** When the team asked, in milliseconds since 1970. */
  at: number;
};

/** The event's rules a request is checked against. */
export type TeamSignupRules = Pick<TeamEvent, "teamSize" | "slCap">;

/**
 * A team whose name and players a new request may not reuse: one on the board,
 * or one that has asked and is waiting for the host. A request's players are
 * private, so the public form knows only its name and passes no players.
 */
export type TakenTeam = { name: string; players: { name: string }[] };

/** Where on the form a problem belongs. */
export type TeamSignupField = "teamName" | "captainName" | "captainPhone" | "email" | "slTotal" | `player-${number}-name` | `player-${number}-sl`;

export type TeamSignupProblem = { field: TeamSignupField | null; message: string };

// Names are cleaned and checked exactly as a player's sign-up name is
// (signup.ts: Unicode NFC, inner runs of space collapsed, control characters,
// text-reordering marks and lone surrogates refused). The database's
// team_clean_name and team_name_hidden (0226_team_signups.sql) list the same
// spaces and marks.
export { cleanName, hasHiddenCharacters };

/** Two names are the same name when they match after cleaning, ignoring case. */
const nameKey = (s: string) => cleanName(s).toLowerCase();

/**
 * Every problem with a request, each tied to the field it belongs to, in the
 * order the form shows the fields. Empty means the request is valid. Without
 * `rules` the team size and skill level cap are left to the database, which
 * knows them. `taken` lists the teams already on the board or asking.
 */
export function teamSignupProblems(input: TeamSignupInput, rules: TeamSignupRules | null, taken: TakenTeam[] = []): TeamSignupProblem[] {
  const problems: TeamSignupProblem[] = [];
  const add = (field: TeamSignupField | null, message: string) => problems.push({ field, message });

  const team = cleanName(input.teamName);
  if (!team) add("teamName", "Enter your team's name");
  else if (team.length > 60) add("teamName", "That team name is too long");
  else if (hasHiddenCharacters(team)) add("teamName", "The team name has a character that can't be shown");
  else if (taken.some((t) => nameKey(t.name) === team.toLowerCase())) add("teamName", "Another team already has that name");

  const captain = cleanName(input.captainName);
  if (!captain) add("captainName", "Enter the captain's name");
  else if (captain.length > 60) add("captainName", "The captain's name is too long");
  else if (hasHiddenCharacters(captain)) add("captainName", "The captain's name has a character that can't be shown");

  const phone = trimPhone(input.captainPhone);
  if (!phone) add("captainPhone", "Enter the captain's phone number so the host can reach you");
  else if (!isPhone(phone)) add("captainPhone", "That does not look like a phone number");
  const email = input.email.trim();
  if (email && !isEmail(email)) add("email", "That does not look like an email address");

  if (rules && input.players.length !== rules.teamSize) add(null, `A team needs exactly ${rules.teamSize} players`);
  const onTeam = new Map<string, string>();
  for (const t of taken) for (const p of t.players) onTeam.set(nameKey(p.name), cleanName(t.name));
  const seen = new Set<string>();
  input.players.forEach((p, i) => {
    const n = i + 1;
    const name = cleanName(p.name);
    const key = name.toLowerCase();
    if (!name) add(`player-${n}-name`, `Player ${n} needs a name`);
    else if (name.length > 60) add(`player-${n}-name`, `Player ${n}'s name is too long`);
    else if (hasHiddenCharacters(name)) add(`player-${n}-name`, `Player ${n}'s name has a character that can't be shown`);
    else if (seen.has(key)) add(`player-${n}-name`, `${name} is listed twice`);
    else if (onTeam.has(key)) add(`player-${n}-name`, `${name} is already on ${onTeam.get(key)}`);
    if (!Number.isInteger(p.sl) || p.sl < 1 || p.sl > 9) add(`player-${n}-sl`, `Player ${n} needs a skill level from 1 to 9`);
    if (key) seen.add(key);
  });
  const total = teamSl(input);
  if (rules && total > rules.slCap) add("slTotal", `Combined skill level is ${total}. The cap is ${rules.slCap}`);
  return problems;
}

/** The problems with a request in plain language. Empty means it is valid. */
export const checkTeamSignup = (input: TeamSignupInput, rules: TeamSignupRules | null, taken: TakenTeam[] = []): string[] =>
  teamSignupProblems(input, rules, taken).map((p) => p.message);

/**
 * The field a refusal from the database is about, so the form can mark it.
 * Null when the message is about the request as a whole (sign-ups closed, the
 * event's limit). The database's messages are the ones in 0226_team_signups.sql.
 */
export function problemField(message: string, input: TeamSignupInput): TeamSignupField | null {
  // A player's name can hold any word, so the messages that start with one go first.
  const named = /^(.+?) is (?:already on .+|listed twice)\.?$/.exec(message);
  if (named) {
    const key = nameKey(named[1]);
    const keys = input.players.map((p) => nameKey(p.name));
    // "Listed twice" belongs to the second time the name is typed.
    const i = /listed twice\.?$/.test(message) ? keys.lastIndexOf(key) : keys.indexOf(key);
    if (i >= 0) return `player-${i + 1}-name`;
  }
  const player = /^Player (\d+)/i.exec(message);
  if (player) return `player-${Number(player[1])}-${/skill level/i.test(message) ? "sl" : "name"}`;
  if (/^Combined skill level/i.test(message)) return "slTotal";
  if (/team'?s? name|that name/i.test(message)) return "teamName";
  if (/captain's name/i.test(message)) return "captainName";
  if (/phone/i.test(message)) return "captainPhone";
  if (/email/i.test(message)) return "email";
  return null;
}

/**
 * The team a request becomes once the director adds it. The captain's phone
 * and email go into the team's private contact, which the public page never
 * shows. It joins unpaid, like any team waiting on its deposit.
 */
export const requestToTeam = (r: TeamRequest): TeamInput => ({
  name: r.teamName,
  captain: r.captainName,
  contact: [r.phone, r.email].filter(Boolean).join(" · "),
  players: r.players.map((p) => ({ name: p.name, sl: p.sl })),
});

/** True when the event already has this request's team: same name and same players. */
export function isOnTeamList(e: Pick<TeamEvent, "teams">, r: TeamRequest): boolean {
  const names = (players: TeamPlayer[]) =>
    players
      .map((p) => nameKey(p.name))
      .sort()
      .join("\n");
  return e.teams.some((t) => !t.withdrawn && nameKey(t.name) === nameKey(r.teamName) && names(t.players) === names(r.players));
}

/** The fields of a team request a director's correction can change, in the form's order. */
export const TEAM_REQUEST_FIELDS = ["teamName", "captainName", "phone", "email", "players"] as const;
export type TeamRequestField = (typeof TEAM_REQUEST_FIELDS)[number];

/**
 * A request as the director's edit form starts it: the team name, the
 * captain's name, phone and email (blank when none) and each player's name.
 * Skill levels are not edited: they come along as the captain gave them.
 */
export const requestInput = (r: Pick<TeamRequest, "teamName" | "captainName" | "phone" | "email" | "players">): TeamSignupInput => ({
  teamName: r.teamName,
  captainName: r.captainName,
  captainPhone: r.phone,
  email: r.email ?? "",
  players: r.players.map((p) => ({ name: p.name, sl: p.sl })),
});

/**
 * Which fields a correction changes, once both are cleaned as a request is
 * stored. The audit log records these names and never the values. Empty
 * means nothing changes and nothing is sent.
 */
export function changedTeamRequest(before: Pick<TeamRequest, "teamName" | "captainName" | "phone" | "email" | "players">, after: TeamSignupInput): TeamRequestField[] {
  const changed: TeamRequestField[] = [];
  if (cleanName(before.teamName) !== cleanName(after.teamName)) changed.push("teamName");
  if (cleanName(before.captainName) !== cleanName(after.captainName)) changed.push("captainName");
  if (trimPhone(before.phone) !== trimPhone(after.captainPhone)) changed.push("phone");
  if ((before.email ?? "").trim() !== after.email.trim()) changed.push("email");
  const roster = (players: TeamPlayer[]) => JSON.stringify(players.map((p) => [cleanName(p.name), p.sl]));
  if (roster(before.players) !== roster(after.players)) changed.push("players");
  return changed;
}
