// Following one player on the live view: where that player is right now, in a
// line someone can read at a glance from the bar. Built only from the public
// copy of a lives tournament, so it can never show a private field.

import { currentDraw, currentMatches, matchesWaiting, playerById, standings, type PublicTournament } from "./engine.ts";

export type FollowState =
  | { kind: "setup" }
  | { kind: "playing"; matchId: string; table: number; opponent: string }
  | { kind: "waiting"; matchId: string; position: number; opponent: string }
  | { kind: "bye" }
  | { kind: "between" }
  | { kind: "out"; place: number; of: number }
  | { kind: "winner" }
  /** Still in when the director ended play early: everyone still in splits the prize. */
  | { kind: "split" }
  /** Named runner-up when the director finished by naming the result. */
  | { kind: "placed"; place: number; of: number }
  /** Still in when the director finished by naming the result, but not named. */
  | { kind: "unplaced" }
  | { kind: "cancelled" }
  | { kind: "gone" };

export type FollowCard = {
  state: FollowState;
  name: string;
  /** The headline: "On table 3 vs Sam, now". */
  text: string;
  /** "2 lives left", or null once there are none to count. */
  lives: string | null;
};

/** 1st, 2nd, 3rd, 4th, 11th, 12th, 13th, 21st. */
export function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th";
  return `${n}${suffix}`;
}

const nameOf = (t: PublicTournament, id: string) => playerById(t, id)?.name ?? "?";

export function followState(t: PublicTournament, playerId: string): FollowState {
  const p = playerById(t, playerId);
  if (!p) return { kind: "gone" };
  // A cancelled event calls nobody to a table, whatever its matches still say.
  if (t.cancelled) return { kind: "cancelled" };
  if (t.status === "setup") return { kind: "setup" };
  const place = () => standings(t).find((s) => s.player.id === playerId)?.place ?? null;
  if (p.lives === 0) return { kind: "out", place: place() ?? t.players.length, of: t.players.length };
  if (t.status === "done") {
    // The standings know how it finished: played out, ended early (everyone
    // still in shares first) or finished by naming a winner and runner-up.
    // Only a sole first place is a winner.
    if (t.ended) return { kind: "split" };
    const at = place();
    if (at === 1) return { kind: "winner" };
    if (at != null) return { kind: "placed", place: at, of: t.players.length };
    return { kind: "unplaced" };
  }
  const open = currentMatches(t).find((m) => !m.winner && (m.a === playerId || m.b === playerId));
  if (open) {
    const opponent = nameOf(t, open.a === playerId ? open.b : open.a);
    if (open.table != null) return { kind: "playing", matchId: open.id, table: open.table, opponent };
    const position = matchesWaiting(t).findIndex((m) => m.id === open.id) + 1;
    return { kind: "waiting", matchId: open.id, position, opponent };
  }
  if (currentDraw(t)?.bye === playerId) return { kind: "bye" };
  return { kind: "between" };
}

export function stateText(s: FollowState): string {
  switch (s.kind) {
    case "setup":
      return "Waiting for the round 1 draw";
    case "playing":
      return `On table ${s.table} vs ${s.opponent}, now`;
    case "waiting":
      return `Up next vs ${s.opponent}, ${ordinal(s.position)} in line`;
    case "bye":
      return "Bye this round";
    case "between":
      return "Waiting for the next draw";
    case "out":
      return `Out, ${ordinal(s.place)} of ${s.of}`;
    case "winner":
      return "Winner";
    case "split":
      return "Play stopped early, prize split";
    case "placed":
      return `Finished ${ordinal(s.place)} of ${s.of}`;
    case "unplaced":
      return "Still in at the finish";
    case "cancelled":
      return "This event is cancelled";
    case "gone":
      return "No longer in this event";
  }
}

const livesText = (lives: number) => (lives === 1 ? "1 life left" : `${lives} lives left`);

export function followCard(t: PublicTournament, playerId: string): FollowCard {
  const state = followState(t, playerId);
  const p = playerById(t, playerId);
  return {
    state,
    name: p?.name ?? "",
    text: stateText(state),
    lives: p && p.lives > 0 ? (t.status === "setup" ? `${p.lives} ${p.lives === 1 ? "life" : "lives"}` : livesText(p.lives)) : null,
  };
}

/**
 * The table the player has just been called to, going from one copy of the
 * event to the next, or null. Nothing counts as a call on the first copy a page
 * sees, or when the player was already on that table in that match.
 */
export function calledTo(prev: FollowState | null, next: FollowState): number | null {
  if (!prev || next.kind !== "playing") return null;
  if (prev.kind === "playing" && prev.matchId === next.matchId && prev.table === next.table) return null;
  return next.table;
}

/** The browser tab's title while the followed player is called. */
export const calledTitle = (table: number) => `Table ${table}: you're up`;

/** Case and accents ignored: "jose" finds "José", "ALE" finds "Alex". */
const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLocaleLowerCase()
    .trim();

/** Whether a name contains what was typed, anywhere in it. */
export const nameMatches = (name: string, query: string) => fold(name).includes(fold(query));

/** Everyone in the event for the picker, sorted by name, each picked by id. */
export function followChoices(t: PublicTournament, query = ""): { id: string; name: string; lives: number; text: string }[] {
  return t.players
    .filter((p) => nameMatches(p.name, query))
    .map((p) => ({ id: p.id, name: p.name, lives: p.lives, text: stateText(followState(t, p.id)) }))
    .sort((a, b) => a.name.localeCompare(b.name) || b.lives - a.lives);
}
