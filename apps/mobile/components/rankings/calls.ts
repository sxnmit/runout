// The rankings screens' server calls, all through lib/api.ts. The Api is passed in so tests
// use a fake fetch; screens pass the app's own `api`.

import type { GetAccountReply } from "@runout/api/account-contract";
import type { AppealReply, LeaderboardReply, ProfileReply } from "@runout/api/rankings";
import { route, type Api } from "../../lib/api.ts";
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
