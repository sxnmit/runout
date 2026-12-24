// What the event screen shows, worked out from the public copy of an event and its sign-up
// summary. Pure, so it is tested without a phone. The rules (standings, follow, board,
// lifecycle) come from @runout/domain; this only shapes them for small screens.

import type { SignupSummary } from "@runout/api/contract";
import { stageOf, stageTitle, type Stage } from "@runout/domain/board";
import { alive, currentDraw, currentMatches, matchesOnTables, matchesWaiting, playerById, publicCopy, standings, type PublicTournament } from "@runout/domain/engine";
import { ordinal } from "@runout/domain/follow";
import { leftRunning } from "@runout/domain/lifecycle";
import { gutterRanks } from "../pool/ranks.ts";
import { cents, dollars, eventDate, when } from "./format.ts";

/** The public copy as this screen reads it. */
export type LiveEvent = { kind: "lives"; t: PublicTournament } | { kind: "team"; name: string; updatedAt: number };

/** Null when the stored state is not an event this screen can read. A director's full copy is stripped first. */
export function parseEvent(state: unknown): LiveEvent | null {
  if (!state || typeof state !== "object") return null;
  const s = state as { kind?: unknown; name?: unknown; updatedAt?: unknown; players?: unknown };
  const updatedAt = typeof s.updatedAt === "number" ? s.updatedAt : 0;
  if (s.kind === "team") return { kind: "team", name: typeof s.name === "string" ? s.name : "", updatedAt };
  if (!Array.isArray(s.players)) return null;
  try {
    return { kind: "lives", t: publicCopy(state as PublicTournament) };
  } catch {
    // A copy too broken to bring up to date reads as not an event, never as a crash.
    return null;
  }
}

export const updatedAtOf = (e: LiveEvent): number => (e.kind === "lives" ? e.t.updatedAt : e.updatedAt);

// ---------------------------------------------------------------- the info header

export type SignupLine =
  /** Sign-ups are open: the button shows. */
  | { kind: "open" }
  | { kind: "closed"; text: string }
  | { kind: "none" };

export type Info = {
  name: string;
  /** "Thu, Dec 18", or "" when no date was set. */
  date: string;
  stage: Stage | null;
  /** "Round 3", "Sign-up", "Final". Null before the public copy arrives. */
  title: string | null;
  entry: string;
  /** "$120 pot", from everyone entered at the current entry fee, as the web shows it. */
  pot: string | null;
  /** "6 spots left", "Full", or null with no limit or when sign-ups are over. */
  spots: string | null;
  /** Names of everyone with a confirmed spot, in sign-up order. */
  signedUp: string[];
  waitlisted: number;
  signup: SignupLine;
};

export const SIGNUPS_CLOSED = "Sign-ups are closed for now";
export const ALREADY_STARTED = "This tournament has already started";
export const CANCELLED_LINE = "This event was cancelled";
export const NO_SIGNUPS = "This event doesn't take sign-ups in the app. Ask the host.";

/** Everyone counted at the current entry fee: what each paid is private (apps/events lib/pot.ts). */
export const publicPot = (t: PublicTournament): number => t.players.length * t.entryFee;

export function info(t: PublicTournament | null, summary: SignupSummary | null): Info {
  const stage = t ? stageOf(t) : null;
  const started = (t ? t.status !== "setup" : false) || Boolean(summary?.started);
  const entryFee = t?.entryFee ?? summary?.entryFee ?? 0;
  const signup: SignupLine =
    stage === "cancelled"
      ? { kind: "closed", text: CANCELLED_LINE }
      : started
        ? { kind: "closed", text: ALREADY_STARTED }
        : !summary
          ? { kind: "none" }
          : summary.open
            ? { kind: "open" }
            : { kind: "closed", text: SIGNUPS_CLOSED };
  const left = summary?.cap != null ? Math.max(0, summary.cap - summary.confirmed.length) : null;
  return {
    name: t?.name || summary?.name || "",
    date: eventDate(t?.date || summary?.date || ""),
    stage,
    title: t ? stageTitle(t) : null,
    entry: entryFee > 0 ? `${dollars(entryFee)} entry` : "No entry fee",
    pot: t && t.entryFee > 0 ? `${dollars(publicPot(t))} pot` : null,
    spots: left == null || started || stage === "cancelled" ? null : left === 0 ? "Full" : `${left} ${left === 1 ? "spot" : "spots"} left`,
    // The server's list is the sign-up list; before it answers, the public copy's players.
    signedUp: summary ? summary.confirmed : t && t.status === "setup" ? t.players.map((p) => p.name) : [],
    waitlisted: summary?.waitlisted ?? 0,
    signup,
  };
}

/** What the sign-up card offers this phone: Sign up, or that it already signed up (lib/signup-codes.ts). */
export type MySignup =
  | { kind: "none" }
  /** The saved name is on the confirmed list. */
  | { kind: "in"; text: string }
  /** A code is saved but the name isn't on the confirmed list: waiting list, or the list hasn't caught up. */
  | { kind: "saved"; text: string };

export function mySignup(signedUp: string[], saved: { name: string } | null): MySignup {
  if (!saved) return { kind: "none" };
  const key = (s: string) => s.trim().toLowerCase();
  const name = saved.name.trim();
  if (signedUp.some((n) => key(n) === key(name))) return { kind: "in", text: name ? `You're in as ${name}` : "You're in" };
  return { kind: "saved", text: name ? `You signed up on this phone as ${name}` : "You signed up on this phone" };
}

/** What the screen shows while there is no public copy to draw. */
export type NoCopy = "loading" | "error" | "unreadable" | "not-found" | "unpublished";

/**
 * No public copy and no sign-up list on the server means Runout knows nothing about this id:
 * Not found, never "not published yet" for good. A summary read that failed decides nothing.
 */
export function noCopy(s: { load: string; summary: unknown; summaryRead: boolean }): NoCopy {
  if (s.load === "loading" || s.load === "error" || s.load === "unreadable") return s.load;
  if (s.load === "missing" && s.summaryRead && !s.summary) return "not-found";
  return s.load === "missing" && !s.summaryRead ? "loading" : "unpublished";
}

/** The member price line, when this person's membership at the event's hall lowers the entry. */
export function memberLine(price: { cents: number; member: boolean; venueName: string | null } | null, entryFee: number): string | null {
  if (!price || !price.member || price.cents >= entryFee * 100) return null;
  return `${cents(price.cents)} for you as a member${price.venueName ? ` of ${price.venueName}` : ""}`;
}

// ---------------------------------------------------------------- banners

export type Banner = { kind: "cancelled" | "finished" | "ended" | "quiet" | "offline"; title: string; body: string[] };

/** "Ann", "Ann and Bo", "Ann, Bo and Cy". */
export const namesList = (names: string[]) =>
  names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** The event-wide banners, most important first. */
export function eventBanners(t: PublicTournament, now: number, hour12?: boolean): Banner[] {
  const out: Banner[] = [];
  if (t.cancelled) {
    out.push({
      kind: "cancelled",
      title: CANCELLED_LINE,
      body: [t.cancelled.reason, "Sign-ups are closed. If you paid an entry fee, check with the host."].filter(Boolean),
    });
    return out;
  }
  if (t.status === "done") {
    const rows = standings(t);
    if (t.ended) {
      const split = rows.filter((r) => r.place === 1).map((r) => r.player.name);
      out.push({
        kind: "ended",
        title: `Ended early: ${namesList(split)}`,
        body: [`Play stopped with ${split.length} ${split.length === 1 ? "player" : "players"} still in. They split the prize.`, t.ended.reason].filter(Boolean),
      });
    } else {
      const winner = rows.find((r) => r.place === 1)?.player.name;
      const runnerUp = rows.find((r) => r.place === 2)?.player.name;
      out.push({
        kind: "finished",
        title: winner ? `Winner: ${winner}` : "This tournament is finished",
        body: [runnerUp ? `Runner-up: ${runnerUp}` : "", t.finished?.note ?? ""].filter(Boolean),
      });
    }
  }
  if (leftRunning(t, now)) {
    out.push({
      kind: "quiet",
      title: "This may not be up to date",
      body: [`Nothing has changed since ${when(t.updatedAt, now, hour12)}. The last results may not have been entered.`],
    });
  }
  return out;
}

/** Failed polls in a row before the screen says it is offline: the first dropped request. */
export const OFFLINE_AFTER = 1;

/** "Offline, last updated 8:05 PM" while polls fail and something was shown before; else null. */
export function offlineBanner(lastGood: number | null, failures: number, now: number, hour12?: boolean): Banner | null {
  if (lastGood === null || failures < OFFLINE_AFTER) return null;
  return { kind: "offline", title: `Offline, last updated ${when(lastGood, now, hour12)}`, body: ["Showing what we had. This catches up when you're back online."] };
}

// ---------------------------------------------------------------- tabs

export type Tab = "draw" | "standings" | "tables" | "payouts";
/** Tables first: it is where the screen opens while play is on (v1 look, live event). */
export const TABS: { id: Tab; label: string }[] = [
  { id: "tables", label: "Tables" },
  { id: "standings", label: "Standings" },
  { id: "draw", label: "Draw" },
  { id: "payouts", label: "Payouts" },
];

/** Where the screen opens: the tables while play is on, the standings otherwise. */
export const defaultTab = (t: PublicTournament): Tab => (t.status === "running" && !t.cancelled ? "tables" : "standings");

// ---------------------------------------------------------------- Draw

export type DrawRound = {
  round: number;
  title: string;
  at: number;
  /** Bye first (the engine picks it before it shuffles), then each match in dealt order. */
  slots: { label: string; names: string[] }[];
  rule: string;
};

/** Every round's draw, newest first, as the web's draw history lists them. */
export function drawRounds(t: PublicTournament): DrawRound[] {
  const name = (id: string) => playerById(t, id)?.name ?? "?";
  return [...t.draws]
    .sort((a, b) => b.round - a.round)
    .map((draw) => {
      const slots: DrawRound["slots"] = [];
      if (draw.bye) slots.push({ label: "Bye", names: [name(draw.bye)] });
      for (let i = 0; i + 1 < draw.order.length; i += 2) slots.push({ label: `Match ${i / 2 + 1}`, names: [name(draw.order[i]), name(draw.order[i + 1])] });
      const bye = draw.bye
        ? draw.round === 1
          ? "With an odd number, one card is drawn first for the bye. "
          : "With an odd number, one card is drawn first for the bye, from players who have had the fewest byes. "
        : "";
      return {
        round: draw.round,
        title: `Round ${draw.round} draw`,
        at: draw.at,
        slots,
        rule: `${bye}Then the top two cards play each other, then the next two, until the deck is empty.`,
      };
    });
}

// ---------------------------------------------------------------- Standings

export type StandingRow = {
  id: string;
  name: string;
  lives: number;
  /** "1st" and so on for a placed player, null for one still in with no place yet. */
  place: string | null;
  /** The rank gutter's label as a plain number, as the director's standings: the place, or while play is on a rank by lives ("T1", "5"). */
  rank: string | null;
  /** "Winner", "Split", "2nd" or "Out", or null. Same words as the web's standings list. */
  note: string | null;
};

export function standingRows(t: PublicTournament): StandingRow[] {
  const done = t.status === "done";
  const list = standings(t);
  const running = t.status === "running" && !t.cancelled;
  const ranks = gutterRanks(
    list.map(({ player, place }) => ({ lives: player.lives, place: t.status === "setup" ? null : place })),
    running,
    String,
  );
  return list.map(({ player, place }, i) => ({
    id: player.id,
    name: player.name,
    lives: player.lives,
    place: place == null || t.status === "setup" ? null : ordinal(place),
    rank: ranks[i],
    note:
      player.lives > 0
        ? place === 1
          ? t.ended
            ? "Split"
            : "Winner"
          : place === 2
            ? "2nd"
            : null
        : place === 2 && done && !t.ended
          ? "2nd"
          : "Out",
  }));
}

/** "Round 3 · 6 of 16 left", the line above the standings. */
export function fieldLine(t: PublicTournament): string {
  if (t.status === "setup") return `${t.players.length} signed up`;
  if (t.cancelled) return `${t.players.length} entered`;
  if (t.status === "done") return `${t.players.length} played`;
  return `${alive(t).length} of ${t.players.length} left`;
}

// ---------------------------------------------------------------- Tables

export type Side = { id: string; name: string; lives: number };
export type Tables = {
  /** Play is on: something is or can be on a table. */
  live: boolean;
  round: number;
  playing: { id: string; table: number; sides: [Side, Side] }[];
  next: { id: string; sides: [Side, Side] }[];
  bye: string | null;
  played: { id: string; winner: string; loser: string }[];
  /** What the tab says when nobody is on a table. */
  idle: string | null;
};

export function tables(t: PublicTournament): Tables {
  const side = (id: string): Side => {
    const p = playerById(t, id);
    return { id, name: p?.name ?? "?", lives: p?.lives ?? 0 };
  };
  const live = t.status === "running" && !t.cancelled;
  const nameOf = (id: string | null) => (id ? (playerById(t, id)?.name ?? "?") : "");
  const bye = live ? currentDraw(t)?.bye : null;
  return {
    live,
    round: t.round,
    playing: live ? matchesOnTables(t).map((m) => ({ id: m.id, table: m.table ?? 0, sides: [side(m.a), side(m.b)] })) : [],
    next: live ? matchesWaiting(t).map((m) => ({ id: m.id, sides: [side(m.a), side(m.b)] })) : [],
    bye: bye ? nameOf(bye) : null,
    played: live
      ? currentMatches(t)
          .filter((m) => m.winner)
          .map((m) => ({ id: m.id, winner: nameOf(m.winner), loser: nameOf(m.winner === m.a ? m.b : m.a) }))
      : [],
    idle: t.cancelled
      ? "Nobody is on a table. This event was cancelled."
      : t.status === "setup"
        ? "Nobody is on a table yet. Matches show here once the round 1 draw is made."
        : t.status === "done"
          ? "Play is over. See the standings for the final places."
          : null,
  };
}

// ---------------------------------------------------------------- Payouts

export type Payouts = {
  entry: string;
  entrants: number;
  /** Everyone entered at the current entry fee. */
  pot: string;
  /** "Expected pot" until play is over (it counts today's list at today's entry), then "Pot". */
  potLabel: string;
  /** Where the pot comes from, in words, and that it can still change. */
  potBasis: string;
  /** The member price line, or null. */
  member: string | null;
  /** Who is paid, once play is over. */
  result: { kind: "placed"; winner: string; runnerUp: string | null } | { kind: "split"; names: string[] } | null;
  /** How the split is decided: the cut and the shares are the host's and private. */
  note: string;
};

export function payouts(t: PublicTournament, price: { cents: number; member: boolean; venueName: string | null } | null): Payouts {
  let result: Payouts["result"] = null;
  if (t.status === "done" && !t.cancelled) {
    const rows = standings(t);
    if (t.ended) result = { kind: "split", names: rows.filter((r) => r.place === 1).map((r) => r.player.name) };
    else {
      const winner = rows.find((r) => r.place === 1)?.player.name;
      if (winner) result = { kind: "placed", winner, runnerUp: rows.find((r) => r.place === 2)?.player.name ?? null };
    }
  }
  return {
    entry: t.entryFee > 0 ? dollars(t.entryFee) : "No entry fee",
    entrants: t.players.length,
    pot: dollars(publicPot(t)),
    potLabel: t.status === "done" || t.cancelled ? "Pot" : "Expected pot",
    potBasis: potBasis(t),
    member: memberLine(price, t.entryFee),
    result,
    note: t.cancelled
      ? "This event was cancelled. If you paid an entry fee, check with the host."
      : "The pot counts everyone entered at the current entry fee. The host sets the house share and how the prize splits between 1st and 2nd.",
  };
}

/** "From 8 sign-ups at $20 each. It grows as more sign up." The host's share and split are private. */
function potBasis(t: PublicTournament): string {
  const n = t.players.length;
  if (t.entryFee <= 0) return "No entry fee, so there is no prize pot.";
  const each = `at ${dollars(t.entryFee)} each`;
  if (t.status === "setup" && !t.cancelled) return `From ${n} ${n === 1 ? "sign-up" : "sign-ups"} so far, ${each}. It grows as more sign up.`;
  return `${n} ${n === 1 ? "player" : "players"} ${each}.`;
}

// ---------------------------------------------------------------- Follow a player

export type FollowResult = { round: number; won: boolean; opponent: string };

/** The followed player's results so far, newest first. */
export function followResults(t: PublicTournament, playerId: string): FollowResult[] {
  return t.matches
    .filter((m) => m.winner && (m.a === playerId || m.b === playerId))
    .sort((a, b) => b.round - a.round)
    .map((m) => ({ round: m.round, won: m.winner === playerId, opponent: playerById(t, m.a === playerId ? m.b : m.a)?.name ?? "?" }));
}

export const resultText = (r: FollowResult) => `Round ${r.round}: ${r.won ? "beat" : "lost to"} ${r.opponent}`;
