// The /api/v1 routes (docs/decisions/0006-logic-in-repo.md). All logic is in
// @runout/api/server; this file only builds its dependencies from the
// environment. Without RUNOUT_DATABASE_URL (or with one that is not a valid
// connection string), or without RUNOUT_LIMITS_SECRET (the request limits'
// secret), every route answers use-legacy and the app saves and loads the old
// way; loading this file never throws and never logs either value.

import * as Sentry from "@sentry/nextjs";
import { handle, limitsFromEnv, type Deps } from "@runout/api/server";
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

const route = (request: Request) => handle(request, deps);

export { route as GET, route as POST, route as PUT, route as PATCH, route as DELETE };
