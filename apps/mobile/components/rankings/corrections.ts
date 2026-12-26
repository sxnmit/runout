// Correcting or voiding a result from the hall's desk on the phone, as the web desk does
// (apps/events/components/rankings/manage.tsx, "Correct a result"): the owner or a manager
// finds a player's rated matches from their rankings link, picks the match, picks the
// right winner or "It shouldn't count", says why, and confirms before anything is sent
// (POST /api/v1/rankings/matches/:id/corrections). Pure: no React, no phone APIs.
// Every rule is the server's (only a manager of the hall where it was played may change it,
// the reason, no change to a match already left out); this words the steps and checks the
// reason with the server's own rule so a short one isn't sent at all.

import type { ProfileHistoryPoint } from "@runout/api/rankings";
import { CORRECTION_REFUSALS, HIDDEN_NAME, MAX_REASON, reasonOk } from "@runout/domain/rating";
import { LINK_HOST } from "../../lib/links.ts";

export { MAX_REASON };

export const CORRECT_WORDS = {
  title: "Correct a result",
  intro: "Paste a player's rankings link, then pick the match. Only matches played at your hall can be changed here. Both players' ratings are worked out again, and your reason is kept on the record.",
  badLink: "That isn't a player's rankings link. Open the player's rankings page and copy its link.",
  notFound: "No rated matches for that player. A player who stays off public rankings can't be looked up here: ask them to appeal the result instead.",
  noMatches: "This player has no rated matches yet.",
  forbidden: "Only the owner or a manager of the hall where this was played can change it.",
  hiddenWinner: "The other player stays off public rankings, so the winner can't be changed from here. Take it out of the ratings, or ask them to appeal.",
  pick: "Pick how to correct the result.",
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The player id in a pasted rankings link (https://<link host>/rankings/players/<id>, the
 * same under runout://), or a bare id. Null for anything else, a look-alike site included.
 */
export function playerIdFrom(input: string): string | null {
  const text = input.trim();
  if (UUID.test(text)) return text.toLowerCase();
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const path = url.protocol === "https:" && url.host === LINK_HOST ? url.pathname : url.protocol === "runout:" ? `/${url.host}${url.pathname}` : null;
  const m = path ? /^\/rankings\/players\/([^/]+)\/?$/.exec(path) : null;
  return m && UUID.test(m[1]) ? m[1].toLowerCase() : null;
}

/** How a correction changes the match: the other player won, or it stops counting. */
export type CorrectionKind = "flip" | "void";

export type CorrectionChoice = { value: CorrectionKind; label: string; winner: string | null };

/**
 * The two corrections for one of the looked-up player's matches. "flip" names whoever didn't
 * win as the winner; it has no id when that is an opponent off public rankings, so it can't
 * be sent (the web desk says the same).
 */
export function correctionChoices(h: ProfileHistoryPoint, player: { id: string; name: string }): CorrectionChoice[] {
  const winner = h.won ? h.opponent.id : player.id;
  const winnerName = h.won ? h.opponent.name || HIDDEN_NAME : player.name;
  return [
    { value: "flip", label: `${winnerName} won`, winner },
    { value: "void", label: "It shouldn't count", winner: null },
  ];
}

export type CorrectionBodyOut = { kind: "change-winner"; winner: string; reason: string } | { kind: "void"; reason: string };

/** The body to send, or what's wrong first (the choice or the reason), in the server's words. */
export function correctionBody(
  kind: CorrectionKind | null,
  reason: string,
  h: ProfileHistoryPoint,
  player: { id: string; name: string },
): { ok: true; body: CorrectionBodyOut } | { ok: false; field: "kind" | "reason"; problem: string } {
  if (!kind) return { ok: false, field: "kind", problem: CORRECT_WORDS.pick };
  const choice = correctionChoices(h, player).find((c) => c.value === kind)!;
  if (kind === "flip" && !choice.winner) return { ok: false, field: "kind", problem: CORRECT_WORDS.hiddenWinner };
  if (!reasonOk(reason)) return { ok: false, field: "reason", problem: CORRECTION_REFUSALS.noReason };
  const trimmed = reason.trim();
  return { ok: true, body: kind === "void" ? { kind: "void", reason: trimmed } : { kind: "change-winner", winner: choice.winner!, reason: trimmed } };
}

/** "Ann Lee beat Bob Ray" or "Ann Lee lost to Hidden player", as the match stands now. */
export const matchWords = (h: ProfileHistoryPoint, player: { name: string }) => `${player.name} ${h.won ? "beat" : "lost to"} ${h.opponent.name || HIDDEN_NAME}`;

/** The confirm step: what will happen, said before it is sent. */
export function correctionConfirm(kind: CorrectionKind, h: ProfileHistoryPoint, player: { id: string; name: string }): { title: string; body: string; action: string } {
  if (kind === "void") {
    return {
      title: "Take this match out of the ratings?",
      body: `${matchWords(h, player)} stops counting, and both players' ratings are worked out again.`,
      action: "Yes, take it out",
    };
  }
  const winner = correctionChoices(h, player)[0].label.replace(/ won$/, "");
  return {
    title: `Make ${winner} the winner?`,
    body: `The match is recorded as won by ${winner}, and both players' ratings are worked out again.`,
    action: "Yes, correct it",
  };
}

/** What the desk says once a correction is saved. */
export const correctedWords = (kind: CorrectionKind) => (kind === "void" ? "Done. That match no longer counts, and the ratings are worked out again." : "Done. The result is corrected, and the ratings are worked out again.");

/** A refusal in plain words: 403 is about the hall, the rest are the server's own. */
export const refusalWords = (r: { code: string; message: string }) => (r.code === "forbidden" ? CORRECT_WORDS.forbidden : r.message);
