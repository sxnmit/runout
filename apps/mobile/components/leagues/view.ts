// Pure helpers behind the league screens: paths, form checks, a team's matches, which result
// buttons a captain gets, standings rows and My leagues. Same words as the web screens
// (apps/events/lib/leagues/view.ts). PL8 (tests/pl8-contract.md).

import { resultRefusal, type StandingsRow } from "@runout/domain/league";
import { cleanName, hasHiddenCharacters, HIDDEN_CHARACTER_MESSAGE, isEmail, isPhone, MAX_NAME_LENGTH, trimPhone } from "@runout/domain/signup";
import type { JoinForm, TeamRef } from "./calls.ts";
import type { TeamCode } from "./codes.ts";
import { inviteCodeFrom } from "./invite.ts";
import type { Fixture, MyLeaguesReply, Season, SeasonStatus, StandingsView } from "./types.ts";

const enc = encodeURIComponent;

/** The app's team page: "/leagues/team/<league>/<season>/<team>", each id encoded. */
export const teamPath = (ref: TeamRef): string => `/leagues/team/${enc(ref.leagueId)}/${enc(ref.seasonId)}/${enc(ref.teamId)}`;

/** The app's season page (schedule and standings): "/leagues/<league>/<season>". */
export const seasonPath = (leagueId: string, seasonId: string): string => `/leagues/${enc(leagueId)}/${enc(seasonId)}`;

export const STATUS_WORDS: Record<SeasonStatus, string> = {
  draft: "Being set up",
  open: "Taking teams",
  running: "In play",
  playoffs: "Playoffs",
  done: "Finished",
  cancelled: "Cancelled",
};

export const RESULT_WORDS = { entered: "Waiting for the other captain", confirmed: "Confirmed", disputed: "Disputed" } as const;

const FIXTURE_WORDS: Record<Fixture["status"], string> = { scheduled: "", played: "", postponed: "Postponed", forfeit: "Forfeit", cancelled: "Cancelled" };

/** What the join form says is wrong, by field, in the sign-up form's words (@runout/domain/signup). */
export function joinProblems(form: JoinForm): Partial<Record<"name" | "phone" | "email" | "code", string>> {
  const out: Partial<Record<"name" | "phone" | "email" | "code", string>> = {};
  if (!inviteCodeFrom(form.code)) out.code = "This invite has no join code. Open the link your captain sent, or paste the code.";
  return { ...out, ...personProblems(form) };
}

/** A person's name, phone and optional email, checked by the sign-up form's rules (joining, or a new team's captain). */
export function personProblems(form: { name: string; phone: string; email: string }, reachedBy = "your captain"): Partial<Record<"name" | "phone" | "email", string>> {
  const out: Partial<Record<"name" | "phone" | "email", string>> = {};
  const name = cleanName(form.name);
  if (!name) out.name = "Enter your name.";
  else if ([...name].length > MAX_NAME_LENGTH) out.name = "That name is too long.";
  else if (hasHiddenCharacters(name)) out.name = HIDDEN_CHARACTER_MESSAGE;
  const phone = trimPhone(form.phone);
  if (!phone) out.phone = `Enter your phone number so ${reachedBy} can reach you.`;
  else if (!isPhone(phone)) out.phone = "That does not look like a phone number.";
  const email = form.email.trim();
  if (email && !isEmail(email)) out.email = "That does not look like an email address.";
  return out;
}

/**
 * The join form's code field. It always shows and can be edited, also when the invite link
 * filled it, so a person can check the code or paste a newer invite over it.
 */
export function joinCodeField(code: string | null): { value: string; hint: string } {
  return code
    ? { value: code, hint: "Filled from your invite link. Paste a newer link or code over it if your captain sent one." }
    : { value: "", hint: "Paste the invite link or the code your captain sent." };
}

const sideOf = (f: Pick<Fixture, "home" | "away">, teamId: string): "home" | "away" | null => (f.home.id === teamId ? "home" : f.away?.id === teamId ? "away" : null);

/** A team's own matches, in play order (regular season before playoffs on the same day). */
export function teamMatches(fixtures: readonly Fixture[], teamId: string): Fixture[] {
  return fixtures
    .filter((f) => sideOf(f, teamId) !== null)
    .sort((a, b) => a.playDate.localeCompare(b.playDate) || (a.stage === b.stage ? 0 : a.stage === "regular" ? -1 : 1) || a.week - b.week);
}

/** The team's next match to play: on or after `today` (YYYY-MM-DD), not a bye, no result, not cancelled or forfeit. */
export function nextMatch(fixtures: readonly Fixture[], teamId: string, today: string): Fixture | null {
  return (
    teamMatches(fixtures, teamId).find((f) => f.away !== null && !f.result && f.playDate >= today && (f.status === "scheduled" || f.status === "postponed")) ?? null
  );
}

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * A day like 2027-01-12 as "Tue, Jan 12", read as a calendar day so no time zone moves it.
 * Written out by hand: not every phone's JavaScript engine has full date formatting.
 */
export function dayLabel(day: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
  const d = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return `${WEEKDAY[d.getUTCDay()]}, ${MONTH[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** Today as YYYY-MM-DD on this phone. */
export function localToday(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/**
 * One match as a team's list shows it: the other team ("Bye" for none), the day, the score
 * with this team's games first ("5 to 4", "" before a result) and a status word.
 */
export function matchLine(f: Fixture, teamId: string): { opponent: string; date: string; score: string; status: string } {
  const side = sideOf(f, teamId);
  const opponent = f.away === null ? "Bye" : side === "away" ? f.home.name : side === "home" ? f.away.name : `${f.home.name} vs ${f.away.name}`;
  const r = f.result;
  const score = !r ? "" : side === "away" ? `${r.awayGames} to ${r.homeGames}` : `${r.homeGames} to ${r.awayGames}`;
  const status = FIXTURE_WORDS[f.status] || (r && f.away !== null ? RESULT_WORDS[r.state] : "");
  return { opponent, date: dayLabel(f.playDate), score, status };
}

export type ResultAction = "enter" | "confirm" | "dispute" | "waiting";

/**
 * The result buttons this phone's captain gets for a match, by the same rules the server
 * keeps (packages/api/src/server/league/results.ts). Read from the schedule each time, so a
 * re-entry by the other side after a dispute hands Confirm and Dispute back to this side.
 */
export function resultActions(f: Fixture, season: Pick<Season, "status">, teamId: string, isCaptain: boolean): ResultAction[] {
  const side = sideOf(f, teamId);
  if (!isCaptain || !side || f.away === null) return [];
  if (f.status === "cancelled" || f.status === "forfeit") return [];
  const live = f.stage === "regular" ? season.status === "running" || season.status === "playoffs" : season.status === "playoffs";
  if (!live) return [];
  const r = f.result;
  if (!r || r.state === "disputed") return ["enter"];
  if (r.state === "confirmed") return [];
  return r.enteredBy === side ? ["waiting"] : ["confirm", "dispute"];
}

/** The two scores for a result, or why they can't be sent: whole numbers, the season's total, no playoff tie. */
export function scoreBody(
  home: string,
  away: string,
  gamesPerMatch: number,
  stage: "regular" | "playoff",
): { ok: true; homeGames: number; awayGames: number } | { ok: false; message: string } {
  if (!/^\d{1,2}$/.test(home.trim()) || !/^\d{1,2}$/.test(away.trim())) return { ok: false, message: "Enter each side's games won as a whole number." };
  const homeGames = Number(home.trim());
  const awayGames = Number(away.trim());
  const why = resultRefusal(homeGames, awayGames, gamesPerMatch, stage);
  return why ? { ok: false, message: why } : { ok: true, homeGames, awayGames };
}

/** A division's standings by rank, withdrawn teams marked, and how many of the season's results still wait. */
export function standingsTable(view: StandingsView, divisionId: string): { rows: (StandingsRow & { mark: string })[]; waiting: number; waitingText: string } {
  const division = view.divisions.find((d) => d.id === divisionId);
  const rows = [...(division?.rows ?? [])].sort((a, b) => a.rank - b.rank).map((r) => ({ ...r, mark: r.withdrawn ? "Withdrawn" : "" }));
  const waiting = view.pending.length;
  const waitingText = waiting === 0 ? "" : `${waiting} ${waiting === 1 ? "result" : "results"} waiting to be confirmed`;
  return { rows, waiting, waitingText };
}

export type MyLeagueItem = {
  rosterId: string | null;
  teamName: string;
  leagueName: string;
  seasonName: string;
  role: "captain" | "player";
  path: string;
  captainHere: boolean;
};

const OVER = new Set(["done", "cancelled"]);

/**
 * My leagues: the signed-in person's teams (the server's reply) split into current and past,
 * and the teams held on this phone that the reply doesn't list (joined before signing in, or
 * signed out) under onThisPhone.
 */
export function myLeaguesView(reply: MyLeaguesReply | null, saved: readonly TeamCode[]): { current: MyLeagueItem[]; past: MyLeagueItem[]; onThisPhone: MyLeagueItem[] } {
  const held = new Map(saved.map((s) => [s.teamId, s]));
  const current: MyLeagueItem[] = [];
  const past: MyLeagueItem[] = [];
  const listed = new Set<string>();
  const seen = new Set<string>();
  for (const r of reply?.rows ?? []) {
    listed.add(r.team.id);
    if (seen.has(r.rosterId)) continue;
    seen.add(r.rosterId);
    const now = r.leftAt === null && !OVER.has(r.season.status);
    const item: MyLeagueItem = {
      rosterId: r.rosterId,
      teamName: r.team.name,
      leagueName: r.league.name,
      seasonName: r.season.name,
      role: r.role,
      path: teamPath({ leagueId: r.league.id, seasonId: r.season.id, teamId: r.team.id }),
      captainHere: now && !!held.get(r.team.id)?.captainCode,
    };
    (now ? current : past).push(item);
  }
  const onThisPhone = saved
    .filter((s) => !listed.has(s.teamId))
    .map((s) => ({
      rosterId: s.rosterId ?? null,
      teamName: s.teamName,
      leagueName: "",
      seasonName: "",
      role: s.role,
      path: teamPath(s),
      captainHere: !!s.captainCode,
    }));
  return { current, past, onThisPhone };
}

/** A form's errors without the one for a field being typed in (the same object when it has none). */
export function withoutError<K extends string>(errors: Partial<Record<K, string>>, key: K): Partial<Record<K, string>> {
  if (!(key in errors)) return errors;
  const rest = { ...errors };
  delete rest[key];
  return rest;
}
