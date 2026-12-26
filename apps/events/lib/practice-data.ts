// Your practice data on the web (/practice, "Your data" tab): a copy of
// everything (GET /api/v1/practice/export) and deleting all of it
// (DELETE /api/v1/practice), the same two routes the phone's /drills/data
// screen calls. Deleting takes two steps: the first reads the export to say
// exactly what goes, the second needs the word DELETE typed. Each step is a
// plain function from one state to the next, so node tests can run the whole
// journey with a fake server and no browser.

import type { ForgetReply, PracticeExportReply } from "@runout/api/contract";
import type { PracticeResult } from "./practice-api.ts";

/** What deleting everything asks the player to type, so a stray click can't do it. */
export const DELETE_WORD = "DELETE";
export const deleteConfirmed = (typed: string) => typed.trim().toUpperCase() === DELETE_WORD;

export type Counts = { drills: number; shared: number; sessions: number; scores: number };

export type Note = { tone: "ok" | "warn"; text: string } | null;

export type DataState =
  | { step: "idle"; note: Note; busy: boolean }
  /** Asking: the counts of what will go, and what the player typed so far. */
  | { step: "confirm"; counts: Counts; typed: string; busy: boolean; problem: string | null };

export const IDLE: DataState = { step: "idle", note: null, busy: false };

/** The calls the tab makes, passed in so tests use a fake. `call` has practiceCall's shape. */
export type DataDeps = {
  call: <T>(method: "GET" | "DELETE", path: string, opts: { token: string }) => Promise<PracticeResult<T>>;
  token: string;
  /** Hands the file to the browser (a download). Throws when it can't. */
  save: (name: string, text: string) => void | Promise<void>;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The export as a file: pretty JSON, and a name with the day (same file the phone makes). */
export function exportFile(reply: PracticeExportReply): { name: string; text: string } {
  return { name: `runout-practice-${reply.exportedAt.slice(0, 10)}.json`, text: JSON.stringify(reply, null, 2) };
}

/** How much the player has: their own drills (and how many have a share link), sessions and scores. */
export function countsOf(reply: PracticeExportReply): Counts {
  return {
    drills: reply.drills.length,
    shared: reply.drills.filter((d) => d.shareToken !== null).length,
    sessions: reply.sessions.length,
    scores: reply.sessions.reduce((n, s) => n + s.scores.length, 0),
  };
}

export const isEmpty = (c: Counts) => c.drills === 0 && c.sessions === 0;

/** The confirm step's list of what goes, one line each, and what stays. */
export function whatGoes(c: Counts): { goes: string[]; stays: string } {
  const goes: string[] = [];
  if (c.drills > 0) goes.push(`${plural(c.drills, "drill")} you wrote`);
  if (c.shared > 0) goes.push(`${plural(c.shared, "share link")} (anyone with the link loses it)`);
  if (c.sessions > 0) goes.push(`${plural(c.sessions, "practice session")} and the ${plural(c.scores, "score")} in them`);
  return { goes, stays: "Built-in drills and your Runout account stay. This can't be undone." };
}

/** The line after deleting everything, from what the server says it deleted. */
export function forgotLine(r: ForgetReply): string {
  return `Deleted ${plural(r.drills, "drill")} and ${plural(r.sessions, "session")}. Your account stays.`;
}

/** Export: read everything and hand it to the browser as one file. */
export async function runExport(deps: DataDeps): Promise<DataState> {
  const r = await deps.call<PracticeExportReply>("GET", "/export", { token: deps.token });
  if (!r.ok) return { step: "idle", busy: false, note: { tone: "warn", text: r.error.message } };
  const file = exportFile(r.data);
  try {
    await deps.save(file.name, file.text);
  } catch {
    return { step: "idle", busy: false, note: { tone: "warn", text: "Couldn't save the file in this browser. Try again." } };
  }
  return { step: "idle", busy: false, note: { tone: "ok", text: `Saved ${plural(r.data.drills.length, "drill")} and ${plural(r.data.sessions.length, "session")} as ${file.name}.` } };
}

/** Delete, first step: read what there is, then ask. With nothing saved there is nothing to ask. */
export async function askDelete(deps: DataDeps): Promise<DataState> {
  const r = await deps.call<PracticeExportReply>("GET", "/export", { token: deps.token });
  if (!r.ok) return { step: "idle", busy: false, note: { tone: "warn", text: r.error.message } };
  const counts = countsOf(r.data);
  if (isEmpty(counts)) return { step: "idle", busy: false, note: { tone: "ok", text: "You have no practice saved, so there is nothing to delete." } };
  return { step: "confirm", counts, typed: "", busy: false, problem: null };
}

/** What the player typed in the confirm box. */
export function typed(state: DataState, text: string): DataState {
  return state.step === "confirm" ? { ...state, typed: text, problem: null } : state;
}

/** Back out of the confirm step: nothing is deleted. */
export const cancel = (): DataState => IDLE;

/** True when the Delete button may be pressed. */
export const canDelete = (state: DataState) => state.step === "confirm" && !state.busy && deleteConfirmed(state.typed);

/**
 * True when Download (and "Delete all my practice…") may be pressed: not mid-call,
 * and not in the confirm step, where a download would quietly close it and drop
 * what the player typed.
 */
export const canStart = (state: DataState) => state.step === "idle" && !state.busy;

/** True when "Keep my practice" may be pressed: in the confirm step and not mid-call. */
export const canKeep = (state: DataState) => state.step === "confirm" && !state.busy;

/** The state shown while a call runs: the same step, busy. */
export const begin = (state: DataState): DataState => ({ ...state, busy: true });

/**
 * Runs one step at a time. While a step's call is out, any other press is
 * dropped (it returns null and sends nothing), so a fast double press can't send
 * DELETE twice even before the screen has redrawn with busy set. `apply` draws a
 * state (React's setState). A step that throws puts the screen back as it was.
 */
export function createStepper(apply: (state: DataState) => void) {
  let running = false;
  return async function step(from: DataState, run: () => Promise<DataState>): Promise<DataState | null> {
    if (running || from.busy) return null;
    running = true;
    apply(begin(from));
    try {
      const next = await run();
      apply(next);
      return next;
    } catch {
      apply(from);
      return null;
    } finally {
      running = false;
    }
  };
}

/**
 * Delete, second step: only from the confirm step with DELETE typed; otherwise
 * nothing is sent. A refusal keeps the player on the confirm step with the reason.
 */
export async function runDelete(state: DataState, deps: DataDeps): Promise<DataState> {
  if (state.step !== "confirm" || !deleteConfirmed(state.typed)) return state;
  const r = await deps.call<ForgetReply>("DELETE", "", { token: deps.token });
  if (!r.ok) return { ...state, busy: false, problem: r.error.message };
  return { step: "idle", busy: false, note: { tone: "ok", text: forgotLine(r.data) } };
}
