// Turns the public copy of an event, as the database holds it, into what the
// standings screen shows. Pure, so it can be tested without a phone. The rules
// themselves (order, places, stage names) come from @runout/domain.

import { stageTitle } from "@runout/domain/board";
import { alive, publicCopy, standings, type PublicTournament } from "@runout/domain/engine";

export type Row = {
  id: string;
  name: string;
  lives: number;
  /** "Winner", "Split", "2nd" or "Out", or null for a player still in with no place yet. */
  note: string | null;
};

export type LiveView =
  | {
      kind: "lives";
      name: string;
      date: string;
      title: string;
      status: PublicTournament["status"];
      left: number;
      entrants: number;
      rows: Row[];
      /** A line under the title when the event was called off or stopped early, else null. */
      notice: string | null;
      updatedAt: number;
    }
  | { kind: "team"; name: string; updatedAt: number };

/** Null when the stored state is not an event this screen can read. */
export function liveView(state: unknown): LiveView | null {
  if (!state || typeof state !== "object") return null;
  const s = state as { kind?: unknown; name?: unknown; updatedAt?: unknown; players?: unknown };
  const updatedAt = typeof s.updatedAt === "number" ? s.updatedAt : 0;
  if (s.kind === "team") return { kind: "team", name: String(s.name ?? ""), updatedAt };
  if (!Array.isArray(s.players)) return null;

  const t = publicCopy(state as PublicTournament);
  const done = t.status === "done";
  return {
    kind: "lives",
    name: t.name,
    date: t.date,
    title: stageTitle(t),
    status: t.status,
    left: alive(t).length,
    entrants: t.players.length,
    rows: standings(t).map(({ player, place }) => ({
      id: player.id,
      name: player.name,
      lives: player.lives,
      // Stopped early, everyone still in shares first place.
      // Finished by the director: the runner-up may still have lives left.
      note: player.lives > 0 ? (place === 1 ? (t.ended ? "Split" : "Winner") : place === 2 ? "2nd" : null) : place === 2 && done && !t.ended ? "2nd" : "Out",
    })),
    notice: t.cancelled
      ? ["This event was cancelled.", t.cancelled.reason].filter(Boolean).join(" ")
      : t.ended
        ? ["Play stopped early. Everyone still in splits the prize.", t.ended.reason].filter(Boolean).join(" ")
        : done && t.finished?.note
          ? t.finished.note
          : null,
    updatedAt: t.updatedAt,
  };
}

/** Failed pulls in a row before the screen admits its standings may be old. */
const FAILS_BEFORE_WARNING = 2;

/**
 * How the poll is going: when the last pull that reached the event finished,
 * how many pulls have failed since, and when the latest attempt finished.
 */
export type Health = { lastGood: number | null; failures: number; checkedAt: number };

/**
 * "Reconnecting, last updated 12s ago" once pulls keep failing, so frozen
 * standings never pass for live ones. Null while pulls are getting through.
 */
export function staleNotice({ lastGood, failures, checkedAt }: Health): string | null {
  if (lastGood === null || failures < FAILS_BEFORE_WARNING) return null;
  const seconds = Math.max(0, Math.round((checkedAt - lastGood) / 1000));
  const ago = seconds < 60 ? `${seconds}s` : seconds < 3600 ? `${Math.floor(seconds / 60)}m` : `${Math.floor(seconds / 3600)}h`;
  return `Reconnecting, last updated ${ago} ago`;
}

/** Accepts a bare event id or a pasted live link (https://…/live/<id>). */
export function eventIdFrom(input: string): string {
  const text = input.trim();
  const match = /\/live\/([^/?#\s]+)/.exec(text);
  return match ? match[1] : text;
}
