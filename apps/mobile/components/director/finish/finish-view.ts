// DMS5 Finish flow and result, without React: who can be named, what they are paid, the
// engine's refusal for a pick, and the step the Finish screen applies. Pure and plain .ts so
// Node tests load it. The rules are the engine's (finishRefusal, finishWith, payouts,
// standings); the words are the web's (apps/events/components/event-actions.tsx finish card,
// director.tsx finishPreviewOf, ui.tsx WinnerBanner).
// Contract: apps/mobile/tests/dms5-contract.md, "components/director/finish/finish-view.ts".
// DMS5 test-first stub: the Builder fills these in.

import type { PublicTournament, Tournament } from "@runout/domain/engine";

const notBuilt = (name: string): never => {
  throw new Error(`DMS5: ${name} is not built yet`);
};

/** As the web's finishPreviewOf: players still in (by name), 1st and 2nd from payouts, the last one out, and the engine's refusal. */
export type FinishPreview = {
  players: { id: string; name: string }[];
  first: number;
  /** 0 when the payout has no 2nd place: then no runner-up is picked. */
  second: number;
  /** Who is 2nd without a pick, when only one player is left: the last one out. */
  lastOut: string | null;
  refusal: (winner: string | null, runnerUp: string | null) => string | null;
};

/** Null when the event can't be finished by hand (not running, or cancelled). */
export function finishPreview(t: Tournament): FinishPreview | null {
  void t;
  return notBuilt("finishPreview");
}

/** What the card shows for the director's picks so far, as the web's finish card works it out. */
export type FinishPick = {
  /** The winner that would be saved: the only player still in, or the pick. */
  winner: string | null;
  /** The runner-up that would be saved: null with one player left or no 2nd place. */
  runnerUp: string | null;
  /** True when the card asks for a runner-up (2nd pays and more than one player is still in). */
  asksRunnerUp: boolean;
  /** With one player still in, the web's "<name> is the only player still in, so they win $N." sentence (and the runner-up one). Else null. */
  onlyLine: string | null;
  /** The refusal with a full stop, as the web shows it, or null (also null before anything is picked). */
  problem: string | null;
  /** Finish it can be tapped: no refusal and a winner. */
  canFinish: boolean;
};

export function finishPick(preview: FinishPreview, winner: string | null, runnerUp: string | null): FinishPick {
  void preview;
  void winner;
  void runnerUp;
  return notBuilt("finishPick");
}

/** The web's card words. */
export const finishHeading = (name: string): string => {
  void name;
  return notBuilt("finishHeading");
};
export const winnerLabel = (first: number): string => {
  void first;
  return notBuilt("winnerLabel");
};
export const runnerUpLabel = (second: number): string => {
  void second;
  return notBuilt("runnerUpLabel");
};
export const FINISH_INTRO = "";
export const NOTE_LABEL = "";
export const NOTE_PLACEHOLDER = "";
export const UNDO_NOTE = "";

/** The engine's finishWith with these picks and note. */
export function finishStep(winner: string, runnerUp: string | null, note: string): (t: Tournament) => Tournament {
  void winner;
  void runnerUp;
  void note;
  return notBuilt("finishStep");
}

/** The result once done, as the web's WinnerBanner: null unless done and not cancelled. */
export type ResultView =
  | { kind: "winner"; winner: string; runnerUp: string | null; note: string | null }
  | { kind: "ended"; names: string[]; line: string; reason: string | null };

export function resultView(t: PublicTournament): ResultView | null {
  void t;
  return notBuilt("resultView");
}
