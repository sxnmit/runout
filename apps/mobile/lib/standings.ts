// Turns the public copy of an event, as the database holds it, into what the
// standings screen shows. Pure, so it can be tested without a phone. The rules
// themselves (order, places, stage names) come from @runout/domain.

import { stageTitle } from "@runout/domain/board";
import { alive, publicCopy, standings, type PublicTournament } from "@runout/domain/engine";

export type Row = {
  id: string;
  name: string;
  lives: number;
  /** "Winner", "2nd" or "Out", or null for a player still in with no place yet. */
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
      note: player.lives > 0 ? (place === 1 ? "Winner" : null) : place === 2 && done ? "2nd" : "Out",
    })),
    updatedAt: t.updatedAt,
  };
}

/** Only ever move forwards, so a slow reply cannot put an older state back on screen. */
export function newer(current: LiveView | null, next: LiveView): LiveView {
  return current && next.updatedAt < current.updatedAt ? current : next;
}

/** Accepts a bare event id or a pasted live link (https://…/live/<id>). */
export function eventIdFrom(input: string): string {
  const text = input.trim();
  const match = /\/live\/([^/?#\s]+)/.exec(text);
  return match ? match[1] : text;
}
