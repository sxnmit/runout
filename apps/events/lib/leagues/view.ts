// The league screens' own logic (docs/specs/leagues.md, L7 and L8), kept out
// of React so it runs in node tests: words for statuses and dates, the season
// form turned into a request body, the schedule grouped into league nights,
// and the join link.

import { DEFAULT_SETTINGS, GAME_TYPES, LIMITS, PLAYOFF_SIZES, statusChangeRefusal, type SeasonSettings, type SeasonStatus } from "@runout/domain/league";
import type { Fixture, Season } from "./types.ts";

export { GAME_TYPES, LIMITS, PLAYOFF_SIZES };

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export const STATUS_WORDS: Record<SeasonStatus, string> = {
  draft: "Being set up",
  open: "Taking teams",
  running: "In play",
  playoffs: "Playoffs",
  done: "Finished",
  cancelled: "Cancelled",
};

export const RESULT_WORDS = { entered: "Waiting for the other captain", confirmed: "Confirmed", disputed: "Disputed" } as const;

export const FIXTURE_WORDS = { scheduled: "", played: "", postponed: "Postponed", forfeit: "Forfeit", cancelled: "Cancelled" } as const;

/** A day like 2027-01-12 as "Tue, Jan 12". Read as a calendar day, so no time zone moves it. */
export function dayLabel(day: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
  const d = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return d.toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

/** The season form as the screen holds it: every field is text until it is sent. */
export type SeasonForm = {
  name: string;
  gameType: string;
  startsOn: string;
  weekday: string;
  rounds: string;
  gamesPerMatch: string;
  pointsWin: string;
  pointsTie: string;
  pointsLoss: string;
  rosterMin: string;
  rosterMax: string;
  playoffTeams: string;
  skipDates: string;
};

/** A new season's form: the league defaults, starting on `today`'s weekday. */
export function emptySeasonForm(today: string): SeasonForm {
  const weekday = /^\d{4}-\d{2}-\d{2}$/.test(today) ? new Date(`${today}T12:00:00Z`).getUTCDay() : 2;
  return seasonForm({ ...DEFAULT_SETTINGS, name: "", startsOn: today, weekday });
}

export function seasonForm(s: SeasonSettings): SeasonForm {
  return {
    name: s.name,
    gameType: s.gameType,
    startsOn: s.startsOn,
    weekday: String(s.weekday),
    rounds: String(s.rounds),
    gamesPerMatch: String(s.gamesPerMatch),
    pointsWin: String(s.pointsWin),
    pointsTie: String(s.pointsTie),
    pointsLoss: String(s.pointsLoss),
    rosterMin: String(s.rosterMin),
    rosterMax: String(s.rosterMax),
    playoffTeams: String(s.playoffTeams),
    skipDates: s.skipDates.join(", "),
  };
}

const NUMBER_FIELDS = ["weekday", "rounds", "gamesPerMatch", "pointsWin", "pointsTie", "pointsLoss", "rosterMin", "rosterMax", "playoffTeams"] as const;

/**
 * The form as a season body, or the fields that aren't whole numbers. The
 * server checks the ranges (validateSeasonSettings); this only refuses what
 * can't be sent at all, so a typo is never turned into a number.
 */
export function seasonBody(f: SeasonForm): { ok: true; body: SeasonSettings } | { ok: false; fields: Record<string, string> } {
  const fields: Record<string, string> = {};
  const nums: Record<string, number> = {};
  for (const k of NUMBER_FIELDS) {
    const raw = f[k].trim();
    if (!/^-?\d{1,3}$/.test(raw)) fields[k] = "A whole number.";
    else nums[k] = Number(raw);
  }
  const skipDates = f.skipDates
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (skipDates.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d))) fields.skipDates = "Dates like 2027-02-16, separated by commas.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.startsOn)) fields.startsOn = "Pick the first possible league night.";
  if (!f.name.trim()) fields.name = "Give the season a name.";
  if (!(GAME_TYPES as readonly string[]).includes(f.gameType)) fields.gameType = "Pick 8-ball or 9-ball.";
  if (Object.keys(fields).length) return { ok: false, fields };
  return {
    ok: true,
    body: {
      name: f.name.trim(),
      gameType: f.gameType as SeasonSettings["gameType"],
      format: "team-round-robin",
      startsOn: f.startsOn,
      weekday: nums.weekday,
      rounds: nums.rounds,
      gamesPerMatch: nums.gamesPerMatch,
      pointsWin: nums.pointsWin,
      pointsTie: nums.pointsTie,
      pointsLoss: nums.pointsLoss,
      rosterMin: nums.rosterMin,
      rosterMax: nums.rosterMax,
      playoffTeams: nums.playoffTeams,
      skipDates,
    },
  };
}

/** What the operator can do with a season next, by its status. */
export type SeasonAction = "open" | "draft" | "start" | "cancel" | "delete" | "playoffs" | "next-round" | "finish" | "edit";

export function seasonActions(season: Pick<Season, "status" | "playoffTeams">): SeasonAction[] {
  const out: SeasonAction[] = [];
  const can = (to: SeasonStatus) => statusChangeRefusal(season.status, to) === null;
  if (season.status === "draft") out.push("edit");
  if (can("open")) out.push("open");
  if (can("draft")) out.push("draft");
  if (can("running")) out.push("start");
  if (season.status === "running" && season.playoffTeams > 0 && can("playoffs")) out.push("playoffs");
  if (season.status === "playoffs") out.push("next-round");
  if (can("done")) out.push("finish");
  if (can("cancelled")) out.push("cancel");
  if (season.status === "draft") out.push("delete");
  return out;
}

export type Night = { week: number; playDate: string; stage: Fixture["stage"]; fixtures: Fixture[] };

/** Fixtures grouped into league nights (by stage and week), in play order; byes last in each night. */
export function nights(fixtures: readonly Fixture[]): Night[] {
  const map = new Map<string, Night>();
  for (const f of fixtures) {
    const k = `${f.stage}:${f.week}`;
    const n = map.get(k) ?? { week: f.week, playDate: f.playDate, stage: f.stage, fixtures: [] };
    if (f.playDate < n.playDate && f.status !== "postponed") n.playDate = f.playDate;
    n.fixtures.push(f);
    map.set(k, n);
  }
  return [...map.values()]
    .sort((a, b) => (a.stage === b.stage ? a.week - b.week : a.stage === "regular" ? -1 : 1))
    .map((n) => ({ ...n, fixtures: [...n.fixtures].sort((a, b) => Number(a.away === null) - Number(b.away === null) || a.home.name.localeCompare(b.home.name)) }));
}

/** Dates that still have a match to play, for moving a whole night. */
export function openDates(fixtures: readonly Fixture[]): string[] {
  return [...new Set(fixtures.filter((f) => f.away && !f.result && (f.status === "scheduled" || f.status === "postponed")).map((f) => f.playDate))].sort();
}

/** A team's own matches, in play order. */
export function teamFixtures(fixtures: readonly Fixture[], teamId: string): Fixture[] {
  return fixtures.filter((f) => f.home.id === teamId || f.away?.id === teamId).sort((a, b) => a.playDate.localeCompare(b.playDate) || a.week - b.week);
}

/** "5 to 4" or "" when no result is in. */
export function scoreLabel(f: Pick<Fixture, "result">): string {
  return f.result ? `${f.result.homeGames} to ${f.result.awayGames}` : "";
}

/** The side a team plays in a fixture. */
export function sideOf(f: Pick<Fixture, "home" | "away">, teamId: string): "home" | "away" | null {
  return f.home.id === teamId ? "home" : f.away?.id === teamId ? "away" : null;
}

/**
 * True when the result now standing was entered by this team's side, so the
 * captain waits for the other side instead of confirming or disputing it.
 * Read from the schedule each time, so a re-entry by the other side after a
 * dispute hands Confirm and Dispute back to this side.
 */
export function enteredByTeam(f: Pick<Fixture, "home" | "away" | "result">, teamId: string): boolean {
  const side = sideOf(f, teamId);
  return !!side && f.result?.enteredBy === side;
}

/** The two scores for a result, or why they can't be sent. Games must add up to the season's games per match. */
export function scoreBody(home: string, away: string, gamesPerMatch: number): { ok: true; homeGames: number; awayGames: number } | { ok: false; message: string } {
  if (!/^\d{1,2}$/.test(home.trim()) || !/^\d{1,2}$/.test(away.trim())) return { ok: false, message: "Enter each side's games won as a whole number." };
  const h = Number(home);
  const a = Number(away);
  if (h + a !== gamesPerMatch) return { ok: false, message: `The games add up to ${h + a}; this season plays ${gamesPerMatch} a match.` };
  return { ok: true, homeGames: h, awayGames: a };
}

/** The link a captain shares: the join code rides in the fragment, which browsers never send to a server. */
export const joinLink = (origin: string, code: string) => `${origin}/leagues/team/join#${encodeURIComponent(code)}`;

/** The join code from a link's fragment ("#abc" or "#code=abc"), or null. */
export function codeFromHash(hash: string): string | null {
  const raw = decodeURIComponent(hash.replace(/^#/, "").replace(/^code=/, "")).trim();
  return /^[A-Za-z0-9_-]{8,64}$/.test(raw) ? raw : null;
}

/** A league id from what someone pasted: a league link or the id itself. */
export function leagueIdFrom(text: string): string | null {
  const m = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(text);
  return m ? m[1].toLowerCase() : null;
}

/** Today as YYYY-MM-DD on this device. */
export function localToday(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}
