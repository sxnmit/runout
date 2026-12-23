// DMS4 Players tab, without React: the add-player form's checks (the web's words), the
// engine steps for add, lives and remove, and what the list and the Start button say.
// Pure and plain .ts so Node tests load it. Game rules stay in @runout/domain/engine: whether a
// player may be added, removed or change lives is the engine's answer, with its words.
// Contract: apps/mobile/tests/dms4-contract.md, "components/director/players/player-form.ts".

import { addPlayer, adjustLives, livesForRating, removePlayer, type Tournament } from "@runout/domain/engine";
import { findSameName, noteProblem, SameNameError, sameNameMessage, tidyName, withNote } from "@runout/domain/names";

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
  /** The note that tells this player apart from one with the same name ("Alex Smith (blue shirt)"). Used only while the name clashes. */
  note?: string;
};

/** The web's words when a rated player has no rating typed. */
export const NEED_RATING = "Enter a Fargo rating, or tap “Don't have a Fargo rating?”";
/** The web's words when an unrated player's lives are under 1. */
export const NEED_LIVES = "Lives must be at least 1";

export type AddCheck = { ok: true; step: (t: Tournament) => Tournament } | { ok: false; message: string };

/**
 * The web's same-name check (#166, @runout/domain/names) for the name being typed, against the
 * list on screen. `needsNote`: the name looks the same as a player already listed (case,
 * spaces, hidden characters and look-alike letters aside), so the note field shows.
 * `listedAs`: the name as the board will show it. `message`: the web's words for the line under
 * the name, the warning while the name (with its note) still clashes, else "Listed as <name>.".
 */
export type SameNameView = { needsNote: boolean; clash: boolean; listedAs: string; message: string | null };

export function sameNameView(t: Tournament, name: string, note = ""): SameNameView {
  const needsNote = tidyName(name) !== "" && findSameName(t.players, name) !== undefined;
  const listedAs = withNote(name, needsNote ? note : "");
  const clash = needsNote ? findSameName(t.players, listedAs) : undefined;
  const message = clash ? sameNameMessage(clash.name, tidyName(note) !== "") : needsNote ? `Listed as ${listedAs}.` : null;
  return { needsNote, clash: clash !== undefined, listedAs, message };
}

/**
 * The engine's addPlayer behind the web's same-name rule: on the copy the step runs on (the
 * latest, so a name another device just added counts), a name that looks the same as a listed
 * player is refused with SameNameError and the web's words, unless the note tells them apart.
 * A blank name still goes to the engine, which answers "Player needs a name".
 */
function addNamed(t: Tournament, form: AddForm, rest: { rating: number | null; lives: number }): Tournament {
  const needsNote = tidyName(form.name) !== "" && findSameName(t.players, form.name) !== undefined;
  const note = needsNote ? (form.note ?? "") : "";
  const badNote = noteProblem(note);
  if (badNote) throw new Error(badNote);
  const name = needsNote ? withNote(form.name, note) : form.name;
  const same = needsNote ? findSameName(t.players, name) : undefined;
  if (same) throw new SameNameError(same.name, tidyName(note) !== "");
  return addPlayer(t, { name, ...rest, paid: form.paid });
}

/** Checks the form as the web does, then answers the engine call (addPlayer) to apply. The name is left to the engine and the same-name rule. */
export function addPlayerStep(form: AddForm): AddCheck {
  if (form.unrated) {
    const lives = Number(cleanLives(form.lives));
    if (!(lives >= 1)) return { ok: false, message: NEED_LIVES };
    return { ok: true, step: (t) => addNamed(t, form, { rating: null, lives }) };
  }
  const typed = cleanRating(form.rating);
  if (typed === "") return { ok: false, message: NEED_RATING };
  const rating = Number(typed);
  return { ok: true, step: (t) => addNamed(t, form, { rating, lives: livesForRating(rating) }) };
}

/** The rating field keeps digits only, at most 3 (the web input's rule). */
export function cleanRating(text: string): string {
  return text.replace(/[^0-9]/g, "").slice(0, 3);
}

/** The lives field keeps digits only, at most 2 (the web input's rule). */
export function cleanLives(text: string): string {
  return text.replace(/[^0-9]/g, "").slice(0, 2);
}

/** The line under the rating field, the web's words: chart note, or "Gives you N lives based on the rating chart." ("1 life"). */
export function livesHint(rating: string): string {
  const typed = cleanRating(rating);
  if (typed === "") return "Lives are set from the rating chart.";
  const lives = livesForRating(Number(typed));
  return `Gives you ${lives} ${lives === 1 ? "life" : "lives"} based on the rating chart.`;
}

/** The Start button: "Add at least 2 players to start" under 2 players, else "Start with N players". */
export function startLabel(t: Tournament): string {
  return t.players.length < 2 ? "Add at least 2 players to start" : `Start with ${t.players.length} players`;
}

/**
 * Where the Players tab's Start goes: the Round tab with its "Start with N players?" question
 * already open, so starting takes two taps, not three (QA F14). The draw is still only made on
 * the question's own Start.
 */
export const startPath = (id: string) => `/director/${encodeURIComponent(id)}/round?ask=start`;

/** The question a row's Remove asks first, so a double tap never takes two players off the list (QA F3). */
export const removeQuestion = (name: string) => `Remove ${name} from the list?`;

/** The note after a remove, naming who went and how to bring them back (QA F3). */
export const removedNote = (name: string) => `Removed ${name}. Undo brings them back.`;

/** Whether the add form shows: not done and not cancelled (the engine still has the last word). */
export function canAddPlayers(t: Tournament): boolean {
  return t.status !== "done" && t.cancelled == null;
}

/** The form's title: "Add a player" in setup, "Add a late player" while running. */
export function addTitle(t: Tournament): string {
  return t.status === "setup" ? "Add a player" : "Add a late player";
}

/** While running, the web's note under the title: "They sit out round N and are in the next draw." Else null. */
export function lateNote(t: Tournament): string | null {
  return t.status === "running" && t.cancelled == null ? `They sit out round ${t.round} and are in the next draw.` : null;
}

/** Whether Remove shows on a player row: setup only and not cancelled, as the engine allows. */
export function canRemove(t: Tournament): boolean {
  return t.status === "setup" && t.cancelled == null;
}

/** The engine call for one life more (+1) or less (-1), for apply(). */
export function livesStep(playerId: string, delta: 1 | -1): (t: Tournament) => Tournament {
  return (t) => adjustLives(t, playerId, delta);
}

/** The engine call for Remove (engine `removePlayer`), for apply(). */
export function removeStep(playerId: string): (t: Tournament) => Tournament {
  return (t) => removePlayer(t, playerId);
}

/** One player row: name, rating, lives now, out or not. Order as the copy holds them (the web's list). Never the paid amount. */
export type PlayerRow = { id: string; name: string; rating: number | null; lives: number; out: boolean };

export function playerRows(t: Tournament): PlayerRow[] {
  return t.players.map((p) => ({ id: p.id, name: p.name, rating: p.rating, lives: p.lives, out: p.lives === 0 }));
}
