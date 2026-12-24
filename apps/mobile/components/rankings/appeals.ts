// What the appeal screens show, worked out from the server's replies (journeys R5 and R6).
// Pure: no React, no phone APIs, so tests run it in Node.
//   - R5, the hall's appeals desk: a venue's owner or manager lists its open appeals, sees the
//     match and the player's reason, and upholds one (changing the winner or taking the match
//     out of the ratings) or rejects it, each with a note and a confirm step.
//   - R6, the player's own appeals on their profile: open, upheld or rejected, with the
//     director's note.
// Every rule (who may decide, what a decision changes) is the server's; this file words the
// answers and checks a note with the server's own rule before anything is sent.

import type { MyVenuesReply } from "@runout/api/contract";
import type { AppealReply, MyAppealReply, PlayerMatchReply, RatedMatchReply } from "@runout/api/rankings";
import { HIDDEN_NAME, MAX_REASON, reasonOk } from "@runout/domain/rating";
import type { ApiCall } from "../../lib/api.ts";
import { dateText, gameLabel, OFF } from "./model.ts";

export { MAX_REASON };

/** The server's own words for a missing or too-long note (rankings-handle.ts, decide). */
export const NOTE_PROBLEM = "Add a short note saying why.";

export const DESK_WORDS = {
  title: "Appeals desk",
  intro: "Players can appeal a result for 14 days. Upholding one corrects the result and reruns both players' ratings; rejecting it keeps the result. The player sees your note either way.",
  signedOut: "Sign in with your hall account to answer appeals.",
  notDirector: "Only a hall's owner or a manager can answer appeals. Ask the hall's owner to make you a manager.",
  noAppeals: "No open appeals here. When a player appeals a result, it shows up here.",
  forbidden: "Only this hall's owner or a manager can see its appeals.",
  pickFix: "Pick how to correct the result.",
  noMatch: "This match can't be found any more, so it can't be corrected. You can still reject the appeal.",
  voided: "This match is already out of the ratings, so there's nothing to correct. You can still reject the appeal.",
} as const;

export const MY_APPEALS_WORDS = {
  title: "Your appeals",
  open: "Waiting for the hall's owner or a manager to look at it.",
  rejected: "Rejected. The result stays as recorded.",
  upheldVoid: "Upheld. The hall took this match out of the ratings.",
  upheldSame: "Upheld. The result stays as recorded.",
  upheldWinner: (name: string) => `Upheld. The hall changed the result: ${name} won.`,
} as const;

export type AppealStatus = AppealReply["status"];

export const STATUS_LABEL: Record<AppealStatus, string> = { open: "Open", upheld: "Upheld", rejected: "Rejected" };

/** The badge colour for a status: caution while waiting, ok once upheld, plain once rejected. */
export const STATUS_TONE: Record<AppealStatus, "caution" | "ok" | "outline"> = { open: "caution", upheld: "ok", rejected: "outline" };

const nameOf = (m: RatedMatchReply, id: string) => (m.a.id === id ? m.a.name : m.b.id === id ? m.b.name : "") || HIDDEN_NAME;

/**
 * The recorded winner's name. The desk's match names the winner by id; a player's own appeal
 * names a side instead, since a hidden opponent comes with no id.
 */
const winnerName = (m: RatedMatchReply | PlayerMatchReply) => ("winnerSide" in m ? m[m.winnerSide].name || HIDDEN_NAME : nameOf(m, m.winner));

/** "Ann Lee vs Bob Ray", or "a match" when the server sent none. */
export const matchTitle = (m: RatedMatchReply | PlayerMatchReply | undefined) => (m ? `${m.a.name || HIDDEN_NAME} vs ${m.b.name || HIDDEN_NAME}` : "A match");

/** The match's date, game and recorded winner, as one line. */
export function matchDetail(m: RatedMatchReply | PlayerMatchReply | undefined): string {
  if (!m) return "The match is no longer on record.";
  const result = m.voided ? "doesn't count" : `recorded winner ${winnerName(m)}`;
  return `${dateText(m.playedAt)} · ${gameLabel(m.gameType)} · ${result}`;
}

/** The outcome of one appeal, for the player: what happened, and the director's note. */
export function appealOutcome(a: MyAppealReply): { label: string; tone: "caution" | "ok" | "outline"; body: string; note: string | null } {
  const base = { label: STATUS_LABEL[a.status], tone: STATUS_TONE[a.status], note: a.status === "open" ? null : (a.note ?? null) };
  if (a.status === "open") return { ...base, body: MY_APPEALS_WORDS.open };
  if (a.status === "rejected") return { ...base, body: MY_APPEALS_WORDS.rejected };
  const m = a.match;
  if (m?.voided) return { ...base, body: MY_APPEALS_WORDS.upheldVoid };
  if (m?.corrected) return { ...base, body: MY_APPEALS_WORDS.upheldWinner(winnerName(m)) };
  return { ...base, body: MY_APPEALS_WORDS.upheldSame };
}

/** One appeal of the player's, as a row of words (newest first is the server's order). */
export function myAppealLine(a: MyAppealReply) {
  const o = appealOutcome(a);
  const when = a.status !== "open" && a.decidedAt !== undefined ? `Decided ${dateText(a.decidedAt)}` : `Sent ${dateText(a.openedAt)}`;
  return {
    ...o,
    title: matchTitle(a.match),
    detail: matchDetail(a.match),
    when,
    reason: a.reason,
    spoken: `Appeal on ${matchTitle(a.match)}: ${o.label}. ${o.body}${o.note ? ` Reason: ${o.note}` : ""}`,
  };
}

export type MyAppealsView =
  | { kind: "loading" }
  /** The server has no such list yet (an older server): the card stays out of the way. */
  | { kind: "off" }
  | { kind: "error"; message: string }
  | { kind: "empty" }
  | { kind: "list"; appeals: MyAppealReply[] };

export function myAppealsView(call: ApiCall<{ appeals: MyAppealReply[] }> | null): MyAppealsView {
  if (call === null) return { kind: "loading" };
  if (!call.ok) {
    if (call.code === "not-found" || call.code === "use-legacy" || call.code === "no-server" || call.code === "not-signed-in") return { kind: "off" };
    return { kind: "error", message: call.message };
  }
  return call.data.appeals.length === 0 ? { kind: "empty" } : { kind: "list", appeals: call.data.appeals };
}

/** The newest appeal on each match, so a match row can say it was appealed. */
export function appealsByMatch<T extends Pick<AppealReply, "matchId" | "openedAt">>(appeals: T[] | null): Map<string, T> {
  const out = new Map<string, T>();
  for (const a of appeals ?? []) {
    const held = out.get(a.matchId);
    if (!held || a.openedAt > held.openedAt) out.set(a.matchId, a);
  }
  return out;
}

// ---------------------------------------------------------------------------
// The desk (R5)
// ---------------------------------------------------------------------------

export type DeskVenue = { venueId: string; name: string };

/** The halls where this account may answer appeals: owner or manager, by name. */
export function deskVenues(reply: MyVenuesReply): DeskVenue[] {
  return reply.venues
    .filter((v) => v.role === "owner" || v.role === "manager")
    .map((v) => ({ venueId: v.venueId, name: v.name }))
    .sort((x, y) => x.name.localeCompare(y.name));
}

export type DeskView =
  | { kind: "loading" }
  | { kind: "signed-out" }
  | { kind: "not-director" }
  | { kind: "error"; title: string; message: string; retry: boolean }
  | { kind: "venues"; venues: DeskVenue[] };

export function deskView(call: ApiCall<MyVenuesReply> | null): DeskView {
  if (call === null) return { kind: "loading" };
  if (!call.ok) {
    if (call.code === "not-signed-in") return { kind: "signed-out" };
    if (call.code === "use-legacy" || call.code === "no-server") return { kind: "error", title: "Not here yet", message: OFF, retry: false };
    return { kind: "error", title: "Couldn't find your halls", message: call.message, retry: true };
  }
  const venues = deskVenues(call.data);
  return venues.length === 0 ? { kind: "not-director" } : { kind: "venues", venues };
}

/** The hall the desk shows: the one asked for if it's one of theirs, else the first. */
export function pickVenue(venues: DeskVenue[], wanted: string | null | undefined): DeskVenue | null {
  return venues.find((v) => v.venueId === wanted?.toLowerCase()) ?? venues[0] ?? null;
}

export type DeskAppealsView =
  | { kind: "loading" }
  | { kind: "error"; message: string; retry: boolean }
  | { kind: "empty" }
  | { kind: "list"; appeals: AppealReply[] };

export function deskAppealsView(call: ApiCall<{ appeals: AppealReply[] }> | null): DeskAppealsView {
  if (call === null) return { kind: "loading" };
  if (!call.ok) {
    if (call.code === "forbidden") return { kind: "error", message: DESK_WORDS.forbidden, retry: false };
    if (call.code === "use-legacy" || call.code === "no-server") return { kind: "error", message: OFF, retry: false };
    return { kind: "error", message: call.message, retry: call.code !== "invalid" && call.code !== "not-found" };
  }
  return call.data.appeals.length === 0 ? { kind: "empty" } : { kind: "list", appeals: call.data.appeals };
}

/** How an upheld appeal corrects the match: player a or b won, or it stops counting. */
export type Fix = "a" | "b" | "void";

/**
 * The corrections to choose from when upholding: never the winner already recorded. None for a
 * match already out of the ratings, which the server won't correct again.
 */
export function fixChoices(m: RatedMatchReply | undefined): { value: Fix; label: string }[] {
  if (!m || m.voided) return [];
  const other = m.a.id === m.winner ? "b" : "a";
  return [
    { value: other, label: `${m[other].name || HIDDEN_NAME} won` },
    { value: "void", label: "It shouldn't count" },
  ];
}

/** Why this appeal can't be upheld from here, or null when it can. */
export function cantUphold(m: RatedMatchReply | undefined): string | null {
  if (!m) return DESK_WORDS.noMatch;
  if (m.voided) return DESK_WORDS.voided;
  return null;
}

export type DecisionBodyOut = { decision: "upheld" | "rejected"; winner?: string; note: string };

/**
 * The body of POST /rankings/appeals/:id/decision, or what's wrong first. Upheld with a winner
 * changes the winner; upheld without one takes the match out of the ratings (the server's rule).
 */
export function decisionBody(
  decision: "upheld" | "rejected",
  fix: Fix | null,
  note: string,
  m: RatedMatchReply | undefined,
): { ok: true; body: DecisionBodyOut } | { ok: false; field: "fix" | "note"; problem: string } {
  if (decision === "upheld") {
    const cant = cantUphold(m);
    if (cant) return { ok: false, field: "fix", problem: cant };
    if (!fix || !fixChoices(m).some((c) => c.value === fix)) return { ok: false, field: "fix", problem: DESK_WORDS.pickFix };
  }
  if (!reasonOk(note)) return { ok: false, field: "note", problem: NOTE_PROBLEM };
  const trimmed = note.trim();
  if (decision === "rejected") return { ok: true, body: { decision, note: trimmed } };
  return { ok: true, body: fix === "void" ? { decision, note: trimmed } : { decision, winner: m![fix as "a" | "b"].id, note: trimmed } };
}

/** The confirm step's words: what will happen, said before it is sent. */
export function confirmWords(decision: "upheld" | "rejected", fix: Fix | null, a: AppealReply): { title: string; body: string; action: string } {
  const who = a.player.name || "The player";
  const m = a.match;
  if (decision === "rejected") {
    return { title: "Reject this appeal?", body: `The result stays as recorded. ${who} sees your note.`, action: "Yes, reject it" };
  }
  if (fix === "void" || !m) {
    return {
      title: "Uphold and take this match out of the ratings?",
      body: `${matchTitle(m)} stops counting and both players' ratings are worked out again. ${who} sees your note.`,
      action: "Yes, uphold it",
    };
  }
  const winner = m[fix ?? "a"].name || HIDDEN_NAME;
  return {
    title: `Uphold and make ${winner} the winner?`,
    body: `${matchTitle(m)} is recorded as won by ${winner} and both players' ratings are worked out again. ${who} sees your note.`,
    action: "Yes, uphold it",
  };
}

/** What the desk says once a decision is saved. */
export const decidedWords = (decision: "upheld" | "rejected", a: AppealReply) =>
  `${decision === "upheld" ? "Upheld" : "Rejected"} ${a.player.name || "the player"}'s appeal. They can see your note.`;
