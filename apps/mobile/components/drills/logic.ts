// The drills screens' own logic (PL12, journeys X1 to X5), kept out of React so it runs in
// node tests: labels for scores and trends, the drill and session forms checked with the same
// rules the server uses (@runout/domain/drills) and turned into request bodies, share links,
// the progress bars and the export file. Follows apps/events/lib/practice-view.ts, so the
// phone and the website word things the same way.

import {
  BUILT_IN_DRILLS,
  LIMITS,
  SKILLS,
  checkDrill,
  checkSession,
  library,
  parseShareToken,
  type DrillFields,
  type LibraryDrill,
  type ScoreKind,
  type Skill,
  type Trend,
} from "@runout/domain/drills";
import type { DrillBody, PracticeExportReply, SessionBody, SessionReply } from "@runout/api/contract";
import { LINK_HOST } from "../../lib/links.ts";

export const SKILL_NAMES: Record<Skill, string> = {
  potting: "Potting",
  "cue-ball": "Cue ball control",
  position: "Position play",
  safety: "Safeties",
  "kicks-banks": "Kicks and banks",
  break: "Break",
  patterns: "Patterns and runouts",
};

export const LEVEL_NAMES = { starter: "Starter", club: "Club", advanced: "Advanced" } as const;

export const KIND_NAMES: Record<ScoreKind, string> = { count: "Made out of tries", points: "Points", time: "Time (lower is better)" };

export const TREND_WORDS: Record<Trend, string> = { up: "Getting better", down: "Slipping", steady: "Steady", new: "First score" };

/** The built-in drills, for someone who isn't signed in (the library route needs a sign-in). */
export const builtInLibrary = (): LibraryDrill[] => library([]);

/** Drills of one skill, or all of them for null. */
export const drillsOf = (drills: LibraryDrill[], skill: Skill | null) => (skill ? drills.filter((d) => d.skill === skill) : drills);

/** A built-in drill's name never changes, so a phone that never reached the server can still name one. */
export const isBuiltIn = (id: string) => BUILT_IN_DRILLS.some((d) => `builtin:${d.slug}` === id);

/** Seconds as m:ss.t (or s.t under a minute). */
export function formatSeconds(seconds: number): string {
  const tenths = Math.round(seconds * 10);
  const m = Math.floor(tenths / 600);
  const s = (tenths % 600) / 10;
  if (m === 0) return `${s.toFixed(1)} s`;
  return `${m}:${s < 10 ? "0" : ""}${s.toFixed(1)}`;
}

/** A score in words: "7 of 10", "64 of 100 points", "1:23.4". */
export function scoreLabel(score: { scoreKind: ScoreKind; outOf: number | null; value: number }): string {
  if (score.scoreKind === "time") return formatSeconds(score.value);
  if (score.scoreKind === "count") return `${score.value} of ${score.outOf}`;
  return `${score.value} of ${score.outOf} points`;
}

/** The average on a progress card: a percent for count and points drills, a time for time drills. */
export const averageLabel = (kind: ScoreKind, average: number) => (kind === "time" ? formatSeconds(average) : `${average}%`);

/** How a drill is scored, in words: "10 tries", "Out of 100 points", "Timed". */
export function scoringLabel(d: Pick<DrillFields, "scoreKind" | "outOf">): string {
  if (d.scoreKind === "time") return "Timed";
  return d.scoreKind === "count" ? `${d.outOf} tries` : `Out of ${d.outOf} points`;
}

/** What the value box asks for, by the drill's scoring. */
export function valueHint(d: Pick<DrillFields, "scoreKind" | "outOf">): string {
  if (d.scoreKind === "time") return "Seconds, or m:ss";
  return d.scoreKind === "count" ? `Made, out of ${d.outOf}` : `Points, out of ${d.outOf}`;
}

/** The drill form as typed: every box is text. */
export type DrillForm = { name: string; setup: string; goal: string; skill: string; level: string; scoreKind: string; outOf: string };

export const emptyDrillForm = (): DrillForm => ({ name: "", setup: "", goal: "", skill: SKILLS[0], level: "starter", scoreKind: "count", outOf: "10" });

export const drillForm = (d: DrillFields): DrillForm => ({
  name: d.name,
  setup: d.setup,
  goal: d.goal,
  skill: d.skill,
  level: d.level,
  scoreKind: d.scoreKind,
  outOf: d.outOf === null ? "" : String(d.outOf),
});

/** A number typed in a box, or NaN. Commas as decimal marks are read too. */
export function readNumber(text: string): number {
  const t = text.trim().replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(t)) return Number.NaN;
  return Number(t);
}

/** Minutes and seconds typed as "1:23.4", or plain seconds "83.4". */
export function readSeconds(text: string): number {
  const m = /^\s*(\d+):([0-5]?\d(?:[.,]\d+)?)\s*$/.exec(text);
  if (m) return Number(m[1]) * 60 + Number(m[2].replace(",", "."));
  return readNumber(text);
}

/** Field name to the words shown under that box. "" is a message for the whole form. */
export type Errors = Record<string, string>;

export type Ready<T> = { ok: true; body: T } | { ok: false; errors: Errors };

/**
 * The drill form as a request body, or the first problem under its box. The same checks the
 * server runs (checkDrill), so a mistake shows at once and never needs the network; the
 * server checks again.
 */
export function drillBody(form: DrillForm): Ready<DrillBody> {
  const body: DrillBody = {
    name: form.name,
    setup: form.setup,
    goal: form.goal,
    skill: form.skill,
    level: form.level,
    scoreKind: form.scoreKind,
    outOf: form.scoreKind === "time" ? null : readNumber(form.outOf),
  };
  const checked = checkDrill(body);
  if (!checked.ok) return { ok: false, errors: { [checked.field]: checked.message } };
  return { ok: true, body: { ...checked.value } };
}

/** One row of the session form: a drill from the library and the value typed for it. */
export type ScoreRowForm = { key: string; drillId: string; value: string };

export type SessionForm = { practisedOn: string; notes: string; rows: ScoreRowForm[] };

/** The player's own day, as YYYY-MM-DD in this phone's time zone. */
export function localDay(at: Date): string {
  const y = at.getFullYear();
  const m = String(at.getMonth() + 1).padStart(2, "0");
  const d = String(at.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

let rowCount = 0;
export const newRow = (drillId = ""): ScoreRowForm => ({ key: `r${++rowCount}`, drillId, value: "" });

/** A new session for today, starting with one drill when the player came from that drill. */
export const emptySessionForm = (now: Date, drillId = ""): SessionForm => ({ practisedOn: localDay(now), notes: "", rows: [newRow(drillId)] });

export function sessionForm(s: SessionReply): SessionForm {
  return {
    practisedOn: s.practisedOn,
    notes: s.notes,
    rows: s.scores.map((score) => ({ ...newRow(score.drillId), value: score.scoreKind === "time" ? formatSeconds(score.value).replace(" s", "") : String(score.value) })),
  };
}

/** The rows that name a drill, in order: the ones sent. */
const picked = (form: SessionForm) => form.rows.filter((r) => r.drillId);

/** A server or rule field path ("scores.2.value") as the form row it belongs to. */
export function rowOfField(path: string, form: SessionForm): string | null {
  const m = /^scores\.(\d+)\./.exec(path);
  if (!m) return null;
  return picked(form)[Number(m[1])]?.key ?? null;
}

/** Errors keyed by field, with a score's error also under its row's key. */
export function errorsFor(field: string, message: string, form?: SessionForm): Errors {
  const out: Errors = { [field]: message };
  const row = form ? rowOfField(field, form) : null;
  if (row) out[row] = message;
  return out;
}

/**
 * The session form as a request body, or the first problem (under its row for a score).
 * `drills` is the player's library; `now` gives the server's idea of today plus a day, as
 * checkSession allows for time zones ahead of UTC.
 */
export function sessionBody(form: SessionForm, drills: LibraryDrill[], now: Date): Ready<SessionBody> {
  const byId = new Map(drills.map((d) => [d.id, d]));
  const rows = picked(form);
  const scores = rows.map((r) => ({ drillId: r.drillId, value: byId.get(r.drillId)?.scoreKind === "time" ? readSeconds(r.value) : readNumber(r.value) }));
  const body: SessionBody = { practisedOn: form.practisedOn.trim(), notes: form.notes, scores };
  const checked = checkSession(body, (id) => byId.get(id) ?? null, now.toISOString().slice(0, 10));
  if (!checked.ok) return { ok: false, errors: errorsFor(checked.field, checked.message, form) };
  return { ok: true, body: { practisedOn: checked.value.practisedOn, notes: checked.value.notes, scores: checked.value.scores.map((s) => ({ drillId: s.drillId, value: s.value })) } };
}

/** The web page a share link opens. The same address opens the app once it claims /practice/shared/. */
export const shareUrl = (token: string) => `https://${LINK_HOST}/practice/shared/${token}`;

/**
 * The share token in a pasted link, a runout:// link or a bare token, or null. Only Runout's
 * own host counts, so a look-alike site's link opens nothing.
 */
export function shareTokenFrom(input: string): string | null {
  const text = input.trim();
  const bare = parseShareToken(text);
  if (bare) return bare;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    // Not a link or a token: nothing to open.
    return null;
  }
  const path = url.protocol === "https:" && url.host === LINK_HOST ? url.pathname : url.protocol === "runout:" ? `/${url.host}${url.pathname}` : null;
  const m = path ? /^\/(?:practice|drills)\/shared\/([^/]+)\/?$/.exec(path) : null;
  return m ? parseShareToken(m[1]) : null;
}

/** The in-app screen of a drill: library ids hold a colon, so the id is encoded. */
export const drillScreen = (id: string) => `/drills/${encodeURIComponent(id)}`;

/** One bar of a progress chart: its height from 0 to 1, best at the top for time drills too. */
export function bars(points: { value: number; percent: number | null }[], kind: ScoreKind): number[] {
  if (points.length === 0) return [];
  const ys = points.map((p) => (kind === "time" ? p.value : (p.percent ?? 0)));
  if (kind !== "time") return ys.map((y) => Math.max(0.04, Math.min(1, y / 100)));
  // Time: lower is better, so the best time is the tallest bar and the slowest a short one.
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  if (hi === lo) return ys.map(() => 1);
  return ys.map((y) => Math.round((0.15 + (0.85 * (hi - y)) / (hi - lo)) * 1000) / 1000);
}

/** The latest scores the chart shows: the phone has room for about this many bars. */
export const CHART_POINTS = 20;

/** The export as a file: pretty JSON, and a name with the day. */
export function exportFile(reply: PracticeExportReply): { name: string; text: string } {
  return { name: `runout-practice-${reply.exportedAt.slice(0, 10)}.json`, text: JSON.stringify(reply, null, 2) };
}

/** What deleting everything asks the player to type, so a stray tap can't do it. */
export const DELETE_WORD = "DELETE";
export const deleteConfirmed = (typed: string) => typed.trim().toUpperCase() === DELETE_WORD;

/** The line after deleting everything. */
export function forgotLine(r: { drills: number; sessions: number }): string {
  const n = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
  return `Deleted ${n(r.drills, "drill")} and ${n(r.sessions, "session")}. Your account stays.`;
}

/** The library limit's line under the drills list. */
export const ownCountLine = (drills: LibraryDrill[], limit: number) => `${drills.filter((d) => d.kind === "custom").length} of ${limit} of your own drills`;

export const MAX_ROWS = LIMITS.scoresPerSession;
export const NOTES_CHARS = LIMITS.notesChars;
export { LIMITS, SKILLS };
