// Drills and practice (issue #293): the pure rules. A player practises alone,
// logs a score per drill, and sees whether they are getting better. No UI,
// storage, network or clock here: the server passes every time in.
//
// A drill is scored one of three ways:
// - "count": balls made (or tries won) out of a fixed number of tries. Higher is better.
// - "points": a points score up to a fixed most. Higher is better.
// - "time": seconds to finish. Lower is better.
// Drills carry a skill and a level, never a game format: which formats Runout
// supports is Sunny's call (a major decision), and a drill doesn't need one.

export const SCORE_KINDS = ["count", "points", "time"] as const;
export type ScoreKind = (typeof SCORE_KINDS)[number];

export const SKILLS = ["potting", "cue-ball", "position", "safety", "kicks-banks", "break", "patterns"] as const;
export type Skill = (typeof SKILLS)[number];

export const LEVELS = ["starter", "club", "advanced"] as const;
export type Level = (typeof LEVELS)[number];

/** Where a score came from. Runout Lab's camera will log "camera" scores later (issue #293). */
export const SCORE_SOURCES = ["manual", "camera"] as const;
export type ScoreSource = (typeof SCORE_SOURCES)[number];

export const LIMITS = {
  nameChars: 60,
  setupChars: 1_000,
  goalChars: 300,
  notesChars: 500,
  /** Most custom drills one player keeps. */
  drills: 200,
  /** Most scores in one session. */
  scoresPerSession: 40,
  /** Most sessions one player keeps (about ten years of daily practice). */
  sessions: 4_000,
  /** Most tries a count drill can have, and most points a points drill can have. */
  tries: 500,
  points: 10_000,
  /** Longest time a time drill takes, in seconds (two hours). */
  seconds: 7_200,
} as const;

/** The parts of a drill a player writes. */
export type DrillFields = {
  name: string;
  /** How to set the balls up and what to do. */
  setup: string;
  /** What counts as a success, in one or two lines. */
  goal: string;
  skill: Skill;
  level: Level;
  scoreKind: ScoreKind;
  /** Tries for "count", the most points for "points", null for "time". */
  outOf: number | null;
};

/** A built-in drill: in the library for everyone, written in our own words, never stored per player. */
export type BuiltInDrill = DrillFields & { slug: string };

/** A drill as the library shows it: built-in (id "builtin:<slug>") or a player's own (id "custom:<uuid>"). */
export type LibraryDrill = DrillFields & { id: string; kind: "builtin" | "custom"; shared: boolean; updatedAt: string | null };

export type Refusal = { ok: false; field: string; message: string };
export type Checked<T> = { ok: true; value: T } | Refusal;

const refuse = (field: string, message: string): Refusal => ({ ok: false, field, message });

// Control characters, format characters (zero-width and direction marks) and
// other invisible ones are dropped; any run of spaces becomes one space, but
// line breaks are kept in long text, at most two in a row.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;

/** One line of text: hidden characters out, spaces collapsed, trimmed. */
export function cleanLine(text: string): string {
  return text.replace(/[\r\n\t]+/g, " ").replace(HIDDEN, "").replace(/\s+/g, " ").trim();
}

/** Several lines of text: hidden characters out, each line's spaces collapsed, at most one blank line in a row. */
export function cleanText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(HIDDEN, "").replace(/\s+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const isOneOf = <T extends string>(list: readonly T[], x: unknown): x is T => typeof x === "string" && (list as readonly string[]).includes(x);

/** A drill a player wrote, cleaned, or why it can't be kept. */
export function checkDrill(input: { [K in keyof DrillFields]?: unknown }): Checked<DrillFields> {
  const name = typeof input.name === "string" ? cleanLine(input.name) : "";
  if (!name) return refuse("name", "Give the drill a name.");
  if ([...name].length > LIMITS.nameChars) return refuse("name", `Keep the name to ${LIMITS.nameChars} characters.`);
  const setup = typeof input.setup === "string" ? cleanText(input.setup) : "";
  if (!setup) return refuse("setup", "Say how to set the drill up.");
  if ([...setup].length > LIMITS.setupChars) return refuse("setup", `Keep the set-up to ${LIMITS.setupChars} characters.`);
  const goal = typeof input.goal === "string" ? cleanText(input.goal) : "";
  if ([...goal].length > LIMITS.goalChars) return refuse("goal", `Keep the goal to ${LIMITS.goalChars} characters.`);
  if (!isOneOf(SKILLS, input.skill)) return refuse("skill", "Pick the skill this drill works on.");
  if (!isOneOf(LEVELS, input.level)) return refuse("level", "Pick a level.");
  if (!isOneOf(SCORE_KINDS, input.scoreKind)) return refuse("scoreKind", "Pick how the drill is scored.");
  const scoreKind = input.scoreKind;
  let outOf: number | null = null;
  if (scoreKind !== "time") {
    const most = scoreKind === "count" ? LIMITS.tries : LIMITS.points;
    if (typeof input.outOf !== "number" || !Number.isInteger(input.outOf) || input.outOf < 1 || input.outOf > most) {
      return refuse("outOf", scoreKind === "count" ? `Tries has to be a whole number from 1 to ${most}.` : `The most points has to be a whole number from 1 to ${most}.`);
    }
    outOf = input.outOf;
  }
  return { ok: true, value: { name, setup, goal, skill: input.skill, level: input.level, scoreKind, outOf } };
}

/** What a score is measured against: the drill's scoring at the time it was logged. */
export type Scoring = { scoreKind: ScoreKind; outOf: number | null };

/**
 * A score's value, or why it can't be logged. "count" and "points" take whole
 * numbers from 0 to the drill's most; "time" takes seconds above 0, to a tenth.
 */
export function checkValue(value: unknown, scoring: Scoring, field = "value"): Checked<number> {
  if (typeof value !== "number" || !Number.isFinite(value)) return refuse(field, "Enter a number.");
  if (scoring.scoreKind === "time") {
    const tenths = Math.round(value * 10) / 10;
    if (tenths <= 0) return refuse(field, "A time has to be more than 0 seconds.");
    if (tenths > LIMITS.seconds) return refuse(field, `A time has to be ${LIMITS.seconds / 60} minutes or less.`);
    return { ok: true, value: tenths };
  }
  const most = scoring.outOf ?? 0;
  if (!Number.isInteger(value) || value < 0) return refuse(field, "Enter a whole number, 0 or more.");
  if (value > most) return refuse(field, scoring.scoreKind === "count" ? `You can't make more than the ${most} tries.` : `The most for this drill is ${most} points.`);
  return { ok: true, value };
}

/** One score as sent: which drill and the value. */
export type ScoreInput = { drillId: string; value: unknown };

/** One score as kept: the drill's name and scoring are copied in, so a score still reads after its drill is edited or deleted. */
export type Score = { drillId: string; drillName: string; scoreKind: ScoreKind; outOf: number | null; value: number; source: ScoreSource };

/** A session as sent: when, notes, and the scores. */
export type SessionInput = { practisedOn: unknown; notes: unknown; scores: unknown };

export type Session = { practisedOn: string; notes: string; scores: Score[] };

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A calendar day as YYYY-MM-DD, or null when it isn't one. */
export function parseDay(day: unknown): string | null {
  if (typeof day !== "string") return null;
  const m = DAY.exec(day);
  if (!m) return null;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return date.toISOString().slice(0, 10) === day ? day : null;
}

/**
 * A session, or why it can't be kept. `drill` finds a drill the player may log
 * (a built-in one, or one of their own), by library id. `today` is the
 * player's day as the server reads it; a session can't be dated after
 * tomorrow (time zones), nor before 2000.
 */
export function checkSession(input: SessionInput, drill: (id: string) => LibraryDrill | null, today: string): Checked<Session> {
  const practisedOn = parseDay(input.practisedOn);
  if (!practisedOn) return refuse("practisedOn", "Pick the day you practised.");
  if (practisedOn < "2000-01-01" || practisedOn > addDays(today, 1)) return refuse("practisedOn", "That day is outside what Runout keeps.");
  const notes = typeof input.notes === "string" ? cleanText(input.notes) : "";
  if ([...notes].length > LIMITS.notesChars) return refuse("notes", `Keep notes to ${LIMITS.notesChars} characters.`);
  if (!Array.isArray(input.scores)) return refuse("scores", "Add at least one score.");
  if (input.scores.length === 0) return refuse("scores", "Add at least one score.");
  if (input.scores.length > LIMITS.scoresPerSession) return refuse("scores", `One session holds up to ${LIMITS.scoresPerSession} scores.`);
  const scores: Score[] = [];
  for (const [i, raw] of (input.scores as unknown[]).entries()) {
    const entry = (raw ?? {}) as Partial<ScoreInput>;
    const found = typeof entry.drillId === "string" ? drill(entry.drillId) : null;
    if (!found) return refuse(`scores.${i}.drillId`, "That drill isn't in your library any more.");
    const value = checkValue(entry.value, found, `scores.${i}.value`);
    if (!value.ok) return value;
    scores.push({ drillId: found.id, drillName: found.name, scoreKind: found.scoreKind, outOf: found.outOf, value: value.value, source: "manual" });
  }
  return { ok: true, value: { practisedOn, notes, scores } };
}

/** `day` (YYYY-MM-DD) moved by `n` days. */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** A score on a 0 to 100 scale for count and points drills; null for time drills, which have no top. */
export function percentOf(score: { scoreKind: ScoreKind; outOf: number | null; value: number }): number | null {
  if (score.scoreKind === "time" || !score.outOf) return null;
  return Math.round((score.value / score.outOf) * 1000) / 10;
}

/** True when `a` is a better score than `b` on the same scoring. */
export const better = (kind: ScoreKind, a: number, b: number) => (kind === "time" ? a < b : a > b);

/** One score in a drill's history, oldest first. */
export type Point = { practisedOn: string; value: number; percent: number | null; sessionId: string };

export type Trend = "up" | "down" | "steady" | "new";

/** A drill's progress: how often it was tried, the best, the latest, and whether it is getting better. */
export type DrillProgress = {
  drillId: string;
  drillName: string;
  scoreKind: ScoreKind;
  outOf: number | null;
  tries: number;
  best: number;
  latest: number;
  /** Mean of the latest scores (up to RECENT; half of them when there are fewer than 2 x RECENT), on the 0 to 100 scale, or seconds for time drills. */
  recentAverage: number;
  /** Mean of as many scores before those, or null when there is only one score. */
  earlierAverage: number | null;
  trend: Trend;
  points: Point[];
};

/** How many scores make "recent" when comparing averages. */
export const RECENT = 5;

/** A logged score as read back, with its session's day. */
export type LoggedScore = Score & { practisedOn: string; sessionId: string; at: string };

const mean = (xs: number[]) => Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10;

/**
 * Progress per drill from every score the player logged. Scores are grouped by
 * drill id, or by name for a deleted drill's scores (drillId "deleted"), and
 * ordered by day, then by when they were logged. A change in scoring (a drill
 * edited from 10 tries to 15) is compared on the 0 to 100 scale, so the trend
 * holds across the edit; time drills compare seconds. The trend needs a
 * change of more than 5% of the earlier average (or 5 points on the 0 to 100
 * scale) to count as up or down.
 */
export function progress(scores: LoggedScore[]): DrillProgress[] {
  const groups = new Map<string, LoggedScore[]>();
  for (const s of scores) {
    const key = s.drillId === "deleted" ? `deleted:${s.drillName}` : s.drillId;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const out: DrillProgress[] = [];
  for (const list of groups.values()) {
    list.sort((a, b) => (a.practisedOn === b.practisedOn ? a.at.localeCompare(b.at) : a.practisedOn.localeCompare(b.practisedOn)));
    const last = list[list.length - 1];
    const kind = last.scoreKind;
    // Compare on one scale: percent for count and points, seconds for time.
    const scale = (s: LoggedScore) => (kind === "time" ? s.value : (percentOf(s) ?? 0));
    const values = list.map(scale);
    // With fewer than 2 x RECENT scores, the two halves are compared instead.
    const k = values.length < 2 ? 1 : Math.min(RECENT, Math.floor(values.length / 2));
    const recentAverage = mean(values.slice(-k));
    const earlierAverage = values.length < 2 ? null : mean(values.slice(-2 * k, -k));
    let trend: Trend = "new";
    if (earlierAverage !== null) {
      const margin = kind === "time" ? earlierAverage * 0.05 : 5;
      const diff = recentAverage - earlierAverage;
      trend = Math.abs(diff) <= margin ? "steady" : better(kind, recentAverage, earlierAverage) ? "up" : "down";
    }
    const bestScore = list.reduce((a, b) => (better(kind, scale(b), scale(a)) ? b : a));
    out.push({
      drillId: last.drillId,
      drillName: last.drillName,
      scoreKind: kind,
      outOf: last.outOf,
      tries: list.length,
      best: bestScore.value,
      latest: last.value,
      recentAverage,
      earlierAverage,
      trend,
      points: list.map((s) => ({ practisedOn: s.practisedOn, value: s.value, percent: percentOf(s), sessionId: s.sessionId })),
    });
  }
  return out.sort((a, b) => b.points[b.points.length - 1].practisedOn.localeCompare(a.points[a.points.length - 1].practisedOn) || a.drillName.localeCompare(b.drillName));
}

/** A library id: "builtin:<slug>" or "custom:<uuid>". */
export type DrillRef = { kind: "builtin"; slug: string } | { kind: "custom"; id: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function parseDrillId(id: unknown): DrillRef | null {
  if (typeof id !== "string") return null;
  if (id.startsWith("builtin:")) {
    const slug = id.slice(8);
    return BUILT_IN_DRILLS.some((d) => d.slug === slug) ? { kind: "builtin", slug } : null;
  }
  if (id.startsWith("custom:")) {
    const uuid = id.slice(7).toLowerCase();
    return UUID.test(uuid) ? { kind: "custom", id: uuid } : null;
  }
  return null;
}

/** A share link's token: 32 URL-safe characters (24 random bytes). */
export const SHARE_TOKEN = /^[A-Za-z0-9_-]{32}$/;

export const parseShareToken = (token: unknown): string | null => (typeof token === "string" && SHARE_TOKEN.test(token) ? token : null);

/** The library: built-in drills first (in their own order), then the player's own by name. */
export function library(own: LibraryDrill[]): LibraryDrill[] {
  const builtIns: LibraryDrill[] = BUILT_IN_DRILLS.map(({ slug, ...fields }) => ({ ...fields, id: `builtin:${slug}`, kind: "builtin", shared: false, updatedAt: null }));
  return [...builtIns, ...[...own].sort((a, b) => a.name.localeCompare(b.name))];
}

/** A copy of a shared drill for another player's library: same fields, name marked when it clashes with one of theirs. */
export function copyName(name: string, taken: string[]): string {
  const lower = new Set(taken.map((t) => t.toLowerCase()));
  if (!lower.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const candidate = [...name].slice(0, LIMITS.nameChars - suffix.length).join("") + suffix;
    if (!lower.has(candidate.toLowerCase())) return candidate;
  }
}

/**
 * The built-in library. Written by the Runout team in our own words; none of
 * it is copied from a book, an app or another site. Slugs never change once
 * shipped, since scores point at them.
 */
export const BUILT_IN_DRILLS: readonly BuiltInDrill[] = [
  {
    slug: "straight-in-ladder",
    name: "Straight-in ladder",
    setup:
      "Put an object ball one diamond out from a corner pocket, lined up straight with it. Put the cue ball one diamond behind the object ball on the same line.\nShoot it in. Each time you make it, move the cue ball back one diamond. A miss moves it forward one.",
    goal: "Count how many of 10 shots you make.",
    skill: "potting",
    level: "starter",
    scoreKind: "count",
    outOf: 10,
  },
  {
    slug: "stop-shot-line",
    name: "Stop shot line",
    setup:
      "Line up five object balls straight in to a corner pocket, a hand apart. Shoot each one from about a foot behind it, straight on.\nA try counts only when the ball goes in and the cue ball stops dead within a ball's width of where the object ball was.",
    goal: "Count clean stops out of 10.",
    skill: "cue-ball",
    level: "starter",
    scoreKind: "count",
    outOf: 10,
  },
  {
    slug: "follow-and-draw-targets",
    name: "Follow and draw targets",
    setup:
      "Place a ball straight in to a side pocket with the cue ball two diamonds behind it. Put a coin or chalk cube one diamond past the object ball and another one diamond behind the cue ball.\nAlternate: follow to the far target, then draw back to the near one.",
    goal: "A try scores when the ball goes in and the cue ball ends within a hand of its target. Count out of 10.",
    skill: "cue-ball",
    level: "club",
    scoreKind: "count",
    outOf: 10,
  },
  {
    slug: "cut-shot-ring",
    name: "Cut shot ring",
    setup:
      "Set eight balls in a half circle around a corner pocket, about two diamonds out, from a straight-in angle to a thin cut. Put the cue ball in the middle of the table.\nShoot them in any order, placing the cue ball by hand in the same spot each time.",
    goal: "Count how many of the 8 go in, then reset and do the other corner for 16 tries.",
    skill: "potting",
    level: "club",
    scoreKind: "count",
    outOf: 16,
  },
  {
    slug: "three-ball-pattern",
    name: "Three-ball pattern",
    setup:
      "Throw three balls on the table at random and take the cue ball in hand. Run them in order from lowest number to highest, playing position for the next each time.\nA rack counts only when all three go in without a miss.",
    goal: "Clear racks out of 10.",
    skill: "patterns",
    level: "starter",
    scoreKind: "count",
    outOf: 10,
  },
  {
    slug: "five-ball-runout",
    name: "Five-ball runout",
    setup:
      "Throw five balls on the table at random, cue ball in hand. Run them in any order you choose, calling each pocket.\nScore 1 point per ball made before you miss, and 5 more for clearing the table.",
    goal: "Play 10 racks. The most is 100 points.",
    skill: "patterns",
    level: "club",
    scoreKind: "points",
    outOf: 100,
  },
  {
    slug: "rail-lag",
    name: "Rail lag",
    setup:
      "From behind the head string, shoot the cue ball to the far rail and back, trying to stop it as close to the head rail as you can without touching it.\nScore 3 for stopping within a ball's width of the rail, 2 within a diamond's width, 1 within two, 0 for touching the rail or going further.",
    goal: "Play 10 lags. The most is 30 points.",
    skill: "cue-ball",
    level: "starter",
    scoreKind: "points",
    outOf: 30,
  },
  {
    slug: "safety-hide",
    name: "Hide the cue ball",
    setup:
      "Put an object ball in the open and a second ball near a rail as a blocker. From cue ball in hand behind the head string, hit the object ball and leave the cue ball where your opponent has no straight path to it.\nCheck by laying your cue from the object ball to the cue ball: if it touches a ball, it's hidden.",
    goal: "Count hidden leaves out of 10.",
    skill: "safety",
    level: "club",
    scoreKind: "count",
    outOf: 10,
  },
  {
    slug: "one-rail-kick",
    name: "One-rail kick",
    setup:
      "Put an object ball one diamond off a long rail. Put a ball between it and the cue ball so there is no direct hit.\nKick off the long rail to hit the object ball first. Move the cue ball to a new spot after each try.",
    goal: "Count good hits out of 10.",
    skill: "kicks-banks",
    level: "advanced",
    scoreKind: "count",
    outOf: 10,
  },
  {
    slug: "cross-side-bank",
    name: "Cross-side bank",
    setup:
      "Put an object ball about a diamond off the long rail, across from a side pocket. Bank it once off the rail into the opposite side pocket, cue ball in hand each time.",
    goal: "Count banks made out of 10.",
    skill: "kicks-banks",
    level: "club",
    scoreKind: "count",
    outOf: 10,
  },
  {
    slug: "break-control",
    name: "Break and control",
    setup:
      "Rack nine balls and break from wherever you like behind the head string.\nA break counts when a ball goes in, the cue ball stays on the table, and the cue ball stops inside the middle of the table (between the second diamonds on each side).",
    goal: "Count good breaks out of 10.",
    skill: "break",
    level: "advanced",
    scoreKind: "count",
    outOf: 10,
  },
  {
    slug: "clear-the-table",
    name: "Clear the table against the clock",
    setup:
      "Throw all fifteen balls on the table, cue ball in hand. Pocket every ball in any order with a stopwatch running. A miss means you take the cue ball in hand again, but the clock keeps going.",
    goal: "Your time to clear all fifteen, in seconds. Lower is better.",
    skill: "potting",
    level: "starter",
    scoreKind: "time",
    outOf: null,
  },
];
