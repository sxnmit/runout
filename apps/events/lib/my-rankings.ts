// "My rankings" on the web (/rankings/me) and the player's own appeals on their
// rankings page: which player record is the signed-in person's, what the page
// says before it can show one, and the words for each appeal. Kept out of React
// so node tests run it. Every rule is the server's: it decides whose page it is
// (ProfileReply.mine) and what an appeal's outcome was; this only words it.
// The phone says the same things (apps/mobile/components/rankings/appeals.ts and
// model.ts); apps/mobile/tests/rankings-web-agrees.test.ts keeps the two in step.

import type { AccountCall } from "@runout/api/account-client";
import type { GetAccountReply } from "@runout/api/account-contract";
import type { MyAppealReply, PlayerMatchReply } from "@runout/api/rankings";
import type { RankingsResult } from "@runout/api/rankings-client";
import { HIDDEN_NAME } from "@runout/domain/rating";

export const MY_RANKINGS_PATH = "/rankings/me";

/** The account's own player: the oldest link, as the server's rankings routes take it (setPrivacy names it first). */
export function myPlayerId(players: { playerId: string; linkedAt: string }[] | undefined | null): string | null {
  if (!players || players.length === 0) return null;
  return [...players].sort((a, b) => a.linkedAt.localeCompare(b.linkedAt))[0].playerId;
}

/** What /rankings/me shows once the account is read. */
export type MyRankingsView =
  | { kind: "player"; playerId: string }
  /** Signed in, but the account itself isn't made yet (name and consent). */
  | { kind: "no-account" }
  /** Signed in, but no sign-up has been linked to the account yet. */
  | { kind: "none" }
  | { kind: "signed-out" }
  | { kind: "error"; message: string };

export function myRankingsView(call: AccountCall<GetAccountReply>): MyRankingsView {
  if (!call.ok) return call.code === "not-signed-in" || call.status === 401 ? { kind: "signed-out" } : { kind: "error", message: call.message };
  if (!call.data.account) return { kind: "no-account" };
  const id = myPlayerId(call.data.account.players);
  return id ? { kind: "player", playerId: id } : { kind: "none" };
}

export const MY_RANKINGS_WORDS = {
  why: "Your rankings page shows your rating and every rated match, lets you choose whether you show up on public leaderboards, and lets you appeal a result.",
  signedOut: "Sign in to see your rankings",
  noAccount: "Finish setting up your account",
  none: "No player linked yet",
  noneBody: "Your account isn't linked to a player yet. Link a sign-up you made on this device, or claim a night you played as a walk-in, on your account page. Your rating and matches then show up here.",
} as const;

/** The owner's own page while they're off public leaderboards: said first, so it never reads like a stranger's view. */
export const ONLY_YOU = "Only you can see this page.";

/** A stranger's "no page here": the same words for "no matches" and "hidden", so it gives nothing away. */
export const NOT_LISTED = "This player has no rated matches, or has chosen to stay off public rankings.";

/** The owner's own page with nothing rated yet. */
export const NOTHING_RATED_YET = "No rated matches yet. They show up here once a hall sends in an event's results.";

export const MY_APPEALS_WORDS = {
  title: "Your appeals",
  open: "Waiting for the hall's owner or a manager to look at it.",
  rejected: "Rejected. The result stays as recorded.",
  upheldVoid: "Upheld. The hall took this match out of the ratings.",
  upheldSame: "Upheld. The result stays as recorded.",
  upheldWinner: (name: string) => `Upheld. The hall changed the result: ${name} won.`,
} as const;

export const STATUS_LABEL: Record<MyAppealReply["status"], string> = { open: "Open", upheld: "Upheld", rejected: "Rejected" };

const winnerName = (m: PlayerMatchReply) => m[m.winnerSide].name || HIDDEN_NAME;

/** "Ann Lee vs Bob Ray", or "A match" when the server sent none. */
export const matchTitle = (m: PlayerMatchReply | undefined) => (m ? `${m.a.name || HIDDEN_NAME} vs ${m.b.name || HIDDEN_NAME}` : "A match");

/** What happened to one appeal, for the player, and the hall's note once it's decided. */
export function appealOutcome(a: MyAppealReply): { label: string; body: string; note: string | null } {
  const base = { label: STATUS_LABEL[a.status], note: a.status === "open" ? null : (a.note ?? null) };
  if (a.status === "open") return { ...base, body: MY_APPEALS_WORDS.open };
  if (a.status === "rejected") return { ...base, body: MY_APPEALS_WORDS.rejected };
  const m = a.match;
  if (m?.voided) return { ...base, body: MY_APPEALS_WORDS.upheldVoid };
  if (m?.corrected) return { ...base, body: MY_APPEALS_WORDS.upheldWinner(winnerName(m)) };
  return { ...base, body: MY_APPEALS_WORDS.upheldSame };
}

/** What the appeals list shows: nothing at all for an older server or a signed-out read. */
export type MyAppealsView = { kind: "loading" } | { kind: "off" } | { kind: "error"; message: string } | { kind: "empty" } | { kind: "list"; appeals: MyAppealReply[] };

export function myAppealsView(r: RankingsResult<{ appeals: MyAppealReply[] }> | null | undefined): MyAppealsView {
  if (!r) return { kind: "loading" };
  if (!r.ok) {
    if (r.code === "not-found" || r.code === "use-legacy" || r.code === "not-signed-in") return { kind: "off" };
    return { kind: "error", message: r.message };
  }
  return r.data.appeals.length === 0 ? { kind: "empty" } : { kind: "list", appeals: r.data.appeals };
}
