// The /api/v1 routes (docs/decisions/0006-logic-in-repo.md). All logic is in
// @runout/api/server; this file only builds its dependencies from the
// environment. Without RUNOUT_DATABASE_URL (or with one that is not a valid
// connection string), or without RUNOUT_LIMITS_SECRET (the request limits'
// secret), every route answers use-legacy and the app saves and loads the old
// way; loading this file never throws and never logs either value.

import * as Sentry from "@sentry/nextjs";
import { handle, handleLeague, isLeaguePath, limitsFromEnv, staffAuthFromEnv, type Deps, type LeagueDeps } from "@runout/api/server";
import { connectionFromEnv, storeFromEnv } from "@runout/db/server";
import { leagueStoreOver } from "@runout/db/league";

const deps: Deps = {
  store: storeFromEnv(),
  limits: limitsFromEnv(),
  // Method, route pattern, status, time, request id and event id only.
  log: (line) => console.log(JSON.stringify({ api: line })),
  // A fixed kind and the error's code only: its message could quote stored data.
  report: ({ requestId, route, kind, code }) =>
    Sentry.captureMessage(`api ${route}: ${kind}${code ? ` ${code}` : ""}`, { level: "error", tags: { requestId, route, kind, code: code || "none" } }),
};

// Leagues (docs/specs/leagues.md): their own handler, same limits and reporting.
const connection = deps.store ? connectionFromEnv() : null;
const leagueDeps: LeagueDeps = {
  store: deps.store,
  league: connection ? leagueStoreOver(connection) : null,
  limits: deps.limits,
  // Supabase sign-in, for "my leagues" (GET /api/v1/leagues/me). Without it only that route answers use-legacy.
  auth: staffAuthFromEnv(),
  log: (line) => console.log(JSON.stringify({ api: line })),
  report: ({ requestId, route, kind, code }) =>
    Sentry.captureMessage(`api ${route}: ${kind}${code ? ` ${code}` : ""}`, { level: "error", tags: { requestId, route, kind, code: code || "none" } }),
};

const route = (request: Request) => (isLeaguePath(new URL(request.url).pathname) ? handleLeague(request, leagueDeps) : handle(request, deps));

export { route as GET, route as POST, route as PUT, route as PATCH, route as DELETE };
