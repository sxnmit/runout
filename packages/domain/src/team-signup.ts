// Team sign-up rules: a captain asks for a spot from the event's public page.
// Pure functions, no I/O. The database checks the same things again
// (packages/db/supabase/migrations/0009_team_signups.sql); these let the form
// say what is wrong before anything is sent.

import { isEmail, isPhone, trimPhone } from "./signup.ts";
import { teamSl, type TeamEvent, type TeamInput } from "./teams.ts";

type TeamPlayer = { name: string; sl: number };

/** What a captain types on the public page. */
export type TeamSignupInput = {
  teamName: string;
  captainName: string;
  /** Required. Private: only the director sees it. One request per phone per event. */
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
  /** True when the field was full as the team asked, so it asked for the waiting list. */
  waitlist: boolean;
  status: TeamRequestStatus;
  /** When the team asked, in milliseconds since 1970. */
  at: number;
};

/** The event's rules a request is checked against. */
export type TeamSignupRules = Pick<TeamEvent, "teamSize" | "slCap">;

/**
 * Returns a list of problems in plain language. Empty means the request is
 * valid. Without `rules` the team size and skill level cap are left to the
 * database, which knows them.
 */
export function checkTeamSignup(input: TeamSignupInput, rules: TeamSignupRules | null): string[] {
  const problems: string[] = [];
  const team = input.teamName.trim();
  if (!team) problems.push("Enter your team's name");
  else if (team.length > 60) problems.push("That team name is too long");
  const captain = input.captainName.trim();
  if (!captain) problems.push("Enter the captain's name");
  else if (captain.length > 60) problems.push("The captain's name is too long");
  const phone = trimPhone(input.captainPhone);
  if (!phone) problems.push("Enter the captain's phone number so the host can reach you");
  else if (!isPhone(phone)) problems.push("That does not look like a phone number");
  const email = input.email.trim();
  if (email && !isEmail(email)) problems.push("That does not look like an email address");

  if (rules && input.players.length !== rules.teamSize) problems.push(`A team needs exactly ${rules.teamSize} players`);
  const seen = new Set<string>();
  input.players.forEach((p, i) => {
    const name = p.name.trim();
    if (!name) problems.push(`Player ${i + 1} needs a name`);
    else if (name.length > 60) problems.push(`Player ${i + 1}'s name is too long`);
    if (!Number.isInteger(p.sl) || p.sl < 1 || p.sl > 9) problems.push(`Player ${i + 1} needs a skill level from 1 to 9`);
    const key = name.toLowerCase();
    if (key && seen.has(key)) problems.push(`${name} is listed twice`);
    seen.add(key);
  });
  const total = teamSl(input);
  if (rules && total > rules.slCap) problems.push(`Combined skill level is ${total}. The cap is ${rules.slCap}`);
  return problems;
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
      .map((p) => p.name.trim().toLowerCase())
      .sort()
      .join("\n");
  return e.teams.some((t) => !t.withdrawn && t.name.trim().toLowerCase() === r.teamName.trim().toLowerCase() && names(t.players) === names(r.players));
}
