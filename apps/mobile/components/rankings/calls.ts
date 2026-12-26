// The rankings screens' server calls, all through lib/api.ts. The Api is passed in so tests
// use a fake fetch; screens pass the app's own `api`.

import type { GetAccountReply } from "@runout/api/account-contract";
import type { MyVenuesReply } from "@runout/api/contract";
import type { AppealReply, LeaderboardReply, MyAppealReply, ProfileHistoryPoint, ProfileReply, RatedMatchReply } from "@runout/api/rankings";
import { route, type Api } from "../../lib/api.ts";
import { decisionBody, type Fix } from "./appeals.ts";
import { correctionBody, type CorrectionKind } from "./corrections.ts";
import { leaderboardPath, myPlayerId, reasonProblem, type BoardFilter } from "./model.ts";

/** Public: never sends a sign-in, so the server's cached copy can answer. */
export const loadLeaderboard = (api: Api, f: BoardFilter, signal?: AbortSignal) => api.get<LeaderboardReply>(leaderboardPath(f), { auth: "none", signal });

/** Sends the sign-in when there is one: it lets a hidden player see their own page. */
export const loadProfile = (api: Api, playerId: string, signal?: AbortSignal) => api.get<ProfileReply>(route`/rankings/players/${playerId}`, { signal });

export const setPublic = (api: Api, isPublic: boolean) => api.patch<{ playerId: string; public: boolean }>("/rankings/me", { public: isPublic }, { auth: "required" });

/**
 * Sends an appeal, after checking the reason with the server's rule so a short one isn't
 * sent at all. A resend is safe: the server refuses a second appeal on the same match.
 */
export async function sendAppeal(api: Api, matchId: string, reason: string) {
  const problem = reasonProblem(reason);
  if (problem) return { ok: false as const, code: "invalid" as const, message: problem, field: "reason", status: 0 };
  return api.post<{ appeal: AppealReply }>(route`/rankings/matches/${matchId}/appeals`, { reason }, { auth: "required" });
}

export type MyPlayer =
  | { kind: "player"; playerId: string }
  /** Signed in, but no sign-up has been linked to the account yet. */
  | { kind: "none" }
  /** Signed in, but the account itself isn't made yet (name and consent). */
  | { kind: "no-account" }
  | { kind: "signed-out" }
  | { kind: "error"; message: string };

/** Which player the signed-in account is, for "My rankings". */
export async function findMyPlayer(api: Api, signal?: AbortSignal): Promise<MyPlayer> {
  const r = await api.get<GetAccountReply>("/account", { auth: "required", signal });
  if (!r.ok) return r.code === "not-signed-in" ? { kind: "signed-out" } : { kind: "error", message: r.message };
  if (!r.data.account) return { kind: "no-account" };
  const id = myPlayerId(r.data.account.players);
  return id ? { kind: "player", playerId: id } : { kind: "none" };
}

/** The signed-in player's own appeals, open or decided, newest first (journey R6). */
export const loadMyAppeals = (api: Api, signal?: AbortSignal) => api.get<{ appeals: MyAppealReply[] }>("/rankings/me/appeals", { auth: "required", signal });

/** The halls this account is on the staff of, with its role at each (the desk keeps owner and manager). */
export const loadMyVenues = (api: Api, signal?: AbortSignal) => api.get<MyVenuesReply>("/venues", { auth: "required", signal });

/** A hall's open appeals, oldest first, for its owner or a manager (journey R5). */
export const loadVenueAppeals = (api: Api, venueId: string, signal?: AbortSignal) =>
  api.get<{ appeals: AppealReply[] }>(`/rankings/appeals?venueId=${encodeURIComponent(venueId)}`, { auth: "required", signal });

/**
 * Upholds or rejects an appeal, after checking the choice and the note so a bad one isn't sent.
 * A resend after no answer is safe: the server refuses a second decision on the same appeal.
 */
export async function decideAppeal(api: Api, appeal: AppealReply, decision: "upheld" | "rejected", fix: Fix | null, note: string) {
  const out = decisionBody(decision, fix, note, appeal.match);
  if (!out.ok) return { ok: false as const, code: "invalid" as const, message: out.problem, field: out.field, status: 0 };
  return api.post<{ appeal: AppealReply }>(route`/rankings/appeals/${appeal.id}/decision`, out.body, { auth: "required" });
}

/**
 * Corrects or voids one of a player's matches from the desk (owner or manager of the hall where
 * it was played), after checking the choice and the reason so a bad one isn't sent. A resend
 * after no answer is safe: the server refuses the same winner twice and a second void.
 */
export async function sendCorrection(api: Api, h: ProfileHistoryPoint, player: { id: string; name: string }, kind: CorrectionKind | null, reason: string) {
  const out = correctionBody(kind, reason, h, player);
  if (!out.ok) return { ok: false as const, code: "invalid" as const, message: out.problem, field: out.field, status: 0 };
  return api.post<{ match: RatedMatchReply; ratings: Record<string, number> }>(route`/rankings/matches/${h.matchId}/corrections`, out.body, { auth: "required" });
}
