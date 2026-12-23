// DMS5 Finish flow and result, without React: who can be named, what they are paid, the
// engine's refusal for a pick, and the step the Finish screen applies. Pure and plain .ts so
// Node tests load it. The rules are the engine's (finishRefusal, finishWith, payouts,
// standings); the words are the web's (apps/events/components/event-actions.tsx finish card,
// director.tsx finishPreviewOf, ui.tsx WinnerBanner).
// Contract: apps/mobile/tests/dms5-contract.md, "components/director/finish/finish-view.ts".

import { alive, finishRefusal, finishWith, payouts, standings, type PublicTournament, type Tournament } from "@runout/domain/engine";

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
  if (t.status !== "running" || t.cancelled) return null;
  const { first, second } = payouts(t);
  const players = alive(t).sort((a, b) => a.name.localeCompare(b.name));
  const lastOut = t.players.filter((p) => p.lives === 0).sort((a, b) => (b.out ?? 0) - (a.out ?? 0))[0]?.name ?? null;
  return {
    players: players.map((p) => ({ id: p.id, name: p.name })),
    first,
    second,
    lastOut,
    refusal: (winner, runnerUp) => finishRefusal(t, winner, runnerUp),
  };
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
  const { players, first, second, lastOut } = preview;
  const only = players.length === 1 ? players[0] : null;
  const pickWinner = only ? only.id : winner;
  const pickRunnerUp = only || second === 0 ? null : runnerUp;
  const refusal = preview.refusal(pickWinner, pickRunnerUp);
  // Nothing picked yet isn't a mistake to point out; a pick that can't stand is.
  const untouched = !only && winner == null && runnerUp == null;
  return {
    winner: pickWinner,
    runnerUp: pickRunnerUp,
    asksRunnerUp: !only && second > 0,
    onlyLine: only
      ? `${only.name} is the only player still in, so they win $${first}.${second > 0 && lastOut ? ` ${lastOut}, the last one out, is runner-up and gets $${second}.` : ""}`
      : null,
    problem: refusal && !untouched ? `${refusal}.` : null,
    canFinish: refusal == null && pickWinner != null,
  };
}

/** The web's card words. */
export const finishHeading = (name: string): string => `Finish ${name}?`;
export const winnerLabel = (first: number): string => `Winner, 1st place ($${first})`;
export const runnerUpLabel = (second: number): string => `Runner-up, 2nd place ($${second})`;
export const FINISH_INTRO = "Pick who won at the hall. Matches still on a table or waiting aren't played.";
export const NOTE_LABEL = "Note, shown to players (optional)";
export const NOTE_PLACEHOLDER = "Final played at the bar, not entered";
export const UNDO_NOTE = "Undo takes it back if you tap this by mistake.";

/** The engine's finishWith with these picks and note. */
export function finishStep(winner: string, runnerUp: string | null, note: string): (t: Tournament) => Tournament {
  return (t) => finishWith(t, winner, runnerUp, note);
}

/** The result once done, as the web's WinnerBanner: null unless done and not cancelled. */
export type ResultView =
  | { kind: "winner"; winner: string; runnerUp: string | null; note: string | null }
  | { kind: "ended"; names: string[]; line: string; reason: string | null };

export function resultView(t: PublicTournament): ResultView | null {
  if (t.status !== "done" || t.cancelled) return null;
  const rows = standings(t);
  if (t.ended) {
    const names = rows.filter((r) => r.place === 1).map((r) => r.player.name);
    return { kind: "ended", names, line: `Play stopped with ${names.length} players still in. They split the prize.`, reason: t.ended.reason || null };
  }
  return {
    kind: "winner",
    winner: rows.find((r) => r.place === 1)?.player.name ?? "",
    runnerUp: rows.find((r) => r.place === 2)?.player.name ?? null,
    note: t.finished?.note || null,
  };
}
