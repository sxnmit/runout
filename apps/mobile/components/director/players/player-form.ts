// DMS4 Players tab, without React: the add-player form's checks (the web's words), the
// engine steps for add, lives and remove, and what the list and the Start button say.
// Pure and plain .ts so Node tests load it. Game rules stay in @runout/domain/engine: whether a
// player may be added, removed or change lives is the engine's answer, with its words.
// Contract: apps/mobile/tests/dms4-contract.md, "components/director/players/player-form.ts".
// DMS4 test-first stub: the Builder fills these in.

import type { Tournament } from "@runout/domain/engine";

/** What the add-player form holds, as typed. */
export type AddForm = {
  name: string;
  /** Fargo rating as typed (digits only after cleanRating). Ignored when `unrated`. */
  rating: string;
  /** "Don't have a Fargo rating?": the director sets the lives by hand. */
  unrated: boolean;
  /** Lives as typed, used only when `unrated`. */
  lives: string;
  /** "Paid $<entry>" at the door, passed to the engine as the web does. */
  paid: boolean;
};

/** The web's words when a rated player has no rating typed. */
export const NEED_RATING = "Enter a Fargo rating, or tap “Don't have a Fargo rating?”";
/** The web's words when an unrated player's lives are under 1. */
export const NEED_LIVES = "Lives must be at least 1";

export type AddCheck = { ok: true; step: (t: Tournament) => Tournament } | { ok: false; message: string };

/** Checks the form as the web does, then answers the engine call (addPlayer) to apply. The name is left to the engine. */
export function addPlayerStep(form: AddForm): AddCheck {
  void form;
  throw new Error("DMS4: addPlayerStep is not built yet");
}

/** The rating field keeps digits only, at most 3 (the web input's rule). */
export function cleanRating(text: string): string {
  void text;
  throw new Error("DMS4: cleanRating is not built yet");
}

/** The lives field keeps digits only, at most 2 (the web input's rule). */
export function cleanLives(text: string): string {
  void text;
  throw new Error("DMS4: cleanLives is not built yet");
}

/** The line under the rating field, the web's words: chart note, or "Gives you N lives based on the rating chart." ("1 life"). */
export function livesHint(rating: string): string {
  void rating;
  throw new Error("DMS4: livesHint is not built yet");
}

/** The Start button: "Add at least 2 players to start" under 2 players, else "Start with N players". */
export function startLabel(t: Tournament): string {
  void t;
  throw new Error("DMS4: startLabel is not built yet");
}

/** Whether the add form shows: not done and not cancelled (the engine still has the last word). */
export function canAddPlayers(t: Tournament): boolean {
  void t;
  throw new Error("DMS4: canAddPlayers is not built yet");
}

/** The form's title: "Add a player" in setup, "Add a late player" while running. */
export function addTitle(t: Tournament): string {
  void t;
  throw new Error("DMS4: addTitle is not built yet");
}

/** While running, the web's note under the title: "They sit out round N and are in the next draw." Else null. */
export function lateNote(t: Tournament): string | null {
  void t;
  throw new Error("DMS4: lateNote is not built yet");
}

/** Whether Remove shows on a player row: setup only and not cancelled, as the engine allows. */
export function canRemove(t: Tournament): boolean {
  void t;
  throw new Error("DMS4: canRemove is not built yet");
}

/** The engine call for one life more (+1) or less (-1), for apply(). */
export function livesStep(playerId: string, delta: 1 | -1): (t: Tournament) => Tournament {
  void playerId;
  void delta;
  throw new Error("DMS4: livesStep is not built yet");
}

/** The engine call for Remove (engine `removePlayer`), for apply(). */
export function removeStep(playerId: string): (t: Tournament) => Tournament {
  void playerId;
  throw new Error("DMS4: removeStep is not built yet");
}

/** One player row: name, rating, lives now, out or not. Order as the copy holds them (the web's list). Never the paid amount. */
export type PlayerRow = { id: string; name: string; rating: number | null; lives: number; out: boolean };

export function playerRows(t: Tournament): PlayerRow[] {
  void t;
  throw new Error("DMS4: playerRows is not built yet");
}
