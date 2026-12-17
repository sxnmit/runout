// The practice screens' own logic (issue #293), kept out of React so it runs
// in node tests: labels for scores and trends, the drill and session forms
// turned into request bodies, and the progress line's points.

import { LIMITS, SKILLS, type LibraryDrill, type ScoreKind, type Skill, type Trend } from "@runout/domain/drills";
import type { DrillBody, SessionBody, SessionReply } from "@runout/api/contract";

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

/** The average shown on a progress card: a percent for count and points drills, a time for time drills. */
export const averageLabel = (kind: ScoreKind, average: number) => (kind === "time" ? formatSeconds(average) : `${average}%`);

/** What the value box asks for, by the drill's scoring. */
export function valueHint(drill: Pick<LibraryDrill, "scoreKind" | "outOf">): string {
  if (drill.scoreKind === "time") return "Seconds";
  return drill.scoreKind === "count" ? `Made, out of ${drill.outOf}` : `Points, out of ${drill.outOf}`;
}

/** The drill form as typed: every box is text. */
export type DrillForm = { name: string; setup: string; goal: string; skill: string; level: string; scoreKind: string; outOf: string };

export const emptyDrillForm = (): DrillForm => ({ name: "", setup: "", goal: "", skill: SKILLS[0], level: "starter", scoreKind: "count", outOf: "10" });

export const drillForm = (d: LibraryDrill): DrillForm => ({
  name: d.name,
  setup: d.setup,
  goal: d.goal,
  skill: d.skill,
  level: d.level,
  scoreKind: d.scoreKind,
  outOf: d.outOf === null ? "" : String(d.outOf),
});

/** A number typed in a box, or NaN (the server's checks then say what's wrong). Commas as decimal marks are read too. */
export function readNumber(text: string): number {
  const t = text.trim().replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(t)) return Number.NaN;
  return Number(t);
}

/** Minutes and seconds typed as "1:23.4" or plain seconds "83.4". */
export function readSeconds(text: string): number {
  const m = /^\s*(\d+):([0-5]?\d(?:[.,]\d+)?)\s*$/.exec(text);
  if (m) return Number(m[1]) * 60 + Number(m[2].replace(",", "."));
  return readNumber(text);
}

export function drillBody(form: DrillForm): DrillBody {
  return {
    name: form.name,
    setup: form.setup,
    goal: form.goal,
    skill: form.skill,
    level: form.level,
    scoreKind: form.scoreKind,
    outOf: form.scoreKind === "time" ? null : readNumber(form.outOf),
  };
}

/** One row of the session form: a drill from the library and the value typed for it. */
export type ScoreRowForm = { key: string; drillId: string; value: string };

export type SessionForm = { practisedOn: string; notes: string; rows: ScoreRowForm[] };

/** The player's own day, as YYYY-MM-DD in this device's time zone. */
export function localDay(at: Date): string {
  const y = at.getFullYear();
  const m = String(at.getMonth() + 1).padStart(2, "0");
  const d = String(at.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function sessionForm(s: SessionReply): SessionForm {
  return {
    practisedOn: s.practisedOn,
    notes: s.notes,
    rows: s.scores.map((score, i) => ({ key: `r${i}`, drillId: score.drillId, value: score.scoreKind === "time" ? formatSeconds(score.value).replace(" s", "") : String(score.value) })),
  };
}

/** The session form as a request body. Rows with no drill picked are left out; a blank value is sent as NaN so the server names the row. */
export function sessionBody(form: SessionForm, drills: LibraryDrill[]): SessionBody {
  const byId = new Map(drills.map((d) => [d.id, d]));
  return {
    practisedOn: form.practisedOn,
    notes: form.notes,
    scores: form.rows
      .filter((r) => r.drillId)
      .map((r) => ({ drillId: r.drillId, value: byId.get(r.drillId)?.scoreKind === "time" ? readSeconds(r.value) : readNumber(r.value) })),
  };
}

/** A server field path ("scores.2.value") as the form row it belongs to, counting only rows with a drill picked. */
export function rowOfField(path: string, form: SessionForm): string | null {
  const m = /^scores\.(\d+)\./.exec(path);
  if (!m) return null;
  return form.rows.filter((r) => r.drillId)[Number(m[1])]?.key ?? null;
}

/** JSON can't carry NaN; it is sent as a string so the server refuses it with the field named. */
export const toJson = (body: unknown) => JSON.stringify(body, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? "not a number" : v));

/** Points for the progress line: x from 0 to `width` by order, y from the bottom by the 0 to 100 scale (or by time, best at the top). */
export function sparkline(points: { value: number; percent: number | null }[], kind: ScoreKind, width = 120, height = 32): string {
  if (points.length === 0) return "";
  const ys = points.map((p) => (kind === "time" ? p.value : (p.percent ?? 0)));
  const lo = kind === "time" ? Math.min(...ys) : 0;
  const hi = kind === "time" ? Math.max(...ys) : 100;
  const span = hi - lo || 1;
  const step = points.length === 1 ? 0 : width / (points.length - 1);
  return ys
    .map((y, i) => {
      // Time: lower is better, so the best time sits at the top.
      const t = kind === "time" ? (hi - y) / span : (y - lo) / span;
      return `${Math.round(i * step * 10) / 10},${Math.round((height - t * height) * 10) / 10}`;
    })
    .join(" ");
}

/** The page a share link opens. */
export const shareUrl = (origin: string, token: string) => `${origin}/practice/shared/${token}`;

/** The most rows a session form offers. */
export const MAX_ROWS = LIMITS.scoresPerSession;
