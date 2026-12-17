// The /api/v1 routes (docs/decisions/0006-logic-in-repo.md). All logic is in
// @runout/api/server; this file only builds its dependencies from the
// environment. Without RUNOUT_DATABASE_URL (or with one that is not a valid
// connection string), or without RUNOUT_LIMITS_SECRET (the request limits'
// secret), every route answers use-legacy and the app saves and loads the old
// way; loading this file never throws and never logs either value.

import * as Sentry from "@sentry/nextjs";
import {
  handle,
  handleAccount,
  handleVenue,
  isAccountPath,
  isVenuePath,
  limitsFromEnv,
  staffAuthFromEnv,
  type AccountDeps,
  type Deps,
  type VenueDeps,
} from "@runout/api/server";
import { storeFromEnv } from "@runout/db/server";

const deps: Deps = {
  store: storeFromEnv(),
  limits: limitsFromEnv(),
  // Method, route pattern, status, time, request id and event id only.
  log: (line) => console.log(JSON.stringify({ api: line })),
  // A fixed kind and the error's code only: its message could quote stored data.
  report: ({ requestId, route, kind, code }) =>
    Sentry.captureMessage(`api ${route}: ${kind}${code ? ` ${code}` : ""}`, { level: "error", tags: { requestId, route, kind, code: code || "none" } }),
};

// The accounts routes (/api/v1/account, /api/v1/admin) also need the sign-in
// keys (RUNOUT_SUPABASE_URL): without them they answer use-legacy.
const accountDeps: AccountDeps = {
  store: deps.store,
  limits: deps.limits,
  auth: staffAuthFromEnv(),
  // Method, route pattern, status, time and request id only.
  log: (line) => console.log(JSON.stringify({ api: line })),
  report: ({ requestId, route, kind, code }) =>
    Sentry.captureMessage(`api ${route}: ${kind}${code ? ` ${code}` : ""}`, { level: "error", tags: { requestId, route, kind, code: code || "none" } }),
};

// The venue staff routes (/api/v1/venues, /api/v1/invites): the account pages
// manage a venue's staff with the same sign-in. Same keys as the accounts routes.
const venueDeps: VenueDeps = accountDeps;

const route = (request: Request) => {
  const path = new URL(request.url).pathname;
  if (isAccountPath(path)) return handleAccount(request, accountDeps);
  if (isVenuePath(path)) return handleVenue(request, venueDeps);
  return handle(request, deps);
};

export { route as GET, route as POST, route as PUT, route as PATCH, route as DELETE };
