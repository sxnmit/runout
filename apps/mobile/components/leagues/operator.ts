// Running a league from the phone (docs/decisions/0043-league-operator-on-phone.md): every step
// the web's operator screen takes (apps/events/app/leagues/(operator)/manage.tsx), through the
// same /api/v1/leagues routes, with this phone's device key for the league (operator-keys.ts)
// as the bearer and never the sign-in token beside it. The hall step is the one that sends both
// (the token in LEAGUE_SIGN_IN_HEADER). Rules and checks stay on the server; this sends, reads
// the answer and says what happened in the web's words. Pure: the api and stores are passed
// in, so Node tests run every step.

import { LEAGUE_SIGN_IN_HEADER } from "@runout/api/contract";
import { CARRY_WORDS, type CarrySkip, type CarryTeam } from "@runout/domain/league-carry";
import { DEFAULT_SETTINGS, GAME_TYPES, LIMITS, PLAYOFF_SIZES, cleanName, statusChangeRefusal, type SeasonSettings, type SeasonStatus } from "@runout/domain/league";
import { route, type Api, type ApiCall, type CallOptions } from "../../lib/api.ts";
import type { Division, Fixture, LeagueSeason, NewTeamReply, PublicLeague, Season } from "./types.ts";
import { dayLabel, scoreBody } from "./view.ts";

export { GAME_TYPES, LIMITS, PLAYOFF_SIZES };

const enc = encodeURIComponent;

/** The phone's operator pages. */
export const RUN_HOME = "/leagues/run";
export const runLeaguePath = (leagueId: string) => `/leagues/run/${enc(leagueId)}`;
export const runSeasonPath = (leagueId: string, seasonId: string) => `/leagues/run/${enc(leagueId)}/${enc(seasonId)}`;
/** Start next season from this season (decision 0048). */
export const runNextPath = (leagueId: string, seasonId: string) => `/leagues/run/${enc(leagueId)}/next?from=${enc(seasonId)}`;
export const NEW_LEAGUE_PATH = "/leagues/run/new";
export const DEVICES_PATH = "/account/devices";

/** The device key as the bearer, and never the sign-in token beside it. */
const withKey = (key: string): CallOptions => ({ auth: "none", headers: { authorization: `Bearer ${key}` } });

const leagueAt = (leagueId: string) => route`/leagues/${leagueId}`;
const seasonAt = (leagueId: string, seasonId: string) => `${leagueAt(leagueId)}${route`/seasons/${seasonId}`}`;

// ---- words (the web's) ----------------------------------------------------------------------

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** What the operator can do with a season next, by its status. */
export type SeasonAction = "edit" | "open" | "draft" | "start" | "playoffs" | "next-round" | "finish" | "cancel" | "delete";

export const ACTION_LABELS: Record<SeasonAction, string> = {
  edit: "Edit settings",
  open: "Open for teams",
  draft: "Back to setup",
  start: "Start the season",
  playoffs: "Seed the playoffs",
  "next-round": "Next playoff round",
  finish: "Finish the season",
  cancel: "Cancel the season",
  delete: "Delete the season",
};

export const ACTION_DONE: Record<SeasonAction, string> = {
  edit: "",
  open: "The season is taking teams. Captains can make teams on the league page.",
  draft: "The season is back in setup.",
  start: "The season has started. Teams are locked and the schedule is made.",
  playoffs: "Playoffs are seeded from the standings.",
  "next-round": "The next playoff round is set.",
  finish: "The season is finished. Results are frozen; you can still correct one.",
  cancel: "The season is cancelled.",
  delete: "The season is deleted.",
};

/** The steps that ask once more first, with what happens. */
export const CONFIRM: Partial<Record<SeasonAction, string>> = {
  start: "Starting locks the teams and makes the schedule. Teams can't join after this.",
  finish: "Finishing freezes results. Only you can correct one after this.",
  cancel: "Cancelling ends the season for every team. This can't be undone.",
  delete: "Deleting removes the season, its divisions and its teams. This can't be undone.",
};

/** The buttons a season gets, in the web's order, by the server's own status rule. */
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

/** Whether a season has a schedule to show (and results to run). */
export const seasonPlayed = (s: Pick<Season, "status">) => s.status === "running" || s.status === "playoffs" || s.status === "done";
/** Divisions and teams are set up only before the start. */
export const settingUp = (s: Pick<Season, "status">) => s.status === "draft" || s.status === "open";

/** The season's settings in one line, as the web shows them. */
export function seasonLine(s: Season): string {
  const playoffs = s.playoffTeams ? `top ${s.playoffTeams} to playoffs` : "no playoffs";
  return `${s.gameType} · ${WEEKDAYS[s.weekday] ?? ""}s from ${dayLabel(s.startsOn)} · ${s.gamesPerMatch} games a match · ${s.rosterMin} to ${s.rosterMax} players a team · ${playoffs}`;
}

/** The season the league screen opens on: the latest one not cancelled, else the latest. */
export function currentSeason(league: Pick<PublicLeague, "seasons">): LeagueSeason | null {
  return league.seasons.filter((s) => s.status !== "cancelled").at(-1) ?? league.seasons.at(-1) ?? null;
}

// ---- the season form ------------------------------------------------------------------------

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

/** A new season's form: the league defaults, starting on `today`'s weekday. */
export function emptySeasonForm(today: string): SeasonForm {
  const weekday = /^\d{4}-\d{2}-\d{2}$/.test(today) ? new Date(`${today}T12:00:00Z`).getUTCDay() : 2;
  return seasonForm({ ...DEFAULT_SETTINGS, name: "", startsOn: today, weekday });
}

const NUMBER_FIELDS = ["weekday", "rounds", "gamesPerMatch", "pointsWin", "pointsTie", "pointsLoss", "rosterMin", "rosterMax", "playoffTeams"] as const;

/**
 * The form as a season body, or the fields that can't be sent at all. The server checks the
 * ranges (validateSeasonSettings); a typo is never turned into a number here.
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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.startsOn.trim())) fields.startsOn = "A date like 2027-01-12.";
  if (!f.name.trim()) fields.name = "Give the season a name.";
  if (!(GAME_TYPES as readonly string[]).includes(f.gameType)) fields.gameType = "Pick 8-ball or 9-ball.";
  if (Object.keys(fields).length) return { ok: false, fields };
  return {
    ok: true,
    body: {
      name: f.name.trim(),
      gameType: f.gameType as SeasonSettings["gameType"],
      format: "team-round-robin",
      startsOn: f.startsOn.trim(),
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

/** The server's field paths (season, name) on the form's fields: a season-wide refusal goes under the form. */
export function seasonErrors(out: Extract<StepOutcome, { ok: false }>): Record<string, string> {
  const field = out.field && out.field !== "season" ? out.field : "";
  return { [field]: out.message };
}

// ---- schedule and results -------------------------------------------------------------------

/** Dates that still have a match to play, for moving a whole night. */
export function openDates(fixtures: readonly Fixture[]): string[] {
  return [...new Set(fixtures.filter((f) => f.away && !f.result && (f.status === "scheduled" || f.status === "postponed")).map((f) => f.playDate))].sort();
}

export type Night = { key: string; title: string; playDate: string; fixtures: Fixture[] };

/** Fixtures grouped into league nights (by stage and week), in play order; byes last in each night. */
export function nights(fixtures: readonly Fixture[]): Night[] {
  const map = new Map<string, { stage: Fixture["stage"]; week: number; playDate: string; fixtures: Fixture[] }>();
  for (const f of fixtures) {
    const k = `${f.stage}:${f.week}`;
    const n = map.get(k) ?? { stage: f.stage, week: f.week, playDate: f.playDate, fixtures: [] };
    if (f.playDate < n.playDate && f.status !== "postponed") n.playDate = f.playDate;
    n.fixtures.push(f);
    map.set(k, n);
  }
  return [...map.entries()]
    .sort(([, a], [, b]) => (a.stage === b.stage ? a.week - b.week : a.stage === "regular" ? -1 : 1))
    .map(([key, n]) => ({
      key,
      playDate: n.playDate,
      title: `${n.stage === "playoff" ? `Playoff round ${n.week}` : `Week ${n.week}`} · ${dayLabel(n.playDate)}`,
      fixtures: [...n.fixtures].sort((a, b) => Number(a.away === null) - Number(b.away === null) || a.home.name.localeCompare(b.home.name)),
    }));
}

/** Whether a night's "Move this night" shows: the season isn't over and the night has a match left to play. */
export function nightMovable(season: Pick<Season, "status">, fixtures: readonly Fixture[], date: string): boolean {
  return season.status !== "done" && season.status !== "cancelled" && openDates(fixtures).includes(date);
}

export type FixtureButton = "confirm" | "result" | "date" | "postpone" | "forfeit";

/** The operator's buttons on one match, by the web's rules. A bye has none. */
export function fixtureButtons(f: Fixture, season: Pick<Season, "status">): FixtureButton[] {
  if (!f.away) return [];
  const settled = f.result !== null || f.status === "played" || f.status === "forfeit";
  const inPlay = season.status === "running" || season.status === "playoffs";
  const out: FixtureButton[] = [];
  if (f.result && f.result.state !== "confirmed") out.push("confirm");
  if ((inPlay || settled) && f.status !== "cancelled") out.push("result");
  if (inPlay && !settled && f.status !== "cancelled") {
    out.push("date");
    if (f.status !== "postponed") out.push("postpone");
    out.push("forfeit");
  }
  return out;
}

export const fixtureLabel = (f: Pick<Fixture, "home" | "away">) => `${f.home.name} v ${f.away?.name ?? ""}`;

/** A typed date: YYYY-MM-DD, or why it can't be sent. */
export function dateProblem(text: string): string | null {
  return /^\d{4}-\d{2}-\d{2}$/.test(text.trim()) && !Number.isNaN(Date.parse(`${text.trim()}T12:00:00Z`)) ? null : "A date like 2027-01-12.";
}

// ---- the steps ------------------------------------------------------------------------------

/** One operator step, with what the screen needs to say what happened. */
export type Step =
  | { kind: "rename"; name: string }
  | { kind: "archive"; archived: boolean }
  | { kind: "delete-league" }
  | { kind: "new-season"; body: SeasonSettings }
  | { kind: "next-season"; seasonId: string; body: NextBody }
  | { kind: "edit-season"; seasonId: string; body: SeasonSettings }
  | { kind: "season"; seasonId: string; action: Exclude<SeasonAction, "edit"> }
  | { kind: "add-division"; seasonId: string; name: string; sort: number }
  | { kind: "rename-division"; seasonId: string; divisionId: string; name: string }
  | { kind: "delete-division"; seasonId: string; divisionId: string }
  | { kind: "move-team"; seasonId: string; teamId: string; teamName: string; divisionId: string }
  | { kind: "withdraw-team"; seasonId: string; teamId: string; teamName: string; locked: boolean }
  /** New captain code (decision 0048 D-N03): answered once to this phone, shown on the Teams card and kept nowhere. */
  | { kind: "new-captain-code"; seasonId: string; teamId: string; teamName: string }
  | { kind: "remake-schedule"; seasonId: string }
  | { kind: "move-night"; seasonId: string; date: string; to: string | null }
  | { kind: "result"; seasonId: string; fixtureId: string; homeGames: number; awayGames: number; correcting: boolean }
  | { kind: "confirm"; seasonId: string; fixtureId: string }
  | { kind: "fixture-date"; seasonId: string; fixtureId: string; label: string; date: string }
  | { kind: "postpone"; seasonId: string; fixtureId: string; label: string }
  | { kind: "forfeit"; seasonId: string; fixtureId: string; winner: "home" | "away"; loser: string };

type Call = { method: "POST" | "PATCH" | "DELETE"; path: string; body?: unknown; done: string };

function seasonCall(p: string, action: Exclude<SeasonAction, "edit">): Call {
  const done = ACTION_DONE[action];
  switch (action) {
    case "open":
    case "draft":
      return { method: "POST", path: `${p}/status`, body: { status: action }, done };
    case "cancel":
      return { method: "POST", path: `${p}/status`, body: { status: "cancelled" }, done };
    case "start":
      return { method: "POST", path: `${p}/start`, done };
    case "playoffs":
      return { method: "POST", path: `${p}/playoffs`, done };
    case "next-round":
      return { method: "POST", path: `${p}/playoffs/next`, done };
    case "finish":
      return { method: "POST", path: `${p}/finish`, done };
    case "delete":
      return { method: "DELETE", path: p, done };
  }
}

/** The route, method and body of a step, and the words for when it went through. */
export function stepCall(leagueId: string, step: Step): Call {
  const L = leagueAt(leagueId);
  const S = (s: string) => seasonAt(leagueId, s);
  const F = (s: string, f: string) => `${S(s)}${route`/fixtures/${f}`}`;
  switch (step.kind) {
    case "rename":
      return { method: "PATCH", path: L, body: { name: step.name.trim() }, done: "League renamed." };
    case "archive":
      return { method: "PATCH", path: L, body: { archived: step.archived }, done: step.archived ? "League archived." : "League brought back." };
    case "delete-league":
      return { method: "DELETE", path: L, done: "League deleted." };
    case "new-season":
      return { method: "POST", path: `${L}/seasons`, body: step.body, done: "Season made. Add divisions, then open it for teams." };
    case "edit-season":
      return { method: "PATCH", path: S(step.seasonId), body: step.body, done: "Season settings saved." };
    case "next-season":
      return { method: "POST", path: `${S(step.seasonId)}/next`, body: step.body, done: "Next season made." };
    case "season":
      return seasonCall(S(step.seasonId), step.action);
    case "add-division":
      return { method: "POST", path: `${S(step.seasonId)}/divisions`, body: { name: step.name.trim(), sort: step.sort }, done: "Division added." };
    case "rename-division":
      return { method: "PATCH", path: `${S(step.seasonId)}${route`/divisions/${step.divisionId}`}`, body: { name: step.name.trim() }, done: "Division renamed." };
    case "delete-division":
      return { method: "DELETE", path: `${S(step.seasonId)}${route`/divisions/${step.divisionId}`}`, done: "Division deleted." };
    case "move-team":
      return { method: "PATCH", path: `${S(step.seasonId)}${route`/teams/${step.teamId}`}`, body: { divisionId: step.divisionId }, done: `${step.teamName} moved.` };
    case "withdraw-team":
      return { method: "DELETE", path: `${S(step.seasonId)}${route`/teams/${step.teamId}`}`, done: `${step.teamName} ${step.locked ? "withdrawn" : "removed"}.` };
    case "new-captain-code":
      return { method: "POST", path: `${S(step.seasonId)}${route`/teams/${step.teamId}`}/captain-code`, done: CARRY_WORDS.operatorShown(step.teamName) };
    case "remake-schedule":
      return { method: "POST", path: `${S(step.seasonId)}/schedule`, body: {}, done: "The schedule was made again." };
    case "move-night":
      return step.to
        ? { method: "POST", path: `${S(step.seasonId)}/nights`, body: { date: step.date, to: step.to }, done: `The night of ${dayLabel(step.date)} moved to ${dayLabel(step.to)}.` }
        : { method: "POST", path: `${S(step.seasonId)}/nights`, body: { date: step.date }, done: `The night of ${dayLabel(step.date)} is postponed.` };
    case "result":
      return {
        method: "POST",
        path: `${F(step.seasonId, step.fixtureId)}/result`,
        body: { homeGames: step.homeGames, awayGames: step.awayGames },
        done: step.correcting ? "Result corrected." : "Result saved and confirmed.",
      };
    case "confirm":
      return { method: "POST", path: `${F(step.seasonId, step.fixtureId)}/result/confirm`, done: "Result confirmed." };
    case "fixture-date":
      return { method: "PATCH", path: F(step.seasonId, step.fixtureId), body: { playDate: step.date.trim(), status: "scheduled" }, done: `${step.label} moved to ${dayLabel(step.date.trim())}.` };
    case "postpone":
      return { method: "PATCH", path: F(step.seasonId, step.fixtureId), body: { status: "postponed" }, done: `${step.label} postponed.` };
    case "forfeit":
      return { method: "POST", path: `${F(step.seasonId, step.fixtureId)}/forfeit`, body: { winner: step.winner }, done: `${step.loser} forfeits.` };
  }
}

export type StepOutcome<T = unknown> = { ok: true; data: T; said: string } | { ok: false; message: string; field: string | null; code: string };

/** Said when the server no longer takes this phone's key for the league (D-P05). */
export const KEY_STOPPED = "This phone's key for this league stopped working, so nothing was changed. Get your events back to run it here again.";

function failed<T>(call: Extract<ApiCall<T>, { ok: false }>): Extract<StepOutcome, { ok: false }> {
  if (call.code === "wrong-key" || call.code === "no-key") return { ok: false, message: KEY_STOPPED, field: null, code: "wrong-key" };
  return { ok: false, message: call.message, field: call.field, code: call.code };
}

/** Sends one step with this phone's device key for the league. */
export async function runStep<T = unknown>(api: Api, leagueId: string, key: string, step: Step): Promise<StepOutcome<T>> {
  const c = stepCall(leagueId, step);
  const opts = withKey(key);
  const call = c.method === "POST" ? await api.post<T>(c.path, c.body, opts) : c.method === "PATCH" ? await api.patch<T>(c.path, c.body, opts) : await api.delete<T>(c.path, c.body, opts);
  return call.ok ? { ok: true, data: call.data, said: c.done } : failed(call);
}

/** A result's two scores for one match, checked by the season's rule before anything is sent. */
export function resultStep(seasonId: string, f: Fixture, gamesPerMatch: number, home: string, away: string): { ok: true; step: Step } | { ok: false; message: string } {
  const s = scoreBody(home, away, gamesPerMatch, f.stage);
  if (!s.ok) return s;
  return { ok: true, step: { kind: "result", seasonId, fixtureId: f.id, homeGames: s.homeGames, awayGames: s.awayGames, correcting: f.result !== null } };
}

/** A new division's or league's name, or why it can't be sent. */
export function nameProblem(text: string, what: string): string | null {
  if (!text.trim()) return `Give the ${what} a name.`;
  return cleanName(text) ? null : `A ${what} name is 1 to ${LIMITS.nameMax} characters.`;
}

/** A division's teams for the Teams card, in the division's order. */
export function teamsByDivision(season: Pick<LeagueSeason, "divisions" | "teams">): { d: Division; teams: LeagueSeason["teams"] }[] {
  return [...season.divisions].sort((a, b) => a.sort - b.sort).map((d) => ({ d, teams: season.teams.filter((t) => t.divisionId === d.id) }));
}

// ---- a team for a captain -------------------------------------------------------------------

export type CaptainTeamForm = { name: string; divisionId: string; captain: string; phone: string; email: string };

/**
 * Makes a team in an open season for a captain, as the web's operator screen does: the codes
 * are answered once, shown to the operator to pass on, and kept nowhere on this phone (the
 * operator isn't the captain). Needs no key: the server's create rule for teams is the same
 * for anyone.
 */
export async function teamForCaptain(api: Api, leagueId: string, seasonId: string, body: { name: string; divisionId: string; captain: { name: string; phone: string; email?: string } }): Promise<StepOutcome<NewTeamReply>> {
  const call = await api.post<NewTeamReply>(route`/leagues/${leagueId}/seasons/${seasonId}/teams`, body, { auth: "none" });
  return call.ok ? { ok: true, data: call.data, said: `${call.data.team.name} is in. Pass the codes on to its captain.` } : failed(call);
}

// ---- the league's hall ----------------------------------------------------------------------

/** A place the operator can pick (packages/db/src/league/hall.ts HallChoice). */
export type HallChoice = { id: string; kind: "hall" | "venue"; name: string; city: string | null; listed: boolean };
/** The league's hall now (packages/db/src/league/hall.ts LeagueHall). */
export type LeagueHall = { id: string; kind: "hall" | "venue" | null; name: string | null; city: string | null; listed: boolean; missing: boolean };
/** stopped: the hall read answered wrong-key, so this phone's key stopped working (D-P05). */
export type HallState = { current: LeagueHall | null; choices: HallChoice[] | null; problem: string | null; stopped?: boolean };

export const HALL_SIGNED_OUT = "Your sign-in has run out. Sign in again to pick a hall.";

/** The hall now (with the key) and the places the signed-in person can pick. A failed read of either leaves the other. */
export async function readHall(api: Api, leagueId: string, key: string): Promise<HallState> {
  const [now, mine] = await Promise.all([
    api.get<{ hall: LeagueHall | null }>(`${leagueAt(leagueId)}/hall`, withKey(key)),
    api.get<{ halls: HallChoice[] }>("/leagues/me/halls", { auth: "required" }),
  ]);
  const problem = !now.ok ? failed(now).message : !mine.ok ? (mine.code === "not-signed-in" ? HALL_SIGNED_OUT : mine.message) : null;
  const stopped = !now.ok && failed(now).code === "wrong-key";
  return { current: now.ok ? now.data.hall : null, choices: mine.ok ? mine.data.halls : null, problem, ...(stopped ? { stopped } : {}) };
}

/** Sets the hall to one of the picker's places: the key in Authorization, the sign-in token in LEAGUE_SIGN_IN_HEADER. */
export async function pickHall(api: Api, leagueId: string, key: string, venueId: string): Promise<StepOutcome<{ hall: LeagueHall | null }>> {
  const call = await api.post<{ hall: LeagueHall | null }>(`${leagueAt(leagueId)}/hall`, { venueId }, { ...withKey(key), auth: "required", tokenHeader: LEAGUE_SIGN_IN_HEADER });
  if (!call.ok) return call.code === "not-signed-in" ? { ok: false, message: HALL_SIGNED_OUT, field: null, code: "not-signed-in" } : failed(call);
  return { ok: true, data: call.data, said: call.data.hall?.listed ? "Hall saved. The league now shows in Leagues near you." : "Hall saved." };
}

/** Takes the league off its hall (the key is enough). */
export async function clearHall(api: Api, leagueId: string, key: string): Promise<StepOutcome<{ hall: LeagueHall | null }>> {
  const call = await api.post<{ hall: LeagueHall | null }>(`${leagueAt(leagueId)}/hall`, { venueId: null }, withKey(key));
  return call.ok ? { ok: true, data: call.data, said: "Hall cleared. The league no longer shows in Leagues near you." } : failed(call);
}

/** The place's name and city, as one line. */
export function placeLine(p: { name: string | null; city: string | null }): string {
  const name = p.name ?? "A hall that's no longer on Runout";
  return p.city ? `${name}, ${p.city}` : name;
}

/** One sentence under the hall now: what it means for players. */
export function hallNote(current: LeagueHall | null): string {
  if (!current) return "No hall yet. A league without a hall doesn't show in Leagues near you.";
  if (current.missing) return "This hall is no longer on Runout, so players can't find the league by it. Pick another hall or clear it.";
  if (current.listed) return "Players near this hall find the league in Leagues near you.";
  if (current.kind === "venue") return "This venue has no public hall page yet, so the league doesn't show in Leagues near you. List the hall in the venue finder to fix that.";
  return "This hall's page is hidden, so the league doesn't show in Leagues near you until the page is listed again.";
}

// ---- making a league ------------------------------------------------------------------------

/**
 * What making a league needs (D-P03): the api, who is signed in, the link step that also hands
 * this phone its own key for the one new league (lib/device-access.ts claimHere: no other key on
 * the phone changes), and the store that keeps that key for an account (operator-keys.ts put).
 */
export type MakeDeps = {
  api: Api;
  /** The Supabase user id signed in on this phone now, or null. */
  account: () => Promise<string | null>;
  /** POST /access/claim with this phone as the device: the league's device key for this phone, or null if none came. */
  claim: (leagueId: string, operatorKey: string) => Promise<{ ok: true; key: string | null } | { ok: false; code: string }>;
  /** Keeps a league's device key for the account. Throws when the store couldn't. */
  keep: (entry: { leagueId: string; leagueName: string; key: string; accountId: string }) => Promise<unknown>;
};

/**
 * Where making a league got to. `pending` holds the raw key in memory only, for Try again or
 * Discard, and the account it was made under, so a Try again never keeps its key for another.
 */
export type Made =
  | { state: "done"; leagueId: string; name: string }
  | { state: "pending"; leagueId: string; name: string; operatorKey: string; accountId: string; message: string }
  | { state: "failed"; message: string; field: string | null };

export const NOT_LINKED = "The league is made, but it couldn't be linked to your account yet, so this phone can't run it. Try again, or discard it.";
export const SIGN_IN_AGAIN = "Sign in again, then try again.";
export const OTHER_ACCOUNT = "You're signed in as someone else now, so the league wasn't kept on this phone. Sign back in to the account you made it with, then try again, or discard it.";
export const KEY_NOT_KEPT = "The league is made and linked to your account, but this phone couldn't keep its key. Try again. Nothing else on this phone changed.";
const SIGNED_OUT = "Sign in to make a league.";

/**
 * Makes a league while signed in: POST /leagues, then links it to the account with the key it
 * answered, and this phone gets its own key for this league only (every other key on the phone
 * stays as it was). The account is read before anything is sent and the key is kept only for it.
 * The raw key is never kept.
 */
export async function makeLeague(deps: MakeDeps, name: string): Promise<Made> {
  const why = nameProblem(name, "league");
  if (why) return { state: "failed", message: why, field: "name" };
  const accountId = await deps.account();
  if (!accountId) return { state: "failed", message: SIGNED_OUT, field: null };
  // Making a league needs no account on the server; the screen only offers it signed in, since the link step does.
  const made = await deps.api.post<{ league: PublicLeague; operatorKey: string }>("/leagues", { name: name.trim() }, { auth: "none" });
  if (!made.ok) return { state: "failed", message: made.message, field: made.field === "name" ? "name" : null };
  return finishLeague(deps, { leagueId: made.data.league.id, name: made.data.league.name, operatorKey: made.data.operatorKey, accountId });
}

/** The link and keep steps of makeLeague, again after a failure (Try again), for the account it was made under. */
export async function finishLeague(deps: MakeDeps, made: { leagueId: string; name: string; operatorKey: string; accountId: string }): Promise<Made> {
  const pending = (message: string): Made => ({ state: "pending", leagueId: made.leagueId, name: made.name, operatorKey: made.operatorKey, accountId: made.accountId, message });
  const now = await deps.account();
  if (!now) return pending(SIGN_IN_AGAIN);
  if (now !== made.accountId) return pending(OTHER_ACCOUNT);
  const claim = await deps.claim(made.leagueId, made.operatorKey);
  if (!claim.ok) return pending(claim.code === "not-signed-in" ? SIGN_IN_AGAIN : NOT_LINKED);
  // Someone else signed in while the link step ran: the answer is dropped, never kept for them.
  if ((await deps.account()) !== made.accountId) return pending(OTHER_ACCOUNT);
  if (!claim.key) return pending(KEY_NOT_KEPT);
  try {
    await deps.keep({ leagueId: made.leagueId, leagueName: made.name, key: claim.key, accountId: made.accountId });
  } catch {
    return pending(KEY_NOT_KEPT);
  }
  return { state: "done", leagueId: made.leagueId, name: made.name };
}

/** Discard: deletes the still-empty league with the key it answered (the key is then forgotten). */
export async function discardLeague(api: Api, made: { leagueId: string; operatorKey: string }): Promise<StepOutcome> {
  const call = await api.delete(leagueAt(made.leagueId), undefined, withKey(made.operatorKey));
  return call.ok ? { ok: true, data: undefined, said: "The league was discarded." } : failed(call);
}

// ---- start next season (decision 0048) ------------------------------------------------------

/** GET .../seasons/:seasonId/next: last season, the settings the next one gets, its divisions and teams (no phone, email or code). */
export type CarryView = { from: { id: string; name: string; status: SeasonStatus }; settings: SeasonSettings; divisions: { id: string; name: string; sort: number }[]; teams: CarryTeam[] };
/** What the phone sends: the new season's name, first night and league night, and who is left out. */
export type NextBody = { name: string; startsOn: string; weekday: number; skipTeams: CarrySkip["teams"]; skipPlayers: CarrySkip["players"] };
/** The answer: the new season and the teams that came. A team that got a new captain code carries it this once, for the operator to hand on. */
export type CarryReply = { season: LeagueSeason; teams: { id: string; name: string; from: string; players: number; captainCode?: string }[] };
/** A new captain code to show the operator once; never kept on this phone. */
export type NewCaptainCode = { teamId: string; name: string; code: string };
export const newCaptainCodes = (reply: CarryReply): NewCaptainCode[] =>
  reply.teams.flatMap((t) => (typeof t.captainCode === "string" && t.captainCode ? [{ teamId: t.id, name: t.name, code: t.captainCode }] : []));

/** The picker's read, with this phone's device key for the league. */
export async function readNextSeason(api: Api, leagueId: string, key: string, seasonId: string): Promise<StepOutcome<CarryView>> {
  const call = await api.get<CarryView>(`${seasonAt(leagueId, seasonId)}/next`, withKey(key));
  return call.ok ? { ok: true, data: call.data, said: "" } : failed(call);
}
