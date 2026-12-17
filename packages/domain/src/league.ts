// Leagues: weekly team seasons (docs/specs/leagues.md). Pure rules only: no
// I/O, no clock. Callers pass `now` in milliseconds since the epoch.
//
// v1 format is "team round robin" (D-B01): a team match is a fixed number of
// individual games, each won by one side; team match points are games won.
// The game type (8-ball, 9-ball) is a label, so new formats are new entries in
// FORMATS and GAME_TYPES, not a new schema.

export const GAME_TYPES = ["8-ball", "9-ball"] as const;
export type GameType = (typeof GAME_TYPES)[number];

export const FORMATS = ["team-round-robin"] as const;
export type SeasonFormat = (typeof FORMATS)[number];

export const SEASON_STATUSES = ["draft", "open", "running", "playoffs", "done", "cancelled"] as const;
export type SeasonStatus = (typeof SEASON_STATUSES)[number];

/** Playoff sizes per division (D-B04). 0 means no playoffs. */
export const PLAYOFF_SIZES = [0, 2, 4, 8] as const;

/** An entered result counts in standings once this long has passed with no dispute (D-B06). */
export const AUTO_CONFIRM_MS = 48 * 60 * 60 * 1000;

export const LIMITS = {
  nameMax: 80,
  gamesPerMatchMax: 25,
  rosterMax: 30,
  roundsMax: 4,
  pointsMax: 10,
  skipDatesMax: 52,
} as const;

export type SeasonSettings = {
  name: string;
  gameType: GameType;
  format: SeasonFormat;
  /** First possible match night, YYYY-MM-DD. */
  startsOn: string;
  /** 0 Sunday to 6 Saturday. */
  weekday: number;
  /** How many times each pair of teams meets in the regular season. */
  rounds: number;
  gamesPerMatch: number;
  pointsWin: number;
  pointsTie: number;
  pointsLoss: number;
  rosterMin: number;
  rosterMax: number;
  playoffTeams: number;
  /** Dates with no league night (holidays), YYYY-MM-DD. */
  skipDates: string[];
};

export const DEFAULT_SETTINGS: Omit<SeasonSettings, "name" | "startsOn" | "weekday"> = {
  gameType: "8-ball",
  format: "team-round-robin",
  rounds: 1,
  gamesPerMatch: 9,
  pointsWin: 2,
  pointsTie: 1,
  pointsLoss: 0,
  rosterMin: 3,
  rosterMax: 8,
  playoffTeams: 4,
  skipDates: [],
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const int = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n);

/** A real calendar date in YYYY-MM-DD form. */
export function isDate(s: unknown): s is string {
  if (typeof s !== "string" || !DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function cleanName(s: unknown): string | null {
  if (typeof s !== "string") return null;
  const name = s.replace(/\s+/g, " ").trim();
  return name.length >= 1 && name.length <= LIMITS.nameMax ? name : null;
}

/** Plain messages for every setting out of range; empty when the settings are fine. */
export function validateSeasonSettings(s: SeasonSettings): string[] {
  const out: string[] = [];
  if (!cleanName(s.name)) out.push(`A season needs a name of 1 to ${LIMITS.nameMax} characters.`);
  if (!GAME_TYPES.includes(s.gameType)) out.push(`The game type must be one of ${GAME_TYPES.join(", ")}.`);
  if (!FORMATS.includes(s.format)) out.push("The only season format for now is a team round robin.");
  if (!isDate(s.startsOn)) out.push("The start date must be a real date like 2027-01-14.");
  if (!int(s.weekday) || s.weekday < 0 || s.weekday > 6) out.push("The league night must be a day of the week.");
  if (!int(s.rounds) || s.rounds < 1 || s.rounds > LIMITS.roundsMax) out.push(`Teams meet each other 1 to ${LIMITS.roundsMax} times.`);
  if (!int(s.gamesPerMatch) || s.gamesPerMatch < 1 || s.gamesPerMatch > LIMITS.gamesPerMatchMax) {
    out.push(`A team match has 1 to ${LIMITS.gamesPerMatchMax} games.`);
  }
  for (const [label, v] of [["win", s.pointsWin], ["tie", s.pointsTie], ["loss", s.pointsLoss]] as const) {
    if (!int(v) || v < 0 || v > LIMITS.pointsMax) out.push(`Points for a ${label} must be 0 to ${LIMITS.pointsMax}.`);
  }
  if (int(s.pointsWin) && int(s.pointsTie) && int(s.pointsLoss) && !(s.pointsWin > s.pointsTie && s.pointsTie >= s.pointsLoss)) {
    out.push("A win must be worth more than a tie, and a tie at least as much as a loss.");
  }
  if (!int(s.rosterMin) || s.rosterMin < 1) out.push("A roster needs at least 1 player.");
  if (!int(s.rosterMax) || s.rosterMax > LIMITS.rosterMax) out.push(`A roster holds at most ${LIMITS.rosterMax} players.`);
  if (int(s.rosterMin) && int(s.rosterMax) && s.rosterMax < s.rosterMin) out.push("The most players on a roster can't be below the fewest.");
  if (!(PLAYOFF_SIZES as readonly number[]).includes(s.playoffTeams)) out.push(`Playoffs take ${PLAYOFF_SIZES.join(", ")} teams per division (0 is none).`);
  if (!Array.isArray(s.skipDates) || s.skipDates.length > LIMITS.skipDatesMax || !s.skipDates.every(isDate)) {
    out.push(`Skipped nights must be real dates, at most ${LIMITS.skipDatesMax}.`);
  }
  return out;
}

// ---------- Season status ----------

const NEXT: Record<SeasonStatus, readonly SeasonStatus[]> = {
  draft: ["open", "cancelled"],
  open: ["draft", "running", "cancelled"],
  running: ["playoffs", "done", "cancelled"],
  playoffs: ["done", "cancelled"],
  done: [],
  cancelled: [],
};

/** Null when a season may move from one status to the other, or why not. */
export function statusChangeRefusal(from: SeasonStatus, to: SeasonStatus): string | null {
  if (NEXT[from].includes(to)) return null;
  return `A season that is ${from} can't become ${to}.`;
}

/** Settings can change only before teams are locked in. */
export function settingsEditRefusal(status: SeasonStatus): string | null {
  return status === "draft" || status === "open" ? null : "Season settings are locked once the season has started.";
}

export function deleteSeasonRefusal(status: SeasonStatus): string | null {
  return status === "draft" || status === "open" || status === "cancelled"
    ? null
    : "A season that has started can't be deleted. Cancel it instead, so its results stay.";
}

export function deleteDivisionRefusal(status: SeasonStatus, teamCount: number): string | null {
  if (status !== "draft" && status !== "open") return "Divisions are locked once the season has started.";
  return teamCount > 0 ? "Move or remove this division's teams first." : null;
}

/** A league can be deleted only while none of its seasons has started; otherwise archive it. */
export function deleteLeagueRefusal(seasonStatuses: SeasonStatus[]): string | null {
  return seasonStatuses.some((s) => s === "running" || s === "playoffs" || s === "done")
    ? "This league has played seasons. Archive it instead, so its history stays."
    : null;
}

// ---------- Teams and rosters ----------

export type JoinCheck = {
  status: SeasonStatus;
  activeRoster: number;
  rosterMax: number;
  /** The player already has an active roster row in this season (any team). */
  onTeamThisSeason: boolean;
  teamWithdrawn: boolean;
};

/** D-B08: one active team per player per season. */
export function joinRefusal(c: JoinCheck): string | null {
  if (c.teamWithdrawn) return "This team has withdrawn from the season.";
  if (c.status !== "draft" && c.status !== "open" && c.status !== "running") return "This season isn't taking players.";
  if (c.onTeamThisSeason) return "You're already on a team this season. Leave it first.";
  if (c.activeRoster >= c.rosterMax) return `This team is full (${c.rosterMax} players).`;
  return null;
}

/** Before a season starts a leaving player's row goes; after, it is marked left so played games keep their player. */
export function leaveOutcome(status: SeasonStatus): "delete" | "mark-left" {
  return status === "draft" || status === "open" ? "delete" : "mark-left";
}

/** The last captain can't leave or step down without handing over. */
export function captainLeaveRefusal(isCaptain: boolean, activeCaptains: number): string | null {
  return isCaptain && activeCaptains <= 1 ? "Hand the captain role to a teammate before you leave." : null;
}

/** Before the start a withdrawn team is removed; after, it stays (marked withdrawn) and its unplayed fixtures are forfeits. */
export function withdrawOutcome(status: SeasonStatus): "delete" | "withdraw" {
  return status === "draft" || status === "open" ? "delete" : "withdraw";
}

export function addTeamRefusal(status: SeasonStatus): string | null {
  return status === "draft" || status === "open" ? null : "Teams are locked once the season has started.";
}

// ---------- Schedule ----------

export type Pairing = { home: string; away: string | null };

/**
 * Round robin by the circle method. Each round is a list of weeks; in each
 * week every team plays once, or has the bye (away null) when the count is odd
 * (D-B03). With `rounds` above 1 the round repeats with home and away swapped.
 * Home and away stay within one of each other for every team over a round.
 */
export function roundRobin(teamIds: readonly string[], rounds = 1): Pairing[][] {
  if (new Set(teamIds).size !== teamIds.length) throw new Error("Team ids must be unique.");
  if (teamIds.length < 2) return [];
  const ids: (string | null)[] = [...teamIds];
  if (ids.length % 2) ids.push(null);
  const n = ids.length;
  const one: Pairing[][] = [];
  // Home and away: the team that has been home more so far plays away; on a
  // tie, alternate by week. Kept per team over one round.
  const lean = new Map<string, number>();
  let ring = ids.slice(1);
  for (let w = 0; w < n - 1; w++) {
    const order = [ids[0], ...ring];
    const week: Pairing[] = [];
    for (let i = 0; i < n / 2; i++) {
      const a = order[i];
      const b = order[n - 1 - i];
      if (a === null || b === null) {
        week.push({ home: (a ?? b) as string, away: null });
        continue;
      }
      const la = lean.get(a) ?? 0;
      const lb = lean.get(b) ?? 0;
      const aHome = la < lb || (la === lb && (w + i) % 2 === 0);
      const [home, away] = aHome ? [a, b] : [b, a];
      lean.set(home, (lean.get(home) ?? 0) + 1);
      lean.set(away, (lean.get(away) ?? 0) - 1);
      week.push({ home, away });
    }
    one.push(week);
    ring = [ring[ring.length - 1], ...ring.slice(0, -1)];
  }
  const out: Pairing[][] = [];
  for (let r = 0; r < rounds; r++) {
    for (const week of one) {
      out.push(week.map((p) => (r % 2 === 1 && p.away !== null ? { home: p.away, away: p.home } : p)));
    }
  }
  return out;
}

/** `count` league nights on `weekday` from `startsOn` (inclusive), skipping `skipDates`. */
export function leagueNights(startsOn: string, weekday: number, count: number, skipDates: readonly string[] = []): string[] {
  if (!isDate(startsOn)) throw new Error("startsOn must be YYYY-MM-DD.");
  const skip = new Set(skipDates);
  const d = new Date(`${startsOn}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + ((weekday - d.getUTCDay() + 7) % 7));
  const out: string[] = [];
  while (out.length < count) {
    const s = d.toISOString().slice(0, 10);
    if (!skip.has(s)) out.push(s);
    d.setUTCDate(d.getUTCDate() + 7);
  }
  return out;
}

export type FixtureDraft = { divisionId: string; week: number; playDate: string; home: string; away: string | null };

/**
 * The regular season for every division. Week numbers and dates are shared
 * across divisions; a division with fewer teams finishes earlier.
 */
export function buildSchedule(
  divisions: readonly { id: string; teamIds: readonly string[] }[],
  s: Pick<SeasonSettings, "startsOn" | "weekday" | "rounds" | "skipDates">,
): FixtureDraft[] {
  const plans = divisions.map((d) => ({ id: d.id, weeks: roundRobin(d.teamIds, s.rounds) }));
  const weeks = Math.max(0, ...plans.map((p) => p.weeks.length));
  const dates = leagueNights(s.startsOn, s.weekday, weeks, s.skipDates);
  return plans.flatMap((p) =>
    p.weeks.flatMap((week, w) => week.map((m) => ({ divisionId: p.id, week: w + 1, playDate: dates[w], home: m.home, away: m.away }))),
  );
}

// ---------- Results ----------

export type ResultState = "entered" | "confirmed" | "disputed";

export type Result = {
  homeGames: number;
  awayGames: number;
  state: ResultState;
  /** When it was entered or last changed, in ms. */
  enteredAt: number;
};

/** Null when the games add up for the season, or why not. Playoff matches can't tie (D-B04). */
export function resultRefusal(homeGames: number, awayGames: number, gamesPerMatch: number, stage: "regular" | "playoff"): string | null {
  if (!int(homeGames) || !int(awayGames) || homeGames < 0 || awayGames < 0) return "Games won must be whole numbers, 0 or more.";
  if (homeGames + awayGames !== gamesPerMatch) return `The games must add up to ${gamesPerMatch}.`;
  if (stage === "playoff" && homeGames === awayGames) return "A playoff match can't end in a tie. Play a deciding game.";
  return null;
}

/** D-B06: confirmed counts; entered counts once 48 hours pass with no dispute; disputed never counts until settled. */
export function resultCounts(r: Result, now: number): boolean {
  if (r.state === "confirmed") return true;
  if (r.state === "entered") return now - r.enteredAt >= AUTO_CONFIRM_MS;
  return false;
}

// ---------- Standings ----------

export type StandingsTeam = { id: string; name: string; withdrawn: boolean };
export type StandingsFixture = { home: string; away: string | null; stage: "regular" | "playoff"; result: Result | null };
export type Points = Pick<SeasonSettings, "pointsWin" | "pointsTie" | "pointsLoss">;

export type StandingsRow = {
  teamId: string;
  name: string;
  withdrawn: boolean;
  played: number;
  won: number;
  tied: number;
  lost: number;
  gamesWon: number;
  gamesLost: number;
  points: number;
  rank: number;
};

/** One division's standings by the D-B02 order. Only regular-season results that count are used. */
export function standings(teams: readonly StandingsTeam[], fixtures: readonly StandingsFixture[], pts: Points, now: number): StandingsRow[] {
  const rows = new Map<string, StandingsRow>(
    teams.map((t) => [t.id, { teamId: t.id, name: t.name, withdrawn: t.withdrawn, played: 0, won: 0, tied: 0, lost: 0, gamesWon: 0, gamesLost: 0, points: 0, rank: 0 }]),
  );
  const counted = fixtures.filter((f) => f.stage === "regular" && f.away !== null && f.result && resultCounts(f.result, now));
  const add = (id: string, gf: number, ga: number) => {
    const r = rows.get(id);
    if (!r) return;
    r.played++;
    r.gamesWon += gf;
    r.gamesLost += ga;
    if (gf > ga) { r.won++; r.points += pts.pointsWin; }
    else if (gf < ga) { r.lost++; r.points += pts.pointsLoss; }
    else { r.tied++; r.points += pts.pointsTie; }
  };
  for (const f of counted) {
    const { homeGames, awayGames } = f.result as Result;
    add(f.home, homeGames, awayGames);
    add(f.away as string, awayGames, homeGames);
  }
  const headToHead = (group: Set<string>) => {
    const h = new Map<string, number>([...group].map((id) => [id, 0]));
    for (const f of counted) {
      if (!group.has(f.home) || !group.has(f.away as string)) continue;
      const { homeGames: a, awayGames: b } = f.result as Result;
      const [hp, ap] = a > b ? [pts.pointsWin, pts.pointsLoss] : a < b ? [pts.pointsLoss, pts.pointsWin] : [pts.pointsTie, pts.pointsTie];
      h.set(f.home, (h.get(f.home) ?? 0) + hp);
      h.set(f.away as string, (h.get(f.away as string) ?? 0) + ap);
    }
    return h;
  };
  const primary = (a: StandingsRow, b: StandingsRow) =>
    Number(a.withdrawn) - Number(b.withdrawn) || b.points - a.points || (b.gamesWon - b.gamesLost) - (a.gamesWon - a.gamesLost);
  const sorted = [...rows.values()].sort(primary);
  const out: StandingsRow[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i + 1;
    while (j < sorted.length && primary(sorted[i], sorted[j]) === 0) j++;
    const group = sorted.slice(i, j);
    const h = group.length > 1 ? headToHead(new Set(group.map((r) => r.teamId))) : new Map<string, number>();
    group.sort(
      (a, b) => (h.get(b.teamId) ?? 0) - (h.get(a.teamId) ?? 0) || b.gamesWon - a.gamesWon || a.name.localeCompare(b.name) || a.teamId.localeCompare(b.teamId),
    );
    out.push(...group);
    i = j;
  }
  out.forEach((r, i) => (r.rank = i + 1));
  return out;
}

// ---------- Playoffs ----------

/** Null when a division can seed a playoff of this size, or why not. */
export function playoffRefusal(size: number, activeTeams: number): string | null {
  if (size === 0) return "This season has no playoffs.";
  if (!(PLAYOFF_SIZES as readonly number[]).includes(size)) return `Playoffs take ${PLAYOFF_SIZES.join(", ")} teams.`;
  if (size > activeTeams) return `This division has ${activeTeams} active teams, fewer than the ${size} the playoffs need.`;
  return null;
}

/** First playoff round from final standings: 1 v N, 2 v N-1, ... (D-B04). Withdrawn teams never qualify. Slots are bracket positions. */
export function playoffSeeds(rows: readonly StandingsRow[], size: number): { slot: number; home: string; away: string }[] {
  const active = rows.filter((r) => !r.withdrawn);
  const refused = playoffRefusal(size, active.length);
  if (refused) throw new Error(refused);
  const seeds = active.slice(0, size).map((r) => r.teamId);
  // Bracket order keeps 1 and 2 apart until the final: for 8, slots pair (1v8, 4v5, 2v7, 3v6).
  const order = bracketOrder(size);
  const out: { slot: number; home: string; away: string }[] = [];
  for (let i = 0; i < order.length; i += 2) {
    out.push({ slot: i / 2, home: seeds[order[i] - 1], away: seeds[order[i + 1] - 1] });
  }
  return out;
}

function bracketOrder(size: number): number[] {
  let order = [1, 2];
  while (order.length < size) {
    const n = order.length * 2 + 1;
    order = order.flatMap((s) => [s, n - s]);
  }
  return order;
}

/** The next playoff round: winners of slots 2k and 2k+1 meet in slot k. Null when a winner is still missing. Empty after the final. */
export function nextPlayoffRound(winners: readonly (string | null)[]): { slot: number; home: string; away: string }[] | null {
  if (winners.length <= 1) return [];
  if (winners.some((w) => w === null)) return null;
  const out: { slot: number; home: string; away: string }[] = [];
  for (let i = 0; i < winners.length; i += 2) out.push({ slot: i / 2, home: winners[i] as string, away: winners[i + 1] as string });
  return out;
}

// ---------- Starting a season ----------

export type StartCheck = {
  status: SeasonStatus;
  rosterMin: number;
  divisions: { name: string; teams: { name: string; players: number; withdrawn: boolean }[] }[];
};

/** Plain reasons a season can't start yet; empty when it can. Teams lock at the start (L4). */
export function startRefusals(c: StartCheck): string[] {
  if (c.status !== "open") return [`A season that is ${c.status} can't start. Open it for teams first.`];
  const out: string[] = [];
  const active = c.divisions.map((d) => ({ ...d, teams: d.teams.filter((t) => !t.withdrawn) }));
  if (active.length === 0) out.push("Add a division first.");
  for (const d of active) {
    if (d.teams.length < 2) out.push(`Division ${d.name} needs at least 2 teams.`);
    const short = d.teams.filter((t) => t.players < c.rosterMin).map((t) => t.name);
    if (short.length) out.push(`${short.join(", ")} ${short.length === 1 ? "has" : "have"} fewer than ${c.rosterMin} players.`);
  }
  return out;
}

/** The schedule can be made again only while no result has been entered. */
export function regenerateRefusal(status: SeasonStatus, results: number): string | null {
  if (status !== "running") return "Only a running season's schedule can be made again.";
  return results > 0 ? "Results are in, so the schedule can't be made again. Postpone or move single nights instead." : null;
}

// ---------- Ending the regular season ----------

export type SettleCheck = { status: "scheduled" | "played" | "postponed" | "forfeit" | "cancelled"; bye: boolean; result: Result | null };

/** Null when every regular-season match is settled (played and counting, forfeit, cancelled or a bye), or how many are not. */
export function unsettledRefusal(fixtures: readonly SettleCheck[], now: number): string | null {
  const open = fixtures.filter((f) => !f.bye && f.status !== "cancelled" && f.status !== "forfeit" && !(f.result && resultCounts(f.result, now))).length;
  return open === 0 ? null : `${open} regular-season ${open === 1 ? "match isn't" : "matches aren't"} settled yet (unplayed, waiting for confirmation, or disputed).`;
}

/** The side that won a counting playoff result, or null. */
export function playoffWinner(home: string, away: string, r: Result | null, now: number): string | null {
  if (!r || !resultCounts(r, now) || r.homeGames === r.awayGames) return null;
  return r.homeGames > r.awayGames ? home : away;
}
