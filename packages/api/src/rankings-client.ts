// The browser's calls to the rankings routes (/api/v1/rankings). Sends and
// receives only: every rule is on the server. A signed-in call takes the
// player's or staff member's Supabase access token; Accounts (Team A) supplies
// it, so until a sign-in exists those calls are offered as "sign in first".

import type { AppealReply, LeaderboardReply, MyAppealReply, ProfileReply, RatedMatchReply } from "./rankings-contract.ts";
import type { GameType } from "@runout/domain/rating";

export type RankingsResult<T> = { ok: true; data: T } | { ok: false; status: number; code: string; message: string; fields: string[] };

type Options = { origin?: string; fetch?: typeof fetch; token?: string | null; signal?: AbortSignal };

const OFFLINE = "Couldn't reach Runout. Check your connection and try again.";

async function call<T>(method: string, path: string, body: unknown, opts: Options): Promise<RankingsResult<T>> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  let res: Response;
  try {
    res = await (opts.fetch ?? fetch)(`${opts.origin ?? ""}/api/v1/rankings${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: opts.signal,
    });
  } catch {
    return { ok: false, status: 0, code: "offline", message: OFFLINE, fields: [] };
  }
  let json: { data?: T; error?: { code?: string; message?: string; fields?: { path: string }[] } } = {};
  try {
    json = await res.json();
  } catch {
    // A reply that isn't JSON (a proxy's error page) reads as an outage.
  }
  if (res.ok && json.data !== undefined) return { ok: true, data: json.data };
  return {
    ok: false,
    status: res.status,
    code: json.error?.code ?? "unavailable",
    message: json.error?.message ?? OFFLINE,
    fields: (json.error?.fields ?? []).map((f) => f.path),
  };
}

export type LeaderboardQuery = { venueId?: string | null; gameType?: GameType | null; includeProvisional?: boolean; limit?: number };

export function leaderboardFromServer(q: LeaderboardQuery, opts: Options = {}) {
  const params = new URLSearchParams();
  if (q.venueId) params.set("venueId", q.venueId);
  if (q.gameType) params.set("gameType", q.gameType);
  if (q.includeProvisional) params.set("includeProvisional", "true");
  if (q.limit) params.set("limit", String(q.limit));
  const qs = params.toString();
  return call<LeaderboardReply>("GET", `/leaderboard${qs ? `?${qs}` : ""}`, undefined, opts);
}

export const profileFromServer = (playerId: string, opts: Options = {}) => call<ProfileReply>("GET", `/players/${encodeURIComponent(playerId)}`, undefined, opts);

export const setPublicOnServer = (isPublic: boolean, opts: Options) => call<{ playerId: string; public: boolean }>("PATCH", "/me", { public: isPublic }, opts);

export type CorrectionRequest = { kind: "change-winner"; winner: string; reason: string } | { kind: "void"; reason: string };

export const correctOnServer = (matchId: string, c: CorrectionRequest, opts: Options) =>
  call<{ match: RatedMatchReply; ratings: Record<string, number> }>("POST", `/matches/${encodeURIComponent(matchId)}/corrections`, c, opts);

export const appealOnServer = (matchId: string, reason: string, opts: Options) =>
  call<{ appeal: AppealReply }>("POST", `/matches/${encodeURIComponent(matchId)}/appeals`, { reason }, opts);

/** The signed-in player's own appeals, open or decided, newest first, with the hall's note on a decided one. */
export const myAppealsFromServer = (opts: Options) => call<{ appeals: MyAppealReply[] }>("GET", "/me/appeals", undefined, opts);

export const appealsFromServer = (venueId: string, opts: Options) => call<{ appeals: AppealReply[] }>("GET", `/appeals?venueId=${encodeURIComponent(venueId)}`, undefined, opts);

export type DecisionRequest = { decision: "upheld" | "rejected"; winner?: string; note: string };

export const decideOnServer = (appealId: string, d: DecisionRequest, opts: Options) =>
  call<{ appeal: AppealReply }>("POST", `/appeals/${encodeURIComponent(appealId)}/decision`, d, opts);

export const sendResultsOnServer = (eventId: string, r: { directorKey: string; venueId: string; gameType: GameType }, opts: Options) =>
  call<{ recorded: number; skipped: number }>("POST", `/events/${encodeURIComponent(eventId)}/results`, r, opts);
