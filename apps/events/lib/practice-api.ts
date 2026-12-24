"use client";

// The practice screens' calls to /api/v1/practice (issue #293). The rules are
// in @runout/domain/drills and the routes in @runout/api; this only sends and
// receives. Every call but a shared drill's page carries the player's sign-in
// token (practice-auth.ts).

import type { ApiError } from "@runout/api/contract";
import { toJson } from "./practice-view.ts";

export type PracticeResult<T> = { ok: true; data: T } | { ok: false; error: Pick<ApiError, "code" | "message" | "fields"> | { code: "offline"; message: string; fields: [] } };

const TIMEOUT_MS = 8000;

/** Sends one practice request. Never throws: a dropped connection answers code "offline". */
export async function practiceCall<T>(method: string, path: string, opts: { token?: string | null; body?: unknown } = {}): Promise<PracticeResult<T>> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  try {
    const res = await fetch(`/api/v1/practice${path}`, {
      method,
      headers,
      body: opts.body === undefined ? undefined : toJson(opts.body),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = (await res.json()) as { data?: T; error?: ApiError };
    if (res.ok && json.data !== undefined) return { ok: true, data: json.data };
    return { ok: false, error: json.error ?? { code: "internal", message: "Something went wrong on the server.", fields: [] } };
  } catch {
    return { ok: false, error: { code: "offline", message: "Couldn't reach Runout. Check your connection and try again.", fields: [] } };
  }
}

/** A library id as a path segment. */
export const drillPath = (id: string) => `/drills/${encodeURIComponent(id)}`;
