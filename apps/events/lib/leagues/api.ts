"use client";

// The league screens' calls to /api/v1/leagues (docs/specs/leagues.md). Rules
// and checks live in @runout/domain/league and the server routes; this only
// sends and receives. A key or code (operator key, captain code, leave code,
// or a sign-in token for My leagues) goes as `Authorization: Bearer`. A route
// that needs the operator key and a sign-in (the league's hall) gets the
// sign-in token in LEAGUE_SIGN_IN_HEADER.

import { LEAGUE_SIGN_IN_HEADER, type ApiError } from "@runout/api/contract";

export type LeagueFailure = Pick<ApiError, "code" | "message" | "fields" | "rev"> | { code: "offline"; message: string; fields: []; rev?: undefined };
export type LeagueResult<T> = { ok: true; data: T } | { ok: false; error: LeagueFailure };

const TIMEOUT_MS = 8000;

/** One league request. Never throws: a dropped connection answers code "offline". */
export async function leagueCall<T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, opts: { key?: string | null; signIn?: string | null; body?: unknown } = {}): Promise<LeagueResult<T>> {
  const headers: Record<string, string> = {};
  if (opts.key) headers.authorization = `Bearer ${opts.key}`;
  if (opts.signIn) headers[opts.key ? LEAGUE_SIGN_IN_HEADER : "authorization"] = `Bearer ${opts.signIn}`;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  try {
    const res = await fetch(`/api/v1/leagues${path}`, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = (await res.json().catch(() => ({}))) as { data?: T; error?: ApiError };
    if (res.ok && json.data !== undefined) return { ok: true, data: json.data };
    return { ok: false, error: json.error ?? { code: "internal", message: "Something went wrong on the server. Nothing was changed.", fields: [] } };
  } catch {
    return { ok: false, error: { code: "offline", message: "Couldn't reach Runout. Check your connection and try again.", fields: [] } };
  }
}

/** Path pieces, each one escaped. */
export const leaguePath = (leagueId: string) => `/${encodeURIComponent(leagueId)}`;
export const seasonPath = (leagueId: string, seasonId: string) => `${leaguePath(leagueId)}/seasons/${encodeURIComponent(seasonId)}`;
export const teamPath = (leagueId: string, seasonId: string, teamId: string) => `${seasonPath(leagueId, seasonId)}/teams/${encodeURIComponent(teamId)}`;
export const fixturePath = (leagueId: string, seasonId: string, fixtureId: string) => `${seasonPath(leagueId, seasonId)}/fixtures/${encodeURIComponent(fixtureId)}`;

/** Field errors from a refused call, by field path, plus one message for the form under "". */
export function errorsOf(result: LeagueResult<unknown>): Record<string, string> {
  if (result.ok) return {};
  const out: Record<string, string> = { "": result.error.message };
  for (const f of result.error.fields) out[f.path] = f.message;
  return out;
}
